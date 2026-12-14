// Carrousel de sélection (bas centre) : cases en perspective, case active en or, sélection multiple.
import { useEffect, useRef } from 'react';
import { agentColor, useOffice } from '../state/store';
import { live } from '../state/live';

const STATUS_LABEL: Record<string, string> = {
  idle: 'disponible', thinking: 'réfléchit', working: 'travaille', speaking: 'parle',
  waiting: 'attend ton accord', error: 'erreur', resting: 'au repos',
};

export function Carousel() {
  const agents = useOffice((s) => s.agents);
  const focus = useOffice((s) => s.focusIndex);
  const selection = useOffice((s) => s.selection);
  const runtime = useOffice((s) => s.runtime);
  const setFocusIndex = useOffice((s) => s.setFocusIndex);
  const toggleSelect = useOffice((s) => s.toggleSelect);
  const drag = useRef<{ x: number; startFocus: number; moved: boolean } | null>(null);
  const press = useRef<number>(0);

  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const el = e.target as HTMLElement;
      if (!el.closest('.carousel')) return;
      e.preventDefault();
      const s = useOffice.getState();
      s.setFocusIndex(s.focusIndex + (e.deltaY + e.deltaX > 0 ? 1 : -1));
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);

  if (!agents.length) {
    return <div className="carousel empty"><div className="card ghost">Connexion au bureau…</div></div>;
  }

  const n = agents.length;
  const visible = [-3, -2, -1, 0, 1].map((off) => ((focus + off) % n + n) % n);
  const uniq = n < 5 ? [...new Set(visible)] : visible;

  return (
    <div
      className="carousel"
      onPointerDown={(e) => { drag.current = { x: e.clientX, startFocus: focus, moved: false }; }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const steps = Math.round((d.x - e.clientX) / 70);
        if (steps !== 0) d.moved = true;
        if (d.startFocus + steps !== useOffice.getState().focusIndex) setFocusIndex(d.startFocus + steps);
      }}
      onPointerUp={() => { setTimeout(() => { drag.current = null; }, 0); }}
      onPointerLeave={() => { drag.current = null; }}
    >
      {uniq.map((idx, slot) => {
        const a = agents[idx];
        const off = n < 5 ? idx - focus : slot - 3;
        const active = idx === focus;
        const selected = selection.includes(a.id);
        const st = runtime[a.id]?.status ?? 'idle';
        return (
          <button
            key={`${a.id}-${slot}`}
            className={`card ${active ? 'active' : ''} ${selected ? 'selected' : ''} off${Math.max(-3, Math.min(1, off))}`}
            onPointerDown={() => { press.current = performance.now(); }}
            onClick={(e) => {
              if (drag.current?.moved) return;
              const long = performance.now() - press.current > 450;
              if (e.ctrlKey || e.shiftKey || e.metaKey || long) { toggleSelect(a.id); return; }
              // 1er tap : sélectionne et centre la caméra · 2e tap sur la case active : ouvre la discussion.
              if (active && selection.length <= 1) { useOffice.getState().openPanel('chat', a.id); return; }
              live.focusRequest = { agentId: a.id, at: Date.now() };
              setFocusIndex(idx);
            }}
            title={`${a.name} — ${a.role}\nTap : sélectionner · 2e tap : discuter · Ctrl/appui long : sélection multiple`}
          >
            <span className="card-avatar" style={{ background: agentColor(a, idx) }}>{a.name.slice(0, 1)}</span>
            <span className="card-text">
              <b>{a.name}</b>
              <small>{active ? a.role : STATUS_LABEL[st]}</small>
            </span>
            <span className={`card-status st-${st}`} />
            {selected && selection.length > 1 && <span className="card-check">✓</span>}
          </button>
        );
      })}
    </div>
  );
}
