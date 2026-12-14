#!/usr/bin/env node
// Lancement en une commande : `pnpm start`
// 1. vérifie Hermes (API server) et démarre `hermes gateway run` s'il ne répond pas ;
// 2. démarre le Bridge (127.0.0.1:8650) et le bureau 3D (127.0.0.1:5173) s'ils ne tournent pas déjà ;
// 3. ouvre le navigateur. Ctrl+C arrête uniquement ce que ce script a lancé.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const noGateway = args.has('--no-gateway');
const noOpen = args.has('--no-open');
const children = [];
const COLORS = { hermes: 35, bridge: 36, web: 33, office: 32 };

const log = (tag, msg) => console.log(`\x1b[${COLORS[tag] ?? 37}m[${tag}]\x1b[0m ${msg}`);

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(800, () => { s.destroy(); resolve(false); });
  });
}

async function hermesUp() {
  try {
    const r = await fetch('http://127.0.0.1:8642/health', { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch { return false; }
}

async function waitFor(check, seconds) {
  for (let i = 0; i < seconds * 2; i++) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function run(tag, command, cwd = root, quiet = /^$/) {
  const child = spawn(command, { cwd, shell: true, env: { ...process.env, FORCE_COLOR: '1' } });
  children.push(child);
  const pipe = (stream) => stream.on('data', (buf) => {
    for (const line of buf.toString().split(/\r?\n/)) if (line.trim() && !quiet.test(line)) log(tag, line);
  });
  pipe(child.stdout); pipe(child.stderr);
  child.on('exit', (code) => log(tag, `arrêté (code ${code})`));
  return child;
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  spawn(cmd, { shell: true, stdio: 'ignore', detached: true }).unref();
}

function shutdown() {
  log('office', 'Arrêt des services lancés par ce script…');
  for (const c of children) {
    if (c.exitCode !== null) continue;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
    else c.kill('SIGINT');
  }
  setTimeout(() => process.exit(0), 800);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

log('office', 'Hermes Office 2.5D — démarrage');

// 1) Hermes
if (await hermesUp()) log('hermes', 'API server déjà joignable sur 127.0.0.1:8642 ✓');
else if (noGateway) log('hermes', 'API server injoignable : le bureau démarrera en mode démo (--no-gateway).');
else {
  log('hermes', 'API server injoignable → lancement de « hermes gateway run »…');
  run('hermes', 'hermes gateway run', root, /WARNING tools\.registry|check_fn/);
  if (await waitFor(hermesUp, 60)) log('hermes', 'Gateway prêt ✓');
  else log('hermes', 'Le gateway ne répond pas encore. Vérifie API_SERVER_ENABLED dans le .env d’Hermes. Le bureau démarre en mode démo.');
}

// 2) Bridge
if (await portOpen(8650)) log('bridge', 'Déjà lancé sur 127.0.0.1:8650 ✓');
else {
  run('bridge', 'uv run --project packages/bridge hermes-office-bridge');
  log('bridge', (await waitFor(() => portOpen(8650), 40)) ? 'Prêt sur 127.0.0.1:8650 ✓' : 'Ne répond pas (voir les messages ci-dessus).');
}

// 3) Bureau 3D
const url = 'http://127.0.0.1:5173';
if (await portOpen(5173)) log('web', `Déjà lancé : ${url} ✓`);
else {
  run('web', 'pnpm --filter @hermes-office/web dev', root, /^\s*$/);
  await waitFor(() => portOpen(5173), 40);
}
log('office', `Bureau prêt → ${url}  (Ctrl+C pour arrêter)`);
if (!noOpen) openBrowser(url);
if (!children.length) process.exit(0);
