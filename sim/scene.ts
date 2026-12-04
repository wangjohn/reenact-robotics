/**
 * The bench: ground-truth object poses and tube states. No rendering here, so
 * the same scene runs headless (tests, the agent's run_simulation tool) and
 * behind the 3D view.
 *
 * Units are metres. x is right, y is up, z is toward the viewer. The bench
 * surface is y = 0.
 */
import { makeRng, type Rng } from "./rng";

export type Vec3 = { x: number; y: number; z: number };

export const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => v(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => v(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => v(a.x * s, a.y * s, a.z * s);
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const dist = (a: Vec3, b: Vec3): number => length(sub(a, b));

export type RackId = "input_rack" | "keep_rack" | "discard_rack";
export const RACK_IDS: RackId[] = ["input_rack", "keep_rack", "discard_rack"];

export type Rack = { id: RackId; position: Vec3; slots: number };
export type Reader = { position: Vec3 };

export type TubeLocation =
  | { at: "rack"; rack: RackId; slot: number }
  | { at: "gripper" }
  | { at: "reader"; state: "seated" | "tilted" };

export type Tube = {
  id: string;
  /** The value the reader will report. Hidden from the skill until it reads. */
  value: number;
  location: TubeLocation;
};

export type Faults = {
  /** The reader returns no value after start is pressed. */
  readerSilent: boolean;
};

export type SceneState = {
  racks: Record<RackId, Rack>;
  reader: Reader;
  tubes: Tube[];
  gripper: { position: Vec3; closed: boolean };
  /** Set when start is pressed with a seated tube; cleared when the tube leaves. */
  readerValue: number | null;
  faults: Faults;
};

export const SLOT_PITCH = 0.045;
export const TUBE_GRIP_HEIGHT = 0.09;
export const READER_SLOT_OFFSET = v(0, 0.11, 0);
export const READER_ABOVE_SLOT_OFFSET = v(0, 0.24, 0);
export const READER_BUTTON_OFFSET = v(0.07, 0.07, 0.05);
export const HOME = v(0, 0.35, 0);

/** Where things may be placed on the bench when shuffling. */
const BENCH = { xMin: -0.5, xMax: 0.5, zMin: -0.28, zMax: 0.28 };
const MIN_SEPARATION = 0.3;

export type SceneOptions = { tubes?: number; seed?: number };

export class Scene {
  state: SceneState;
  private listeners = new Set<() => void>();

  constructor(options: SceneOptions = {}) {
    this.state = Scene.initialState(options);
  }

  static initialState({ tubes = 6, seed = 1 }: SceneOptions = {}): SceneState {
    const rng = makeRng(seed);
    return {
      racks: {
        input_rack: { id: "input_rack", position: v(-0.4, 0, 0.1), slots: 6 },
        keep_rack: { id: "keep_rack", position: v(0.4, 0, -0.15), slots: 6 },
        discard_rack: { id: "discard_rack", position: v(0.4, 0, 0.2), slots: 6 },
      },
      reader: { position: v(0, 0, -0.1) },
      tubes: Array.from({ length: tubes }, (_, i) => ({
        id: `tube-${i + 1}`,
        value: Math.round(rng() * 100) / 100,
        location: { at: "rack", rack: "input_rack", slot: i } as TubeLocation,
      })),
      gripper: { position: HOME, closed: false },
      readerValue: null,
      faults: { readerSilent: false },
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Call after mutating state so views re-render. */
  changed(): void {
    for (const listener of this.listeners) listener();
  }

  reset(options: SceneOptions = {}): void {
    const faults = this.state.faults;
    const layout = { racks: this.state.racks, reader: this.state.reader };
    this.state = { ...Scene.initialState(options), ...layout, faults };
    this.changed();
  }

  /** An independent copy, for headless runs that must not disturb the view. */
  clone(): Scene {
    const copy = new Scene();
    copy.state = structuredClone(this.state);
    return copy;
  }

  /** Move the racks and the reader to new, non-overlapping spots. */
  shuffle(seed: number): void {
    const rng = makeRng(seed);
    const spots = sampleSpots(rng, 4);
    RACK_IDS.forEach((id, i) => {
      this.state.racks[id] = { ...this.state.racks[id], position: spots[i] };
    });
    this.state.reader = { position: spots[3] };
    this.changed();
  }

  slotPosition(rackId: RackId, slot: number): Vec3 {
    const rack = this.state.racks[rackId];
    const offset = (slot - (rack.slots - 1) / 2) * SLOT_PITCH;
    return add(rack.position, v(offset, TUBE_GRIP_HEIGHT, 0));
  }

  readerSlot(): Vec3 {
    return add(this.state.reader.position, READER_SLOT_OFFSET);
  }

  tubePosition(tube: Tube): Vec3 {
    switch (tube.location.at) {
      case "rack":
        return this.slotPosition(tube.location.rack, tube.location.slot);
      case "gripper":
        return this.state.gripper.position;
      case "reader":
        return this.readerSlot();
    }
  }

  tubesIn(rackId: RackId): Tube[] {
    return this.state.tubes
      .filter((t) => t.location.at === "rack" && t.location.rack === rackId)
      .sort((a, b) => slotOf(a) - slotOf(b));
  }

  freeSlot(rackId: RackId): number | null {
    const taken = new Set(this.tubesIn(rackId).map(slotOf));
    for (let i = 0; i < this.state.racks[rackId].slots; i++) {
      if (!taken.has(i)) return i;
    }
    return null;
  }

  heldTube(): Tube | undefined {
    return this.state.tubes.find((t) => t.location.at === "gripper");
  }

  tubeInReader(): Tube | undefined {
    return this.state.tubes.find((t) => t.location.at === "reader");
  }

  /** A text description for the model: roles and where they are right now. */
  describe(): object {
    const round = (p: Vec3) => ({ x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +p.z.toFixed(3) });
    return {
      objects: [
        ...RACK_IDS.map((id) => ({
          role: id,
          kind: "rack",
          position: round(this.state.racks[id].position),
          slots: this.state.racks[id].slots,
          tubes: this.tubesIn(id).length,
          parts: ["free_slot"],
        })),
        {
          role: "reader",
          kind: "reader",
          position: round(this.state.reader.position),
          parts: ["slot", "above_slot", "start_button", "value"],
        },
      ],
      tubes: this.state.tubes.length,
    };
  }
}

function slotOf(tube: Tube): number {
  return tube.location.at === "rack" ? tube.location.slot : -1;
}

function sampleSpots(rng: Rng, count: number): Vec3[] {
  for (let attempt = 0; attempt < 500; attempt++) {
    const spots: Vec3[] = [];
    for (let tries = 0; tries < 200 && spots.length < count; tries++) {
      const p = v(
        BENCH.xMin + rng() * (BENCH.xMax - BENCH.xMin),
        0,
        BENCH.zMin + rng() * (BENCH.zMax - BENCH.zMin),
      );
      if (spots.every((q) => dist(p, q) >= MIN_SEPARATION)) spots.push(p);
    }
    if (spots.length === count) return spots;
  }
  throw new Error("Could not find a non-overlapping bench layout");
}
