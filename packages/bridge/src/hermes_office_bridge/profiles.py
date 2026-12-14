"""Agents = profils Hermes : découverte (lecture seule) et recrutement (via la CLI officielle).

Les métadonnées propres au bureau (rôle court, couleur, modèle d'origine) sont rangées à part,
dans HERMES_HOME/office/office.json, pour ne jamais toucher aux fichiers internes d'Hermes
au-delà de ce que sa CLI et ses conventions prévoient (SOUL.md, profile.yaml).
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
from pathlib import Path
from typing import Any

import yaml

_PROFILE_MARKERS = ("config.yaml", "SOUL.md", "profile.yaml")
_PROFILE_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,23}$")


class ProfileError(RuntimeError):
    pass


def _read_yaml(path: Path) -> dict[str, Any]:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _soul_excerpt(path: Path, limit: int = 240) -> str:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    lines = [ln.strip().lstrip("#").strip() for ln in text.splitlines() if ln.strip()]
    excerpt = " ".join(lines)
    return excerpt[:limit] + ("…" if len(excerpt) > limit else "")


# ---------- métadonnées du bureau ----------
def _office_file(home: Path) -> Path:
    return home / "office" / "office.json"


def load_office(home: Path) -> dict[str, Any]:
    try:
        data = json.loads(_office_file(home).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_office(home: Path, data: dict[str, Any]) -> None:
    path = _office_file(home)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


# ---------- découverte ----------
def _describe(profile_id: str, home: Path, office: dict[str, Any]) -> dict[str, Any]:
    cfg = _read_yaml(home / "config.yaml")
    meta = _read_yaml(home / "profile.yaml")
    extra = (office.get("agents") or {}).get(profile_id, {})
    model = cfg.get("model") if isinstance(cfg.get("model"), dict) else {}
    default_name = "Hermes" if profile_id == "default" else profile_id.capitalize()
    return {
        "id": profile_id,
        "kind": "hermes",
        "name": meta.get("display_name") or extra.get("name") or default_name,
        "role": extra.get("role") or ("Agent principal" if profile_id == "default" else (meta.get("description") or "Agent Hermes")),
        "description": meta.get("description") or "",
        "color": extra.get("color"),
        "template": extra.get("template"),
        "model": model.get("default") or "",
        "provider": model.get("provider") or "",
        "soul": _soul_excerpt(home / "SOUL.md"),
    }


def list_agents(hermes_home: Path) -> list[dict[str, Any]]:
    office = load_office(hermes_home)
    agents = [_describe("default", hermes_home, office)]
    profiles_dir = hermes_home / "profiles"
    if profiles_dir.is_dir():
        for child in sorted(profiles_dir.iterdir()):
            if child.is_dir() and any((child / m).exists() for m in _PROFILE_MARKERS):
                agents.append(_describe(child.name, child, office))
    return agents


# ---------- recrutement ----------
async def _hermes(*args: str, timeout: float = 90) -> str:
    exe = shutil.which("hermes")
    if not exe:
        raise ProfileError("Commande « hermes » introuvable dans le PATH.")
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "NO_COLOR": "1"}
    proc = await asyncio.create_subprocess_exec(
        exe, *args, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT, env=env)
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError as exc:
        proc.kill()
        raise ProfileError(f"« hermes {' '.join(args[:2])} » ne répond pas.") from exc
    text = out.decode("utf-8", errors="replace")
    if proc.returncode != 0:
        raise ProfileError(text.strip().splitlines()[-1] if text.strip() else f"Échec (code {proc.returncode}).")
    return text


def profile_home(home: Path, profile_id: str) -> Path:
    if profile_id == "default":
        return home
    if not _PROFILE_ID.match(profile_id):
        raise ProfileError("Identifiant d'agent invalide.")
    target = home / "profiles" / profile_id
    if not target.is_dir():
        raise ProfileError(f"Agent « {profile_id} » introuvable.")
    return target


def _profile_args(profile_id: str) -> list[str]:
    return [] if profile_id == "default" else ["-p", profile_id]


def agent_detail(home: Path, profile_id: str) -> dict[str, Any]:
    """Fiche complète d'un agent : identité, modèle, chaîne de secours, personnalité intégrale."""
    target = profile_home(home, profile_id)
    office = load_office(home)
    info = _describe(profile_id, target, office)
    cfg = _read_yaml(target / "config.yaml")
    try:
        soul = (target / "SOUL.md").read_text(encoding="utf-8", errors="replace")
    except OSError:
        soul = ""
    fallbacks = cfg.get("fallback_providers") if isinstance(cfg.get("fallback_providers"), list) else []
    return info | {"soulFull": soul, "fallbacks": [f.get("model") for f in fallbacks if isinstance(f, dict)]}


_MODEL_ID = re.compile(r"^[A-Za-z0-9._:/~@+-]{1,120}$")


