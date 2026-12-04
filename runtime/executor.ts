/**
 * Runs program.json step by step. No model is in the loop: the only way out to
 * Claude is the `recover` callback, and it is only called after a step's
 * retries are spent. A recovery is a choice from a fixed list.
 */
import { Driver, DriverError, instantClock, type Clock } from "@/sim/driver";
import { seatTube } from "@/sim/learned";
import { makeRng, type Rng } from "@/sim/rng";
import { RACK_IDS, type RackId, type Scene, type Tube } from "@/sim/scene";
import { RECOVERIES, type CheckName, type Program, type Recovery, type Skill, type Step } from "./skill";

export type RunEvent =
  | { type: "item_start"; item: string; index: number; total: number }
  | { type: "step_start"; step: Step; attempt: number; attempts: number }
  | { type: "step_ok"; step: Step; detail?: string }
  | { type: "step_failed"; step: Step; attempt: number; reason: string }
  | { type: "escalate"; step: Step; reason: string }
  | { type: "recovery"; recovery: Recovery; reason: string; source: "policy" | "claude" }
  | { type: "item_done"; item: string; placedIn?: string; reading?: number }
  | { type: "item_skipped"; item: string; reason: string }
  | { type: "stopped"; reason: string }
  | { type: "completed" };

export type RunResult = {
  status: "completed" | "stopped";
  reason?: string;
  placed: { tube: string; rack: string; reading?: number }[];
  skipped: string[];
  events: RunEvent[];
};

export type RecoverRequest = {
  skill: Skill;
  step: Step;
  reason: string;
  item?: string;
  allowed: readonly Recovery[];
  state: { holding: boolean; tubeInReader: "seated" | "tilted" | null; reading: number | null };
};
export type RecoverDecision = { recovery: Recovery; reason: string; source?: "policy" | "claude" };
export type Recover = (request: RecoverRequest) => Promise<RecoverDecision>;

/**
 * A fixed recovery policy with no model: used for headless runs and tests, and
 * as the fallback when the recover route cannot be reached.
 */
export const policyRecover: Recover = async ({ step }) =>
  step.op === "learned_skill"
    ? { recovery: "return_and_skip", reason: "The tube would not seat. Returned it and moved on.", source: "policy" }
    : { recovery: "stop", reason: "This failure needs a person.", source: "policy" };

export type RunOptions = {
  scene: Scene;
  clock?: Clock;
  /** 0 to 1. Scales the error of the learned-skill stand-in. */
  policyNoise?: number;
  seed?: number;
  recover?: Recover;
  /**
   * Verification runs test a skill before a person has approved it. Any other
   * run requires approval.
   */
  verification?: boolean;
  /** Turn checks and retries off, to show what a bare learned policy does. */
  checksEnabled?: boolean;
  onEvent?: (event: RunEvent) => void;
  signal?: AbortSignal;
};

class StepFailure extends Error {}
class Stop extends Error {}
class SkipItem extends Error {}

type Vars = Record<string, number>;

export async function runSkill(skill: Skill, options: RunOptions): Promise<RunResult> {
  if (!skill.approved && !options.verification) {
    throw new Error(`Skill "${skill.name}" is not approved. Only verification runs are allowed.`);
  }
  const run = new Run(skill, options);
  return run.execute();
}

class Run {
  private scene: Scene;
  private clock: Clock;
  private driver: Driver;
  private rng: Rng;
  private recover: Recover;
  private checks: boolean;
  private events: RunEvent[] = [];
  private placed: RunResult["placed"] = [];
  private skipped: string[] = [];
  /** The tube the current loop iteration is about. */
  private item: Tube | undefined;
  private origin: { rack: RackId } | undefined;

  constructor(
    private skill: Skill,
    private options: RunOptions,
  ) {
    this.scene = options.scene;
    this.clock = options.clock ?? instantClock;
    this.driver = new Driver(this.scene, this.clock);
    this.rng = makeRng(options.seed ?? 1);
    this.recover = options.recover ?? policyRecover;
    this.checks = options.checksEnabled ?? true;
  }

  private emit(event: RunEvent): void {
    this.events.push(event);
    this.options.onEvent?.(event);
  }

  async execute(): Promise<RunResult> {
    const program = this.skill.program;
    try {
      const loop = parseForEach(program);
      if (!loop) {
        await this.runSteps(program.steps, {});
      } else {
        const items = this.scene.tubesIn(loop.rack);
        for (const [index, tube] of items.entries()) {
          this.item = tube;
          this.origin = { rack: loop.rack };
          this.emit({ type: "item_start", item: tube.id, index, total: items.length });
          try {
            const vars: Vars = {};
            await this.runSteps(program.steps, vars);
            const rack = tube.location.at === "rack" ? tube.location.rack : undefined;
            if (rack) this.placed.push({ tube: tube.id, rack, reading: vars.reading });
            this.emit({ type: "item_done", item: tube.id, placedIn: rack, reading: vars.reading });
          } catch (error) {
            if (!(error instanceof SkipItem)) throw error;
            this.skipped.push(tube.id);
            this.emit({ type: "item_skipped", item: tube.id, reason: error.message });
          }
        }
      }
      await this.driver.home();
      this.emit({ type: "completed" });
      return this.result("completed");
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      this.emit({ type: "stopped", reason: error.message });
      return this.result("stopped", error.message);
    }
  }

