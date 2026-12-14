// HUD : disposition fidèle à la maquette (joystick, carrousel, boutons d'action, barre en haut à droite).
import { useEffect, useRef, useState } from 'react';
import { useProgress } from '@react-three/drei';
import { agentColor, useOffice } from '../state/store';
import { live } from '../state/live';
import { sendToAgent } from '../net/bridge';
import { startDictation, sttSupported, voice } from '../voice/speech';
import { Joystick } from './Joystick';
import { Carousel } from './Carousel';
import { ChatPanel } from './ChatPanel';
import { SettingsPanel } from './SettingsPanel';
import { RecruitPanel } from './RecruitPanel';
import { Onboarding } from './Onboarding';
import { AgentSheet } from './AgentSheet';
import { IconBolt, IconChat, IconGear, IconMic, IconSpeaker, IconUser, IconView, IconWave } from './icons';

function isTyping() {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT');
}

function nearestAgentInPov(): string | undefined {
  let best: string | undefined; let d = 12;
  for (const [id, p] of Object.entries(live.heads)) {
    if (id.startsWith('sec:')) continue;
    const dist = Math.hypot(p.x - live.userPos.x, p.z - live.userPos.z);
    if (dist < d) { d = dist; best = id; }
  }
  return best;
}

export function Hud() {
  const panel = useOffice((s) => s.panel);
  const view = useOffice((s) => s.view);
  const settings = useOffice((s) => s.settings);
  const meeting = useOffice((s) => s.meeting);
  const connection = useOffice((s) => s.connection);
  const runtime = useOffice((s) => s.runtime);
  const selection = useOffice((s) => s.selection);
  const [quick, setQuick] = useState<string | null>(null);
  const [dictation, setDictation] = useState<string | null>(null);
  const rec = useRef<ReturnType<typeof startDictation>>(null);

  const s = useOffice.getState;
  const anyBusy = Object.values(runtime).some((r) => r.runId);
  const pendingApproval = selection.find((id) => runtime[id]?.approval) ?? Object.keys(runtime).find((id) => runtime[id]?.approval);

  const openChat = () => {
    const st = s();
    const id = st.view === 'pov' ? nearestAgentInPov() ?? st.selection[0] : st.selection[0];
    if (!id) { st.toast('Sélectionne d’abord un agent dans le carrousel.'); return; }
    if (st.selection.length > 1) st.toast('Discussion de groupe : prévue en phase 3. Ouverture avec le premier agent.');
    st.openPanel(st.panel === 'chat' && st.chatAgent === id ? 'none' : 'chat', id);
  };

  const action = () => {
    const st = s();
    if (pendingApproval) { st.select([pendingApproval]); st.openPanel('chat', pendingApproval); return; }
    if (st.view === 'pov') {
      const id = nearestAgentInPov();
      if (id) { st.select([id]); st.openPanel('chat', id); return; }
    }
    if (!st.selection.length) { st.toast('Sélectionne un agent pour lui confier une tâche.'); return; }
    setQuick('');
  };

  const startTalk = () => {
    if (rec.current) return;
    const st = s();
    const target = st.view === 'pov' ? nearestAgentInPov() ?? st.selection[0] : st.selection[0];
    if (!target) { st.toast('Sélectionne un agent avant de parler.'); return; }
    if (!sttSupported()) { st.toast('La reconnaissance vocale n’est pas disponible dans ce navigateur (essaie Chrome ou Edge).', 'warn'); return; }
    setDictation('');
    rec.current = startDictation(
      (text, final) => {
        setDictation(text);
        if (final) {
          if (text) {
            void sendToAgent(target, text);
            if (!st.settings.voiceMode) st.toast('Astuce : active le mode vocal (🎙) pour entendre la réponse.');
          }
          setTimeout(() => setDictation(null), 400);
        }
      },
      (err) => { rec.current = null; if (err && err !== 'no-speech' && err !== 'aborted') st.toast(`Micro : ${err}`, 'warn'); },
    );
  };
  const stopTalk = () => { rec.current?.stop(); };

  const wave = () => {
    const st = s();
    const ids = st.view === 'pov'
      ? Object.keys(live.heads).filter((id) => !id.startsWith('sec:') && live.heads[id].distanceTo(live.userPos) < 18)
      : st.agents.map((a) => a.id);
    ids.forEach((id, i) => { setTimeout(() => { live.waveUntil[id] = performance.now() + 2200; }, 150 + i * 180); });
    if (!ids.length) st.toast('Personne à proximité pour te rendre ton salut.');
  };

  // Raccourcis clavier globaux.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping()) { if (e.key === 'Escape') (document.activeElement as HTMLElement).blur(); return; }
      const st = s();
      if (e.code === 'KeyV' && !e.repeat) { startTalk(); return; }
      if (e.repeat) return;
      if (e.key === 'Escape') { if (st.panel !== 'none') st.openPanel('none'); else if (st.view === 'pov') st.setView('iso'); setQuick(null); }
      else if (e.code === 'KeyC') st.setView(st.view === 'iso' ? 'pov' : 'iso');
      else if (e.key === 'Enter') openChat();
      else if (e.key === 'Tab') { e.preventDefault(); st.openPanel(st.panel === 'roster' ? 'none' : 'roster'); }
      else if (e.code === 'KeyR') st.toggleMeeting();
      else if (e.code === 'KeyN') st.toggleRest(st.selection.length > 1 ? st.selection : []);
      else if (e.key === 'ArrowRight') st.setFocusIndex(st.focusIndex + 1);
      else if (e.key === 'ArrowLeft') st.setFocusIndex(st.focusIndex - 1);
      else if (/^Digit[1-9]$/.test(e.code)) {
        const i = Number(e.code.slice(5)) - 1;
        if (st.agents[i]) { st.setFocusIndex(i); live.focusRequest = { agentId: st.agents[i].id, at: Date.now() }; }
      }
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'KeyV') stopTalk(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  });

  const toggleVoiceMode = () => {
    const v = !settings.voiceMode;
    s().updateSettings({ voiceMode: v });
    if (!v) voice.stop();
    s().toast(v ? 'Mode vocal activé : les agents te répondent à voix haute.' : 'Mode texte activé.');
  };

  return (
    <div className="hud">
      <TopBar />
      {panel === 'none' && <Onboarding />}
      <Joystick />

      {/* Haut droite : gestes, réglages, son, micro global */}
      <button className="hbtn sm b-wave" title="Saluer (les agents proches te répondent)" onClick={wave}><IconWave /></button>
      <button className={`hbtn sm b-gear ${panel === 'settings' ? 'on' : ''}`} title="Réglages" onClick={() => s().openPanel(panel === 'settings' ? 'none' : 'settings')}><IconGear /></button>
      <button className="hbtn sm b-sound" title={settings.soundOn ? 'Couper le son' : 'Activer le son'} onClick={() => { s().updateSettings({ soundOn: !settings.soundOn }); if (settings.soundOn) voice.stop(); }}><IconSpeaker muted={!settings.soundOn} /></button>
      <button className={`hbtn sm b-micg ${settings.voiceMode ? 'on' : ''}`} title={settings.voiceMode ? 'Mode vocal (cliquer pour le mode texte)' : 'Mode texte (cliquer pour le mode vocal)'} onClick={toggleVoiceMode}><IconMic off={!settings.voiceMode} /></button>

      {/* Bas droite : actions */}
      <button className={`hbtn b-chat ${panel === 'chat' ? 'on' : ''}`} title="Discussion (Entrée)" onClick={openChat}><IconChat /></button>
      <button className={`hbtn b-bolt ${pendingApproval ? 'alert' : ''} ${anyBusy ? 'busy' : ''}`} title={pendingApproval ? 'Autorisation en attente' : 'Action : confier une tâche / interagir'} onClick={action}>
        <svg className="bolt-ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="44" /></svg>
        <IconBolt />
      </button>
      <button
        className={`hbtn b-mic ${dictation !== null ? 'on' : ''}`}
        title="Parler (maintenir, ou touche V)"
        onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); startTalk(); }}
        onPointerUp={stopTalk}
        onPointerCancel={stopTalk}
      ><IconMic /></button>
      <button className={`hbtn b-user ${panel === 'roster' ? 'on' : ''}`} title="Agents et rôles (Tab)" onClick={() => s().openPanel(panel === 'roster' ? 'none' : 'roster')}><IconUser /></button>
      <button className="hbtn b-zzz" title="Repos (N)" onClick={() => s().toggleRest(s().selection.length > 1 ? s().selection : [])}><span className="zzz">Z<sup>z</sup><sup className="z2">z</sup></span></button>
      <button className={`hbtn b-rally ${meeting ? 'on' : ''}`} title={meeting ? 'Fin de réunion (R)' : 'Rassemblement en salle de réunion (R)'} onClick={() => s().toggleMeeting()}><span className="bang">!</span></button>

      <Carousel />

      {panel === 'settings' && <SettingsPanel />}
      {panel === 'chat' && <ChatPanel />}
      {panel === 'roster' && <Roster />}
      {panel === 'recruit' && <RecruitPanel />}
      {panel === 'sheet' && <AgentSheet />}

      {quick !== null && <QuickTask value={quick} onChange={setQuick} onClose={() => setQuick(null)} />}
      {dictation !== null && <div className="dictation"><span className="rec-dot" />{dictation || 'Je t’écoute…'}</div>}
      {view === 'pov' && <div className="crosshair" />}
      {view === 'pov' && panel === 'none' && <div className="pov-hint">Clique pour regarder avec la souris · Z Q S D pour marcher · Échap pour revenir en 2.5D</div>}
      {connection.status === 'offline' && <div className="offline-banner">Bridge hors ligne — lance <code>pnpm bridge</code> (ou <code>pnpm bridge:sim</code> pour la démo)</div>}
      <Toasts />
      <Loading />
    </div>
  );
}

