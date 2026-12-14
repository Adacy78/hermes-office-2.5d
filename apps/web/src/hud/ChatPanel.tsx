// Panneau de discussion (moitié droite) : sessions, streaming, outils, secrétaires, approbations.
import { useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { agentColor, toolLabel, useOffice } from '../state/store';
import { bridge, sendToAgent } from '../net/bridge';
import type { ChatMessage } from '../types';
import { IconClose, IconPlus, IconSend, IconStop } from './icons';

interface SessionRow {
  id: string; title?: string | null; preview?: string | null; last_active?: number; started_at?: number;
  message_count?: number; source?: string; input_tokens?: number; output_tokens?: number;
}

// Markdown des agents → HTML assaini (aucun script, liens ouverts dans un nouvel onglet).
marked.setOptions({ gfm: true, breaks: true });
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
});
function Markdown({ text }: { text: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false }) as string), [text]);
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

const nf = new Intl.NumberFormat('fr-FR');
function sessionLabel(s: SessionRow) {
  const when = s.last_active ?? s.started_at;
  const date = when ? new Date(when * 1000).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  const name = (s.title || s.preview || 'Session').replace(/\s+/g, ' ').slice(0, 34);
  const via = s.source && s.source !== 'api_server' ? ` · ${s.source}` : '';
  return `${name}${date ? ` — ${date}` : ''}${s.message_count ? ` (${s.message_count} msg)` : ''}${via}`;
}

const CHOICE_LABEL: Record<string, string> = { once: 'Autoriser une fois', session: 'Pour la session', always: 'Toujours', deny: 'Refuser' };

function toText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : (p as { text?: string })?.text ?? '')).join('');
  return '';
}

export function ChatPanel() {
  const agentId = useOffice((s) => s.chatAgent);
  const agents = useOffice((s) => s.agents);
  const agent = agents.find((a) => a.id === agentId);
  const chat = useOffice((s) => (agentId ? s.chats[agentId] : undefined));
  const rt = useOffice((s) => (agentId ? s.runtime[agentId] : undefined));
  const modelOverride = useOffice((s) => s.settings.modelOverride);
  const [text, setText] = useState('');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const live = agent?.kind === 'hermes';

  useEffect(() => {
    if (!agentId || !live) { setSessions([]); return; }
    bridge.cmd<{ sessions: SessionRow[] }>('sessions.list', { agent: agentId })
      .then((r) => setSessions(r.sessions ?? [])).catch(() => setSessions([]));
  }, [agentId, live, chat?.sessionId]);

  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' }); }, [chat?.messages]);

  if (!agent) return null;
  const color = agentColor(agent, agents.indexOf(agent));
  const running = Boolean(chat?.runId);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    if (running && chat?.runId) {
      // Tâche en cours : on glisse une consigne à l'agent au lieu de lancer une nouvelle demande.
      if (!live) { useOffice.getState().toast('Les agents de démo ne prennent pas de consigne en cours de tâche.'); return; }
      try {
        await bridge.cmd('run.steer', { agent: agent.id, run_id: chat.runId, text: t });
        useOffice.getState().pushNote(agent.id, `↪ Consigne transmise : « ${t} »`);
      } catch (e) { useOffice.getState().toast(`Consigne refusée : ${(e as Error).message}`, 'warn'); }
      return;
    }
    void sendToAgent(agent.id, t);
  };

  const newChat = async () => {
    try {
      const r = await bridge.cmd<{ session_id: string }>('chat.new', { agent: agent.id });
      useOffice.getState().setChatSession(agent.id, r.session_id, []);
    } catch (e) { useOffice.getState().toast((e as Error).message, 'error'); }
  };

  const openSession = async (sid: string) => {
    if (!sid) return;
    try {
      const r = await bridge.cmd<{ messages: { role: string; content: unknown; id?: number | string }[] }>('chat.history', { agent: agent.id, session_id: sid });
      const msgs: ChatMessage[] = (r.messages ?? [])
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m, i) => ({ id: `h${i}`, role: m.role as 'user' | 'assistant', text: toText(m.content), ts: 0, done: true }))
        .filter((m) => m.text.trim());
      useOffice.getState().setChatSession(agent.id, sid, msgs);
    } catch (e) { useOffice.getState().toast((e as Error).message, 'error'); }
  };

  const approve = async (choice: string, m: ChatMessage) => {
    try {
      await bridge.cmd('run.approve', { agent: agent.id, run_id: m.meta?.runId, choice, request_id: m.meta?.requestId });
      useOffice.getState().clearApproval(agent.id);
    } catch (e) { useOffice.getState().toast((e as Error).message, 'error'); }
  };

  const stop = () => { if (chat?.runId) bridge.cmd('run.stop', { agent: agent.id, run_id: chat.runId }).catch(() => undefined); };

  return (
    <aside className="side-panel chat-panel" onPointerDown={(e) => e.stopPropagation()}>
      <header className="panel-head">
        <span className="chat-avatar" style={{ background: color }}>{agent.name[0]}</span>
        <div className="chat-title clickable" title="Ouvrir la fiche de l’agent" onClick={() => useOffice.getState().openPanel('sheet', agent.id)}>
          <b>{agent.name} <span className="sheet-link">fiche ›</span></b>
          <small>{agent.role}{agent.model ? ` · ${modelOverride && live ? modelOverride : agent.model}` : ''}</small>
        </div>
        <button className="icon-btn" title="Fermer (Échap)" onClick={() => useOffice.getState().openPanel('none')}><IconClose /></button>
      </header>

      <div className="chat-tools">
        <button className="pill" onClick={newChat}><IconPlus width={16} height={16} /> Nouveau chat</button>
        {live && (
          <select className="pill" value={chat?.sessionId ?? ''} onChange={(e) => openSession(e.target.value)}>
            <option value="">{chat?.sessionId ? 'Session en cours' : 'Historique des sessions…'}</option>
            {sessions.map((s) => <option key={s.id} value={s.id}>{sessionLabel(s)}</option>)}
          </select>
        )}
        {agent.kind === 'demo' && <span className="hint">Agent de démonstration (simulé, 0 token)</span>}
      </div>

      <div className="chat-list" ref={list}>
        {!chat?.messages.length && (
          <div className="chat-empty">
            {agent.soul ? <p className="soul">« {agent.soul} »</p> : null}
            <p>Écris à {agent.name}, ou maintiens 🎤 pour lui parler.</p>
          </div>
        )}
        {chat?.messages.map((m) => <Message key={m.id} m={m} onApprove={approve} />)}
        {rt?.status === 'thinking' && running && <div className="msg typing"><span /><span /><span /></div>}
      </div>

      <footer className="composer">
        <textarea
          value={text}
          placeholder={running ? `Consigne pour la tâche en cours de ${agent.name}…` : `Message à ${agent.name}…`}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        <button className="send" title={running ? 'Envoyer une consigne (Entrée)' : 'Envoyer (Entrée)'} onClick={send}><IconSend /></button>
        {running && <button className="send stop" title="Arrêter la tâche" onClick={stop}><IconStop /></button>}
      </footer>
    </aside>
  );
}