  private result(status: RunResult["status"], reason?: string): RunResult {
    return { status, reason, placed: this.placed, skipped: this.skipped, events: this.events };
  }

  private async runSteps(steps: Step[], vars: Vars): Promise<void> {
    for (const step of steps) {
      if (this.options.signal?.aborted) throw new Stop("Stopped by the user.");
      if (step.op === "branch") {
        const taken = evaluate(step.if, vars) ? step.then : (step.else ?? []);
        this.emit({ type: "step_ok", step, detail: `${step.if} is ${evaluate(step.if, vars)}` });
        await this.runSteps(taken, vars);
      } else {
        await this.runStep(step, vars);
      }
    }
  }

  private async runStep(step: Exclude<Step, { op: "branch" }>, vars: Vars): Promise<void> {
    const attempts = 1 + (this.checks ? (step.retries ?? 0) : 0);
    let reason = "";
    for (let attempt = 1; attempt <= attempts; attempt++) {
      this.emit({ type: "step_start", step, attempt, attempts });
      try {
        if (attempt > 1) await this.prepareRetry(step);
        const detail = await this.attempt(step, vars);
        this.emit({ type: "step_ok", step, detail });
        return;
      } catch (error) {
        if (!(error instanceof StepFailure) && !(error instanceof DriverError)) throw error;
        reason = error.message;
        this.emit({ type: "step_failed", step, attempt, reason });
      }
    }
    if (!this.checks) return; // a bare policy carries on regardless
    await this.escalate(step, vars, reason);
  }

  /** One try at a step. Throws StepFailure or DriverError when it does not succeed. */
  private async attempt(step: Exclude<Step, { op: "branch" }>, vars: Vars): Promise<string | undefined> {
    switch (step.op) {
      case "pick": {
        const tube = this.item ?? this.scene.tubeInReader();
        if (!tube) throw new StepFailure("There is no tube to pick");
        await this.driver.pick(tube);
        this.require("gripper_holding");
        return;
      }
      case "move_to":
        await this.driver.travelTo(this.driver.namedPoint(step.target));
        return;
      case "press":
        await this.driver.press(this.driver.namedPoint(step.target));
        return;
      case "read": {
        if (step.from !== "reader.value") throw new StepFailure(`Cannot read from "${step.from}"`);
        const value = this.driver.readSensor("reader.value");
        if (typeof value !== "number") {
          if (!this.checks) {
            vars[step.into] = 0;
            return "no reading; carried on";
          }
          throw new StepFailure("The reader gave no reading");
        }
        vars[step.into] = value;
        return `${step.into} = ${value}`;
      }
      case "place": {
        const rack = parseFreeSlot(step.target);
        if (this.checks && this.scene.freeSlot(rack) === null) throw new StepFailure(`${rack} is full`);
        const slot = await this.driver.placeInRack(rack);
        return `${rack} slot ${slot + 1}`;
      }
      case "learned_skill": {
        if (step.target !== "reader.slot") throw new StepFailure(`No learned skill for target "${step.target}"`);
        const outcome = await seatTube(this.scene, this.driver, {
          noise: this.options.policyNoise ?? 0,
          timeoutSeconds: step.timeout_s,
          rng: this.rng,
          clock: this.clock,
        });
        if (this.checks) this.require(step.success, `Learned skill ended "${outcome}"`);
        return outcome;
      }
    }
  }

  private check(name: CheckName): boolean {
    switch (name) {
      case "tube_seated":
        return this.driver.readSensor("reader.sample_present") === true;
      case "gripper_holding":
        return this.driver.readSensor("gripper.holding") === true;
      case "reading_available":
        return typeof this.driver.readSensor("reader.value") === "number";
      case "rack_slot_free":
        return RACK_IDS.some((id) => id !== this.origin?.rack && this.scene.freeSlot(id) !== null);
    }
  }

  private require(name: CheckName, context?: string): void {
    if (!this.check(name)) throw new StepFailure(`Check "${name}" failed${context ? `. ${context}` : ""}`);
  }

  /** Put the arm back where the step expects to start. */
  private async prepareRetry(step: Step): Promise<void> {
    if (step.op === "learned_skill") await this.regrasp();
  }

