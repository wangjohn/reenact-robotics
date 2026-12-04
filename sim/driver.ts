/**
 * The driver layer. This is the only code that moves the arm, and it rejects
 * any motion outside the limits it publishes in its reference file.
 *
 * It is shaped like a Model Hardware Standard driver (a reference file listing
 * capabilities and enforced limits) but does not use the standard.
 */
import {
  add,
  dist,
  HOME,
  READER_ABOVE_SLOT_OFFSET,
  READER_BUTTON_OFFSET,
  scale,
  sub,
  v,
  type RackId,
  type Scene,
  type Tube,
  type Vec3,
} from "./scene";

export const REFERENCE = {
  device: "simulated-arm",
  kind: "simulation",
  capabilities: ["move_to", "pick", "place", "press", "read_sensor"],
  sensors: ["reader.sample_present", "reader.value", "gripper.holding"],
  limits: {
    workspace: { min: v(-0.7, 0.02, -0.5), max: v(0.7, 0.6, 0.5) },
    max_speed_m_s: 0.5,
  },
} as const;

export type Reference = typeof REFERENCE;

export class DriverError extends Error {
  constructor(
    public code:
      | "outside_workspace"
      | "over_speed"
      | "nothing_to_grasp"
      | "already_holding"
      | "not_holding"
      | "rack_full"
      | "no_tube"
      | "unknown_target",
    message: string,
  ) {
    super(message);
    this.name = "DriverError";
  }
}

/** Advances time. Headless runs resolve at once; the 3D view sleeps. */
export type Clock = { tick(seconds: number): Promise<void> };
export const instantClock: Clock = { tick: async () => {} };
export const realtimeClock = (speedup = 1): Clock => ({
  tick: (seconds) => new Promise((resolve) => setTimeout(resolve, (seconds * 1000) / speedup)),
});

const GRASP_TOLERANCE = 0.015;
const TRAVEL_HEIGHT = 0.3;
const STEP_SECONDS = 1 / 30;

export class Driver {
  readonly reference: Reference = REFERENCE;

  constructor(
    private scene: Scene,
    private clock: Clock = instantClock,
  ) {}

  get position(): Vec3 {
    return this.scene.state.gripper.position;
  }

  // --- raw motion: every move goes through here -------------------------------

  async moveTo(target: Vec3, speed: number = REFERENCE.limits.max_speed_m_s): Promise<void> {
    const { workspace, max_speed_m_s } = REFERENCE.limits;
    if (speed > max_speed_m_s + 1e-9) {
      throw new DriverError("over_speed", `Speed ${speed} m/s exceeds the limit of ${max_speed_m_s} m/s`);
    }
    for (const axis of ["x", "y", "z"] as const) {
      if (target[axis] < workspace.min[axis] - 1e-9 || target[axis] > workspace.max[axis] + 1e-9) {
        throw new DriverError(
          "outside_workspace",
          `Target ${axis}=${target[axis].toFixed(3)} is outside the workspace`,
        );
      }
    }
    const start = this.position;
    const steps = Math.max(1, Math.ceil(dist(start, target) / (speed * STEP_SECONDS)));
    for (let i = 1; i <= steps; i++) {
      this.scene.state.gripper.position = add(start, scale(sub(target, start), i / steps));
      this.scene.changed();
      await this.clock.tick(STEP_SECONDS);
    }
  }

  /** Lift, travel at a safe height, then descend. */
  async travelTo(target: Vec3): Promise<void> {
    const p = this.position;
    await this.moveTo(v(p.x, TRAVEL_HEIGHT, p.z));
    await this.moveTo(v(target.x, TRAVEL_HEIGHT, target.z));
    await this.moveTo(target);
  }

  /** Close the gripper on whatever tube is at the gripper. Grasping is faked by attachment. */
  grasp(): Tube {
    if (this.scene.heldTube()) throw new DriverError("already_holding", "The gripper is already holding a tube");
    const tube = this.scene.state.tubes.find(
      (t) => dist(this.scene.tubePosition(t), this.position) <= GRASP_TOLERANCE,
    );
    if (!tube) throw new DriverError("nothing_to_grasp", "No tube is within reach of the gripper");
    if (tube.location.at === "reader") this.scene.state.readerValue = null;
    tube.location = { at: "gripper" };
    this.scene.state.gripper.closed = true;
    this.scene.changed();
    return tube;
  }

  /** Open the gripper, leaving the held tube in the given place. */
  release(location: Tube["location"]): void {
    const tube = this.scene.heldTube();
    if (!tube) throw new DriverError("not_holding", "The gripper is not holding a tube");
    tube.location = location;
    this.scene.state.gripper.closed = false;
    this.scene.changed();
  }

  // --- classical primitives ---------------------------------------------------

  async pick(tube: Tube): Promise<void> {
    await this.travelTo(this.scene.tubePosition(tube));
    this.grasp();
  }

  async placeInRack(rackId: RackId): Promise<number> {
    if (!this.scene.heldTube()) throw new DriverError("not_holding", "The gripper is not holding a tube");
    const slot = this.scene.freeSlot(rackId);
    if (slot === null) throw new DriverError("rack_full", `${rackId} has no free slot`);
    await this.travelTo(this.scene.slotPosition(rackId, slot));
    this.release({ at: "rack", rack: rackId, slot });
    return slot;
  }

  async press(point: Vec3): Promise<void> {
    await this.travelTo(point);
    if (dist(point, this.namedPoint("reader.start_button")) < 1e-6) {
      const tube = this.scene.tubeInReader();
      const seated = tube?.location.at === "reader" && tube.location.state === "seated";
      this.scene.state.readerValue = seated && !this.scene.state.faults.readerSilent ? tube!.value : null;
      this.scene.changed();
    }
  }

  async home(): Promise<void> {
    await this.travelTo(HOME);
  }

  // --- names and sensors ------------------------------------------------------

  /** Resolve a role reference such as "reader.above_slot" to a point, at call time. */
  namedPoint(ref: string): Vec3 {
    const reader = this.scene.state.reader.position;
    switch (ref) {
      case "reader.slot":
        return this.scene.readerSlot();
      case "reader.above_slot":
        return add(reader, READER_ABOVE_SLOT_OFFSET);
      case "reader.start_button":
        return add(reader, READER_BUTTON_OFFSET);
      case "home":
        return HOME;
    }
    throw new DriverError("unknown_target", `Unknown target "${ref}"`);
  }

  readSensor(name: (typeof REFERENCE.sensors)[number]): boolean | number | null {
    switch (name) {
      case "reader.sample_present": {
        const tube = this.scene.tubeInReader();
        return tube?.location.at === "reader" && tube.location.state === "seated";
      }
      case "reader.value":
        return this.scene.state.readerValue;
      case "gripper.holding":
        return this.scene.heldTube() !== undefined;
    }
  }
}
