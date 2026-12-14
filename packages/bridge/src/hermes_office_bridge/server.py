"""Serveur WebSocket du Bridge : un seul canal JSON entre le bureau 3D et Hermes.

Messages (voir packages/protocol) :
  client → bridge : {"t": "cmd", "id": n, "op": "...", ...}
  bridge → client : {"t": "res", "id": n, "ok": true, "data": {...}} | {"t": "evt", "type": "...", ...}
"""

from __future__ import annotations

import asyncio
import logging
import re
import secrets
import time
from contextlib import asynccontextmanager, suppress
from typing import Any

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse

from . import PROTOCOL_VERSION, __version__
from .auth import COOKIE, SESSION_TTL, AuthManager
from .config import load_connection
from .hermes import HermesClient, HermesError
from .plugin_install import hook_token, install_plugin
from .profiles import ProfileError, agent_detail, cleanup_leftovers, create_agent, delete_agent, list_agents, update_agent
from .simulator import Simulator
from .templates import get_template, public_templates

log = logging.getLogger("hermes_office_bridge")

# Seules les pages servies en local peuvent piloter le Bridge (empêche un site tiers d'y accéder).
_LOCAL_ORIGIN = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$")


class Bridge:
    def __init__(self, *, simulate_only: bool, demo_agents: bool, hermes_url: str | None,
                 extra_origins: list[str]) -> None:
        self.conn = load_connection(hermes_url)
        self.simulate_only = simulate_only
        self.demo_agents = demo_agents or simulate_only
        self.extra_origins = set(extra_origins)
        self.hermes = None if simulate_only else HermesClient(self.conn.base_url, self.conn.api_key)
        self.sim = Simulator(self._emit_run_event)
        self.clients: set[WebSocket] = set()
        self.hermes_info: dict[str, Any] | None = None
        self.hermes_up = False
        self._tasks: list[asyncio.Task[Any]] = []
        self._runs: dict[str, asyncio.Task[None]] = {}
        # Sessions lancées depuis le bureau : le plugin les voit aussi, on écarte ses doublons.
        self._own_sessions: dict[str, float] = {}
        self.hook_token = hook_token(self.conn.home)
        self.auth = AuthManager(self.conn.home)

    # ---------- cycle de vie ----------
    async def start(self) -> None:
        self._tasks.append(asyncio.create_task(self.sim.ambient_loop(lambda: self.demo_agents)))
        if self.hermes:
            self._tasks.append(asyncio.create_task(self._watch_hermes()))

    async def stop(self) -> None:
        for t in [*self._tasks, *self._runs.values()]:
            t.cancel()
        if self.hermes:
            await self.hermes.aclose()

    def origin_allowed(self, origin: str | None) -> bool:
        return origin is None or bool(_LOCAL_ORIGIN.match(origin)) or origin in self.extra_origins

    # ---------- état ----------
    def agents(self) -> list[dict[str, Any]]:
        agents: list[dict[str, Any]] = []
        if self.hermes and self.hermes_up:
            agents += list_agents(self.conn.home)
        if self.demo_agents:
            # Un figurant de démo s'efface dès qu'un vrai agent occupe le même rôle (demo-nova ↔ nova).
            real_roles = {a.get("template") or a["id"] for a in agents}
            agents += [d for d in self.sim.agents() if d["id"].removeprefix("demo-") not in real_roles]
        return agents

    def hello(self) -> dict[str, Any]:
        return {
            "t": "hello",
            "protocol": PROTOCOL_VERSION,
            "bridge": __version__,
            "mode": "live" if (self.hermes and self.hermes_up) else "demo",
            "hermes": self.hermes_info if self.hermes_up else None,
            "hermesConfigured": bool(self.conn.api_key) and self.conn.enabled,
            "demo": self.demo_agents,
            "agents": self.agents(),
        }

    async def _watch_hermes(self) -> None:
        assert self.hermes
        while True:
            up, info = False, None
            try:
                health = await self.hermes.health()
                caps = await self.hermes.capabilities()
                feats = caps.get("features", {})
                info = {
                    "version": health.get("version"),
                    "features": {k: v for k, v in feats.items() if isinstance(v, bool)},
                }
                up = True
            except HermesError as exc:
                log.debug("Hermes indisponible : %s", exc)
            with suppress(Exception):
                if cleanup_leftovers(self.conn.home):
                    log.info("Dossier d'agent supprimé nettoyé.")
            if up != self.hermes_up:
                self.hermes_up, self.hermes_info = up, info
                log.info("Hermes %s", "connecté" if up else "déconnecté")
                await self.broadcast(self.hello())
            await asyncio.sleep(10)

    # ---------- diffusion ----------
    async def broadcast(self, msg: dict[str, Any]) -> None:
        dead = []
        for ws in self.clients:
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)

    async def _emit_run_event(self, agent: str, session_id: str, event: dict[str, Any]) -> None:
        await self.broadcast({"t": "evt", "type": "run.event", "agent": agent, "session_id": session_id, "event": event})

    # ---------- commandes ----------
    def _is_demo(self, agent: str) -> bool:
        return agent.startswith("demo-")

    async def handle(self, msg: dict[str, Any]) -> dict[str, Any]:
        op, agent = msg.get("op"), str(msg.get("agent") or "default")
        demo = self._is_demo(agent)
        if not demo and not (self.hermes and self.hermes_up):
            if op not in {"agents.list", "ping", "agents.templates", "demo.set"}:
                raise HermesError("Hermes n'est pas connecté (lancez « hermes gateway run »).")
        match op:
            case "ping":
                return {"pong": True}
            case "agents.list":
                return {"agents": self.agents()}
            case "agents.templates":
                existing = {a["id"] for a in self.agents()}
                return {"templates": [t | {"taken": t["id"] in existing} for t in public_templates()]}
            case "agents.create":
                tpl = get_template(str(msg.get("template") or ""))
                if not tpl:
                    raise HermesError("Modèle de rôle inconnu.")
                agent_info = await create_agent(
                    self.conn.home, profile_id=str(msg.get("profile_id") or tpl["id"]),
                    name=str(msg.get("name") or tpl["name"]), role=tpl["role"], description=tpl["description"],
                    soul=tpl["soul"], color=tpl["color"], template=tpl["id"])
                try:
                    await install_plugin(self.conn.home, agent_info["id"])
                except (ProfileError, OSError) as exc:
                    log.warning("Plugin non installé pour %s : %s", agent_info["id"], exc)
                await self.broadcast(self.hello())
                return {"agent": agent_info}
            case "agents.get":
                if demo:
                    raise HermesError("Les agents de démo n'ont pas de fiche modifiable.")
                return {"agent": agent_detail(self.conn.home, agent)}
            case "agents.update":
                if demo:
                    raise HermesError("Les agents de démo ne sont pas modifiables.")
                detail = await update_agent(self.conn.home, agent, name=msg.get("name"), role=msg.get("role"),
                                            soul=msg.get("soul"), model=msg.get("model"))
                await self.broadcast(self.hello())
                return {"agent": detail}
            case "agents.delete":
                if str(msg.get("confirm") or "") != agent:
                    raise HermesError("Confirmation manquante : retape l'identifiant de l'agent.")
                result = await delete_agent(self.conn.home, agent)
                await self.broadcast(self.hello())
                return result
            case "demo.set":
                self.demo_agents = bool(msg.get("enabled"))
                await self.broadcast(self.hello())
                return {"demo": self.demo_agents}
            case "chat.new":
                sid = self.sim.new_session(agent) if demo else await self.hermes.create_session(agent)
                return {"session_id": sid}
            case "sessions.list":
                return {"sessions": [] if demo else await self.hermes.list_sessions(agent)}
            case "chat.history":
                sid = str(msg["session_id"])
                return {"messages": self.sim.history(sid) if demo else await self.hermes.session_messages(agent, sid)}
            case "chat.send":
                text = str(msg.get("text") or "").strip()
                if not text:
                    raise HermesError("Message vide.")
                sid = msg.get("session_id")
                if demo:
                    return self.sim.start_run(agent, text, sid)
                if not sid:
                    sid = await self.hermes.create_session(agent)
                self._own_sessions[sid] = float("inf")
                started = await self.hermes.start_run(agent, text, sid, msg.get("model"), msg.get("provider"))
                run_id = started.get("run_id") or started.get("id")
                self._runs[run_id] = asyncio.create_task(self._pump(agent, sid, run_id))
                return {"run_id": run_id, "session_id": sid}
            case "run.stop":
                run_id = str(msg["run_id"])
                return {"stopped": self.sim.stop_run(run_id)} if demo else await self.hermes.stop_run(agent, run_id)
            case "run.steer":
                return await self.hermes.steer_run(agent, str(msg["run_id"]), str(msg.get("text") or ""))
            case "run.approve":
                return await self.hermes.approve(agent, str(msg["run_id"]), str(msg.get("choice") or "deny"),
                                                 msg.get("request_id"))
            case _:
                raise HermesError(f"Commande inconnue : {op}")

    async def _pump(self, agent: str, sid: str, run_id: str) -> None:
        """Relaye le flux SSE d'un run Hermes vers tous les clients."""
        assert self.hermes
        try:
            await self._emit_run_event(agent, sid, {"event": "run.started", "run_id": run_id})
            async for event in self.hermes.run_events(agent, run_id):
                await self._emit_run_event(agent, sid, event)
        except HermesError as exc:
            await self._emit_run_event(agent, sid, {"event": "run.failed", "run_id": run_id, "error": str(exc)})
        finally:
            self._runs.pop(run_id, None)
            self._own_sessions[sid] = time.monotonic() + 15  # derniers hooks du tour

    async def on_hook(self, payload: dict[str, Any]) -> bool:
        """Événement envoyé par le plugin Hermes (activité hors du bureau)."""
        agent, sid, event = str(payload.get("profile") or "default"), str(payload.get("session_id") or ""), payload.get("event")
        if not isinstance(event, dict) or not event.get("event") or not sid:
            return False
        if self._own_sessions.get(sid, 0) > time.monotonic():
            return False
        # Sans session_id : l'activité s'affiche dans le bureau sans toucher aux fils de discussion.
        await self._emit_run_event(agent, "", event)
        return True


