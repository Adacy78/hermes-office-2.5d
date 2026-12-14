"""Point d'entrée : `hermes-office-bridge [--port 8650] [--simulate] [--no-demo]`."""

from __future__ import annotations

import argparse
import asyncio
import getpass
import logging
import sys

import uvicorn

from . import __version__
from .auth import AuthManager
from .config import load_connection
from .plugin_install import install_all
from .server import create_app


def main() -> None:
    parser = argparse.ArgumentParser(prog="hermes-office-bridge", description="Relie Hermes Office 2.5D à Hermes Agent.")
    parser.add_argument("--host", default="127.0.0.1", help="Adresse d'écoute (local uniquement par défaut)")
    parser.add_argument("--port", type=int, default=8650)
    parser.add_argument("--hermes-url", default=None, help="URL de l'API server Hermes (défaut : lue dans .env)")
    parser.add_argument("--simulate", action="store_true", help="Mode démo pur, sans Hermes")
    parser.add_argument("--no-demo", action="store_true", help="Ne pas ajouter les agents de démonstration")
    parser.add_argument("--allow-origin", action="append", default=[], help="Origine web supplémentaire autorisée")
    parser.add_argument("--install-plugin", action="store_true",
                        help="Installe le plugin Hermes (activité des autres canaux) puis quitte")
    parser.add_argument("--set-password", action="store_true",
                        help="Crée ou remplace le compte de connexion au bureau, puis quitte")
    parser.add_argument("--user", default="admin", help="Identifiant du compte (défaut : admin)")
    parser.add_argument("--stdin", action="store_true", help="Lit le mot de passe sur l'entrée standard")
    args = parser.parse_args()
    if args.set_password:
        auth = AuthManager(load_connection(args.hermes_url).home)
        if args.stdin:
            password = sys.stdin.readline().rstrip("\r\n")
        else:
            password = getpass.getpass("Mot de passe du bureau : ")
            if password != getpass.getpass("Répète le mot de passe : "):
                print("Les deux saisies ne correspondent pas.")
                sys.exit(1)
        try:
            auth.set_credentials(args.user, password)
        except ValueError as exc:
            print(exc)
            sys.exit(1)
        print(f"Compte « {args.user} » enregistré. Connecte-toi avec ce mot de passe.")
        return
    if args.install_plugin:
        for agent, result in asyncio.run(install_all(load_connection(args.hermes_url).home)):
            print(f"{agent} : {result}")
        print("Redémarre le gateway Hermes pour charger le plugin.")
        return

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # pas une ligne par contrôle de santé (toutes les 10 s)
    conn = load_connection(args.hermes_url)
    log = logging.getLogger("hermes_office_bridge")
    log.info("Hermes Office Bridge %s — HERMES_HOME=%s", __version__, conn.home)
    if not AuthManager(conn.home).configured:
        log.warning("Aucun compte de connexion : lance « pnpm set-password » avant de te connecter.")
    if not args.simulate:
        if not conn.enabled or not conn.api_key:
            log.warning("API server Hermes non activée (API_SERVER_ENABLED/API_SERVER_KEY absents de .env).")
        log.info("API Hermes attendue sur %s", conn.base_url)

    app = create_app(simulate_only=args.simulate, demo_agents=not args.no_demo,
                     hermes_url=args.hermes_url, extra_origins=args.allow_origin)
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
