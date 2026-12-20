from __future__ import annotations

import asyncio
import logging
import traceback
from collections import Counter, deque
from datetime import datetime, timezone
from typing import Any


MAX_LOG_RECORDS = 5000


class RuntimeLogBuffer:
    def __init__(self, max_records: int = MAX_LOG_RECORDS):
        self.max_records = max_records
        self._records: deque[dict[str, Any]] = deque(maxlen=max_records)
        self._counts: Counter[str] = Counter()
        self._next_id = 1
        self._subscribers: set[asyncio.Queue] = set()
        self._lock = asyncio.Lock()

    async def append(self, record: dict[str, Any]) -> dict[str, Any]:
        async with self._lock:
            record = {**record, "id": self._next_id}
            self._next_id += 1
            if len(self._records) == self.max_records:
                old_record = self._records[0]
                old_level = str(old_record.get("level", "")).lower()
                if old_level in self._counts and self._counts[old_level] > 0:
                    self._counts[old_level] -= 1
            self._records.append(record)
            self._counts[record["level"].lower()] += 1
            payload = {"type": "runtime_log", "record": record, "counts": self.counts_unlocked()}
            subscribers = list(self._subscribers)

        for queue in subscribers:
            try:
                queue.put_nowait(payload)
            except asyncio.QueueFull:
                pass
        return record

    async def clear(self) -> dict[str, Any]:
        async with self._lock:
            self._records.clear()
            self._counts.clear()
            payload = {
                "type": "runtime_log_snapshot",
                "records": [],
                "counts": self.counts_unlocked(),
                "max_records": self.max_records,
            }
            subscribers = list(self._subscribers)

        for queue in subscribers:
            try:
                queue.put_nowait(payload)
            except asyncio.QueueFull:
                pass
        return payload

    async def snapshot(self, limit: int = MAX_LOG_RECORDS) -> dict[str, Any]:
        async with self._lock:
            records = list(self._records)[-limit:]
            return {
                "records": records,
                "counts": self.counts_unlocked(),
                "max_records": self.max_records,
            }

    async def subscribe(self) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=1000)
        async with self._lock:
            self._subscribers.add(queue)
        return queue

    async def unsubscribe(self, queue: asyncio.Queue) -> None:
        async with self._lock:
            self._subscribers.discard(queue)

    def counts_unlocked(self) -> dict[str, int]:
        return {
            "debug": int(self._counts.get("debug", 0)),
            "info": int(self._counts.get("info", 0)),
            "warning": int(self._counts.get("warning", 0)),
            "error": int(self._counts.get("error", 0)),
            "critical": int(self._counts.get("critical", 0)),
            "total": int(len(self._records)),
        }


runtime_log_buffer = RuntimeLogBuffer()


class RuntimeLogHandler(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        try:
            payload = {
                "timestamp": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
                "level": record.levelname.lower(),
                "logger": record.name,
                "module": record.module,
                "function": record.funcName,
                "line": record.lineno,
                "message": record.getMessage(),
                "exception": self._format_exception(record),
            }
            try:
                loop = asyncio.get_running_loop()
            except RuntimeError:
                return
            loop.create_task(runtime_log_buffer.append(payload))
        except Exception:
            self.handleError(record)

    def _format_exception(self, record: logging.LogRecord) -> str | None:
        if not record.exc_info:
            return None
        text = "".join(traceback.format_exception(*record.exc_info))
        return text[-8000:]


class WebSocketLogFilter(logging.Filter):
    """Filter out routine WebSocket connection handshake and open/close info messages."""

    def filter(self, record: logging.LogRecord) -> bool:
        if record.levelno <= logging.INFO:
            msg = record.getMessage()
            if "connection open" in msg or "connection closed" in msg:
                return False
            if "WebSocket" in msg and ("[accepted]" in msg or "[rejected]" in msg):
                return False
            if record.name.startswith("websockets"):
                return False
        return True


def install_runtime_log_handler() -> RuntimeLogHandler:
    root = logging.getLogger()
    if root.level > logging.INFO:
        root.setLevel(logging.INFO)

    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)

    ws_filter = WebSocketLogFilter()
    for logger_name in (
        "",  # root
        "uvicorn",
        "uvicorn.error",
        "uvicorn.access",
        "websockets",
        "websockets.server",
        "websockets.protocol",
        "websockets.client",
    ):
        l = logging.getLogger(logger_name)
        if logger_name.startswith("websockets"):
            l.setLevel(logging.WARNING)
        if not any(isinstance(f, WebSocketLogFilter) for f in l.filters):
            l.addFilter(ws_filter)

    # Ensure uvicorn error and server logs propagate to the root logger
    logging.getLogger("uvicorn").propagate = True
    logging.getLogger("uvicorn.error").propagate = True

    for handler in root.handlers:
        if isinstance(handler, RuntimeLogHandler):
            return handler
    handler = RuntimeLogHandler()
    handler.setLevel(logging.INFO)
    root.addHandler(handler)
    return handler


_raw_logs_enabled = False
_raw_logger = logging.getLogger("core.gateway")
_MAX_RAW_LOG_BYTES = 1024


def is_debug_mode() -> bool:
    root = logging.getLogger()
    return root.level <= logging.DEBUG


def set_debug_mode(enabled: bool) -> bool:
    root = logging.getLogger()
    level = logging.DEBUG if enabled else logging.INFO
    root.setLevel(level)
    for handler in root.handlers:
        if isinstance(handler, RuntimeLogHandler):
            handler.setLevel(level)
    return is_debug_mode()


def is_raw_logs_enabled() -> bool:
    return _raw_logs_enabled


def set_raw_logs_enabled(enabled: bool) -> bool:
    global _raw_logs_enabled
    _raw_logs_enabled = bool(enabled)
    return _raw_logs_enabled


def log_raw_packet(
    protocol: str,
    transport: str,
    ip: str,
    port: int,
    data: bytes,
    imei: str | None = None,
) -> None:
    """Log an incoming raw tracker packet at INFO level when raw logging is enabled."""
    if not _raw_logs_enabled or not data:
        return
    total_len = len(data)
    sample = data[:_MAX_RAW_LOG_BYTES]
    hex_str = sample.hex(" ")
    ascii_str = "".join(chr(b) if 32 <= b < 127 else "." for b in sample)
    trunc_note = f" (truncated from {total_len}B)" if total_len > _MAX_RAW_LOG_BYTES else ""
    imei_part = f" imei={imei}" if imei else ""
    _raw_logger.info(
        "RAW [%s %s %s:%s]%s (%dB%s) hex=%s | ascii=%s",
        protocol.upper(),
        transport.upper(),
        ip,
        port,
        imei_part,
        total_len,
        trunc_note,
        hex_str,
        ascii_str,
    )
