/**
 * Stand-in for a learned policy (an action model such as pi-0). No neural
 * network runs here: it is a scripted controller with the interface a real
 * action model would have, and noise you control.
 *
 * Its success rates show the mechanism (checks and retries around an
 * unreliable step). They are not evidence about real action models.
 */
import type { Clock, Driver } from "./driver";
import { gaussian, type Rng } from "./rng";
import { v, type Scene } from "./scene";

export type LearnedOutcome = "seated" | "tilted" | "timeout";

export type LearnedOptions = {
  /** 0 is a perfect policy; 1 is very noisy. */
  noise: number;
  timeoutSeconds: number;
  rng: Rng;
  clock: Clock;
};

const TICK_SECONDS = 0.1;
/** Standard deviation of the observed slot position at noise = 1. */
const NOISE_SIGMA_M = 0.005;
const CLEARANCE_M = 0.002;
const DESCEND_WHEN_ERROR_BELOW_M = 0.003;
const DESCENT_PER_TICK_M = 0.02;
const LATERAL_GAIN = 0.3;

/** Seat the held tube in the reader slot. Expects the gripper above the slot. */
export async function seatTube(scene: Scene, driver: Driver, options: LearnedOptions): Promise<LearnedOutcome> {
  const sigma = options.noise * NOISE_SIGMA_M;
  for (let t = 0; t < options.timeoutSeconds; t += TICK_SECONDS) {
    const slot = scene.readerSlot();
    const observed = {
      x: slot.x + gaussian(options.rng) * sigma,
      z: slot.z + gaussian(options.rng) * sigma,
    };
    const here = driver.position;
    const errorX = observed.x - here.x;
    const errorZ = observed.z - here.z;
    const looksAligned = Math.hypot(errorX, errorZ) < DESCEND_WHEN_ERROR_BELOW_M;
    const y = looksAligned ? Math.max(slot.y, here.y - DESCENT_PER_TICK_M) : here.y;
    await driver.moveTo(v(here.x + errorX * LATERAL_GAIN, y, here.z + errorZ * LATERAL_GAIN), 0.3);
    await options.clock.tick(TICK_SECONDS);

    if (driver.position.y <= slot.y + 1e-9) {
      const trueOffset = Math.hypot(driver.position.x - slot.x, driver.position.z - slot.z);
      const state = trueOffset <= CLEARANCE_M ? "seated" : "tilted";
      driver.release({ at: "reader", state });
      return state;
    }
  }
  return "timeout";
}
