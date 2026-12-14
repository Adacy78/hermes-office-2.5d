"""Client asynchrone de l'API server officielle de Hermes Agent (runs, sessions, événements SSE)."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx


class HermesError(RuntimeError):
    pass


class HermesClient:
    def __init__(self, base_url: str, api_key: str | None) -> None:
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        self._http = httpx.AsyncClient(base_url=base_url, headers=headers, timeout=httpx.Timeout(30.0, read=None))

    async def aclose(self) -> None:
        await self._http.aclose()

    @staticmethod
    def _prefix(profile: str) -> str:
        # Le profil « default » est servi à la racine ; les autres via /p/<profil>/ (gateway multiplexé).
        return "" if profile in ("", "default") else f"/p/{profile}"

    async def _json(self, method: str, path: str, **kw: Any) -> Any:
        try:
            resp = await self._http.request(method, path, **kw)
        except httpx.HTTPError as exc:
            raise HermesError(f"Hermes injoignable : {exc}") from exc
        if resp.status_code >= 400:
            try:
                detail = resp.json()
            except ValueError:
                detail = resp.text[:300]
            raise HermesError(f"Hermes {resp.status_code} sur {path} : {detail}")
        return resp.json()

    async def health(self) -> dict[str, Any]:
        return await self._json("GET", "/health")

    async def capabilities(self) -> dict[str, Any]:
        return await self._json("GET", "/v1/capabilities")

    async def create_session(self, profile: str) -> str:
        data = await self._json("POST", f"{self._prefix(profile)}/api/sessions", json={})
        return data["session"]["id"]

    async def list_sessions(self, profile: str, limit: int = 30) -> list[dict[str, Any]]:
        data = await self._json("GET", f"{self._prefix(profile)}/api/sessions", params={"limit": limit})
        return data.get("data", [])

    async def session_messages(self, profile: str, session_id: str) -> list[dict[str, Any]]:
        data = await self._json("GET", f"{self._prefix(profile)}/api/sessions/{session_id}/messages")
        return data.get("data", data.get("messages", []))

    async def start_run(self, profile: str, text: str, session_id: str | None,
                        model: str | None = None, provider: str | None = None) -> dict[str, Any]:
        body: dict[str, Any] = {"input": text}
        if session_id:
            body["session_id"] = session_id
        # Choix du modèle par conversation (sinon : modèle par défaut du profil).
        if model:
            body["model"] = model
        if provider:
            body["provider"] = provider
        return await self._json(
            "POST", f"{self._prefix(profile)}/v1/runs", json=body,
            headers={"Idempotency-Key": f"hxo-{uuid.uuid4().hex}"},
        )

    async def run_events(self, profile: str, run_id: str) -> AsyncIterator[dict[str, Any]]:
        """Flux SSE d'un run : `data: {json}` par événement, commentaires `:` ignorés."""
        path = f"{self._prefix(profile)}/v1/runs/{run_id}/events"
        async with self._http.stream("GET", path) as resp:
            if resp.status_code >= 400:
                raise HermesError(f"Flux d'événements refusé ({resp.status_code})")
            data_lines: list[str] = []
            async for line in resp.aiter_lines():
                if line.startswith("data:"):
                    data_lines.append(line[5:].strip())
                elif line == "" and data_lines:
                    try:
                        yield json.loads("\n".join(data_lines))
                    except ValueError:
                        pass
                    data_lines = []

    async def run_status(self, profile: str, run_id: str) -> dict[str, Any]:
        return await self._json("GET", f"{self._prefix(profile)}/v1/runs/{run_id}")

    async def stop_run(self, profile: str, run_id: str) -> dict[str, Any]:
        return await self._json("POST", f"{self._prefix(profile)}/v1/runs/{run_id}/stop", json={})

    async def steer_run(self, profile: str, run_id: str, text: str) -> dict[str, Any]:
        return await self._json("POST", f"{self._prefix(profile)}/v1/runs/{run_id}/steer", json={"input": text})

    async def approve(self, profile: str, run_id: str, choice: str, request_id: str | None) -> dict[str, Any]:
        body: dict[str, Any] = {"choice": choice}
        if request_id:
            body["request_id"] = request_id
        return await self._json("POST", f"{self._prefix(profile)}/v1/runs/{run_id}/approval", json=body)
