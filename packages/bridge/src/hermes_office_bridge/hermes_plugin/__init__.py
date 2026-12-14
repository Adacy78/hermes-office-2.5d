"""Plugin Hermes « hermes-office » : signale l'activité des agents au Bridge local.

Observation seule : aucun hook ne modifie ni ne bloque quoi que ce soit. L'envoi se fait dans un
fil séparé vers 127.0.0.1 ; si le bureau n'est pas lancé, les événements sont simplement perdus.
Bibliothèque standard uniquement (le plugin tourne dans le processus d'Hermes).
"""

from __future__ import annotations

import atexit
import json
import os
import queue
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any

_URL = os.environ.get("HERMES_OFFICE_URL", "http://127.0.0.1:8650").rstrip("/") + "/hook"
_queue: "queue.Queue[tuple[str, bytes]]" = queue.Queue(maxsize=500)
_worker: threading.Thread | None = None
_lock = threading.Lock()
_active: dict[str, str] = {}  # session_id -> plateforme
_replies: dict[str, str] = {}
_children: dict[str, str] = {}  # session d'un sous-agent -> session parente
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # jamais via un proxy


def _home() -> Path:
    try:
        from hermes_constants import get_hermes_home
        return Path(get_hermes_home())
    except Exception:
        return Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")


def _clip(value: Any, limit: int) -> str:
    """Texte court, secrets masqués : rien d'autre ne sort du processus."""
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    try:
        from agent.redact import redact_sensitive_text
        text = redact_sensitive_text(text, force=True)
    except Exception:
        return ""  # sans masquage disponible, on n'envoie aucun contenu
    text = " ".join(text.split())
    return text[: limit - 1] + "…" if len(text) > limit else text


def _send_loop() -> None:
    while True:
        token, body = _queue.get()
        try:
            req = urllib.request.Request(
                _URL, data=body, headers={"Content-Type": "application/json", "X-Office-Token": token})
            _opener.open(req, timeout=1).close()
        except Exception:
            pass
        finally:
            _queue.task_done()


def _flush() -> None:
    """À la sortie d'un processus court (hermes -z), laisse au plus 1,5 s pour vider la file."""
    end = time.monotonic() + 1.5
    while _queue.unfinished_tasks and time.monotonic() < end:
        time.sleep(0.05)


def _emit(session_id: str, event: str, **fields: Any) -> None:
    global _worker
    try:
        home = _home()
        is_profile = home.parent.name == "profiles"
        root = home.parent.parent if is_profile else home
        token = (root / "office" / "hook_token").read_text(encoding="utf-8").strip()
        body = json.dumps({
            "profile": home.name if is_profile else "default",
            "session_id": session_id,
            "event": {"event": event, "run_id": f"ext_{session_id}", "timestamp": time.time(),
                      "source": _active.get(session_id) or "cli", **fields},
        }, ensure_ascii=False).encode("utf-8")
        with _lock:
            if _worker is None or not _worker.is_alive():
                _worker = threading.Thread(target=_send_loop, name="hermes-office", daemon=True)
                _worker.start()
        _queue.put_nowait((token, body))
    except Exception:
        pass


def _pre_llm_call(session_id: str = "", user_message: Any = "", platform: str = "", **_: Any) -> None:
    if not session_id or session_id in _children:
        return
    _active[session_id] = platform or "cli"
    _emit(session_id, "run.started", preview=_clip(user_message, 140))


def _post_llm_call(session_id: str = "", assistant_response: Any = "", **_: Any) -> None:
    if session_id in _active:
        _replies[session_id] = _clip(assistant_response or "", 300)


def _on_session_end(session_id: str = "", completed: bool = True, failed: bool = False,
                    interrupted: bool = False, **_: Any) -> None:
    if session_id not in _active:
        return
    reply = _replies.pop(session_id, "")
    if failed:
        _emit(session_id, "run.failed", error="La tâche a échoué.")
    elif interrupted:
        _emit(session_id, "run.cancelled")
    else:
        _emit(session_id, "run.completed", output=reply)
    _active.pop(session_id, None)


def _pre_tool_call(tool_name: str = "", args: Any = None, session_id: str = "", **_: Any) -> None:
    if session_id in _active:
        first = next(iter(args.values()), "") if isinstance(args, dict) and args else ""
        _emit(session_id, "tool.started", tool=tool_name, preview=_clip(first, 80))


def _post_tool_call(tool_name: str = "", session_id: str = "", duration_ms: float = 0,
                    error_type: Any = None, **_: Any) -> None:
    if session_id in _active:
        _emit(session_id, "tool.completed", tool=tool_name, duration=round((duration_ms or 0) / 1000, 2),
              error=bool(error_type))


def _subagent_start(parent_session_id: str = "", child_session_id: str = "", child_subagent_id: str = "",
                    child_goal: str = "", **_: Any) -> None:
    if child_session_id:
        _children[child_session_id] = parent_session_id
    if parent_session_id in _active:
        _emit(parent_session_id, "subagent.start", subagent_id=child_session_id or child_subagent_id,
              goal=_clip(child_goal or "", 140))


def _subagent_stop(parent_session_id: str = "", child_session_id: str = "", child_summary: Any = "",
                   child_status: str = "completed", duration_ms: int = 0, **_: Any) -> None:
    _children.pop(child_session_id or "", None)
    if parent_session_id in _active:
        _emit(parent_session_id, "subagent.complete", subagent_id=child_session_id, status=child_status,
              summary=_clip(child_summary or "", 200), duration_seconds=round((duration_ms or 0) / 1000, 1))


def register(ctx: Any) -> None:
    for name, fn in (
        ("pre_llm_call", _pre_llm_call), ("post_llm_call", _post_llm_call),
        ("pre_tool_call", _pre_tool_call), ("post_tool_call", _post_tool_call),
        ("subagent_start", _subagent_start), ("subagent_stop", _subagent_stop),
        ("on_session_end", _on_session_end),
    ):
        ctx.register_hook(name, fn)
    atexit.register(_flush)
