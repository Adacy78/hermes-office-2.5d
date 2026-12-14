// Voix — phase 0 : synthèse (speechSynthesis) et dictée (SpeechRecognition) du navigateur.
// Gratuit et sans clé. Les moteurs neuronaux locaux et les API (ElevenLabs…) arrivent en phase 3.
import { live } from '../state/live';

type Settings = { voiceMode: boolean; soundOn: boolean };
let getSettings: () => Settings = () => ({ voiceMode: false, soundOn: true });

const SENTENCE_END = /([.!?…:]+)(\s+|$)/;

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export const voice = {
  buffers: {} as Record<string, string>,
  queue: [] as { agent: string; text: string }[],
  busy: false,

  bindSettings(fn: () => Settings) { getSettings = fn; },
  get ttsSupported() { return typeof window !== 'undefined' && 'speechSynthesis' in window; },

  enabled() { const s = getSettings(); return s.voiceMode && s.soundOn && this.ttsSupported; },

  /** Reçoit le texte en streaming et lance la lecture phrase par phrase (latence minimale). */
  onDelta(agent: string, delta: string) {
    if (!this.enabled()) return;
    let buf = (this.buffers[agent] ?? '') + delta;
    let m: RegExpExecArray | null;
    while ((m = SENTENCE_END.exec(buf))) {
      const end = m.index + m[1].length;
      const sentence = buf.slice(0, end).trim();
      buf = buf.slice(end + m[2].length);
      if (sentence.length > 1) this.enqueue(agent, sentence);
    }
    this.buffers[agent] = buf;
  },

  onComplete(agent: string) {
    const rest = (this.buffers[agent] ?? '').trim();
    this.buffers[agent] = '';
    if (rest && this.enabled()) this.enqueue(agent, rest);
  },

  enqueue(agent: string, text: string) {
    this.queue.push({ agent, text });
    if (!this.busy) this.next();
  },

  frenchVoices(): SpeechSynthesisVoice[] {
    const all = window.speechSynthesis.getVoices();
    const fr = all.filter((v) => v.lang?.toLowerCase().startsWith('fr'));
    return fr.length ? fr : all;
  },

  next() {
    const item = this.queue.shift();
    if (!item) { this.busy = false; return; }
    this.busy = true;
    const u = new SpeechSynthesisUtterance(item.text);
    const voices = this.frenchVoices();
    const h = hash(item.agent);
    if (voices.length) u.voice = voices[h % voices.length];
    u.lang = u.voice?.lang ?? 'fr-FR';
    u.rate = 1.05;
    u.pitch = 0.85 + (h % 5) * 0.08; // chaque agent a un timbre un peu différent
    u.onstart = () => { live.speaking[item.agent] = true; live.speakPulse[item.agent] = performance.now(); };
    u.onboundary = () => { live.speakPulse[item.agent] = performance.now(); };
    const done = () => { live.speaking[item.agent] = false; this.next(); };
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.speak(u);
  },

  stop() {
    this.queue = [];
    this.buffers = {};
    if (this.ttsSupported) window.speechSynthesis.cancel();
    for (const k of Object.keys(live.speaking)) live.speaking[k] = false;
    this.busy = false;
  },
};

// ---------- Dictée (push-to-talk) ----------
type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void;
};

export function sttSupported() {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function startDictation(
  onText: (text: string, final: boolean) => void,
  onEnd: (error?: string) => void,
): Recognition | null {
  const w = window as unknown as Record<string, new () => Recognition>;
  const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!SR) return null;
  const r = new SR();
  r.lang = 'fr-FR';
  r.interimResults = true;
  r.continuous = true;
  let text = '';
  r.onresult = (e) => {
    let interim = '';
    text = '';
    for (let i = 0; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) text += res[0].transcript; else interim += res[0].transcript;
    }
    onText((text + interim).trim(), false);
  };
  r.onerror = (e) => onEnd(e.error);
  r.onend = () => { onText(text.trim(), true); onEnd(); };
  r.start();
  return r;
}
