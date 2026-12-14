"""Connexion au bureau : identifiant + mot de passe, puis cookie de session.

Le mot de passe n'est jamais stocké en clair : seulement une empreinte scrypt (bibliothèque standard).
Les sessions vivent en mémoire : redémarrer le Bridge oblige à se reconnecter.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from pathlib import Path

COOKIE = "ho_session"
SESSION_TTL = 12 * 3600
MAX_FAILS = 5          # échecs tolérés…
FAIL_WINDOW = 600      # …dans ce délai (secondes)…
LOCK_TIME = 300        # …puis blocage de cette durée
MIN_PASSWORD = 8
_SCRYPT = (2**14, 8, 1)  # ~16 Mo de mémoire, quelques dizaines de millisecondes


def hash_password(password: str) -> str:
    n, r, p = _SCRYPT
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32)
    return "$".join(["scrypt", str(n), str(r), str(p),
                     base64.b64encode(salt).decode(), base64.b64encode(digest).decode()])


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt, digest = stored.split("$")
        if scheme != "scrypt":
            return False
        expected = base64.b64decode(digest)
        actual = hashlib.scrypt(password.encode("utf-8"), salt=base64.b64decode(salt),
                                n=int(n), r=int(r), p=int(p), dklen=len(expected))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected)


class AuthManager:
    def __init__(self, home: Path) -> None:
        self.path = home / "office" / "auth.json"
        self._sessions: dict[str, float] = {}
        self._fails: dict[str, list[float]] = {}
        self._locked: dict[str, float] = {}

    def config(self) -> dict | None:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        if isinstance(data, dict) and data.get("user") and data.get("hash"):
            return data
        return None

    @property
    def configured(self) -> bool:
        return self.config() is not None

    def set_credentials(self, user: str, password: str) -> None:
        user = user.strip()
        if not user:
            raise ValueError("L'identifiant ne peut pas être vide.")
        if len(password) < MIN_PASSWORD:
            raise ValueError(f"Mot de passe : {MIN_PASSWORD} caractères minimum.")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"user": user, "hash": hash_password(password)}), encoding="utf-8")
        try:
            tmp.chmod(0o600)
        except OSError:
            pass  # Windows n'a pas de permissions POSIX
        tmp.replace(self.path)
        self._sessions.clear()

    def login(self, ip: str, user: str, password: str) -> tuple[str | None, str]:
        """Retourne (jeton de session, raison d'échec parmi "", "invalid", "locked")."""
        now = time.monotonic()
        if self._locked.get(ip, 0) > now:
            return None, "locked"
        cfg = self.config()
        user_ok = cfg is not None and hmac.compare_digest(user.encode("utf-8"), str(cfg["user"]).encode("utf-8"))
        pass_ok = cfg is not None and verify_password(password, str(cfg["hash"]))
        if not (user_ok and pass_ok):
            hits = [t for t in self._fails.get(ip, []) if now - t < FAIL_WINDOW] + [now]
            if len(hits) >= MAX_FAILS:
                self._locked[ip] = now + LOCK_TIME
                hits = []
            self._fails[ip] = hits
            return None, "invalid"
        self._fails.pop(ip, None)
        token = secrets.token_urlsafe(32)
        self._sessions[token] = time.time() + SESSION_TTL
        return token, ""

    def valid(self, token: str | None) -> bool:
        if not token:
            return False
        expires = self._sessions.get(token)
        if expires is None:
            return False
        if expires < time.time():
            self._sessions.pop(token, None)
            return False
        return True

    def logout(self, token: str | None) -> None:
        if token:
            self._sessions.pop(token, None)