  /** Take the tube back out of the reader (if it is there) and hold it above the slot. */
  private async regrasp(): Promise<void> {
    const stuck = this.scene.tubeInReader();
    if (stuck) await this.driver.pick(stuck);
    await this.driver.travelTo(this.driver.namedPoint("reader.above_slot"));
  }

  private async escalate(step: Exclude<Step, { op: "branch" }>, vars: Vars, reason: string): Promise<void> {
    if (step.on_fail === "stop") throw new Stop(reason);
    this.emit({ type: "escalate", step, reason });
    const tube = this.scene.tubeInReader();
    const decision = await this.recover({
      skill: this.skill,
      step,
      reason,
      item: this.item?.id,
      allowed: RECOVERIES,
      state: {
        holding: this.driver.readSensor("gripper.holding") === true,
        tubeInReader: tube?.location.at === "reader" ? tube.location.state : null,
        reading: this.scene.state.readerValue,
      },
    });
    // Whatever comes back, only a recovery from the fixed list is ever carried out.
    const recovery: Recovery = RECOVERIES.includes(decision.recovery) ? decision.recovery : "stop";
    this.emit({ type: "recovery", recovery, reason: decision.reason, source: decision.source ?? "claude" });

    switch (recovery) {
      case "stop":
        throw new Stop(reason);
      case "return_and_skip":
        await this.returnItem();
        throw new SkipItem(decision.reason || reason);
      case "retry":
      case "regrasp_and_retry": {
        // One more try. If it fails again the run stops; it does not loop.
        try {
          if (recovery === "regrasp_and_retry" || step.op === "learned_skill") await this.regrasp();
          const detail = await this.attempt(step, vars);
          this.emit({ type: "step_ok", step, detail });
        } catch (error) {
          if (!(error instanceof StepFailure) && !(error instanceof DriverError)) throw error;
          throw new Stop(`${error.message} (after recovery "${recovery}")`);
        }
      }
    }
  }

  /** Put the current tube back in the rack it came from. */
  private async returnItem(): Promise<void> {
    const stuck = this.scene.tubeInReader();
    if (stuck) await this.driver.pick(stuck);
    if (this.scene.heldTube() && this.origin) await this.driver.placeInRack(this.origin.rack);
  }
}

// --- small parsers: no eval, no free-form code ---------------------------------

export function parseForEach(program: Program): { rack: RackId } | null {
  if (!program.for_each) return null;
  const match = /^\s*tube\s+in\s+(\w+)\s*$/.exec(program.for_each);
  if (!match || !isRack(match[1])) throw new Error(`Unsupported for_each "${program.for_each}"`);
  return { rack: match[1] };
}

function parseFreeSlot(target: string): RackId {
  const match = /^(\w+)\.free_slot$/.exec(target);
  if (!match || !isRack(match[1])) throw new StepFailure(`Cannot place at "${target}"`);
  return match[1];
}

function isRack(name: string): name is RackId {
  return (RACK_IDS as string[]).includes(name);
}

/** Evaluates conditions of the form `<variable> <op> <number>`, e.g. "reading >= 0.5". */
export function evaluate(condition: string, vars: Vars): boolean {
  const match = /^\s*(\w+)\s*(>=|<=|>|<|==|!=)\s*(-?\d+(?:\.\d+)?)\s*$/.exec(condition);
  if (!match) throw new Error(`Unsupported condition "${condition}"`);
  const [, name, op, raw] = match;
  if (!(name in vars)) throw new Error(`Condition uses "${name}" before it is read`);
  const left = vars[name];
  const right = Number(raw);
  switch (op) {
    case ">=":
      return left >= right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    case "<":
      return left < right;
    case "==":
      return left === right;
    default:
      return left !== right;
  }
}

/** Static problems with a program, found without running it. */
export function validateProgram(program: Program): string[] {
  const problems: string[] = [];
  try {
    parseForEach(program);
  } catch (error) {
    problems.push((error as Error).message);
  }
  const known = new Set<string>();
  const walk = (steps: Step[]) => {
    for (const s of steps) {
      if (s.op === "read") known.add(s.into);
      if (s.op === "branch") {
        const name = /^\s*(\w+)/.exec(s.if)?.[1];
        try {
          evaluate(s.if, { [name ?? ""]: 0 });
        } catch (error) {
          problems.push((error as Error).message);
        }
        if (name && !known.has(name)) problems.push(`Branch uses "${name}" before a read step sets it`);
        walk(s.then);
        walk(s.else ?? []);
      }
      if (s.op === "place" && !/^(input_rack|keep_rack|discard_rack)\.free_slot$/.test(s.target)) {
        problems.push(`Cannot place at "${s.target}"`);
      }
      if ((s.op === "move_to" || s.op === "press") && !/^(reader\.(slot|above_slot|start_button)|home)$/.test(s.target)) {
        problems.push(`Unknown target "${s.target}"`);
      }
    }
  };
  walk(program.steps);
  return problems;
}
