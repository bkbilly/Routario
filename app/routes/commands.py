"""
Command Routes
Send and inspect commands for GPS devices.
"""
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Depends, UploadFile, File

from core.database import get_db
from core.auth import get_current_user, verify_device_access, require_permission
from models import User
from models.schemas import CommandCreate
from protocols import ProtocolRegistry

import json

from integrations.registry import IntegrationRegistry
from integrations.integration_model import IntegrationAccount
from integrations.engine import _get_auth
from sqlalchemy import select

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/devices", tags=["commands"])


@router.post("/{device_id}/command")
async def send_command(
    device_id: int,
    command: CommandCreate,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Queue or send a command for a GPS device."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")
    if command.command_type.startswith("user_cmd:"):
        cmd_id = command.command_type.split(":", 1)[1]
        user_cmds = (device.config or {}).get("user_commands", [])
        matched = next((c for c in user_cmds if str(c.get("id")) == str(cmd_id)), None)
        if matched:
            command.payload = matched.get("payload", "")
            command.command_type = "custom"

    if IntegrationRegistry.is_integration(device.protocol):
        provider_id = device.protocol
        provider = IntegrationRegistry.get(provider_id)
        intg = (device.config or {}).get("integration") or {}
        if not provider or not getattr(provider, "SUPPORTS_COMMANDS", False):
            raise HTTPException(
                status_code=400,
                detail=f"Integration provider '{provider_id}' does not support sending commands",
            )

        account_label = intg.get("account_label", "")
        remote_id = intg.get("remote_id") or device.imei

        async with db.get_session() as session:
            query = select(IntegrationAccount).where(
                IntegrationAccount.provider_id == provider_id,
                IntegrationAccount.is_active == True,
            )
            if not (caller.is_admin or caller.is_company_admin):
                query = query.where(IntegrationAccount.user_id == caller.id)
            if account_label:
                query = query.where(IntegrationAccount.account_label == account_label)
            result = await session.execute(query)
            account = result.scalar_one_or_none()

        if not account:
            raise HTTPException(status_code=404, detail="Integration account not found")

        credentials = account.get_decrypted_credentials()
        auth_ctx = await _get_auth(account.user_id, provider_id, account.account_label, credentials)
        if not auth_ctx:
            raise HTTPException(status_code=502, detail="Integration authentication failed")

        saved_cmd_id = None
        if command.command_type.startswith("saved:"):
            try:
                saved_cmd_id = int(command.command_type.split(":", 1)[1])
            except ValueError:
                pass

        try:
            res = await provider.send_command(
                auth_ctx=auth_ctx,
                remote_id=remote_id,
                command_type=command.command_type,
                payload=command.payload,
                saved_command_id=saved_cmd_id,
            )
        except Exception as e:
            logger.error(f"Integration send_command error for {device.name}: {e}")
            raise HTTPException(status_code=400, detail=f"Failed to send command to integration: {str(e)}")

        command.device_id = device_id
        db_cmd = await db.create_command(command)
        await db.mark_command_sent(db_cmd.id)

        resp_text = json.dumps(res) if isinstance(res, (dict, list)) else str(res)
        await db.mark_oldest_sent_command_acked(device_id, resp_text)

        result_dict = db_cmd.__dict__.copy() if hasattr(db_cmd, "__dict__") else dict(db_cmd)
        result_dict["status"] = "acked"
        result_dict["response"] = resp_text
        result_dict["encoded_preview"] = command.payload
        return result_dict

    decoder = ProtocolRegistry.get_decoder(device.protocol)
    if not decoder:
        raise HTTPException(status_code=400, detail="Protocol not found")

    try:
        test_bytes = await decoder.encode_command(
            command.command_type,
            {"payload": command.payload, "imei": device.imei or ""},
        )
        if not test_bytes or len(test_bytes) == 0:
            raise HTTPException(
                status_code=400,
                detail=f"Protocol {device.protocol} does not support '{command.command_type}' command",
            )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Command encoding failed: {str(e)}")

    command.device_id = device_id
    result = await db.create_command(command)

    cmd_desc = (
        f"{command.command_type} ({command.payload})"
        if command.payload and command.command_type != command.payload
        else (command.payload or command.command_type)
    )
    logger.info("Command queued for %s (ID %s): %s", device.name, device.id, cmd_desc)

    result_dict = result.__dict__.copy() if hasattr(result, "__dict__") else dict(result)
    result_dict["encoded_preview"] = test_bytes.hex()
    return result_dict