def create_app(**options: Any) -> FastAPI:
    bridge = Bridge(**options)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        await bridge.start()
        yield
        await bridge.stop()

    app = FastAPI(title="Hermes Office Bridge", version=__version__, lifespan=lifespan)

    @app.get("/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "bridge": __version__, "hermes": bridge.hermes_up, "mode": bridge.hello()["mode"]}

    @app.post("/hook")
    async def hook(request: Request) -> JSONResponse:
        given = request.headers.get("x-office-token", "")
        if request.headers.get("origin") or not secrets.compare_digest(given.encode(), bridge.hook_token.encode()):
            return JSONResponse({"ok": False}, status_code=403)
        try:
            body = await request.body()
            if len(body) > 16_000:
                return JSONResponse({"ok": False}, status_code=413)
            payload = await request.json()
        except ValueError:
            return JSONResponse({"ok": False}, status_code=400)
        return JSONResponse({"ok": True, "shown": isinstance(payload, dict) and await bridge.on_hook(payload)})

    @app.get("/auth/status")
    async def auth_status(request: Request) -> dict[str, bool]:
        return {"configured": bridge.auth.configured,
                "authenticated": bridge.auth.valid(request.cookies.get(COOKIE))}

    @app.post("/auth/login")
    async def auth_login(request: Request) -> JSONResponse:
        if not request.headers.get("content-type", "").startswith("application/json"):
            return JSONResponse({"ok": False, "error": "Requête invalide."}, status_code=415)
        try:
            body = await request.json()
        except ValueError:
            return JSONResponse({"ok": False, "error": "Requête invalide."}, status_code=400)
        if not bridge.auth.configured:
            return JSONResponse({"ok": False, "error": "Aucun compte n’est configuré : lance « pnpm set-password »."},
                                status_code=503)
        ip = request.client.host if request.client else "?"
        token, reason = bridge.auth.login(ip, str(body.get("user", "")), str(body.get("password", "")))
        if token is None:
            if reason == "locked":
                return JSONResponse({"ok": False, "error": "Trop de tentatives. Réessaie dans 5 minutes."}, status_code=429)
            return JSONResponse({"ok": False, "error": "Identifiant ou mot de passe incorrect."}, status_code=401)
        response = JSONResponse({"ok": True})
        response.set_cookie(COOKIE, token, httponly=True, samesite="strict", max_age=SESSION_TTL, path="/")
        return response

    @app.post("/auth/logout")
    async def auth_logout(request: Request) -> JSONResponse:
        bridge.auth.logout(request.cookies.get(COOKIE))
        response = JSONResponse({"ok": True})
        response.delete_cookie(COOKIE, path="/")
        return response

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket) -> None:
        if not bridge.origin_allowed(ws.headers.get("origin")):
            await ws.close(code=4403)
            return
        if not bridge.auth.valid(ws.cookies.get(COOKIE)):
            await ws.close(code=4401)
            return
        await ws.accept()
        bridge.clients.add(ws)
        await ws.send_json(bridge.hello())
        try:
            while True:
                msg = await ws.receive_json()
                if msg.get("t") != "cmd":
                    continue
                reply: dict[str, Any] = {"t": "res", "id": msg.get("id")}
                try:
                    reply.update(ok=True, data=await bridge.handle(msg))
                except (HermesError, ProfileError, KeyError, ValueError) as exc:
                    reply.update(ok=False, error=str(exc))
                with suppress(Exception):
                    await ws.send_json(reply)
        except WebSocketDisconnect:
            pass
        finally:
            bridge.clients.discard(ws)

    return app
