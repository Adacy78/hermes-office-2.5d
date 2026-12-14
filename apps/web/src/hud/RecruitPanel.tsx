// Recrutement : chaque agent recruté devient un vrai profil Hermes (config clonée + personnalité SOUL.md).
import { useEffect, useState } from 'react';
import { useOffice } from '../state/store';
import { live } from '../state/live';
import { bridge } from '../net/bridge';
import type { AgentInfo, AgentTemplate } from '../types';
import { IconClose } from './icons';

export function RecruitPanel() {
  const [templates, setTemplates] = useState<AgentTemplate[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mode = useOffice((s) => s.connection.mode);
  const agents = useOffice((s) => s.agents);
  const map = useOffice((s) => s.map);
  const seatOf = useOffice((s) => s.seatOf);
  const showDemo = useOffice((s) => s.settings.showDemo);

  const realCount = agents.filter((a) => a.kind === 'hermes').length;
  const desks = (map?.seats ?? []).filter((s) => s.type === 'desk' || s.type === 'reception').length;
  const realSeated = agents.filter((a) => a.kind === 'hermes' && seatOf[a.id]).length;

  useEffect(() => {
    bridge.cmd<{ templates: AgentTemplate[] }>('agents.templates')
      .then((r) => setTemplates(r.templates)).catch((e: Error) => setError(e.message));
  }, [agents.length]);

  const recruit = async (t: AgentTemplate) => {
    setBusy(t.id); setError(null);
    try {
      const r = await bridge.cmd<{ agent: AgentInfo }>('agents.create', { template: t.id });
      const st = useOffice.getState();
      st.toast(`${r.agent.name} a rejoint l’équipe ! (profil Hermes « ${r.agent.id} »)`);
      // On laisse au nouvel agent le temps d'apparaître, puis on le présente.
      setTimeout(() => {
        const s2 = useOffice.getState();
        const idx = s2.agents.findIndex((a) => a.id === r.agent.id);
        if (idx >= 0) { s2.setFocusIndex(idx); live.focusRequest = { agentId: r.agent.id, at: Date.now() }; }
      }, 900);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <aside className="side-panel recruit-panel" onPointerDown={(e) => e.stopPropagation()}>
      <header className="panel-head">
        <div className="chat-title">
          <b>Recruter un agent</b>
          <small>Chaque recrue devient un vrai profil Hermes : même modèle et mêmes clés que ton agent principal, avec sa propre personnalité.</small>
        </div>
        <button className="icon-btn" title="Fermer (Échap)" onClick={() => useOffice.getState().openPanel('none')}><IconClose /></button>
      </header>
      <div className="panel-body">
        <div className="recruit-stats">
          <span><b>{realCount}</b> agent{realCount > 1 ? 's' : ''} Hermes</span>
          <span><b>{realSeated}/{desks}</b> postes occupés par de vrais agents</span>
          {showDemo && <span className="muted">Les figurants de démo cèdent leur poste aux vrais agents.</span>}
        </div>
        {mode !== 'live' && <div className="status-card warn"><b>Hermes n’est pas connecté</b><small>Le recrutement crée de vrais profils : lance d’abord « hermes gateway run ».</small></div>}
        {error && <div className="status-card ko"><b>Recrutement impossible</b><small>{error}</small></div>}
        {!templates && !error && <p className="muted">Chargement des rôles…</p>}
        <div className="recruit-grid">
          {templates?.map((t) => (
            <div key={t.id} className={`recruit-card ${t.taken ? 'taken' : ''}`}>
              <div className="recruit-head">
                <span className="card-avatar" style={{ background: t.color }}>{t.name[0]}</span>
                <span><b>{t.name}</b><small>{t.role}</small></span>
              </div>
              <p>{t.description}</p>
              <p className="soul">« {t.soulPreview} »</p>
              <button
                className={`pill ${t.taken ? '' : 'gold'}`}
                disabled={t.taken || busy !== null || mode !== 'live'}
                onClick={() => recruit(t)}
              >
                {t.taken ? 'Déjà dans l’équipe' : busy === t.id ? 'Recrutement…' : 'Recruter'}
              </button>
            </div>
          ))}
        </div>
        <small className="muted">Tu peux supprimer un agent plus tard avec « hermes profile delete &lt;id&gt; ». La fiche agent complète (personnalité, modèle, outils) arrive en phase 2.</small>
      </div>
    </aside>
  );
}
