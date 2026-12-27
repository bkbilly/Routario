from datetime import datetime
from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from reports.base import Report, ReportDefinition
from reports.common import filtered_device_map, normalize_utc, table_payload


class SmsCommandsReport(Report):
    definition = ReportDefinition(
        key="sms_commands",
        label="SMS & Commands",
        description="Audit log of device commands (GPRS & SMS) and SIM SMS messages sent during the period.",
        permission_required="send_commands",
        controls=(
            {
                "key": "channel_filter",
                "label": "Transport",
                "type": "select",
                "default": "all",
                "options": [
                    {"value": "all", "label": "All (GPRS & SMS)"},
                    {"value": "sms", "label": "SMS Only"},
                    {"value": "gprs", "label": "GPRS Only"},
                ],
            },
        ),
    )

    async def run(
        self,
        session,
        current_user: Any,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        device_ids: Optional[list[int]] = None,
        user_ids: Optional[list[int]] = None,
        driver_ids: Optional[list[int]] = None,
        options: Optional[dict[str, Any]] = None,
        historical: bool = False,
    ) -> dict:
        from models import CommandQueue, SimCard, SimSmsLog

        start_date = normalize_utc(start_date)
        end_date = normalize_utc(end_date)
        channel_filter = ((options or {}).get("channel_filter") or "all").lower()
        if channel_filter not in {"all", "sms", "gprs"}:
            channel_filter = "all"

        device_map = await filtered_device_map(session, current_user, device_ids)
        if not device_map:
            return table_payload(self.definition.key, [], [], [], start_date, end_date)

        rows: list[dict] = []

        # 1. CommandQueue entries (GPRS & SMS device commands)
        cmd_stmt = (
            select(CommandQueue)
            .where(
                CommandQueue.device_id.in_(device_map.keys()),
                CommandQueue.created_at >= start_date,
                CommandQueue.created_at <= end_date,
            )
            .order_by(CommandQueue.created_at.desc())
            .limit(2000)
        )
        cmd_res = await session.execute(cmd_stmt)
        for cmd in cmd_res.scalars().all():
            transport = (getattr(cmd, "transport", None) or "gprs").upper()
            if channel_filter == "sms" and transport != "SMS":
                continue
            if channel_filter == "gprs" and transport != "GPRS":
                continue
            dev = device_map.get(cmd.device_id)
            rows.append({
                "timestamp": cmd.created_at.isoformat(),
                "source": "Command Queue",
                "vehicle": dev.name if dev else f"Vehicle {cmd.device_id}",
                "license_plate": dev.license_plate if dev else None,
                "transport": transport,
                "direction": (cmd.direction or "sent").title(),
                "command_type": cmd.command_type,
                "payload": cmd.payload,
                "status": (cmd.status or "").title(),
                "response": cmd.response,
            })

        # 2. Direct SIM SMS logs (SimSmsLog)
        if channel_filter in ("all", "sms"):
            sms_stmt = (
                select(SimSmsLog, SimCard)
                .join(SimCard, SimSmsLog.sim_card_id == SimCard.id)
                .where(
                    SimSmsLog.sent_at >= start_date,
                    SimSmsLog.sent_at <= end_date,
                )
                .options(selectinload(SimSmsLog.sender))
                .order_by(SimSmsLog.sent_at.desc())
                .limit(2000)
            )
            if device_ids:
                sms_stmt = sms_stmt.where(SimCard.device_id.in_(device_map.keys()))
            elif not current_user.is_admin and current_user.company_id:
                sms_stmt = sms_stmt.where(SimSmsLog.company_id == current_user.company_id)

            sms_res = await session.execute(sms_stmt)
            for sms_log, sim in sms_res.all():
                if sim.device_id and sim.device_id not in device_map and not current_user.is_admin:
                    continue
                dev = device_map.get(sim.device_id) if sim.device_id else None
                sender_name = sms_log.sender.username if sms_log.sender else None
                rows.append({
                    "timestamp": sms_log.sent_at.isoformat(),
                    "source": f"SIM SMS ({sender_name})" if sender_name else "SIM SMS",
                    "vehicle": dev.name if dev else sms_log.phone_number,
                    "license_plate": dev.license_plate if dev else None,
                    "transport": "SMS",
                    "direction": "Sent",
                    "command_type": "sms",
                    "payload": sms_log.message,
                    "status": (sms_log.status or "sent").title(),
                    "response": sms_log.provider_response,
                })

        rows.sort(key=lambda r: r["timestamp"], reverse=True)

        sms_count = sum(1 for r in rows if r["transport"] == "SMS")
        gprs_count = sum(1 for r in rows if r["transport"] == "GPRS")
        acked_count = sum(1 for r in rows if r["status"].lower() == "acked")

        summary = [
            {"label": "Total Entries", "value": len(rows)},
            {"label": "SMS", "value": sms_count},
            {"label": "GPRS", "value": gprs_count},
            {"label": "Acked", "value": acked_count, "tone": "success"},
        ]

        columns = [
            {"key": "timestamp", "label": "Date / Time", "type": "datetime"},
            {"key": "vehicle", "label": "Vehicle / Number", "type": "text", "detail_key": "license_plate"},
            {"key": "source", "label": "Source", "type": "text"},
            {"key": "transport", "label": "Transport", "type": "text"},
            {"key": "command_type", "label": "Type", "type": "text"},
            {"key": "payload", "label": "Command / Message", "type": "text", "max_width": 260},
            {"key": "status", "label": "Status", "type": "text"},
            {"key": "response", "label": "Response", "type": "text", "max_width": 220},
        ]

        return table_payload(
            self.definition.key,
            rows,
            columns,
            summary,
            start_date,
            end_date,
            default_sort={"key": "timestamp", "dir": -1},
            csv_filename=f"sms_commands_{start_date.date()}_{end_date.date()}.csv",
        )


report = SmsCommandsReport()