async def update_agent(home: Path, profile_id: str, *, name: str | None = None, role: str | None = None,
                       soul: str | None = None, model: str | None = None) -> dict[str, Any]:
    target = profile_home(home, profile_id)
    office = load_office(home)
    entry = office.setdefault("agents", {}).setdefault(profile_id, {})
    if name is not None and name.strip():
        meta_path = target / "profile.yaml"
        meta = _read_yaml(meta_path)
        meta["display_name"] = name.strip()[:40]
        meta_path.write_text(yaml.safe_dump(meta, allow_unicode=True, sort_keys=False), encoding="utf-8")
        entry["name"] = meta["display_name"]
    if role is not None and role.strip():
        entry["role"] = role.strip()[:60]
    if soul is not None and soul.strip():
        soul_path = target / "SOUL.md"
        # On garde l'ancienne personnalité (historique local, jamais supprimé automatiquement).
        if soul_path.exists():
            hist = home / "office" / "history" / profile_id
            hist.mkdir(parents=True, exist_ok=True)
            from datetime import datetime
            (hist / f"SOUL-{datetime.now():%Y%m%d-%H%M%S}.md").write_bytes(soul_path.read_bytes())
        soul_path.write_text(soul.strip() + "\n", encoding="utf-8")
    if model is not None and model.strip():
        if not _MODEL_ID.match(model.strip()):
            raise ProfileError("Identifiant de modèle invalide.")
        await _hermes(*_profile_args(profile_id), "config", "set", "model.default", model.strip())
    save_office(home, office)
    return agent_detail(home, profile_id)


async def delete_agent(home: Path, profile_id: str) -> dict[str, Any]:
    """Exporte le profil (archive sans clés) puis le supprime. L'agent principal ne peut pas l'être.

    Sous Windows, le gateway multi-profils garde la base `state.db` de l'agent ouverte : Hermes
    retire alors la configuration mais ne peut pas effacer le dossier. On le note pour le nettoyer
    dès que le fichier est libéré (redémarrage du gateway), au lieu d'échouer.
    """
    if profile_id == "default":
        raise ProfileError("L'agent principal ne peut pas être supprimé.")
    target = profile_home(home, profile_id)
    archive = ""
    if (target / "config.yaml").exists():
        out = await _hermes("profile", "export", profile_id)
        archive = next((ln.strip() for ln in reversed(out.splitlines()) if ".tar.gz" in ln), "")
        try:
            await _hermes("profile", "delete", profile_id, "-y")
        except ProfileError:
            if (target / "config.yaml").exists():
                raise  # vrai échec : le profil est intact
    office = load_office(home)
    (office.get("agents") or {}).pop(profile_id, None)
    pending = "différé"
    if target.exists():
        office.setdefault("pending_cleanup", [])
        if str(target) not in office["pending_cleanup"]:
            office["pending_cleanup"].append(str(target))
    else:
        pending = "terminé"
    save_office(home, office)
    cleanup_leftovers(home)
    return {"deleted": profile_id, "export": archive, "cleanup": "terminé" if not target.exists() else pending}


def cleanup_leftovers(home: Path) -> list[str]:
    """Efface les dossiers d'agents supprimés dont les fichiers étaient encore verrouillés."""
    office = load_office(home)
    todo = office.get("pending_cleanup") or []
    if not todo:
        return []
    profiles_root = (home / "profiles").resolve()
    remaining, done = [], []
    for raw in todo:
        path = Path(raw)
        try:
            resolved = path.resolve()
        except OSError:
            continue
        # Garde-fous : uniquement un sous-dossier direct de profiles/, sans configuration.
        if resolved.parent != profiles_root or (path / "config.yaml").exists():
            continue
        if not path.exists():
            done.append(raw)
            continue
        try:
            shutil.rmtree(path)
            done.append(raw)
        except OSError:
            remaining.append(raw)
    office["pending_cleanup"] = remaining
    save_office(home, office)
    return done


async def create_agent(home: Path, *, profile_id: str, name: str, role: str, description: str,
                       soul: str, color: str | None = None, template: str | None = None) -> dict[str, Any]:
    """Crée un profil Hermes (clone de la config active : modèle, clés, compétences), puis
    lui donne sa personnalité (SOUL.md) et son nom affiché (profile.yaml)."""
    if not _PROFILE_ID.match(profile_id):
        raise ProfileError("Identifiant invalide : minuscules, chiffres, « - » ou « _ » (24 caractères max).")
    target = home / "profiles" / profile_id
    if profile_id == "default" or target.exists():
        raise ProfileError(f"Un agent « {profile_id} » existe déjà.")
    await _hermes("profile", "create", profile_id, "--clone", "--no-alias", "--description", description[:400])
    if not target.is_dir():
        raise ProfileError("Hermes n'a pas créé le dossier du profil.")
    (target / "SOUL.md").write_text(soul.strip() + "\n", encoding="utf-8")
    meta_path = target / "profile.yaml"
    meta = _read_yaml(meta_path)
    meta["display_name"] = name.strip()[:40]
    meta_path.write_text(yaml.safe_dump(meta, allow_unicode=True, sort_keys=False), encoding="utf-8")
    office = load_office(home)
    office.setdefault("agents", {})[profile_id] = {"name": name, "role": role, "color": color, "template": template}
    save_office(home, office)
    return _describe(profile_id, target, office)
