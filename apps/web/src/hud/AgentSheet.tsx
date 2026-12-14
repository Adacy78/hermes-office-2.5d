// Fiche agent (« dossier RH ») : identité, cerveau (modèle), personnalité SOUL.md, suppression.
import { useEffect, useState } from 'react';
import { agentColor, useOffice } from '../state/store';
import { bridge } from '../net/bridge';
import type { AgentInfo } from '../types';
import { IconClose } from './icons';

interface Detail extends AgentInfo { soulFull: string; fallbacks: (string | null)[] }

// Suggestions (le choix reste libre : n'importe quel identifiant de modèle de ton fournisseur).
const MODEL_SUGGESTIONS = [
  'nvidia/nemotron-3.5-super-vl:free', 'meta/muse-ember-1.1:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'openrouter/free',
  'anthropic/claude-sonnet-5.5', 'anthropic/claude-opus-5.5', 'anthropic/claude-haiku-5.5',
];

export function AgentSheet() {
  const agentId = useOffice((s) => s.chatAgent);
  const agents = useOffice((s) => s.agents);
  const agent = agents.find((a) => a.id === agentId);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [form, setForm] = useState({ name: '', role: '', model: '', soul: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  useEffect(() => {
    setDetail(null); setError(null); setConfirm(null);
    if (!agent || agent.kind !== 'hermes') return;
    bridge.cmd<{ agent: Detail }>('agents.get', { agent: agent.id })
      .then((r) => {
        setDetail(r.agent);
        setForm({ name: r.agent.name, role: r.agent.role, model: r.agent.model ?? '', soul: r.agent.soulFull });
      })
      .catch((e: Error) => setError(e.message));
  }, [agent?.id, agent?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!agent) return null;
  const color = agentColor(agent, agents.indexOf(agent));
  const close = () => useOffice.getState().openPanel('none');

  const changes: Record<string, string> = {};
  if (detail) {
    if (form.name.trim() !== detail.name) changes.name = form.name;
    if (form.role.trim() !== detail.role) changes.role = form.role;
    if (form.model.trim() !== (detail.model ?? '')) changes.model = form.model;
    if (form.soul.trim() !== detail.soulFull.trim()) changes.soul = form.soul;
  }
  const dirty = Object.keys(changes).length > 0;

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const r = await bridge.cmd<{ agent: Detail }>('agents.update', { agent: agent.id, ...changes });
      setDetail(r.agent);
      setForm({ name: r.agent.name, role: r.agent.role, model: r.agent.model ?? '', soul: r.agent.soulFull });
      useOffice.getState().toast(`Fiche de ${r.agent.name} enregistrée${changes.soul ? ' (nouvelle personnalité active au prochain chat)' : ''}.`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true); setError(null);
    try {
      const r = await bridge.cmd<{ deleted: string; export: string; cleanup: string }>('agents.delete', { agent: agent.id, confirm: confirm });
      useOffice.getState().toast(`${agent.name} a quitté l’équipe. Sauvegarde : ${r.export || 'profile-exports/'}`
        + (r.cleanup === 'différé' ? ' — ses derniers fichiers seront effacés au prochain redémarrage du gateway.' : ''));
      close();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return (
    <aside className="side-panel sheet-panel" onPointerDown={(e) => e.stopPropagation()}>
      <header className="panel-head">
        <span className="chat-avatar" style={{ background: color }}>{agent.name[0]}</span>
        <div className="chat-title">
          <b>Fiche de {agent.name}</b>
          <small>{agent.kind === 'hermes' ? `Profil Hermes « ${agent.id} »` : 'Figurant de démonstration (simulé)'}</small>
        </div>
        <button className="icon-btn" title="Fermer (Échap)" onClick={close}><IconClose /></button>
      </header>
      <div className="panel-body">
        {agent.kind === 'demo' ? (
          <>
            <p className="muted">{agent.name} est un figurant simulé : il anime le bureau sans consommer de tokens et n’a pas de réglages.</p>
            <button className="pill gold" onClick={() => useOffice.getState().openPanel('recruit')}>Recruter un vrai agent pour ce rôle</button>
          </>
        ) : !detail ? (
          error ? <div className="status-card ko"><b>Fiche indisponible</b><small>{error}</small></div> : <p className="muted">Chargement…</p>
        ) : (
          <>
            <section className="sheet-section">
              <h4>Identité</h4>
              <label className="field"><span>Nom affiché</span><input className="text" value={form.name} maxLength={40} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label className="field"><span>Rôle (court)</span><input className="text" value={form.role} maxLength={60} onChange={(e) => setForm({ ...form, role: e.target.value })} /></label>
              {detail.description && <small className="muted">Description utilisée par Hermes pour router les tâches : {detail.description}</small>}
            </section>
            <section className="sheet-section">
              <h4>Cerveau</h4>
              <label className="field">
                <span>Modèle <small>(choix libre, via {detail.provider || 'ton fournisseur'})</small></span>
                <input className="text" list="model-suggestions" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
                <datalist id="model-suggestions">{MODEL_SUGGESTIONS.map((m) => <option key={m} value={m} />)}</datalist>
              </label>
              {detail.fallbacks.length > 0 && <small className="muted">Secours en cas de saturation : {detail.fallbacks.filter(Boolean).join(' → ')}</small>}
            </section>
            <section className="sheet-section">
              <h4>Personnalité <small>(SOUL.md — premier bloc du prompt système)</small></h4>
              <textarea className="soul-editor" value={form.soul} onChange={(e) => setForm({ ...form, soul: e.target.value })} spellCheck />
              <small className="muted">L’ancienne version est conservée dans l’historique local à chaque enregistrement.</small>
            </section>
            {error && <div className="status-card ko"><b>Erreur</b><small>{error}</small></div>}
            <div className="sheet-actions">
              <button className="pill" onClick={() => useOffice.getState().openPanel('chat', agent.id)}>Discuter</button>
              <span style={{ flex: 1 }} />
              <button className="pill" disabled={!dirty || busy} onClick={() => detail && setForm({ name: detail.name, role: detail.role, model: detail.model ?? '', soul: detail.soulFull })}>Annuler</button>
              <button className="pill gold" disabled={!dirty || busy} onClick={save}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
            </div>
            {agent.id !== 'default' && (
              <section className="sheet-section danger">
                <h4>Zone sensible</h4>
                {confirm === null ? (
                  <button className="pill" onClick={() => setConfirm('')}>Supprimer cet agent…</button>
                ) : (
                  <>
                    <small>Le profil Hermes « {agent.id} » sera d’abord exporté (archive sans clés dans profile-exports), puis supprimé avec sa mémoire et ses sessions. Tape <b>{agent.id}</b> pour confirmer.</small>
                    <div className="sheet-actions">
                      <input className="text" autoFocus value={confirm} placeholder={agent.id} onChange={(e) => setConfirm(e.target.value)} />
                      <button className="pill danger-btn" disabled={confirm !== agent.id || busy} onClick={remove}>Supprimer</button>
                      <button className="pill" onClick={() => setConfirm(null)}>Annuler</button>
                    </div>
                  </>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
