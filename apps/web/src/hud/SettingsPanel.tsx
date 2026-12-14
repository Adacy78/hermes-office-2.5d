// Panneau Réglages (moitié droite de l'écran), organisé en onglets.
import { useState } from 'react';
import { agentColor, useOffice, type Quality } from '../state/store';
import { voice } from '../voice/speech';
import { bridge } from '../net/bridge';
import { logout, SESSION_LOST } from '../net/auth';
import { IconClose } from './icons';

const TABS = ['Connexion', 'Agents', 'Voix', 'Graphismes', 'Contrôles', 'Offre'] as const;
type Tab = (typeof TABS)[number];

export function SettingsPanel() {
  const [tab, setTab] = useState<Tab>('Connexion');
  return (
    <aside className="side-panel settings-panel" onPointerDown={(e) => e.stopPropagation()}>
      <header className="panel-head">
        <div className="chat-title"><b>Réglages</b><small>Hermes Office 2.5D · phase 0</small></div>
        <button className="icon-btn" title="Fermer (Échap)" onClick={() => useOffice.getState().openPanel('none')}><IconClose /></button>
      </header>
      <nav className="tabs">
        {TABS.map((t) => <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}
      </nav>
      <div className="panel-body">
        {tab === 'Connexion' && <ConnectionTab />}
        {tab === 'Agents' && <AgentsTab />}
        {tab === 'Voix' && <VoiceTab />}
        {tab === 'Graphismes' && <GraphicsTab />}
        {tab === 'Contrôles' && <ControlsTab />}
        {tab === 'Offre' && <PlanTab />}
      </div>
    </aside>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="row">
      <span className="row-label">{label}{hint && <small>{hint}</small>}</span>
      <span className="row-ctl">{children}</span>
    </label>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button type="button" className={`toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)} aria-pressed={on}><span /></button>;
}

function ConnectionTab() {
  const c = useOffice((s) => s.connection);
  const model = useOffice((s) => s.settings.modelOverride);
  const update = useOffice((s) => s.updateSettings);
  const feats = Object.entries(c.features ?? {}).filter(([, v]) => v).map(([k]) => k);
  return (
    <>
      <div className={`status-card ${c.status === 'online' ? (c.mode === 'live' ? 'ok' : 'warn') : 'ko'}`}>
        <b>{c.status === 'online' ? (c.mode === 'live' ? `Connecté à Hermes ${c.hermesVersion ?? ''}` : 'Mode démo (Hermes non joint)') : 'Bridge hors ligne'}</b>
        <small>
          {c.status !== 'online' && 'Lance « pnpm bridge » dans le dossier du projet.'}
          {c.status === 'online' && c.mode === 'demo' && !c.hermesConfigured && 'API server Hermes non activée dans .env.'}
          {c.status === 'online' && c.mode === 'demo' && c.hermesConfigured && 'Démarre le gateway : « hermes gateway run ».'}
          {c.status === 'online' && c.mode === 'live' && `Bridge ${c.bridgeVersion} · local (127.0.0.1)`}
        </small>
      </div>
      <button className="pill" style={{ alignSelf: 'flex-start', margin: '8px 0' }}
        onClick={async () => { await logout(); window.dispatchEvent(new Event(SESSION_LOST)); }}>Se déconnecter</button>
      <Row label="Modèle pour les agents Hermes" hint="Vide = modèle par défaut du profil. Choix libre et gratuit (ta clé).">
        <input className="text" value={model} placeholder="ex. anthropic/claude-sonnet-5.5" onChange={(e) => update({ modelOverride: e.target.value })} />
      </Row>
      {feats.length > 0 && (
        <div className="caps">
          <small>Capacités détectées</small>
          <div>{feats.slice(0, 24).map((f) => <span key={f} className="cap">{f}</span>)}</div>
        </div>
      )}
    </>
  );
}

function AgentsTab() {
  const agents = useOffice((s) => s.agents);
  const seatOf = useOffice((s) => s.seatOf);
  const map = useOffice((s) => s.map);
  const assign = useOffice((s) => s.assignSeat);
  const seats = (map?.seats ?? []).filter((x) => x.type === 'desk' || x.type === 'reception');
  const used = agents.filter((a) => seatOf[a.id]).length;
  const zoneLabel = (z: string) => map?.zones.find((x) => x.id === z)?.label ?? z;
  const showDemo = useOffice((s) => s.settings.showDemo);
  const update = useOffice((s) => s.updateSettings);
  return (
    <>
      <Row label="Afficher les agents de démo" hint="Figurants simulés (0 token) qui animent le bureau et cèdent leur poste aux vrais agents.">
        <Toggle on={showDemo} onChange={(v) => { update({ showDemo: v }); bridge.cmd('demo.set', { enabled: v }).catch(() => undefined); }} />
      </Row>
      <Row label="Recruter un agent" hint="Crée un vrai profil Hermes avec un rôle et une personnalité.">
        <button className="pill gold" onClick={() => useOffice.getState().openPanel('recruit')}>＋ Recruter</button>
      </Row>
      <p className="muted">Postes occupés : <b>{used}/{seats.length}</b> sur la carte « {map?.name} ». Une carte plus grande permet d’accueillir plus d’agents.</p>
      {agents.map((a, i) => (
        <Row key={a.id} label={a.name} hint={`${a.role}${a.kind === 'demo' ? ' · démo' : ''}`}>
          <span className="agent-dot" style={{ background: agentColor(a, i) }} />
          <select className="text" value={seatOf[a.id] ?? ''} onChange={(e) => assign(a.id, e.target.value || undefined)}>
            <option value="">Sans poste (rotation)</option>
            {seats.map((s) => <option key={s.id} value={s.id}>{s.id} · {zoneLabel(s.zone)}</option>)}
          </select>
        </Row>
      ))}
    </>
  );
}

function VoiceTab() {
  const s = useOffice((st) => st.settings);
  const update = useOffice((st) => st.updateSettings);
  return (
    <>
      <Row label="Mode vocal" hint="Les agents lisent leurs réponses à voix haute."><Toggle on={s.voiceMode} onChange={(v) => { update({ voiceMode: v }); if (!v) voice.stop(); }} /></Row>
      <Row label="Son" hint="Coupe toutes les voix."><Toggle on={s.soundOn} onChange={(v) => { update({ soundOn: v }); if (!v) voice.stop(); }} /></Row>
      <Row label="Synthèse vocale" hint="Phase 0 : voix du navigateur (gratuite). Bientôt : Piper/Kokoro local, Edge via Hermes, ElevenLabs…">
        <select className="text" defaultValue="browser"><option value="browser">Navigateur (gratuit)</option><option disabled>Neuronal local (phase 3)</option><option disabled>ElevenLabs / API (phase 3)</option></select>
      </Row>
      <Row label="Reconnaissance vocale" hint="Maintiens 🎤 ou la touche V pour parler.">
        <select className="text" defaultValue="browser"><option value="browser">Navigateur (fr-FR)</option><option disabled>Whisper local (phase 3)</option></select>
      </Row>
    </>
  );
}

function GraphicsTab() {
  const s = useOffice((st) => st.settings);
  const update = useOffice((st) => st.updateSettings);
  return (
    <>
      <Row label="Qualité" hint="Bas : sans ombres, résolution 1×.">
        <select className="text" value={s.quality} onChange={(e) => update({ quality: e.target.value as Quality })}>
          <option value="low">Bas</option><option value="medium">Moyen</option><option value="high">Haut</option>
        </select>
      </Row>
      <Row label="Coupe des murs (vue 2.5D)" hint="Abaisse les murs pour voir l’intérieur."><Toggle on={s.wallCut} onChange={(v) => update({ wallCut: v })} /></Row>
      <Row label={`Hauteur de coupe : ${s.cutHeight.toFixed(1)}`}>
        <input type="range" min={3} max={8} step={0.1} value={s.cutHeight} onChange={(e) => update({ cutHeight: Number(e.target.value) })} />
      </Row>
      <Row label="Mode efficace" hint="Pas d’animation de déplacement."><Toggle on={s.efficientMode} onChange={(v) => update({ efficientMode: v })} /></Row>
      <Row label="Afficher les images/seconde"><Toggle on={s.showFps} onChange={(v) => update({ showFps: v })} /></Row>
    </>
  );
}

function ControlsTab() {
  const s = useOffice((st) => st.settings);
  const update = useOffice((st) => st.updateSettings);
  return (
    <>
      <Row label={`Sensibilité du regard : ${s.lookSensitivity.toFixed(1)}`}>
        <input type="range" min={0.3} max={2.5} step={0.1} value={s.lookSensitivity} onChange={(e) => update({ lookSensitivity: Number(e.target.value) })} />
      </Row>
      <Row label="Inverser l’axe vertical"><Toggle on={s.invertY} onChange={(v) => update({ invertY: v })} /></Row>
      <div className="keys">
        {[['Z Q S D / W A S D', 'Se déplacer'], ['Maj', 'Courir'], ['C', 'Vue 2.5D ⇄ POV'], ['Entrée', 'Discuter'], ['V (maintenir)', 'Parler'],
          ['Tab', 'Liste des agents'], ['1 – 9', 'Choisir un agent'], ['R', 'Rassemblement'], ['N', 'Repos'], ['Échap', 'Fermer / quitter le POV']]
          .map(([k, d]) => <div key={k}><kbd>{k}</kbd><span>{d}</span></div>)}
      </div>
    </>
  );
}

function PlanTab() {
  return (
    <>
      <div className="plan-card"><b>Gratuit · Solo</b><small>Bureau Studio (6 postes), chat, voix navigateur, modèles et API au choix.</small></div>
      <div className="plan-card pro"><b>Pro <span className="badge">PRO</span></b><small>Cartes premium, réunions intelligentes, vie de bureau autonome, accès distant chiffré, lip-sync HD.</small><button disabled>Bientôt disponible</button></div>
      <div className="plan-card"><b>Équipe</b><small>Plusieurs humains dans le même bureau, rôles et approbations par rôle.</small></div>
    </>
  );
}
