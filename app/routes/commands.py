"""
Command Routes
Send and inspect commands for GPS devices.
"""
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Depends, UploadFile, File, Request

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
    request: Request = None,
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

    transport = (getattr(command, "transport", None) or "gprs").strip().lower()
    if transport == "sms":
        sms_text = await _build_sms_text_for_command(
            device, decoder, command.command_type, command.payload, getattr(command, "sms_auth", None)
        )
        await _send_device_sms_messages(
            device_id,
            [sms_text],
            caller,
            request,
            source="device_commands",
            sms_auth=getattr(command, "sms_auth", None),
        )
        command.device_id = device_id
        result = await db.create_command(command)
        await db.mark_command_sent(result.id)
        result_dict = result.__dict__.copy() if hasattr(result, "__dict__") else dict(result)
        result_dict["status"] = "sent"
        result_dict["transport"] = "sms"
        result_dict["encoded_preview"] = sms_text
        return result_dict

    command.device_id = device_id
    result = await db.create_command(command)

    cmd_desc = (
        f"{command.command_type} ({command.payload})"
        if command.payload and command.command_type != command.payload
        else (command.payload or command.command_type)
    )
    logger.info("Command queued for %s (ID %s): %s", device.name, device.id, cmd_desc)

    result_dict = result.__dict__.copy() if hasattr(result, "__dict__") else dict(result)
    result_dict["transport"] = "gprs"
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

        if (command_data.get("transport") or "gprs").strip().lower() == "sms":
            sms_text = await _build_sms_text_for_command(
                device, decoder, command_type, payload, command_data.get("sms_auth")
            )
            return {
                "hex": "",
                "bytes": len(sms_text),
                "ascii": sms_text,
                "transport": "sms",
                "success": True,
            }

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

def _require_parameter_provider(device, caller: Optional[User] = None):
    from protocols.parameters import ParameterRegistry

    if caller is not None and not (caller.is_admin or caller.is_company_admin):
        raise HTTPException(
            status_code=403,
            detail="Device parameters are restricted to administrators",
        )
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    provider = ParameterRegistry.get_provider(device.protocol)
    if not provider:
        raise HTTPException(
            status_code=400,
            detail=f"Protocol '{device.protocol}' does not support device parameters",
        )
    return provider


