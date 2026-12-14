#!/usr/bin/env bash
# Hermes Office 2.5D — installation sur un serveur Linux (VPS) où Hermes Agent est déjà installé.
#   bash install.sh               installe, puis démarre le bureau en service permanent
#   bash install.sh --no-service  installe seulement (démarrage manuel avec : bash start.sh)
# Rien n'est ouvert sur Internet : tout écoute sur 127.0.0.1, on y accède par tunnel SSH.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
SERVICE=1
[ "${1:-}" = "--no-service" ] && SERVICE=0

say() { printf '\n\033[1;33m▸ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# ---------- 1. Outils ----------
say "Vérification des outils"
export PATH="$HOME/.local/bin:$PATH"
command -v hermes >/dev/null || die "Hermes Agent est introuvable. Installe-le d'abord (https://hermes-agent.nousresearch.com), puis relance ce script."
HHOME="$(dirname "$(hermes config env-path | tail -1)")"
[ -d "$HHOME" ] || die "Dossier d'Hermes introuvable ($HHOME). Lance « hermes setup » d'abord."
# Hermes embarque souvent Node et uv : on s'en sert si le système ne les a pas.
export PATH="$PATH:$HHOME/node/bin:$HHOME/bin"

command -v node >/dev/null || die "Node.js 22 ou plus récent est requis (https://nodejs.org)."
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "Node.js $(node -v) est trop ancien : il faut la version 22 ou plus."
command -v uv >/dev/null || die "uv est requis : https://docs.astral.sh/uv/getting-started/installation/"
if ! command -v pnpm >/dev/null; then
  say "Installation de pnpm (dans ~/.local, sans sudo)"
  npm install --global --prefix "$HOME/.local" pnpm@10
fi
echo "Hermes : $HHOME · Node $(node -v) · pnpm $(pnpm -v)"

# L'API d'Hermes a besoin d'aiohttp, absent de certaines installations (pip).
HPY="$HHOME/hermes-agent/venv/bin/python"
[ -x "$HPY" ] || HPY="$(head -1 "$(command -v hermes)" | sed -n 's/^#!\(.*python[0-9.]*\)$/\1/p')"
if [ -n "$HPY" ] && ! "$HPY" -c 'import aiohttp' 2>/dev/null; then
  say "Installation du module manquant pour l'API d'Hermes (aiohttp)"
  uv pip install --python "$HPY" aiohttp || die "Impossible d'installer aiohttp. Fais-le à la main : $HPY -m pip install aiohttp"
fi

# ---------- 2. Configuration d'Hermes ----------
say "Activation de l'API d'Hermes (sur 127.0.0.1 uniquement)"
ENV_FILE="$HHOME/.env"
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"
cp -p "$ENV_FILE" "$ENV_FILE.bak-hermes-office-$(date +%Y%m%d-%H%M%S)"
# Ajoute une ligne en s'assurant que le fichier se terminait bien par un retour à la ligne.
add_env() { [ -s "$ENV_FILE" ] && [ -n "$(tail -c1 "$ENV_FILE")" ] && echo >>"$ENV_FILE"; echo "$1" >>"$ENV_FILE"; }
if grep -q '^API_SERVER_ENABLED=' "$ENV_FILE"; then
  sed -i 's/^API_SERVER_ENABLED=.*/API_SERVER_ENABLED=true/' "$ENV_FILE"
else
  add_env "API_SERVER_ENABLED=true"
fi
if ! grep -q '^API_SERVER_KEY=..*' "$ENV_FILE"; then
  sed -i '/^API_SERVER_KEY=/d' "$ENV_FILE"
  add_env "API_SERVER_KEY=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
fi
hermes config set gateway.multiplex_profiles true >/dev/null

# ---------- 3. Projet ----------
say "Installation du bureau (quelques minutes la première fois)"
pnpm install --frozen-lockfile
uv sync --project packages/bridge

say "Compte de connexion au bureau"
export HERMES_HOME="$HHOME"
GENERATED=""
if [ ! -s "$HHOME/office/auth.json" ]; then
  OFFICE_USER="${HERMES_OFFICE_USER:-admin}"
  if [ -t 0 ]; then
    echo "Choisis le mot de passe de connexion au bureau (8 caractères minimum)."
    uv run --project packages/bridge hermes-office-bridge --set-password --user "$OFFICE_USER"
  else
    GENERATED="$(od -An -N18 -tx1 /dev/urandom | tr -d ' \n' | cut -c1-24)"
    printf '%s\n' "$GENERATED" | uv run --project packages/bridge hermes-office-bridge --set-password --user "$OFFICE_USER" --stdin
  fi
else
  echo "Compte déjà configuré : mot de passe inchangé (pnpm set-password pour le modifier)."
fi

say "Installation du plugin Hermes"
uv run --project packages/bridge hermes-office-bridge --install-plugin

# start.sh retrouve les mêmes outils que pendant l'installation.
cat >start.sh <<EOF
#!/usr/bin/env bash
export PATH="$PATH"
export HERMES_HOME="${HERMES_HOME:-$HHOME}"
cd "$ROOT" && exec node scripts/start.mjs --no-open
EOF
chmod +x start.sh

# ---------- 4. Démarrage ----------
# Le gateway doit redémarrer pour lire la nouvelle configuration.
say "Redémarrage du gateway Hermes (Telegram et autres canaux coupés quelques secondes)"
hermes gateway stop >/dev/null 2>&1 || true
if systemctl --user cat hermes-gateway.service >/dev/null 2>&1 || systemctl cat hermes-gateway.service >/dev/null 2>&1; then
  hermes gateway start || die "Le gateway n'a pas redémarré : lance « hermes gateway start » à la main."
fi

PORT_HINT="ssh -L 5173:127.0.0.1:5173 ${USER:-$(id -un)}@IP-DU-VPS"
if [ "$SERVICE" = 1 ] && systemctl --user show-environment >/dev/null 2>&1; then
  say "Démarrage en service permanent (redémarre tout seul)"
  mkdir -p "$HOME/.config/systemd/user"
  cat >"$HOME/.config/systemd/user/hermes-office.service" <<EOF
[Unit]
Description=Hermes Office 2.5D
After=network-online.target

[Service]
ExecStart=/usr/bin/env bash "$ROOT/start.sh"
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable hermes-office.service
  systemctl --user restart hermes-office.service
  loginctl enable-linger "$(id -un)" 2>/dev/null \
    || echo "⚠ Pour que le bureau tourne après ta déconnexion : sudo loginctl enable-linger $(id -un)"
  say "Vérification (jusqu'à 90 s)"
  OK=0
  for _ in $(seq 1 45); do
    node -e 'fetch("http://127.0.0.1:8650/health").then(r=>r.json()).then(j=>process.exit(j.hermes?0:1),()=>process.exit(1))' && { OK=1; break; }
    sleep 2
  done
  [ "$OK" = 1 ] && echo "Le bureau est relié à Hermes ✓" || die "Le bureau n'arrive pas à joindre Hermes. Regarde : journalctl --user -u hermes-office -n 50"
  say "Terminé"
  echo "Journal : journalctl --user -u hermes-office -f"
else
  say "Terminé"
  echo "Démarre le bureau avec : bash \"$ROOT/start.sh\""
fi
if [ -n "$GENERATED" ]; then
  printf '\n\033[1;32mMot de passe du bureau (affiché une seule fois, note-le) : %s\033[0m\n' "$GENERATED"
fi
printf '\nSur ton ordinateur, ouvre le tunnel :\n\n    %s\n\npuis va sur http://localhost:5173 et connecte-toi (identifiant admin par défaut).\n' "$PORT_HINT"
