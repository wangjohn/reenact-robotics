/** The browser's view of the backend. Types mirror backend/reenact/api.py. */

/** One stroke of a drawing: a line through points, a circle or part of one, or writing. */
export type Stroke = [number, number][] | { arc: [number, number, number]; from?: number; to?: number } | { text: string; at?: [number, number]; height?: number; angle?: number };

export type Step = {
  op: "pick" | "place" | "branch" | "push" | "draw" | "each" | "move" | "grip" | "wait" | "call";
  object?: string;
  on?: string;
  offset?: [number, number];
  yaw?: number;
  stand?: boolean;
  learned?: boolean;
  if?: string;
  then?: Step[];
  else?: Step[];
  /** push: which way, in degrees (0 is the robot's right, 90 away from it). */
  direction?: number;
  /** draw: lines through points, arcs and writing, in meters from the sheet's center. */
  strokes?: Stroke[];
  /** each: the group to loop over, and the steps run for every thing in it. */
  in?: string;
  steps?: Step[];
  /** each: the property the things are taken in order of, such as "color". */
  ordered_by?: string;
  /** move: to a place by role (with offset and height above its top), or by a distance [x, y, z] from here. */
  to?: string;
  height?: number;
  by?: [number, number, number];
  tilt?: number;
  straight?: boolean;
  until_touch?: boolean;
  speed?: number;
  /** grip: close (hold) or open (let go), optionally to a width in meters. */
  close?: boolean;
  width?: number;
  /** wait */
  seconds?: number;
  /** call: one of the program's routines, with its parameters set to things. */
  routine?: string;
  with?: Record<string, string>;
  [key: string]: unknown;
};
export type Routine = { params?: string[]; steps: Step[] };
export type Program = { for_each?: string; routines?: Record<string, Routine>; steps: Step[] };

export type Skill = {
  id: number;
  name: string;
  version: number;
  description: string;
  intent: string;
  program: Program;
  goals: Goal[];
  scene_id: number;
  evidence: {
    video?: string | null; prompt?: string; keyframes?: number[]; verdict?: string | null; taught_by?: string; session_id?: number;
    /** Whether the scene matched the video before the task (start), and whether a run made the same change as the video (end). */
    video_checks?: Partial<Record<"start" | "end", { matches: boolean; differences: string }>>;
    /** Run again by itself after the arm's driver changed, without meeting every goal: why. */
    recheck?: { driver_version: number; reason: string } | null;
    /** Taught in a recorded session that ships with the app, not by this organization. */
    recorded?: boolean;
  };
  approved: boolean;
  /** No run has met every goal on this version of the arm driver: it may no longer work. */
  retest?: boolean;
  /** Who approved this version (their user id) and when. Null for an approval from before these were kept. */
  approved_by: string | null;
  approved_at: string | null;
  session_id: number | null;
};

export type Goal = {
  object: string;
  on?: string;
  offset?: [number, number];
  stand?: boolean;
  /** The thing must not be there. */
  not?: boolean;
  /** The thing must have been knocked over. */
  fallen?: boolean;
  /** Ink on this sheet must trace these strokes. */
  ink?: Stroke[];
  /** With ink: the pen or pencil that must have drawn it. */
  by?: string;
  /** Goals (by object) that must be met first. */
  after?: string[];
  met?: boolean;
  /** The goals in `after` that a run met too late. */
  out_of_order?: string[];
};
export type Scene = { id: number; name: string; spec: { things: { name: string; on?: string | null }[] } };

export type RunEvent = {
  type: "item_start" | "step_start" | "step_ok" | "step_failed" | "escalate" | "recovery" | "item_done" | "item_skipped" | "stopped" | "completed";
  frame: number;
  path?: string;
  op?: Step["op"];
  attempt?: number;
  attempts?: number;
  detail?: string | null;
  reason?: string;
  index?: number;
  total?: number;
  item?: string;
  recovery?: string;
  source?: "policy" | "claude";
  forced?: boolean; // a slip asked for when the run started
  within?: string[]; // the call steps a routine's step runs inside, outermost first
};

export type Score = { met: number; total: number };

export type Simulation = {
  id: number;
  skill_id: number;
  scene_id: number;
  kind: "run" | "verification";
  status: "running" | "completed" | "stopped" | "failed";
  options: { seed: number; policy_noise: number; checks_enabled: boolean; slip?: string | null };
  result: { status: string; reason: string | null; goals: Goal[]; skipped: string[]; score: Score } | null;
  fps: number;
  n_bodies: number;
  n_frames: number;
  events: RunEvent[];
  n_events: number;
  created_at: string;
};

/** Whether the simulation matched the video's first ("start") or last ("end") frame. `frame` is the video frame's picture. */
export type VideoCheck = {
  moment: "start" | "end"; matches: boolean; differences: string; frame: string; /** Seconds into the video. */ t?: number;
  /** The video there did not show the table (credits, a title), so nothing was judged: not a fail. `differences` says what it showed. */
  unclear?: boolean;
};

export type LogEntry = {
  id: number;
  kind: "note" | "thinking" | "tool" | "question" | "error" | "done";
  text: string;
  detail?: string;
  status?: "running" | "ok" | "failed";
  image?: string | null;
  /** Seconds since teaching started. */
  t?: number;
  /** For a tool line: which tool, the test run it started, whether that run met every goal, and its check against the video. */
  tool?: string;
  simulation_id?: number;
  passed?: boolean;
  check?: VideoCheck;
};