@router.get("/{device_id}/parameters")
async def get_device_parameters(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Return device parameter schema, confirmed cached values, and pending setparam changes."""
    from protocols.parameters import ParameterRegistry

    db = get_db()
    device = await db.get_device_by_id(device_id)
    provider = _require_parameter_provider(device, caller)

    cfg = device.config or {}
    model_id = cfg.get("model")
    commands = await db.get_device_commands(device_id)

    pending: dict = {}
    pending_reads: dict = {}
    pending_detect_command_id: Optional[int] = None
    has_pending_reads = False
    read_cmd = provider.READ_COMMAND_TYPE.lower()
    detect_cmd = provider.DETECT_COMMAND_TYPE.lower()
    # Iterate oldest -> newest so newer queued setparam overrides older pending ones
    for cmd in reversed(commands):
        if (
            cmd.direction != "sent"
            or cmd.status not in ("pending", "sent")
            or (getattr(cmd, "transport", None) or "gprs").lower() == "sms"
        ):
            continue
        ctype = (cmd.command_type or "").lower()
        payload_l = (cmd.payload or "").strip().lower()
        if ctype in (detect_cmd, "getinfo") or (
            ctype == "custom" and payload_l.startswith((detect_cmd, "getinfo"))
        ):
            has_pending_reads = True
            pending_detect_command_id = cmd.id
        elif ctype == read_cmd or (
            ctype == "custom" and payload_l.startswith(f"{read_cmd} ")
        ):
            has_pending_reads = True
        for pid in provider.extract_read_ids(ctype, cmd.payload):
            pending_reads[pid] = {
                "status": cmd.status,
                "command_id": cmd.id,
            }
        pairs = provider.extract_write_pairs(ctype, cmd.payload)
        for pid, val in pairs.items():
            pending[pid] = {
                "value": val,
                "status": cmd.status,
                "command_id": cmd.id,
            }

    return {
        "model": model_id,
        "firmware": cfg.get(provider.CONFIG_FIRMWARE_KEY),
        "available_models": ParameterRegistry.get_models(device.protocol),
        "schema": ParameterRegistry.get_schema(device.protocol, model_id),
        "values": cfg.get(provider.CONFIG_VALUES_KEY) or {},
        "pending": pending,
        "pending_reads": pending_reads,
        "pending_detect_command_id": pending_detect_command_id,
        "has_pending_reads": has_pending_reads,
        "sms_available": _check_device_sms_available(device)[0],
        "sim_phone_number": device.sim_card.phone_number if device.sim_card else None,
        "sms_auth_fields": provider.SMS_AUTH_FIELDS,
        "sms_auth": {
            f["key"]: cfg.get(f["key"], "")
            for f in provider.SMS_AUTH_FIELDS
        },
        "sms_login": cfg.get("sms_login", ""),
        "sms_password": cfg.get("sms_password", ""),
    }


def _check_device_sms_available(device):
    """Return (sms_available, sim_card, integration) for a device."""
    sim = getattr(device, "sim_card", None)
    if not sim or not sim.provider_id:
        return False, sim, None
    from sim_integrations import SimProviderRegistry
    integration = SimProviderRegistry.get(sim.provider_id)
    if not integration or not getattr(integration, "SUPPORTS_SMS", False):
        return False, sim, integration
    return True, sim, integration


async def _build_sms_text_for_command(
    device,
    decoder,
    command_type: str,
    payload: str,
    sms_auth: Optional[dict] = None,
) -> str:
    """Build the plain-text SMS payload for a device command."""
    if hasattr(decoder, "build_command_text"):
        cmd_text = decoder.build_command_text(
            command_type, {"payload": payload, "imei": device.imei or ""}
        )
    else:
        encoded = await decoder.encode_command(
            command_type, {"payload": payload, "imei": device.imei or ""}
        )
        cmd_text = encoded.decode("ascii", errors="replace").strip()

    if not cmd_text:
        raise HTTPException(status_code=400, detail="Command cannot be formatted for SMS")

    from protocols.parameters import ParameterRegistry

    provider = ParameterRegistry.get_provider(device.protocol)
    if provider:
        cfg = device.config or {}
        auth = sms_auth if isinstance(sms_auth, dict) else {}
        merged_auth = {
            f["key"]: auth.get(f["key"], cfg.get(f["key"], ""))
            for f in provider.SMS_AUTH_FIELDS
        }
        return provider.format_sms_command(cmd_text, merged_auth)

    return cmd_text


async def _send_device_sms_messages(
    device_id: int,
    sms_texts: list[str],
    caller: User,
    request: Optional[Request],
    source: str,
    sms_auth: Optional[dict] = None,
) -> int:
    """Validate SMS length, send SMS messages via SIM integration, log SimSmsLog and audit."""
    from models.models import Device, SimCard, SimSmsLog
    from core.audit import write_audit_log

    db = get_db()
    device = await db.get_device_by_id(device_id)
    sms_ok, sim, integration = _check_device_sms_available(device)
    if not sms_ok or not sim or not integration:
        raise HTTPException(
            status_code=400,
            detail="Device does not have an assigned SIM card that supports SMS",
        )

    for sms_text in sms_texts:
        if len(sms_text) > 160:
            raise HTTPException(
                status_code=400,
                detail=f"Formatted SMS exceeds 160 characters ({len(sms_text)})",
            )

    sent_count = 0
    async with db.get_session() as session:
        db_sim = await session.get(SimCard, sim.id)
        db_dev = await session.get(Device, device_id)
        if db_dev and isinstance(sms_auth, dict) and (db_dev.protocol or "").lower() == "teltonika":
            cfg = dict(db_dev.config or {})
            if "sms_login" in sms_auth:
                cfg["sms_login"] = str(sms_auth.get("sms_login") or "").strip()
            if "sms_password" in sms_auth:
                cfg["sms_password"] = str(sms_auth.get("sms_password") or "").strip()
            db_dev.config = cfg

        for sms_text in sms_texts:
            ok = False
            detail = ""
            send_error = None
            try:
                ok, detail = await integration.send_sms(
                    db_sim.credentials or {}, db_sim.phone_number, sms_text
                )
            except Exception as e:
                send_error = str(e)
                detail = send_error

            session.add(SimSmsLog(
                sim_card_id=db_sim.id,
                company_id=db_sim.company_id,
                user_id=caller.id,
                phone_number=db_sim.phone_number,
                provider_id=db_sim.provider_id,
                message=sms_text,
                status="sent" if (ok and send_error is None) else "failed",
                provider_response=detail,
            ))
            await session.flush()

            if send_error is not None:
                raise HTTPException(status_code=400, detail=send_error)
            if not ok:
                raise HTTPException(status_code=400, detail=detail or "Failed to send SMS")
            sent_count += 1

    await write_audit_log(
        "sim_card.sms_sent",
        actor=caller,
        company_id=sim.company_id,
        target_type="sim_card",
        target_id=str(sim.id),
        request=request,
        metadata={
            "phone_number": sim.phone_number,
            "provider_id": sim.provider_id,
            "command_count": sent_count,
            "source": source,
        },
    )
    return sent_count


async def _send_parameter_sms_commands(
    device_id: int,
    provider,
    commands_list: list[str],
    sms_auth: dict,
    caller: User,
    request: Request,
) -> int:
    """Format and send device parameter commands via the device's assigned SIM card."""
    sms_texts = [provider.format_sms_command(cmd, sms_auth) for cmd in commands_list]
    return await _send_device_sms_messages(
        device_id,
        sms_texts,
        caller,
        request,
        source="device_parameters",
        sms_auth=sms_auth,
    )


@router.put("/{device_id}/parameters/model")
async def set_device_parameter_model(
    device_id: int,
    body: dict,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Set the hardware model for parameter schema selection."""
    from protocols.parameters import ParameterRegistry
    from models.models import Device

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_parameter_provider(device, caller)

    model_id = (body.get("model") or "").strip().lower() or None
    valid_ids = {str(m["id"]).strip().lower() for m in ParameterRegistry.get_models(device.protocol)}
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


@router.put("/{device_id}/parameters/sms-auth")
async def set_device_sms_auth(
    device_id: int,
    body: dict,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Save SMS login and password in device.config for SMS parameter commands."""
    from models.models import Device

    db = get_db()
    device = await db.get_device_by_id(device_id)
    _require_parameter_provider(device, caller)

    sms_auth = body.get("sms_auth") or {}
    sms_login = (sms_auth.get("sms_login") if isinstance(sms_auth, dict) else None)
    if sms_login is None:
        sms_login = body.get("sms_login") or ""
    sms_password = (sms_auth.get("sms_password") if isinstance(sms_auth, dict) else None)
    if sms_password is None:
        sms_password = body.get("sms_password") or ""
    sms_login = str(sms_login).strip()
    sms_password = str(sms_password).strip()

    async with db.get_session() as session:
        dev = await session.get(Device, device_id)
        if not dev:
            raise HTTPException(status_code=404, detail="Device not found")
        cfg = dict(dev.config or {})
        cfg["sms_login"] = sms_login
        cfg["sms_password"] = sms_password
        dev.config = cfg
        await session.flush()

    return {"ok": True, "sms_login": sms_login, "sms_password": sms_password}


@router.post("/{device_id}/parameters/read")
async def read_device_parameters(
    device_id: int,
    body: dict,
    request: Request,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Queue chunked parameter read commands (via GPRS or SMS) for the requested parameter IDs."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    provider = _require_parameter_provider(device, caller)
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")

    transport = (body.get("transport") or "gprs").strip().lower()
    sms_auth = body.get("sms_auth") if isinstance(body.get("sms_auth"), dict) else {}
    sms_auth_vals = {
        "sms_login": sms_auth.get("sms_login", body.get("sms_login") or ""),
        "sms_password": sms_auth.get("sms_password", body.get("sms_password") or ""),
    }
    prefix_len = len(provider.format_sms_prefix(sms_auth_vals)) if transport == "sms" else 0
    max_len = max(40, min(140, 160 - prefix_len))

    param_ids = body.get("param_ids") or []
    cmds = provider.chunk_read_commands(param_ids, max_len=max_len)
    if not cmds:
        raise HTTPException(status_code=400, detail="No valid parameter IDs provided")

    read_cmd = provider.READ_COMMAND_TYPE
    read_prefix = f"{read_cmd} "

    if transport == "sms":
        sent_count = await _send_parameter_sms_commands(
            device_id, provider, cmds, sms_auth_vals, caller, request
        )
        queued_ids = []
        for full_cmd in cmds:
            arg = full_cmd[len(read_prefix):] if full_cmd.lower().startswith(read_prefix.lower()) else full_cmd
            res = await db.create_command(
                CommandCreate(device_id=device_id, command_type=read_cmd, payload=arg, transport="sms")
            )
            await db.mark_command_sent(res.id)
            queued_ids.append(res.id)
        return {"ok": True, "transport": "sms", "queued_commands": sent_count, "command_ids": queued_ids}

    queued_ids = []
    for full_cmd in cmds:
        arg = full_cmd[len(read_prefix):] if full_cmd.lower().startswith(read_prefix.lower()) else full_cmd
        res = await db.create_command(
            CommandCreate(device_id=device_id, command_type=read_cmd, payload=arg)
        )
        queued_ids.append(res.id)

    return {"ok": True, "transport": "gprs", "queued_commands": len(queued_ids), "command_ids": queued_ids}


@router.post("/{device_id}/parameters/write")
async def write_device_parameters(
    device_id: int,
    body: dict,
    request: Request,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Queue chunked parameter write commands (via GPRS or SMS) for modified parameters."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    provider = _require_parameter_provider(device, caller)
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")

    changes = body.get("changes") or {}
    if not isinstance(changes, dict) or not changes:
        raise HTTPException(status_code=400, detail="No parameter changes provided")

    transport = (body.get("transport") or "gprs").strip().lower()
    sms_auth = body.get("sms_auth") if isinstance(body.get("sms_auth"), dict) else {}
    sms_auth_vals = {
        "sms_login": sms_auth.get("sms_login", body.get("sms_login") or ""),
        "sms_password": sms_auth.get("sms_password", body.get("sms_password") or ""),
    }
    prefix_len = len(provider.format_sms_prefix(sms_auth_vals)) if transport == "sms" else 0
    max_len = max(40, min(140, 160 - prefix_len))

    cmds = provider.chunk_write_commands(changes, max_len=max_len)
    if not cmds:
        raise HTTPException(status_code=400, detail="No valid parameter changes provided")

    write_cmd = provider.WRITE_COMMAND_TYPE
    write_prefix = f"{write_cmd} "

    if transport == "sms":
        sent_count = await _send_parameter_sms_commands(
            device_id, provider, cmds, sms_auth_vals, caller, request
        )
        queued_ids = []
        for full_cmd in cmds:
            arg = full_cmd[len(write_prefix):] if full_cmd.lower().startswith(write_prefix.lower()) else full_cmd
            res = await db.create_command(
                CommandCreate(device_id=device_id, command_type=write_cmd, payload=arg, transport="sms")
            )
            await db.mark_command_sent(res.id)
            queued_ids.append(res.id)
        return {"ok": True, "transport": "sms", "queued_commands": sent_count, "command_ids": queued_ids}

    queued_ids = []
    for full_cmd in cmds:
        arg = full_cmd[len(write_prefix):] if full_cmd.lower().startswith(write_prefix.lower()) else full_cmd
        res = await db.create_command(
            CommandCreate(device_id=device_id, command_type=write_cmd, payload=arg)
        )
        queued_ids.append(res.id)

    return {"ok": True, "transport": "gprs", "queued_commands": len(queued_ids), "command_ids": queued_ids}


@router.post("/{device_id}/parameters/detect")
async def detect_device_parameter_model(
    device_id: int,
    request: Request,
    body: Optional[dict] = None,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Queue a version/model detection command (via GPRS or SMS)."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    provider = _require_parameter_provider(device, caller)
    if not device.is_active:
        raise HTTPException(status_code=400, detail="Cannot send command to a disabled device")

    detect_cmd = provider.DETECT_COMMAND_TYPE
    detect_payload = provider.DETECT_COMMAND_PAYLOAD
    body = body or {}
    transport = (body.get("transport") or "gprs").strip().lower()
    if transport == "sms":
        sms_auth = body.get("sms_auth") if isinstance(body.get("sms_auth"), dict) else {}
        sms_auth_vals = {
            "sms_login": sms_auth.get("sms_login", body.get("sms_login") or ""),
            "sms_password": sms_auth.get("sms_password", body.get("sms_password") or ""),
        }
        sent_count = await _send_parameter_sms_commands(
            device_id,
            provider,
            [detect_payload],
            sms_auth_vals,
            caller,
            request,
        )
        res = await db.create_command(
            CommandCreate(device_id=device_id, command_type=detect_cmd, payload=detect_payload, transport="sms")
        )
        await db.mark_command_sent(res.id)
        return {"ok": True, "transport": "sms", "queued_commands": sent_count, "command_id": res.id}

    res = await db.create_command(
        CommandCreate(device_id=device_id, command_type=detect_cmd, payload=detect_payload)
    )
    return {"ok": True, "transport": "gprs", "command_id": res.id}


@router.post("/{device_id}/parameters/reparse")
async def reparse_device_parameters(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Re-parse all previously received parameter responses from CommandQueue."""
    from datetime import datetime
    from models.models import Device, CommandQueue
    from sqlalchemy import select

    db = get_db()
    device = await db.get_device_by_id(device_id)
    provider = _require_parameter_provider(device, caller)

    read_cmd = provider.READ_COMMAND_TYPE.lower()
    write_cmd = provider.WRITE_COMMAND_TYPE.lower()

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
                if ctype in (read_cmd, write_cmd) or (
                    ctype == "custom" and payload_l.startswith((f"{read_cmd} ", f"{write_cmd} "))
                ):
                    parsed = provider.parse_response(
                        row.response,
                        sent_command_type=ctype,
                        sent_payload=row.payload,
                    )
                    if parsed:
                        ts = (row.acked_at or row.created_at or datetime.utcnow()).isoformat() + "Z"
                        for pid, val in parsed.items():
                            updated_params[str(pid)] = {"value": val, "updated_at": ts}
            elif row.direction == "received" and row.payload:
                parsed = provider.parse_response(row.payload)
                if parsed:
                    ts = (row.created_at or datetime.utcnow()).isoformat() + "Z"
                    for pid, val in parsed.items():
                        updated_params[str(pid)] = {"value": val, "updated_at": ts}

        dev = await session.get(Device, device_id)
        if not dev:
            raise HTTPException(status_code=404, detail="Device not found")
        cfg = dict(dev.config or {})
        existing = dict(cfg.get(provider.CONFIG_VALUES_KEY) or {})
        # Keep any clean single values not overwritten, but replace corrupted multi-pair values
        for pid, entry in existing.items():
            if pid not in updated_params:
                val_s = str(entry.get("value") or "")
                if "Param ID:" not in val_s and "ID:" not in val_s:
                    updated_params[pid] = entry
        cfg[provider.CONFIG_VALUES_KEY] = updated_params
        dev.config = cfg
        await session.flush()

    return {"ok": True, "parsed_count": len(updated_params)}


@router.post("/{device_id}/parameters/import-cfg")
async def import_device_cfg(
    device_id: int,
    file: UploadFile = File(...),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("manage_device_parameters")),
):
    """Parse an uploaded `.cfg` file and return schema-matched parameter values."""
    from protocols.parameters import ParameterRegistry

    db = get_db()
    device = await db.get_device_by_id(device_id)
    provider = _require_parameter_provider(device, caller)
    if not provider.SUPPORTS_CFG_IMPORT:
        raise HTTPException(status_code=400, detail="Config file import is not supported for this protocol")

    raw_bytes = await file.read()
    if len(raw_bytes) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Configuration file is too large (max 2 MB)")

    try:
        parsed_cfg = provider.parse_cfg_bytes(raw_bytes)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid .cfg file: {e}")

    cfg = device.config or {}
    target_model = cfg.get("model") or parsed_cfg.get("model")
    schema = ParameterRegistry.get_schema(device.protocol, target_model)
    scalar_ids = {
        str(item["id"])
        for item in schema
        if item.get("id") and item.get("type") != "list"
    }

    all_params = parsed_cfg["params"]
    matched_params = {pid: val for pid, val in all_params.items() if pid in scalar_ids} if scalar_ids else all_params

    return {
        "ok": True,
        "model": parsed_cfg.get("model"),
        "metadata": parsed_cfg.get("metadata", {}),
        "params": matched_params,
        "total_in_file": len(all_params),
        "matched_count": len(matched_params),
    }