@router.post("/{device_id}/command/preview")
async def preview_command(
    device_id: int,
    command_data: dict,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Preview encoding of a command before sending."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")

    command_type = command_data.get("command_type", "")
    payload = command_data.get("payload", "")
    if command_type.startswith("user_cmd:"):
        cmd_id = command_type.split(":", 1)[1]
        user_cmds = (device.config or {}).get("user_commands", [])
        matched = next((c for c in user_cmds if str(c.get("id")) == str(cmd_id)), None)
        if matched:
            payload = matched.get("payload", "")
            command_type = "custom"
            command_data["payload"] = payload
            command_data["command_type"] = "custom"

    if IntegrationRegistry.is_integration(device.protocol):
        provider_id = device.protocol
        provider = IntegrationRegistry.get(provider_id)
        intg = (device.config or {}).get("integration") or {}
        if not provider or not getattr(provider, "SUPPORTS_COMMANDS", False):
            raise HTTPException(status_code=400, detail=f"Integration provider '{provider_id}' does not support commands")

        command_type = command_data.get("command_type", "")
        payload = command_data.get("payload", "")

        dev_id = intg.get("remote_id") or device.imei
        dev_id_val = int(dev_id) if str(dev_id).isdigit() else dev_id
        preview_body: dict = {"deviceId": dev_id_val}
        if command_type.startswith("saved:"):
            try:
                preview_body["id"] = int(command_type.split(":", 1)[1])
            except ValueError:
                preview_body["type"] = command_type
        elif command_type == "custom":
            preview_body["type"] = "custom"
            preview_body["attributes"] = {"data": payload}
        else:
            preview_body["type"] = command_type
            if payload:
                preview_body["attributes"] = {"data": payload}

        ascii_repr = json.dumps(preview_body, indent=2)
        return {"hex": "", "bytes": len(ascii_repr), "ascii": ascii_repr, "success": True}

    decoder = ProtocolRegistry.get_decoder(device.protocol)
    if not decoder:
        raise HTTPException(status_code=400, detail="Protocol not found")

    command_type = command_data.get("command_type", "")
    payload = command_data.get("payload", "")

    try:
        encoded = await decoder.encode_command(
            command_type, {"payload": payload, "imei": device.imei or ""}
        )
        if not encoded or len(encoded) == 0:
            raise HTTPException(status_code=400, detail="Command could not be encoded")

        try:
            ascii_repr = encoded.decode("ascii", errors="replace")
        except Exception:
            ascii_repr = "Non-ASCII binary data"

        return {"hex": encoded.hex(), "bytes": len(encoded), "ascii": ascii_repr, "success": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Command encoding failed: {str(e)}")


@router.post("/protocol/{protocol}/command/preview")
async def preview_command_for_protocol(
    protocol: str,
    command_data: dict,
    caller: User = Depends(require_permission("send_commands")),
):
    """Preview encoding of a command for a given protocol (no device required)."""
    if IntegrationRegistry.is_integration(protocol):
        provider = IntegrationRegistry.get(protocol)
        if not provider or not getattr(provider, "SUPPORTS_COMMANDS", False):
            raise HTTPException(status_code=400, detail=f"Integration provider '{protocol}' does not support commands")

        command_type = command_data.get("command_type", "")
        payload = command_data.get("payload", "")

        preview_body: dict = {"deviceId": 0}
        if command_type.startswith("saved:"):
            try:
                preview_body["id"] = int(command_type.split(":", 1)[1])
            except ValueError:
                preview_body["type"] = command_type
        elif command_type == "custom":
            preview_body["type"] = "custom"
            preview_body["attributes"] = {"data": payload}
        else:
            preview_body["type"] = command_type
            if payload:
                preview_body["attributes"] = {"data": payload}

        ascii_repr = json.dumps(preview_body, indent=2)
        return {"hex": "", "bytes": len(ascii_repr), "ascii": ascii_repr, "success": True}

    decoder = ProtocolRegistry.get_decoder(protocol)
    if not decoder:
        raise HTTPException(status_code=400, detail="Protocol not found")

    command_type = command_data.get("command_type", "")
    payload = command_data.get("payload", "")

    try:
        encoded = await decoder.encode_command(
            command_type, {"payload": payload, "imei": "000000000000000"}
        )
        if not encoded or len(encoded) == 0:
            raise HTTPException(status_code=400, detail="Command could not be encoded")

        try:
            ascii_repr = encoded.decode("ascii", errors="replace")
        except Exception:
            ascii_repr = "Non-ASCII binary data"

        return {"hex": encoded.hex(), "bytes": len(encoded), "ascii": ascii_repr, "success": True}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Command encoding failed: {str(e)}")


@router.delete("/{device_id}/commands/{command_id}")
async def cancel_command(
    device_id: int,
    command_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Cancel a pending command."""
    db = get_db()
    cancelled = await db.cancel_command(command_id, device_id)
    if not cancelled:
        raise HTTPException(status_code=404, detail="Command not found or already completed")
    return {"ok": True}


@router.delete("/{device_id}/commands/{command_id}/history")
async def delete_command_history(
    device_id: int,
    command_id: int,
    caller: User = Depends(verify_device_access),
    current_user: User = Depends(get_current_user),
):
    """Delete a command history entry (Super Admin only)."""
    if not current_user.is_admin:
        raise HTTPException(status_code=403, detail="Super admin privileges required to delete command history")

    db = get_db()
    deleted = await db.delete_command_history(command_id, device_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Command history entry not found")
    return {"ok": True}


@router.get("/{device_id}/commands")
async def get_device_commands(
    device_id: int,
    status: Optional[str] = Query(None),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Get command history for a device."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    return await db.get_device_commands(device_id, status=status)


# =====================================================================
#  Teltonika Device Parameters (getparam / setparam)
# =====================================================================

def _require_teltonika_device(device) -> None:
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    decoder = ProtocolRegistry.get_decoder(device.protocol)
    if not decoder or not getattr(decoder, "SUPPORTS_PARAMETERS", False):
        raise HTTPException(
            status_code=400,
            detail=f"Protocol '{device.protocol}' does not support device parameters",
        )


@router.get("/{device_id}/parameters")
async def get_device_parameters(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Return Teltonika parameter schema, confirmed cached values, and pending setparam changes."""
    from protocols.teltonika_params import (
        TELTONIKA_MODELS,
        get_model_schema,
        extract_setparam_pairs,
        extract_getparam_ids,
    )

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_teltonika_device(device)

    cfg = device.config or {}
    model_id = cfg.get("model")
    commands = await db.get_device_commands(device_id)

    pending: dict = {}
    pending_reads: dict = {}
    pending_detect_command_id: Optional[int] = None
    has_pending_reads = False
    # Iterate oldest -> newest so newer queued setparam overrides older pending ones
    for cmd in reversed(commands):
        if cmd.direction != "sent" or cmd.status not in ("pending", "sent"):
            continue
        ctype = (cmd.command_type or "").lower()
        payload_l = (cmd.payload or "").strip().lower()
        if ctype in ("getver", "getinfo") or (
            ctype == "custom" and payload_l.startswith(("getver", "getinfo"))
        ):
            has_pending_reads = True
            pending_detect_command_id = cmd.id
        elif ctype == "getparam" or (
            ctype == "custom" and payload_l.startswith("getparam ")
        ):
            has_pending_reads = True
        for pid in extract_getparam_ids(ctype, cmd.payload):
            pending_reads[pid] = {
                "status": cmd.status,
                "command_id": cmd.id,
            }
        pairs = extract_setparam_pairs(ctype, cmd.payload)
        for pid, val in pairs.items():
            pending[pid] = {
                "value": val,
                "status": cmd.status,
                "command_id": cmd.id,
            }

    return {
        "model": model_id,
        "firmware": cfg.get("teltonika_firmware"),
        "available_models": TELTONIKA_MODELS,
        "schema": get_model_schema(model_id),
        "values": cfg.get("teltonika_params") or {},
        "pending": pending,
        "pending_reads": pending_reads,
        "pending_detect_command_id": pending_detect_command_id,
        "has_pending_reads": has_pending_reads,
    }


@router.put("/{device_id}/parameters/model")
async def set_device_parameter_model(
    device_id: int,
    body: dict,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Set the Teltonika hardware model for parameter schema selection."""
    from protocols.teltonika_params import TELTONIKA_MODELS
    from models.models import Device

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_teltonika_device(device)

    model_id = (body.get("model") or "").strip().lower() or None
    valid_ids = {m["id"] for m in TELTONIKA_MODELS}
    if model_id is not None and model_id not in valid_ids:
        raise HTTPException(status_code=400, detail=f"Unsupported model '{model_id}'")

    async with db.get_session() as session:
        dev = await session.get(Device, device_id)
        if not dev:
            raise HTTPException(status_code=404, detail="Device not found")
        cfg = dict(dev.config or {})
        cfg["model"] = model_id
        dev.config = cfg
        await session.flush()

    return {"ok": True, "model": model_id}


@router.post("/{device_id}/parameters/read")
async def read_device_parameters(
    device_id: int,
    body: dict,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Queue chunked `getparam` commands for the requested parameter IDs."""
    from protocols.teltonika_params import chunk_getparam_commands

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_teltonika_device(device)
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")

    param_ids = body.get("param_ids") or []
    cmds = chunk_getparam_commands(param_ids)
    if not cmds:
        raise HTTPException(status_code=400, detail="No valid parameter IDs provided")

    queued_ids = []
    for full_cmd in cmds:
        arg = full_cmd[len("getparam "):]
        res = await db.create_command(
            CommandCreate(device_id=device_id, command_type="getparam", payload=arg)
        )
        queued_ids.append(res.id)

    return {"ok": True, "queued_commands": len(queued_ids), "command_ids": queued_ids}


@router.post("/{device_id}/parameters/write")
async def write_device_parameters(
    device_id: int,
    body: dict,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Queue chunked `setparam` commands for modified parameters."""
    from protocols.teltonika_params import chunk_setparam_commands

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_teltonika_device(device)
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")

    changes = body.get("changes") or {}
    if not isinstance(changes, dict) or not changes:
        raise HTTPException(status_code=400, detail="No parameter changes provided")

    cmds = chunk_setparam_commands(changes)
    if not cmds:
        raise HTTPException(status_code=400, detail="No valid parameter changes provided")

    queued_ids = []
    for full_cmd in cmds:
        arg = full_cmd[len("setparam "):]
        res = await db.create_command(
            CommandCreate(device_id=device_id, command_type="setparam", payload=arg)
        )
        queued_ids.append(res.id)

    return {"ok": True, "queued_commands": len(queued_ids), "command_ids": queued_ids}


@router.post("/{device_id}/parameters/detect")
async def detect_device_parameter_model(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Queue a `getver` command to auto-detect Teltonika firmware / model."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_teltonika_device(device)
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")

    res = await db.create_command(
        CommandCreate(device_id=device_id, command_type="getver", payload="getver")
    )
    return {"ok": True, "command_id": res.id}


@router.post("/{device_id}/parameters/reparse")
async def reparse_device_parameters(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Re-parse all previously received getparam/setparam responses from CommandQueue."""
    from datetime import datetime
    from models.models import Device, CommandQueue
    from protocols.teltonika_params import parse_teltonika_param_response
    from sqlalchemy import select

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_teltonika_device(device)

    updated_params: dict = {}
    async with db.get_session() as session:
        stmt = (
            select(CommandQueue)
            .where(CommandQueue.device_id == device_id)
            .order_by(CommandQueue.created_at.asc(), CommandQueue.id.asc())
        )
        rows = (await session.execute(stmt)).scalars().all()

        for row in rows:
            if row.direction == "sent" and row.status == "acked" and row.response:
                ctype = (row.command_type or "").lower()
                payload_l = (row.payload or "").strip().lower()
                if ctype in ("getparam", "setparam") or (
                    ctype == "custom" and payload_l.startswith(("getparam ", "setparam "))
                ):
                    parsed = parse_teltonika_param_response(
                        row.response,
                        sent_command_type=ctype,
                        sent_payload=row.payload,
                    )
                    if parsed:
                        ts = (row.acked_at or row.created_at or datetime.utcnow()).isoformat() + "Z"
                        for pid, val in parsed.items():
                            updated_params[str(pid)] = {"value": val, "updated_at": ts}
            elif row.direction == "received" and row.payload:
                parsed = parse_teltonika_param_response(row.payload)
                if parsed:
                    ts = (row.created_at or datetime.utcnow()).isoformat() + "Z"
                    for pid, val in parsed.items():
                        updated_params[str(pid)] = {"value": val, "updated_at": ts}

        dev = await session.get(Device, device_id)
        if not dev:
            raise HTTPException(status_code=404, detail="Device not found")
        cfg = dict(dev.config or {})
        existing = dict(cfg.get("teltonika_params") or {})
        # Keep any clean single values not overwritten, but replace corrupted multi-pair values
        for pid, entry in existing.items():
            if pid not in updated_params:
                val_s = str(entry.get("value") or "")
                if "Param ID:" not in val_s and "ID:" not in val_s:
                    updated_params[pid] = entry
        cfg["teltonika_params"] = updated_params
        dev.config = cfg
        await session.flush()

    return {"ok": True, "parsed_count": len(updated_params)}


@router.post("/{device_id}/parameters/import-cfg")
async def import_device_cfg(
    device_id: int,
    file: UploadFile = File(...),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    """Parse an uploaded Teltonika `.cfg` file (gzip or text) and return schema-matched parameter values."""
    from protocols.teltonika_params import (
        parse_teltonika_cfg_bytes,
        get_scalar_param_map,
    )

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_teltonika_device(device)

    raw_bytes = await file.read()
    if len(raw_bytes) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Configuration file is too large (max 2 MB)")

    try:
        parsed_cfg = parse_teltonika_cfg_bytes(raw_bytes)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid Teltonika .cfg file: {e}")

    cfg = device.config or {}
    target_model = cfg.get("model") or parsed_cfg.get("model")
    smap = get_scalar_param_map(target_model)

    all_params = parsed_cfg["params"]
    matched_params = {pid: val for pid, val in all_params.items() if pid in smap} if smap else all_params

    return {
        "ok": True,
        "model": parsed_cfg.get("model"),
        "metadata": parsed_cfg.get("metadata", {}),
        "params": matched_params,
        "total_in_file": len(all_params),
        "matched_count": len(matched_params),
    }
