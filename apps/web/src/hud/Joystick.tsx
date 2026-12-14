// Joystick analogique virtuel (bas gauche) + arc « ⌃ » de verrouillage de la course.
import { useRef, useState } from 'react';
import { live } from '../state/live';

const MAX = 1; // rayon normalisé

export function Joystick() {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [sprint, setSprint] = useState(false);
  const pointer = useRef<number | null>(null);

  const update = (clientX: number, clientY: number) => {
    const el = base.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const radius = r.width / 2;
    let dx = (clientX - (r.left + radius)) / radius;
    let dy = (clientY - (r.top + radius)) / radius;
    // Pousser vers le haut au-delà du cercle, jusqu'à l'arc : course verrouillée.
    if (dy < -1.25) { live.sprint = true; setSprint(true); }
    const len = Math.hypot(dx, dy);
    if (len > MAX) { dx /= len; dy /= len; }
    const dead = 0.1;
    live.joy.x = Math.abs(dx) < dead ? 0 : dx;
    live.joy.y = Math.abs(dy) < dead ? 0 : -dy;
    setKnob({ x: dx, y: dy });
  };

  const end = () => {
    pointer.current = null;
    setKnob({ x: 0, y: 0 });
    live.joy.x = 0;
    // En course verrouillée, on continue tout droit jusqu'au prochain contact.
    live.joy.y = live.sprint ? 1 : 0;
  };

  return (
    <div className="joy-wrap">
      <div className={`joy-arc ${sprint ? 'on' : ''}`} onClick={() => { const v = !live.sprint; live.sprint = v; setSprint(v); if (!v) live.joy.y = 0; }}>
        <svg viewBox="0 0 120 40" width="100%" height="100%">
          <path d="M8 36 Q60 4 112 36" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          <path d="M50 18 L60 8 L70 18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      </div>
      <div
        ref={base}
        className="joy-base"
        onPointerDown={(e) => {
          pointer.current = e.pointerId;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          if (live.sprint) { live.sprint = false; setSprint(false); }
          update(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => { if (pointer.current === e.pointerId) update(e.clientX, e.clientY); }}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <span className="joy-tri up" /><span className="joy-tri down" /><span className="joy-tri left" /><span className="joy-tri right" />
        <div className="joy-knob" style={{ transform: `translate(calc(-50% + ${knob.x * 34}%), calc(-50% + ${knob.y * 34}%))` }} />
      </div>
    </div>
  );
}