function TopBar() {
  const c = useOffice((s) => s.connection);
  const view = useOffice((s) => s.view);
  const showFps = useOffice((s) => s.settings.showFps);
  const label = c.status === 'offline' ? 'Bridge hors ligne' : c.status === 'connecting' ? 'Connexion…'
    : c.mode === 'live' ? `Hermes ${c.hermesVersion ?? ''}` : 'Mode démo';
  return (
    <div className="topbar">
      <span className="brand">HERMES <b>OFFICE</b> <i>2.5D</i></span>
      <span className={`conn ${c.status === 'online' ? c.mode : c.status}`}><span className="conn-dot" />{label}</span>
      <button className="pill" title="Changer de vue (C)" onClick={() => useOffice.getState().setView(view === 'iso' ? 'pov' : 'iso')}>
        <IconView width={16} height={16} /> {view === 'iso' ? 'Vue 2.5D' : 'Vue POV'}
      </button>
      {showFps && <span id="fps" className="fps">— i/s</span>}
    </div>
  );
}

function Roster() {
  const agents = useOffice((s) => s.agents);
  const runtime = useOffice((s) => s.runtime);
  const selection = useOffice((s) => s.selection);
  const seatOf = useOffice((s) => s.seatOf);
  const st = useOffice.getState;
  return (
    <div className="roster" onPointerDown={(e) => e.stopPropagation()}>
      <div className="roster-head">
        <b>Agents et rôles</b>
        <span>
          <button className="pill gold" onClick={() => st().openPanel('recruit')}>＋ Recruter</button>
          <button className="pill" onClick={() => st().select(agents.map((a) => a.id))}>Tout</button>
          <button className="pill" onClick={() => st().select([])}>Aucun</button>
        </span>
      </div>
      {agents.map((a, i) => {
        const rt = runtime[a.id];
        const sel = selection.includes(a.id);
        return (
          <div key={a.id} className={`roster-row ${sel ? 'sel' : ''}`} onClick={() => st().toggleSelect(a.id)}>
            <input type="checkbox" readOnly checked={sel} />
            <span className="card-avatar" style={{ background: agentColor(a, i) }}>{a.name[0]}</span>
            <span className="roster-text"><b>{a.name}</b> <small>{a.role}</small></span>
            <span className="roster-seat">{seatOf[a.id] ?? 'sans poste'}</span>
            <span className={`card-status st-${rt?.status ?? 'idle'}`} />
            <button className="pill" onClick={(e) => { e.stopPropagation(); st().openPanel('sheet', a.id); }}>Fiche</button>
            <button className="pill" onClick={(e) => { e.stopPropagation(); st().openPanel('chat', a.id); }}>Discuter</button>
          </div>
        );
      })}
      <small className="muted">Sélectionne plusieurs agents puis 💬 ou 🎤 pour leur parler ensemble (discussion de groupe en phase 3).</small>
    </div>
  );
}