function Message({ m, onApprove }: { m: ChatMessage; onApprove: (choice: string, m: ChatMessage) => void }) {
  if (m.role === 'tool') {
    const err = Boolean(m.meta?.error);
    return (
      <div className={`msg tool ${m.done ? (err ? 'err' : 'ok') : 'run'}`}>
        <span className="tool-name">{toolLabel(m.tool)}</span>
        {m.text && <span className="tool-prev">{m.text}</span>}
        <span className="tool-state">{m.done ? (err ? '✗' : `✓ ${m.meta?.duration ?? ''}s`) : '…'}</span>
      </div>
    );
  }
  if (m.role === 'subagent') {
    const st = String(m.meta?.status ?? 'running');
    return (
      <div className={`msg subagent st-${st}`}>
        <div className="sub-head">📝 Secrétaire · {st === 'running' ? 'au travail' : st === 'completed' ? 'compte rendu remis' : st}</div>
        <div className="sub-goal">{m.text}</div>
        {typeof m.meta?.summary === 'string' && <div className="sub-sum">{m.meta.summary}</div>}
      </div>
    );
  }
  if (m.role === 'approval') {
    const choices = (m.meta?.choices as string[] | undefined) ?? ['once', 'deny'];
    return (
      <div className="msg approval">
        <div className="sub-head">⚠ Autorisation requise</div>
        {typeof m.meta?.description === 'string' && <div>{m.meta.description}</div>}
        {m.text && <pre>{m.text}</pre>}
        <div className="approval-btns">
          {choices.map((c) => <button key={c} className={c === 'deny' ? 'deny' : ''} onClick={() => onApprove(c, m)}>{CHOICE_LABEL[c] ?? c}</button>)}
        </div>
      </div>
    );
  }
  if (m.role === 'system') return <div className="msg note">{m.text}</div>;
  // Certains modèles commencent leur réponse par des sauts de ligne : on les retire à l'affichage.
  const text = m.text.replace(/^\s+/, '');
  if (m.role === 'assistant') {
    const usage = m.meta?.usage as { input_tokens?: number; output_tokens?: number } | undefined;
    return (
      <div className="msg assistant">
        {text ? <Markdown text={text} /> : '…'}
        {m.done && usage && (usage.input_tokens || usage.output_tokens) ? (
          <div className="msg-usage" title="Tokens envoyés au modèle (contexte, outils, historique) · tokens générés">
            {nf.format(usage.input_tokens ?? 0)} tokens envoyés · {nf.format(usage.output_tokens ?? 0)} générés
          </div>
        ) : null}
      </div>
    );
  }
  return <div className={`msg ${m.role}`}>{text}</div>;
}
