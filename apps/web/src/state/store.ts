// État global de l'application (zustand) + « metteur en scène » qui traduit
// les événements Hermes en états visuels d'agents et en messages de chat.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  AgentInfo, AgentRuntime, ChatMessage, ChatState, HelloMessage, HermesEvent, MapManifest, Seat,
} from '../types';
import { voice } from '../voice/speech';

export type ViewMode = 'iso' | 'pov';
export type Panel = 'none' | 'settings' | 'chat' | 'roster' | 'recruit' | 'sheet';
export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  quality: Quality;
  showFps: boolean;
  wallCut: boolean;
  cutHeight: number;
  voiceMode: boolean;
  soundOn: boolean;
  lookSensitivity: number;
  invertY: boolean;
  efficientMode: boolean;
  modelOverride: string;
  showDemo: boolean;
  onboardingDone: boolean;
  povTried: boolean;
}

export interface Toast { id: number; text: string; kind: 'info' | 'warn' | 'error' }
export interface ActivityLine { ts: number; agent: string; text: string }

interface ConnectionInfo {
  status: 'connecting' | 'online' | 'offline';
  mode?: 'live' | 'demo';
  hermesVersion?: string;
  hermesConfigured?: boolean;
  features?: Record<string, boolean>;
  bridgeVersion?: string;
}

interface OfficeState {
  map?: MapManifest;
  connection: ConnectionInfo;
  agents: AgentInfo[];
  runtime: Record<string, AgentRuntime>;
  chats: Record<string, ChatState>;
  seatOf: Record<string, string>;
  placement: Record<string, string>;
  meeting: boolean;
  selection: string[];
  focusIndex: number;
  view: ViewMode;
  panel: Panel;
  chatAgent?: string;
  settings: Settings;
  activity: ActivityLine[];
  completed: { agent: string; text: string; ts: number }[];
  toasts: Toast[];

  setMap(map: MapManifest): void;
  setConnection(patch: Partial<ConnectionInfo>): void;
  applyHello(h: HelloMessage): void;
  applyRunEvent(agent: string, sessionId: string, ev: HermesEvent): void;
  addUserMessage(agent: string, text: string): void;
  pushNote(agent: string, text: string): void;
  setChatSession(agent: string, sessionId: string | undefined, messages?: ChatMessage[]): void;
  setRun(agent: string, runId: string, sessionId: string): void;
  clearApproval(agent: string): void;
  select(ids: string[]): void;
  toggleSelect(id: string): void;
  setFocusIndex(i: number): void;
  setView(v: ViewMode): void;
  openPanel(p: Panel, chatAgent?: string): void;
  updateSettings(patch: Partial<Settings>): void;
  assignSeat(agentId: string, seatId: string | undefined): void;
  toggleMeeting(): void;
  toggleRest(ids: string[]): void;
  toast(text: string, kind?: Toast['kind']): void;
  dismissToast(id: number): void;
}

const DEFAULT_SEATS: Record<string, string> = {
  default: 'DIR-1',
  'demo-nova': 'OS-1',
  'demo-iris': 'OS-2',
  'demo-leo': 'OS-3',
  'demo-sage': 'OS-4',
  'demo-echo': 'ACC-1',
  nova: 'OS-1',
  iris: 'OS-2',
  leo: 'OS-3',
  sage: 'OS-4',
  echo: 'ACC-1',
};

const PALETTE = ['#e9c46a', '#4f8cff', '#ff6fae', '#ffb347', '#55d6a5', '#b48cff', '#5ad1e6', '#ff7a59'];

export function agentColor(a: AgentInfo, index = 0): string {
  return a.color ?? PALETTE[index % PALETTE.length];
}

const newRuntime = (): AgentRuntime => ({ status: 'idle', secretaries: [], lastActivity: 0 });
let msgSeq = 0;
const mid = () => `m${Date.now().toString(36)}${(msgSeq++).toString(36)}`;
let toastSeq = 0;

function workSeats(map?: MapManifest): Seat[] {
  return map ? map.seats.filter((s) => s.type === 'desk' || s.type === 'reception') : [];
}

