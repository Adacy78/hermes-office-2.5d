// Types partagés : manifeste de carte, agents, événements Hermes, messages du Bridge.

export type Vec3 = [number, number, number];

export type SeatType = 'desk' | 'reception' | 'meeting' | 'visitor' | 'lounge';

export interface Seat {
  id: string;
  type: SeatType;
  zone: string;
  pos: Vec3;
  seatHeight: number;
  yaw: number;
  facing: [number, number];
  screen?: { pos: Vec3; yaw: number };
  secretarySlots?: { pos: Vec3; yaw: number }[];
}

export interface Zone {
  id: string;
  label: string;
  rect: [number, number, number, number];
  room: string;
}

export interface Interactable {
  id: string;
  type: string;
  label: string;
  pos: Vec3;
  stand: [number, number];
  slots: number;
}

export interface HoloSlot {
  id: string;
  label: string;
  pos: Vec3;
  normal: Vec3;
  size: [number, number];
  default: string;
}

export interface MapManifest {
  id: string;
  name: string;
  version: number;
  scene: string;
  unitsPerMeter: number;
  tier: string;
  capacity: { desks: number; meeting: number; visitor: number; lounge: number };
  bounds: { min: Vec3; max: Vec3 };
  cameraTarget: Vec3;
  zones: Zone[];
  seats: Seat[];
  interactables: Interactable[];
  holoSlots: HoloSlot[];
  spawn: { user: { pos: Vec3; yaw: number }; door: Vec3 };
}

export interface AgentInfo {
  id: string;
  kind: 'hermes' | 'demo';
  name: string;
  role: string;
  model?: string;
  provider?: string;
  soul?: string;
  color?: string;
  description?: string;
  template?: string;
}

/** Modèle de rôle proposé au recrutement (fourni par le Bridge). */
export interface AgentTemplate {
  id: string;
  name: string;
  role: string;
  color: string;
  seat: 'desk' | 'reception';
  description: string;
  soulPreview: string;
  taken: boolean;
}

export type AgentStatus = 'idle' | 'thinking' | 'working' | 'speaking' | 'waiting' | 'error' | 'resting';

export interface Secretary {
  id: string;
  goal: string;
  status: 'running' | 'completed' | 'failed';
  startedAt: number;
  endedAt?: number;
  summary?: string;
  slot: number;
}

export interface ApprovalRequest {
  runId: string;
  requestId?: string;
  command?: string;
  description?: string;
  choices: string[];
}

export interface AgentRuntime {
  status: AgentStatus;
  tool?: string;
  toolPreview?: string;
  runId?: string;
  bubble?: string;
  bubbleAt?: number;
  secretaries: Secretary[];
  approval?: ApprovalRequest;
  resting?: boolean;
  lastActivity: number;
}

export type ChatRole = 'user' | 'assistant' | 'tool' | 'subagent' | 'error' | 'approval' | 'system';

export interface ChatMessage {
  id: string;
  role: ChatRole;
  text: string;
  ts: number;
  done?: boolean;
  tool?: string;
  meta?: Record<string, unknown>;
}

export interface ChatState {
  sessionId?: string;
  runId?: string;
  messages: ChatMessage[];
}

/** Événement tel qu'émis par l'API Hermes (`/v1/runs/{id}/events`) ou par le simulateur. */
export interface HermesEvent {
  event: string;
  run_id: string;
  timestamp?: number;
  [key: string]: unknown;
}

export interface HelloMessage {
  t: 'hello';
  protocol: number;
  bridge: string;
  mode: 'live' | 'demo';
  hermes: { version?: string; features?: Record<string, boolean> } | null;
  hermesConfigured: boolean;
  demo?: boolean;
  agents: AgentInfo[];
}
