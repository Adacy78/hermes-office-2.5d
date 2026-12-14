"""Simulateur d'agents de démonstration.

Il produit exactement les mêmes événements que l'API Hermes (`tool.started`, `message.delta`,
`subagent.start`, `run.completed`…) sans appeler de LLM : 0 token. Il sert au mode démo,
au développement de l'interface et à peupler le bureau tant que l'utilisateur n'a qu'un profil.
"""

from __future__ import annotations

import asyncio
import random
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

DEMO_AGENTS: list[dict[str, Any]] = [
    {"id": "demo-nova", "name": "Nova", "role": "Développeuse", "color": "#4f8cff"},
    {"id": "demo-iris", "name": "Iris", "role": "Marketing & Ads", "color": "#ff6fae"},
    {"id": "demo-leo", "name": "Léo", "role": "Commercial / CRM", "color": "#ffb347"},
    {"id": "demo-sage", "name": "Sage", "role": "Recherche & veille", "color": "#55d6a5"},
    {"id": "demo-echo", "name": "Echo", "role": "Standardiste", "color": "#b48cff"},
]
for _a in DEMO_AGENTS:
    _a.update({"kind": "demo", "model": "simulation", "provider": "démo", "soul": ""})

# Chaque scénario : outils utilisés, sous-agents éventuels, puis la réponse (streamée).
_SCENARIOS: dict[str, list[dict[str, Any]]] = {
    "demo-nova": [{
        "tools": [("search_files", "src/**/*.ts"), ("terminal", "pnpm test"), ("read_file", "src/app.ts")],
        "reply": "J'ai regardé le code et lancé les tests : tout passe, aucune régression. "
                 "Je te propose d'ajouter un test sur le cas limite que tu mentionnes, puis j'ouvre une branche.",
    }],
    "demo-iris": [{
        "tools": [("web_search", "tendances publicités Meta décembre"), ("image_generate", "visuel de campagne hiver")],
        "reply": "Les campagnes de la semaine tiennent un coût par clic stable. J'ai préparé un nouveau visuel "
                 "pour le test A/B : il est sur ton bureau, je peux le programmer dès demain matin.",
    }],
    "demo-leo": [{
        "tools": [("session_search", "relances clients"), ("send_message", "relance devis")],
        "reply": "Trois prospects attendent une relance. J'ai rédigé les messages, ils n'attendent que ton feu vert "
                 "avant envoi.",
    }],
    "demo-sage": [{
        "tools": [("web_search", "état de l'art agents IA 2026")],
        "subagents": ["Synthétiser les publications récentes", "Comparer les offres concurrentes"],
        "reply": "J'ai confié la collecte à deux secrétaires. D'après leurs comptes rendus, trois tendances se dégagent : "
                 "les agents vocaux, la mémoire longue et les interfaces spatiales. Le rapport complet est dans tes fichiers.",
    }],
    "demo-echo": [{
        "tools": [("send_message", "accusé de réception")],
        "reply": "Deux messages sont arrivés cette nuit sur Telegram. Je les ai transmis à Léo et à Iris, "
                 "rien d'urgent pour toi.",
    }],
}

Emit = Callable[[str, str, dict[str, Any]], Awaitable[None]]


def _event(run_id: str, name: str, **fields: Any) -> dict[str, Any]:
    return {"event": name, "run_id": run_id, "timestamp": time.time(), **fields}


class Simulator:
    def __init__(self, emit: Emit) -> None:
        self._emit = emit  # (agent_id, session_id, hermes_event)
        self._tasks: dict[str, asyncio.Task[None]] = {}
        self._sessions: dict[str, list[dict[str, Any]]] = {}

    @staticmethod
    def agents() -> list[dict[str, Any]]:
        return [dict(a) for a in DEMO_AGENTS]

    def new_session(self, agent_id: str) -> str:
        sid = f"demo_{agent_id}_{uuid.uuid4().hex[:6]}"
        self._sessions[sid] = []
        return sid

    def history(self, session_id: str) -> list[dict[str, Any]]:
        return list(self._sessions.get(session_id, []))

    def start_run(self, agent_id: str, text: str, session_id: str | None) -> dict[str, str]:
        sid = session_id or self.new_session(agent_id)
        self._sessions.setdefault(sid, []).append({"role": "user", "content": text})
        run_id = f"run_demo_{uuid.uuid4().hex[:10]}"
        self._tasks[run_id] = asyncio.create_task(self._play(agent_id, sid, run_id, text, reply=True))
        return {"run_id": run_id, "session_id": sid}

    def stop_run(self, run_id: str) -> bool:
        task = self._tasks.pop(run_id, None)
        if task:
            task.cancel()
        return task is not None

    async def ambient_loop(self, enabled: Callable[[], bool] = lambda: True) -> None:
        """Vie de bureau : de temps en temps, un agent de démo travaille seul (sans réponse)."""
        while True:
            await asyncio.sleep(random.uniform(25, 55))
            if not enabled():
                continue
            agent = random.choice(DEMO_AGENTS)["id"]
            run_id = f"run_amb_{uuid.uuid4().hex[:8]}"
            self._tasks[run_id] = asyncio.create_task(self._play(agent, "", run_id, "", reply=False))

    async def _play(self, agent_id: str, sid: str, run_id: str, text: str, *, reply: bool) -> None:
        sc = random.choice(_SCENARIOS.get(agent_id) or _SCENARIOS["demo-nova"])
        emit = lambda ev: self._emit(agent_id, sid, ev)  # noqa: E731
        try:
            await emit(_event(run_id, "run.started"))
            await asyncio.sleep(random.uniform(0.6, 1.2))
            for tool, preview in sc["tools"]:
                await emit(_event(run_id, "tool.started", tool=tool, preview=preview))
                dur = random.uniform(1.2, 3.2)
                await asyncio.sleep(dur)
                await emit(_event(run_id, "tool.completed", tool=tool, duration=round(dur, 2), error=False))
            subs = sc.get("subagents") or []
            if subs and reply:
                ids = [f"sa-0-{uuid.uuid4().hex[:8]}" for _ in subs]
                for i, (goal, sub_id) in enumerate(zip(subs, ids)):
                    await emit(_event(run_id, "subagent.start", goal=goal, subagent_id=sub_id,
                                      task_index=i, task_count=len(subs), depth=1))
                await asyncio.sleep(random.uniform(5, 8))
                for goal, sub_id in zip(subs, ids):
                    await emit(_event(run_id, "subagent.complete", subagent_id=sub_id, goal=goal, status="completed",
                                      summary=f"Compte rendu : {goal.lower()} — 5 sources retenues.",
                                      duration_seconds=round(random.uniform(4, 7), 1), cost_usd=0.0))
                    await asyncio.sleep(1.0)
            if not reply:
                await emit(_event(run_id, "run.completed", output="", usage={}))
                return
            answer = sc["reply"]
            for word in answer.split(" "):
                await emit(_event(run_id, "message.delta", delta=word + " "))
                await asyncio.sleep(random.uniform(0.03, 0.09))
            self._sessions.setdefault(sid, []).append({"role": "assistant", "content": answer})
            await emit(_event(run_id, "run.completed", output=answer,
                              usage={"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}))
        except asyncio.CancelledError:
            await emit(_event(run_id, "run.cancelled"))
        finally:
            self._tasks.pop(run_id, None)
