"""Stand-in for a learned policy (an action model such as pi-0). No neural network
runs here: it is a scripted controller with the interface a real action model would
have, and noise you control.

Its success rates show the mechanism (checks and retries around an unreliable step).
They are not evidence about real action models.
"""

from __future__ import annotations

import random

import numpy as np

from .driver import Driver
from .world import World

TICK_SECONDS = 0.1
NOISE_SIGMA_M = 0.005  # standard deviation of the observed slot position at noise = 1
CLEARANCE_M = 0.002
DESCEND_WHEN_ERROR_BELOW_M = 0.003
DESCENT_PER_TICK_M = 0.02
LATERAL_GAIN = 0.3


def seat_tube(world: World, driver: Driver, *, noise: float, timeout_s: float, rng: random.Random) -> str:
    """Seat the held tube in the reader slot. Expects the gripper above the slot.

    Returns "seated", "tilted" or "timeout".
    """
    sigma = noise * NOISE_SIGMA_M
    t = 0.0
    while t < timeout_s:
        slot = world.reader_slot()
        observed = slot[:2] + np.array([rng.gauss(0, sigma), rng.gauss(0, sigma)])
        here = driver.position
        error = observed - here[:2]
        aligned = np.linalg.norm(error) < DESCEND_WHEN_ERROR_BELOW_M
        z = max(slot[2], here[2] - DESCENT_PER_TICK_M) if aligned else here[2]
        driver.move_to([*(here[:2] + error * LATERAL_GAIN), z], speed=0.3)
        t += TICK_SECONDS
        if driver.position[2] <= slot[2] + 5e-4:
            offset = float(np.linalg.norm(driver.position[:2] - slot[:2]))
            state = "seated" if offset <= CLEARANCE_M else "tilted"
            driver.release(at="reader", state=state)
            return state
    return "timeout"
