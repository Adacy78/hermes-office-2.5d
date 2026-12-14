"""Localisation de HERMES_HOME et lecture de la configuration de l'API server.

Règle de sécurité : on ne lit dans .env que les clés API_SERVER_* nécessaires à la connexion.
Aucune autre valeur secrète n'est chargée ni transmise au navigateur.
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path


def hermes_home() -> Path:
    env = os.environ.get("HERMES_HOME")
    if env:
        return Path(env).expanduser()
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA")
        if local and (Path(local) / "hermes").exists():
            return Path(local) / "hermes"
    return Path.home() / ".hermes"


def _read_env_keys(path: Path, wanted: set[str]) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.exists():
        return values
    for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        if key.startswith("export "):
            key = key[len("export "):].strip()
        if key in wanted:
            values[key] = value.strip().strip('"').strip("'")
    return values


@dataclass(frozen=True)
class HermesConnection:
    home: Path
    base_url: str
    api_key: str | None
    enabled: bool


def load_connection(override_url: str | None = None) -> HermesConnection:
    home = hermes_home()
    env = _read_env_keys(
        home / ".env",
        {"API_SERVER_ENABLED", "API_SERVER_HOST", "API_SERVER_PORT", "API_SERVER_KEY"},
    )
    host = env.get("API_SERVER_HOST") or "127.0.0.1"
    port = env.get("API_SERVER_PORT") or "8642"
    enabled = env.get("API_SERVER_ENABLED", "").lower() in {"1", "true", "yes", "on"}
    return HermesConnection(
        home=home,
        base_url=(override_url or f"http://{host}:{port}").rstrip("/"),
        api_key=env.get("API_SERVER_KEY") or None,
        enabled=enabled,
    )