export type TeachingSession = {
  id: number;
  status: "working" | "ready" | "failed" | "stopped" | "declined" | "error";
  prompt: string;
  correction: string | null;
  video_name: string | null;
  has_video: boolean;
  has_protocol: boolean;
  scene_id: number | null;
  skill_id: number | null;
  keyframes: { t: number; image: string }[];
  log: LogEntry[];
  n_log: number;
  question: { question: string; suggestions: string[]; assumed?: boolean } | null;
  /** Seconds of work so far. */
  elapsed: number;
};

/** A session still at work, as the sidebar lists it. */
export type RunningSession = { id: number; prompt: string; base_skill_id: number | null; asking: boolean; created_at: string };

export type SceneGeom = {
  body: number;
  type: "box" | "cylinder" | "capsule" | "sphere" | "mesh";
  size: number[];
  pos: number[];
  quat: number[];
  rgba: number[];
  mesh: number | null;
  material: string | null;
};
export type SceneGeometry = {
  n_bodies: number;
  bodies: string[];
  /** The bodies that are things on the table, which a teacher may drag. */
  things?: string[];
  geoms: SceneGeom[];
  meshes: { vert_start: number; vert_count: number; face_start: number; face_count: number }[];
  n_verts: number;
  n_faces: number;
  /** The name the meshes are fetched by. Scenes with the same meshes share it, so the browser downloads them once. */
  mesh_file: string;
};

export type StressScore = Score & { perfect_runs: number };
export type StressResult = { with_checks: StressScore; without_checks: StressScore; runs: number };

/** What ships with the app: videos to teach from without filming one, and finished sessions to watch. */
export type Examples = {
  videos: { name: string; title: string; prompt: string }[];
  recordings: { name: string; title: string; prompt: string; session_id: number }[];
};

/** Dollars this organization has spent on teaching this month, the most it may spend, and why teaching is paused if it is. */
export type Spend = { spent: number; limit: number; paused: string | null };

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`/api${path}`, init);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const detail = body?.detail;
    throw new Error(
      typeof detail === "string"
          ? detail
          : Array.isArray(detail)
            ? detail.map((d) => (typeof d === "string" ? d : d.msg)).join("; ")
            : response.status >= 500
              ? "The backend is not reachable. Is it running?"
              : `Request failed (${response.status})`,
    );
  }
  return response;
}

const json = <T>(path: string, init?: RequestInit) => request(path, init).then((r) => r.json() as Promise<T>);
const post = <T>(path: string, body?: unknown) =>
  json<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const floats = (path: string) => request(path).then(async (r) => new Float32Array(await r.arrayBuffer()));

export const api = {
  scenes: () => json<Scene[]>("/scenes"),
  shuffleScene: (id: number) => post<Scene>(`/scenes/${id}/shuffle`),
  moveThing: (id: number, thing: string, pos: [number, number]) => post<Scene>(`/scenes/${id}/move`, { thing, pos }),
  geometry: (id: number) => json<SceneGeometry>(`/scenes/${id}/geometry`),
  meshes: (id: number) => request(`/scenes/${id}/meshes`).then((r) => r.arrayBuffer()),
  meshFile: (name: string) => request(`/meshes/${name}`).then((r) => r.arrayBuffer()),
  scenePose: (id: number) => floats(`/scenes/${id}/pose`),
  skills: () => json<Skill[]>("/skills"),
  skill: (id: number) => json<Skill>(`/skills/${id}`),
  /** A skill as a file to save: its Agent Skills folder, zipped, or its path on a scene as URScript for a UR5e. */
  skillFile: (id: number, format: "folder" | "urscript", sceneId: number) =>
    request(`/skills/${id}/${format === "folder" ? "download" : `urscript?scene_id=${sceneId}`}`).then((r) => r.blob()),
  approve: (id: number) => post<Skill>(`/skills/${id}/approve`),
  startSimulation: (body: { skill_id: number; scene_id?: number; policy_noise?: number; slip?: string }) => post<Simulation>("/simulations", body),
  simulation: (id: number, afterEvent = 0) => json<Simulation>(`/simulations/${id}?after_event=${afterEvent}`),
  simulations: (skillId: number) => json<Simulation[]>(`/simulations?skill_id=${skillId}`),
  frames: (id: number, start = 0) => floats(`/simulations/${id}/frames?start=${start}`),
  stop: (id: number) => post(`/simulations/${id}/stop`),
  rerun: (id: number) => post<Simulation>(`/simulations/${id}/rerun`),
  stress: (body: { skill_id: number; scene_id?: number; policy_noise: number; runs?: number }) => post<StressResult>("/stress", body),
  createSession: (form: FormData) => json<TeachingSession>("/sessions", { method: "POST", body: form }),
  /** Teaches a skill again from its video and prompt, as its next version. `why` is what went wrong last time, as a sentence. */
  retrySkill: (skillId: number, why: string) => {
    const form = new FormData();
    form.set("skill_id", String(skillId));
    form.set("correction", `Try again from the video. ${why}`.trim());
    return json<TeachingSession>("/sessions", { method: "POST", body: form });
  },
  sessions: () => json<RunningSession[]>("/sessions"),
  session: (id: number, after = 0) => json<TeachingSession>(`/sessions/${id}?after=${after}`),
  answer: (id: number, text: string) => post(`/sessions/${id}/answer`, { text }),
  note: (id: number, text: string) => post(`/sessions/${id}/note`, { text }),
  stopSession: (id: number) => post(`/sessions/${id}/stop`),
  sessionImage: (id: number, name: string) => `/api/sessions/${id}/images/${name}`,
  spend: () => json<Spend>("/spend"),
  sessionVideo: (id: number) => `/api/sessions/${id}/video`,
  examples: () => json<Examples>("/examples"),
  exampleVideo: (name: string) => `/api/examples/videos/${name}`,
};