/** Attribue un poste libre aux agents qui n'en ont pas encore. */
function autoAssign(agents: AgentInfo[], seatOf: Record<string, string>, map?: MapManifest) {
  const next = { ...seatOf };
  const seats = workSeats(map);
  const validIds = new Set(seats.map((s) => s.id));
  const real = agents.filter((a) => a.kind === 'hermes');
  const demo = agents.filter((a) => a.kind === 'demo');
  // Un vrai agent sans poste récupère celui d'un figurant de démo.
  for (const a of real) {
    if (next[a.id] && validIds.has(next[a.id])) continue;
    const held = new Set(real.map((r) => next[r.id]).filter(Boolean));
    const pref = DEFAULT_SEATS[a.id];
    const seat = pref && validIds.has(pref) && !held.has(pref) ? pref : seats.find((s) => !held.has(s.id))?.id;
    if (!seat) continue;
    for (const d of demo) if (next[d.id] === seat) delete next[d.id];
    next[a.id] = seat;
  }
  const used = new Set(Object.entries(next).filter(([a]) => agents.some((x) => x.id === a)).map(([, s]) => s));
  for (const a of [...real, ...demo]) {
    if (next[a.id] && validIds.has(next[a.id])) continue;
    const pref = DEFAULT_SEATS[a.id];
    const seat = pref && !used.has(pref) && validIds.has(pref) ? pref : seats.find((s) => !used.has(s.id))?.id;
    if (seat) { next[a.id] = seat; used.add(seat); } else delete next[a.id];
  }
  return next;
}

function shorten(s: unknown, n = 90): string {
  const str = typeof s === 'string' ? s : s == null ? '' : JSON.stringify(s);
  return str.length > n ? `${str.slice(0, n - 1)}…` : str;
}

export const TOOL_LABELS: Record<string, string> = {
  terminal: 'Terminal', execute_code: 'Exécute du code', web_search: 'Recherche web', web_extract: 'Lecture web',
  read_file: 'Lit un fichier', write_file: 'Écrit un fichier', patch: 'Modifie un fichier', search_files: 'Cherche des fichiers',
  image_generate: "Génère une image", vision_analyze: 'Analyse une image', memory: 'Note en mémoire',
  skill_manage: 'Écrit une compétence', todo_list: 'Met à jour ses tâches', delegate_task: 'Délègue',
  send_message: 'Envoie un message', session_search: 'Fouille les archives', cronjob_manage: 'Planifie',
  clarify: 'Pose une question', text_to_speech: 'Parle', browser_exec: 'Navigue sur le web',
};
const SOURCE_LABELS: Record<string, string> = {
  cli: 'le terminal', tui: 'le terminal', telegram: 'Telegram', discord: 'Discord', slack: 'Slack', whatsapp: 'WhatsApp',
  signal: 'Signal', email: 'l’email', cron: 'une tâche planifiée', api_server: 'l’API',
};
export const toolLabel = (t?: string) => (t ? TOOL_LABELS[t] ?? t : '');

