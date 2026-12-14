// Client WebSocket du Bridge local, avec reconnexion automatique.
import { useEffect } from 'react';
import { authStatus, SESSION_LOST } from './auth';
import { useOffice } from '../state/store';
import type { HelloMessage, HermesEvent } from '../types';

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

class BridgeClient {
  private ws?: WebSocket;
  private pending = new Map<number, Pending>();
  private seq = 0;
  private retry = 0;
  private stopped = false;

  url() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/bridge/ws`;
  }

  connect() {
    this.stopped = false;
    const ws = new WebSocket(this.url());
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; };
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data as string));
    ws.onclose = () => {
      if (this.ws !== ws) return; // ancienne connexion (ex. double montage en développement)
      for (const p of this.pending.values()) p.reject(new Error('Bridge déconnecté'));
      this.pending.clear();
      useOffice.getState().setConnection({ status: 'offline' });
      if (this.stopped) return;
      authStatus()
        .then((s) => {
          if (this.stopped) return;
          if (!s.authenticated) {
            this.stopped = true;
            window.dispatchEvent(new Event(SESSION_LOST));
            return;
          }
          setTimeout(() => this.connect(), Math.min(8000, 800 * 2 ** this.retry++));
        })
        .catch(() => setTimeout(() => this.connect(), 3000));
    };
  }

  close() {
    this.stopped = true;
    const ws = this.ws;
    this.ws = undefined;
    ws?.close();
  }

  private onMessage(msg: Record<string, unknown>) {
    const store = useOffice.getState();
    if (msg.t === 'hello') {
      const hello = msg as unknown as HelloMessage;
      // Préférence « afficher les agents de démo » : le Bridge s'aligne sur le réglage du navigateur.
      const wantDemo = store.settings.showDemo;
      if (typeof hello.demo === 'boolean' && hello.demo !== wantDemo) {
        this.cmd('demo.set', { enabled: wantDemo }).catch(() => undefined);
      }
      store.applyHello(hello);
    }
    else if (msg.t === 'res') {
      const p = this.pending.get(msg.id as number);
      if (!p) return;
      this.pending.delete(msg.id as number);
      if (msg.ok) p.resolve(msg.data); else p.reject(new Error(String(msg.error)));
    } else if (msg.t === 'evt' && msg.type === 'run.event') {
      store.applyRunEvent(String(msg.agent), String(msg.session_id ?? ''), msg.event as HermesEvent);
    }
  }

  cmd<T = Record<string, unknown>>(op: string, params: Record<string, unknown> = {}): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) { reject(new Error('Bridge non connecté')); return; }
      const id = ++this.seq;
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ t: 'cmd', id, op, ...params }));
    });
  }
}

export const bridge = new BridgeClient();

export function useBridgeConnection() {
  useEffect(() => {
    bridge.connect();
    return () => bridge.close();
  }, []);
}

/** Envoie un message à un agent (crée la session au besoin). */
export async function sendToAgent(agentId: string, text: string) {
  const s = useOffice.getState();
  const agent = s.agents.find((a) => a.id === agentId);
  if (!agent || !text.trim()) return;
  s.addUserMessage(agentId, text.trim());
  const chat = s.chats[agentId];
  const model = agent.kind === 'hermes' ? s.settings.modelOverride.trim() : '';
  try {
    const res = await bridge.cmd<{ run_id: string; session_id: string }>('chat.send', {
      agent: agentId, text: text.trim(), session_id: chat?.sessionId, ...(model ? { model } : {}),
    });
    useOffice.getState().setRun(agentId, res.run_id, res.session_id);
  } catch (e) {
    useOffice.getState().applyRunEvent(agentId, chat?.sessionId ?? 'local', {
      event: 'run.failed', run_id: 'local', error: (e as Error).message,
    });
  }
}