function QuickTask({ value, onChange, onClose }: { value: string; onChange: (v: string) => void; onClose: () => void }) {
  const selection = useOffice((s) => s.selection);
  const agents = useOffice((s) => s.agents);
  const names = agents.filter((a) => selection.includes(a.id)).map((a) => a.name).join(', ');
  const submit = () => {
    const t = value.trim();
    if (!t) return;
    selection.forEach((id) => void sendToAgent(id, t));
    useOffice.getState().toast(`Tâche confiée à ${names}`);
    onClose();
  };
  return (
    <div className="quick" onPointerDown={(e) => e.stopPropagation()}>
      <span className="quick-label">⚡ Confier une tâche à <b>{names}</b></span>
      <input autoFocus value={value} placeholder="Ex. : prépare le point hebdo des ventes" onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onClose(); }} />
      <button className="pill gold" onClick={submit}>Lancer</button>
    </div>
  );
}

function Toasts() {
  const toasts = useOffice((s) => s.toasts);
  return <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>;
}

function Loading() {
  const { active, progress } = useProgress();
  const [done, setDone] = useState(false);
  useEffect(() => { if (!active && progress >= 100) { const id = setTimeout(() => setDone(true), 400); return () => clearTimeout(id); } }, [active, progress]);
  if (done) return null;
  return (
    <div className={`loading ${!active && progress >= 100 ? 'fade' : ''}`}>
      <div className="loading-title">HERMES <b>OFFICE</b> <i>2.5D</i></div>
      <div className="loading-bar"><span style={{ width: `${Math.round(progress)}%` }} /></div>
      <small>Ouverture du bureau… {Math.round(progress)} %</small>
    </div>
  );
}
