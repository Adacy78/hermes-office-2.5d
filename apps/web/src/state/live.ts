// Données « temps réel » lues à chaque image (hors React, pour ne pas provoquer de rendus).
import { Vector3 } from 'three';

export const live = {
  /** Joystick virtuel : x = droite, y = haut (−1…1). */
  joy: { x: 0, y: 0 },
  /** Course verrouillée (joystick poussé jusqu'à l'arc ⌃) ou touche Maj. */
  sprint: false,
  /** Position de l'utilisateur en vue POV. */
  userPos: new Vector3(),
  /** Position de la tête de chaque agent (mise à jour par les avatars). */
  heads: {} as Record<string, Vector3>,
  /** Instant (performance.now) du dernier « mot » prononcé par chaque agent → bouche. */
  speakPulse: {} as Record<string, number>,
  /** Agent en train de parler (synthèse vocale active). */
  speaking: {} as Record<string, boolean>,
  /** Jusqu'à quand un agent fait coucou (geste en réponse à 👋). */
  waveUntil: {} as Record<string, number>,
  /** Agents en train de marcher (position, direction, priorité) — pour céder le passage. */
  walkers: {} as Record<string, { x: number; z: number; dx: number; dz: number; prio: number }>,
  /** Demande de centrage caméra sur un agent. */
  focusRequest: null as null | { agentId: string; at: number },
};

export const EYE_HEIGHT = 5.2; // ≈ 1,62 m à 3,2 unités / m
