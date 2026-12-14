"""Installe le plugin « hermes-office » dans l'agent principal et dans chaque profil."""

from __future__ import annotations

import secrets
import shutil
from pathlib import Path

from .profiles import ProfileError, _hermes, _profile_args, list_agents, profile_home

PLUGIN = "hermes-office"
_SOURCE = Path(__file__).with_name("hermes_plugin")


def hook_token(home: Path) -> str:
    """Jeton partagé Bridge ↔ plugin, lisible seulement depuis cette machine."""
    path = home / "office" / "hook_token"
    try:
        token = path.read_text(encoding="utf-8").strip()
        if token:
            return token
    except OSError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    token = secrets.token_hex(32)
    path.write_text(token, encoding="utf-8")
    return token


async def install_plugin(home: Path, profile_id: str) -> None:
    dest = profile_home(home, profile_id) / "plugins" / PLUGIN
    dest.mkdir(parents=True, exist_ok=True)
    for name in ("plugin.yaml", "__init__.py"):
        shutil.copyfile(_SOURCE / name, dest / name)
    await _hermes(*_profile_args(profile_id), "plugins", "enable", PLUGIN, "--no-allow-tool-override")


async def install_all(home: Path) -> list[tuple[str, str]]:
    hook_token(home)
    results = []
    for agent in list_agents(home):
        try:
            await install_plugin(home, agent["id"])
            results.append((agent["id"], "installé et activé"))
        except (ProfileError, OSError) as exc:
            results.append((agent["id"], f"échec : {exc}"))
    return results