export const useOffice = create<OfficeState>()(
  persist(
    (set, get) => ({
      connection: { status: 'connecting' },
      agents: [],
      runtime: {},
      chats: {},
      seatOf: {},
      placement: {},
      meeting: false,
      selection: [],
      focusIndex: 0,
      view: 'iso',
      panel: 'none',
      settings: {
        quality: 'high', showFps: true, wallCut: true, cutHeight: 5.0, voiceMode: false, soundOn: true,
        lookSensitivity: 1, invertY: false, efficientMode: false, modelOverride: '', showDemo: true, onboardingDone: false, povTried: false,
      },
      activity: [],
      completed: [],
      toasts: [],

      setMap: (map) => set((s) => ({ map, seatOf: autoAssign(s.agents, s.seatOf, map) })),
      setConnection: (patch) => set((s) => ({ connection: { ...s.connection, ...patch } })),

      applyHello: (h) => set((s) => {
        const runtime = { ...s.runtime };
        for (const a of h.agents) runtime[a.id] ??= newRuntime();
        const selection = s.selection.filter((id) => h.agents.some((a) => a.id === id));
        return {
          agents: h.agents,
          runtime,
          selection: selection.length ? selection : h.agents[0] ? [h.agents[0].id] : [],
          seatOf: autoAssign(h.agents, s.seatOf, s.map),
          connection: {
            status: 'online', mode: h.mode, hermesVersion: h.hermes?.version, features: h.hermes?.features,
            hermesConfigured: h.hermesConfigured, bridgeVersion: h.bridge,
          },
        };
      }),

      applyRunEvent: (agent, sessionId, ev) => {
        const s = get();
        if (!s.agents.some((a) => a.id === agent)) return;
        const rt: AgentRuntime = { ...(s.runtime[agent] ?? newRuntime()) };
        const chat: ChatState = { ...(s.chats[agent] ?? { messages: [] }) };
        const msgs = [...chat.messages];
        const now = Date.now();
        const name = s.agents.find((a) => a.id === agent)?.name ?? agent;
        const ambient = !sessionId; // activité autonome (vie de bureau) : pas de chat
        let activityText: string | undefined;
        let completed = s.completed;
        // Activité venue d'un autre canal (CLI, Telegram…), signalée par le plugin Hermes.
        const source = typeof ev.source === 'string' ? SOURCE_LABELS[ev.source] ?? ev.source : undefined;
        if (source && rt.runId && !rt.runId.startsWith('ext_')) return; // le travail lancé ici reste prioritaire
        rt.lastActivity = now;
        const lastAssistant = () => {
          for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'assistant' && !msgs[i].done) return i;
          return -1;
        };

        switch (ev.event) {
          case 'run.started':
            rt.status = 'thinking'; rt.runId = ev.run_id; rt.resting = false;
            if (!ambient) chat.runId = ev.run_id;
            if (source) activityText = `travaille via ${source}${ev.preview ? ` : ${shorten(ev.preview, 60)}` : ''}`;
            break;
          case 'message.delta': {
            const delta = String(ev.delta ?? '');
            rt.status = 'speaking';
            let i = lastAssistant();
            if (i < 0) { msgs.push({ id: mid(), role: 'assistant', text: '', ts: now }); i = msgs.length - 1; }
            msgs[i] = { ...msgs[i], text: msgs[i].text + delta };
            rt.bubble = msgs[i].text; rt.bubbleAt = now;
            voice.onDelta(agent, delta);
            break;
          }
          case 'tool.started': {
            rt.status = 'working'; rt.tool = String(ev.tool ?? ''); rt.toolPreview = shorten(ev.preview, 70);
            activityText = `${toolLabel(rt.tool)}${rt.toolPreview ? ` — ${rt.toolPreview}` : ''}`;
            if (!ambient) msgs.push({ id: mid(), role: 'tool', text: rt.toolPreview ?? '', tool: rt.tool, ts: now, meta: { runId: ev.run_id } });
            break;
          }
          case 'tool.completed': {
            const tool = String(ev.tool ?? '');
            for (let i = msgs.length - 1; i >= 0; i--) {
              if (msgs[i].role === 'tool' && msgs[i].tool === tool && !msgs[i].done) {
                msgs[i] = { ...msgs[i], done: true, meta: { ...msgs[i].meta, duration: ev.duration, error: ev.error } };
                break;
              }
            }
            rt.status = 'thinking'; rt.tool = undefined; rt.toolPreview = undefined;
            break;
          }
          case 'subagent.start': {
            const goal = shorten(ev.goal, 120);
            const id = String(ev.subagent_id ?? mid());
            rt.secretaries = [...rt.secretaries.filter((x) => x.id !== id),
              { id, goal, status: 'running', startedAt: now, slot: Number(ev.task_index ?? rt.secretaries.length) }];
            activityText = `appelle une secrétaire : ${goal}`;
            msgs.push({ id: mid(), role: 'subagent', text: goal, ts: now, meta: { subagentId: id, status: 'running' } });
            break;
          }
          case 'subagent.complete': {
            const id = String(ev.subagent_id ?? '');
            const ok = (ev.status ?? 'completed') === 'completed';
            rt.secretaries = rt.secretaries.map((x) => x.id === id
              ? { ...x, status: ok ? 'completed' : 'failed', endedAt: now, summary: shorten(ev.summary, 200) } : x);
            for (let i = msgs.length - 1; i >= 0; i--) {
              if (msgs[i].role === 'subagent' && msgs[i].meta?.subagentId === id) {
                msgs[i] = { ...msgs[i], meta: { ...msgs[i].meta, status: ev.status, summary: ev.summary, duration: ev.duration_seconds, cost: ev.cost_usd } };
                break;
              }
            }
            activityText = `reçoit un compte rendu (${ok ? 'réussi' : 'échec'})`;
            // La secrétaire repart après avoir remis son dossier.
            setTimeout(() => set((st) => {
              const r = st.runtime[agent];
              return r ? { runtime: { ...st.runtime, [agent]: { ...r, secretaries: r.secretaries.filter((x) => x.id !== id) } } } : {};
            }), 4500);
            break;
          }
          case 'approval.request':
            rt.status = 'waiting';
            rt.approval = {
              runId: ev.run_id, requestId: ev.request_id as string | undefined, command: shorten(ev.command, 400),
              description: (ev.description as string) ?? (ev.reason as string), choices: (ev.choices as string[]) ?? ['once', 'deny'],
            };
            activityText = 'attend ton autorisation';
            msgs.push({ id: mid(), role: 'approval', text: rt.approval.command ?? '', ts: now, meta: { ...rt.approval } });
            get().toast(`${name} demande une autorisation`, 'warn');
            break;
          case 'approval.responded':
            rt.approval = undefined; rt.status = 'working';
            break;
          case 'run.completed': {
            const i = lastAssistant();
            const output = String(ev.output ?? '');
            const usage = ev.usage as Record<string, number> | undefined;
            if (i >= 0) msgs[i] = { ...msgs[i], done: true, text: msgs[i].text || output, meta: { ...msgs[i].meta, usage } };
            else if (output && !ambient) msgs.push({ id: mid(), role: 'assistant', text: output, ts: now, done: true, meta: { usage } });
            rt.status = 'idle'; rt.runId = undefined; rt.tool = undefined; rt.approval = undefined;
            if (!ambient) {
              chat.runId = undefined;
              completed = [{ agent, text: shorten(output || 'Tâche terminée', 60), ts: now }, ...completed].slice(0, 8);
            }
            if (source) {
              activityText = `a répondu via ${source}`;
              if (output) { rt.bubble = output; rt.bubbleAt = now; }
              completed = [{ agent, text: shorten(output || `Réponse ${source}`, 60), ts: now }, ...completed].slice(0, 8);
            }
            voice.onComplete(agent);
            break;
          }
          case 'run.failed':
          case 'run.cancelled': {
            const failed = ev.event === 'run.failed';
            const i = lastAssistant();
            if (i >= 0) msgs[i] = { ...msgs[i], done: true };
            if (failed && !ambient) msgs.push({ id: mid(), role: 'error', text: shorten(ev.error, 300) || 'Échec du run', ts: now });
            rt.status = failed ? 'error' : 'idle'; rt.runId = undefined; rt.tool = undefined; rt.approval = undefined;
            if (!ambient) chat.runId = undefined;
            activityText = failed ? 'rencontre une erreur' : 'arrête sa tâche';
            if (failed) setTimeout(() => set((st) => {
              const r = st.runtime[agent];
              return r && r.status === 'error' ? { runtime: { ...st.runtime, [agent]: { ...r, status: 'idle' } } } : {};
            }), 6000);
            voice.onComplete(agent);
            break;
          }
          default:
            return;
        }
        if (!ambient && sessionId) chat.sessionId = sessionId;
        chat.messages = msgs;
        const activity = activityText
          ? [{ ts: now, agent, text: activityText }, ...s.activity].slice(0, 40) : s.activity;
        // Un agent qui reçoit du travail se réveille et retourne à son poste.
        const placement = { ...s.placement };
        if (ev.event === 'run.started' && placement[agent]?.startsWith('TER-')) delete placement[agent];
        set({
          runtime: { ...s.runtime, [agent]: rt },
          chats: ambient ? s.chats : { ...s.chats, [agent]: chat },
          activity, placement, completed,
        });
      },

      addUserMessage: (agent, text) => set((s) => {
        const chat = s.chats[agent] ?? { messages: [] };
        return { chats: { ...s.chats, [agent]: { ...chat, messages: [...chat.messages, { id: mid(), role: 'user', text, ts: Date.now(), done: true }] } } };
      }),
      pushNote: (agent, text) => set((s) => {
        const chat = s.chats[agent] ?? { messages: [] };
        return { chats: { ...s.chats, [agent]: { ...chat, messages: [...chat.messages, { id: mid(), role: 'system', text, ts: Date.now(), done: true }] } } };
      }),
      setChatSession: (agent, sessionId, messages) => set((s) => ({
        chats: { ...s.chats, [agent]: { sessionId, messages: messages ?? [], runId: undefined } },
      })),
      setRun: (agent, runId, sessionId) => set((s) => {
        const chat = s.chats[agent] ?? { messages: [] };
        return { chats: { ...s.chats, [agent]: { ...chat, runId, sessionId } } };
      }),
      clearApproval: (agent) => set((s) => {
        const r = s.runtime[agent];
        return r ? { runtime: { ...s.runtime, [agent]: { ...r, approval: undefined, status: 'working' } } } : {};
      }),

      select: (ids) => set({ selection: ids }),
      toggleSelect: (id) => set((s) => ({
        selection: s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id],
      })),
      setFocusIndex: (i) => set((s) => {
        const n = s.agents.length;
        if (!n) return {};
        const idx = ((i % n) + n) % n;
        return { focusIndex: idx, selection: [s.agents[idx].id] };
      }),
      setView: (view) => set((s) => ({ view, settings: view === 'pov' && !s.settings.povTried ? { ...s.settings, povTried: true } : s.settings })),
      openPanel: (panel, chatAgent) => set((s) => ({ panel, chatAgent: chatAgent ?? s.chatAgent })),
      updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),

      assignSeat: (agentId, seatId) => set((s) => {
        const seatOf = { ...s.seatOf };
        if (seatId) {
          const holder = Object.keys(seatOf).find((a) => seatOf[a] === seatId && a !== agentId);
          const previous = seatOf[agentId];
          if (holder) { if (previous) seatOf[holder] = previous; else delete seatOf[holder]; }
          seatOf[agentId] = seatId;
        } else delete seatOf[agentId];
        return { seatOf };
      }),

      toggleMeeting: () => set((s) => {
        if (s.meeting) {
          const placement = Object.fromEntries(Object.entries(s.placement).filter(([, v]) => !v.startsWith('REU-')));
          return { meeting: false, placement, activity: [{ ts: Date.now(), agent: '', text: 'Fin de réunion : retour aux postes' }, ...s.activity] };
        }
        const seats = (s.map?.seats ?? []).filter((x) => x.type === 'meeting');
        // Le profil Hermes principal préside (bout de table, REU-3), les autres s'installent autour.
        const order = [...s.agents].sort((a, b) => (a.id === 'default' ? -1 : b.id === 'default' ? 1 : 0));
        const head = seats.find((x) => x.id === 'REU-3') ?? seats[0];
        const rest = seats.filter((x) => x !== head);
        const placement: Record<string, string> = { ...s.placement };
        order.forEach((a, i) => {
          const seat = i === 0 ? head : rest[i - 1];
          if (seat) placement[a.id] = seat.id;
        });
        const runtime = Object.fromEntries(Object.entries(s.runtime).map(([k, r]) => [k, { ...r, resting: false, status: r.status === 'resting' ? 'idle' as const : r.status }]));
        return { meeting: true, placement, runtime, activity: [{ ts: Date.now(), agent: '', text: 'Rassemblement en salle de réunion !' }, ...s.activity] };
      }),

      toggleRest: (ids) => set((s) => {
        const targets = ids.length ? ids : s.agents.map((a) => a.id);
        const anyAwake = targets.some((id) => !s.runtime[id]?.resting);
        const runtime = { ...s.runtime };
        const placement = { ...s.placement };
        const lounges = (s.map?.seats ?? []).filter((x) => x.type === 'lounge').map((x) => x.id);
        const freeLounges = lounges.filter((l) => !Object.values(placement).includes(l));
        for (const id of targets) {
          const r = runtime[id] ?? newRuntime();
          if (anyAwake) {
            if (r.runId) continue; // on ne coupe pas un agent en plein travail
            runtime[id] = { ...r, resting: true, status: 'resting' };
            const l = freeLounges.shift();
            if (l && !s.meeting) placement[id] = l;
          } else {
            runtime[id] = { ...r, resting: false, status: 'idle' };
            if (placement[id]?.startsWith('TER-')) delete placement[id];
          }
        }
        return {
          runtime, placement,
          activity: [{ ts: Date.now(), agent: '', text: anyAwake ? 'Pause : les agents vont se reposer' : 'Réveil : retour au travail' }, ...s.activity],
        };
      }),

      toast: (text, kind = 'info') => {
        const id = ++toastSeq;
        set((s) => ({ toasts: [...s.toasts, { id, text, kind }].slice(-4) }));
        setTimeout(() => get().dismissToast(id), 4200);
      },
      dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    }),
    {
      name: 'hermes-office',
      partialize: (s) => ({ seatOf: s.seatOf, settings: s.settings }),
      // Fusion profonde des réglages : une nouvelle option garde sa valeur par défaut
      // même si le navigateur a sauvegardé des réglages d'une version précédente.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<OfficeState>;
        return { ...current, ...p, settings: { ...current.settings, ...(p.settings ?? {}) } };
      },
    },
  ),
);

/** Siège actuellement occupé par un agent (placement temporaire > poste attitré). */
export function currentSeatId(s: Pick<OfficeState, 'placement' | 'seatOf'>, agentId: string) {
  return s.placement[agentId] ?? s.seatOf[agentId];
}
