"""Runs program.json step by step. No model is in the loop: the only way out to
Claude is the `recover` callback, and it is only called after a step's retries are
spent. A recovery is a choice from a fixed list."""

from __future__ import annotations

import itertools
import random
import re
from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

from ..sim.driver import Driver, DriverError
from ..sim.scene import SceneSpec
from ..sim.world import FALLEN_TILT, World
from .skill import RECOVERIES, Branch, Each, Goal, Program, SkillInput

# The learned-policy stand-in. No neural network runs: a step marked "learned" is the normal
# placement with this much random error (at noise = 1) added to where it lets go. Its success
# rates show the mechanism (checks and retries around an unreliable step), nothing about real models.
LEARNED_SIGMA_M = 0.006
# A forced slip lets go this far from the aim: off center, but still resting on what it was put on.
SLIP_M = 0.015


class StepFailure(Exception):
    pass


class _Stop(Exception):
    pass


class _SkipItem(Exception):
    pass


class NotApproved(Exception):
    pass


@dataclass
class RecoverRequest:
    skill: SkillInput
    step: dict
    reason: str
    item: str | None
    allowed: tuple[str, ...]
    state: dict


Recover = Callable[[RecoverRequest], dict]


def policy_recover(request: RecoverRequest) -> dict:
    """A fixed recovery policy with no model: used for headless runs and tests, and
    as the fallback when Claude cannot be reached."""
    if request.item:
        return {"recovery": "return_and_skip", "reason": "It would not go where it should. Put it back and moved on.", "source": "policy"}
    return {"recovery": "stop", "reason": "This failure needs a person.", "source": "policy"}


@dataclass
class RunResult:
    status: str = "completed"
    reason: str | None = None
    skipped: list[str] = field(default_factory=list)
    goals: list[dict] = field(default_factory=list)
    events: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        met = sum(g["met"] for g in self.goals)
        return {"status": self.status, "reason": self.reason, "skipped": self.skipped, "goals": self.goals,
                "score": {"met": met, "total": len(self.goals)}}


def run_skill(
    skill: SkillInput,
    world: World,
    *,
    approved: bool = False,
    verification: bool = False,
    policy_noise: float = 0.0,
    seed: int = 1,
    recover: Recover = policy_recover,
    checks_enabled: bool = True,
    slip: str | None = None,
    on_event: Callable[[dict], None] | None = None,
    should_stop: Callable[[], bool] = lambda: False,
) -> RunResult:
    """Run a skill. Verification runs test a skill before a person has approved it;
    any other run requires approval. `slip` names a learned step (e.g. "steps.5") that misses on
    every one of its tries the first time it runs, to show what happens when retries run out."""
    if not approved and not verification:
        raise NotApproved(f'Skill "{skill.name}" is not approved. Only verification runs are allowed.')
    return _Run(skill, world, policy_noise, seed, recover, checks_enabled, slip, on_event, should_stop).execute()


class _Run:
    def __init__(self, skill, world, noise, seed, recover, checks, slip, on_event, should_stop):
        self.skill, self.world, self.noise = skill, world, noise
        self.driver = Driver(world)
        self.rng = random.Random(seed)
        self.recover, self.checks, self.on_event, self.should_stop = recover, checks, on_event, should_stop
        self.slip = slip  # the path of the step to make slip; cleared once it has
        self.result = RunResult()
        self.item: str | None = None  # the thing the loop is on
        self.carrying: str | None = None  # the thing last picked
        self.picked_from = np.zeros(2)
        self.met_at: dict[str, int] = {}  # goal (by object) -> when it last became true, as a count of events

    def emit(self, type_: str, **data) -> None:
        frame = len(self.world.recording.frames) if self.world.recording else 0
        event = {"type": type_, "t": round(self.world.data.time, 3), "frame": frame, **data}
        if type_ == "step_ok" and data.get("op") in ("place", "push", "draw"):
            self.note_goals()
        self.result.events.append(event)
        if self.on_event:
            self.on_event(event)

    def note_goals(self) -> None:
        """Remembers when each goal became true, so that a goal with "after" can be checked for its order. Goals only
        become true when the robot places, pushes or draws, so it is enough to look after each of those."""
        if not any(g.after for g in self.skill.goals):
            return
        for g in known_goals(self.skill, self.world):
            if goal_met(g, self.world):
                self.met_at.setdefault(g.object, len(self.result.events))
            else:
                self.met_at.pop(g.object, None)  # knocked off: it counts from when it is put back

    def execute(self) -> RunResult:
        program = self.skill.program
        self.note_goals()  # a goal can be true from the start
        try:
            if program.for_each:
                self.each(parse_for_each(program), program.steps, "steps")
            else:
                self.run_steps(program.steps, "steps")
            self.driver.home()
            self.driver.wait(0.5)
            self.emit("completed")
        except _Stop as stop:
            self.result.status, self.result.reason = "stopped", str(stop)
            self.emit("stopped", reason=str(stop))
        self.result.goals = check_goals(self.skill, self.world, self.met_at)
        return self.result

    def each(self, group: str, steps, path: str) -> None:
        """Run the steps once for every thing in a group, with "item" standing for it."""
        outer = self.item
        items = [t.name for t in self.world.scene.group(group)]
        for index, item in enumerate(items):
            self.item, self.carrying = item, None
            self.emit("item_start", item=item, index=index, total=len(items))
            try:
                self.run_steps(steps, path)
                self.emit("item_done", item=item)
            except _SkipItem as skip:
                self.result.skipped.append(item)
                self.emit("item_skipped", item=item, reason=str(skip))
        self.item = outer

    def run_steps(self, steps, path: str) -> None:
        for i, step in enumerate(steps):
            if self.should_stop():
                raise _Stop("Stopped by the user.")
            here = f"{path}.{i}"
            if isinstance(step, Each):
                self.each(step.in_, step.steps, f"{here}.steps")
            elif isinstance(step, Branch):
                taken = evaluate(step.if_, self.world.scene, self.item)
                self.emit("step_ok", path=here, op="branch", detail=f"{step.if_} is {str(taken).lower()}")
                self.run_steps(step.then if taken else (step.else_ or []), f"{here}.{'then' if taken else 'else'}")
            else:
                self.run_step(step, here)

    def run_step(self, step, path: str) -> None:
        attempts = 1 + ((step.retries or 0) if self.checks else 0)
        slip = path == self.slip and step.op == "place" and bool(step.learned)
        if slip:
            self.slip = None  # only the first time: a recovery's own try, and later items, run as usual
        reason = ""
        for attempt in range(1, attempts + 1):
            self.emit("step_start", path=path, op=step.op, attempt=attempt, attempts=attempts)
            try:
                self.emit("step_ok", path=path, op=step.op, detail=self.attempt(step, again=attempt > 1, slip=slip))
                return
            except (StepFailure, DriverError, KeyError) as error:
                reason = str(error).strip('"')
                self.emit("step_failed", path=path, op=step.op, attempt=attempt, reason=reason, forced=slip)
        if self.checks:  # a bare policy carries on regardless
            self.escalate(step, path, reason)

    def attempt(self, step, again: bool = False, slip: bool = False) -> str | None:
        """One try at a step. Raises when it does not succeed."""
        w, d = self.world, self.driver
        if step.op in ("pick", "push"):
            name = self.item if step.object == "item" else step.object
            if name is None:
                raise StepFailure('"item" only means something inside a for_each')
            if step.op == "push":
                d.push(name, step.direction)
                return f"{name} pushed"
            where = w.position(name)[:2]
            d.pick(name)
            self.carrying, self.picked_from = name, where
            return name
        if step.op == "draw":
            before = len(w.ink)
            d.draw(step.on, [[w.point(step.on, p) for p in stroke] for stroke in step.strokes])
            if self.checks and len(w.ink) == before:
                raise StepFailure(f"The pen left no mark on {step.on}")
            return f"drew {len(step.strokes)} strokes on {step.on}"

        name = self.carrying
        if again and name and w.held != name:  # the last try left it somewhere; fetch it
            d.pick(name)
        target = None if step.on == "table" else w.thing(step.on.partition(".")[0])
        aim = w.point(step.on, step.offset or (0.0, 0.0))
        sigma = self.noise * LEARNED_SIGMA_M if step.learned else 0.0
        let_go_at = aim + np.array([self.rng.gauss(0, sigma), self.rng.gauss(0, sigma)])
        if slip:
            angle = self.rng.uniform(0, 2 * np.pi)
            let_go_at = aim + SLIP_M * np.array([np.cos(angle), np.sin(angle)])
        into = target is not None and target.shape in ("bin", "cup")
        d.place(let_go_at, step.yaw, drop_from=w.position(target.name)[2] + w.half_height(target.name) if into else None, stand=bool(step.stand))
        if self.checks and name and not w.is_on(name, step.on, step.offset or (0.0, 0.0)):
            raise StepFailure(f"{name} did not end up on {step.on}")
        if self.checks and name and step.stand and not w.standing(name):
            raise StepFailure(f"{name} did not stay standing")
        self.carrying = None  # it is where it belongs; a later recovery must not touch it
        return f"{name} on {step.on}"

    def escalate(self, step, path, reason) -> None:
        if step.on_fail == "stop":
            raise _Stop(reason)
        self.emit("escalate", path=path, op=step.op, reason=reason)
        decision = self.recover(
            RecoverRequest(
                skill=self.skill,
                step=step.model_dump(by_alias=True, exclude_none=True),
                reason=reason,
                item=self.item,
                allowed=RECOVERIES,
                state={"holding": self.world.held, "things": self.world.describe()},
            )
        )
        # Whatever comes back, only a recovery from the fixed list is ever carried out.
        recovery = decision.get("recovery") if decision.get("recovery") in RECOVERIES else "stop"
        self.emit("recovery", recovery=recovery, reason=decision.get("reason", ""), source=decision.get("source", "claude"))
        try:
            if recovery == "return_and_skip":
                if self.carrying:
                    if self.world.held != self.carrying:
                        self.driver.pick(self.carrying)
                    self.driver.place(self.picked_from)
                    self.carrying = None
                if self.item:
                    raise _SkipItem(decision.get("reason") or reason)
            elif recovery == "retry":  # one more try; if it fails again the run stops, it does not loop
                self.emit("step_ok", path=path, op=step.op, detail=self.attempt(step, again=True))
                return
        except (StepFailure, DriverError, KeyError) as error:
            raise _Stop(f'{error} (after recovery "{recovery}")') from error
        raise _Stop(reason)


# --- small parsers: no eval, no free-form code ---------------------------------


def parse_for_each(program: Program) -> str:
    match = re.fullmatch(r"\s*item\s+in\s+(\w+)\s*", program.for_each or "")
    if not match:
        raise ValueError(f'Unsupported for_each "{program.for_each}". Use "item in <group>".')
    return match.group(1)


_OPS = {">=": lambda a, b: a >= b, "<=": lambda a, b: a <= b, ">": lambda a, b: a > b,
        "<": lambda a, b: a < b, "==": lambda a, b: a == b, "!=": lambda a, b: a != b}
_PROPERTIES = {"color": lambda t: t.color, "shape": lambda t: t.shape, "name": lambda t: t.name,
               "width": lambda t: min(t.size[:2]), "length": lambda t: max(t.size[:2]), "height": lambda t: t.size[2]}


def evaluate(condition: str, scene: SceneSpec, item: str | None) -> bool:
    """Evaluates `<thing>.<property> <op> <value>`, e.g. "item.color == red" or "item.length >= 0.1"."""
    condition = condition.replace(".colour", ".color").replace("grey", "gray")  # skills saved with the old spelling
    match = re.fullmatch(r"\s*(\w+)\.(\w+)\s*(>=|<=|>|<|==|!=)\s*(-?[\w.]+)\s*", condition)
    if not match or match.group(2) not in _PROPERTIES:
        raise ValueError(f'Unsupported condition "{condition}". Properties: {", ".join(_PROPERTIES)}.')
    name, prop, op, literal = match.groups()
    thing = scene.thing(item if name == "item" else name)
    if thing is None:
        raise ValueError(f'Condition "{condition}" names a thing that is not in the scene')
    value = _PROPERTIES[prop](thing)
    return _OPS[op](value, float(literal) if isinstance(value, float) else literal)


def validate_skill(skill: SkillInput, scene: SceneSpec) -> list[str]:
    """Problems with a skill on a scene, found without running it."""
    problems: list[str] = []
    item = None
    if skill.program.for_each:
        try:
            group = scene.group(parse_for_each(skill.program))
            item = group[0].name if group else None
            if not group:
                problems.append(f'for_each: no thing in the scene has group "{parse_for_each(skill.program)}"')
        except ValueError as error:
            problems.append(str(error))

    def place_ok(ref: str) -> bool:
        if ref == "table":
            return True
        name, _, spot = ref.partition(".")
        thing = scene.thing(name)
        return thing is not None and (not spot or spot in thing.spots)

    def walk(steps, item, looping: bool) -> None:
        for s in steps:
            if s.op in ("pick", "push"):
                if s.object == "item" and not looping:
                    problems.append(f'{s.op} "item" needs a for_each or an each')
                elif s.object != "item" and (scene.thing(s.object) is None or scene.thing(s.object).fixed):
                    problems.append(f'{s.op}: "{s.object}" is not a movable thing in the scene')
            elif s.op == "place" and not place_ok(s.on):
                problems.append(f'place: "{s.on}" is not a thing or spot in the scene')
            elif s.op == "place" and s.on == "table" and s.offset is None:
                problems.append('place: "table" needs an offset, the point on the table')
            elif s.op == "draw" and (scene.thing(s.on) is None or scene.thing(s.on).shape != "sheet"):
                problems.append(f'draw: "{s.on}" is not a sheet in the scene')
            elif s.op == "each":
                group = scene.group(s.in_)
                if not group:
                    problems.append(f'each: no thing in the scene has group "{s.in_}"')
                walk(s.steps, group[0].name if group else None, True)
            elif s.op == "branch":
                try:
                    evaluate(s.if_, scene, item)
                except (ValueError, TypeError) as error:
                    problems.append(str(error))
                walk(s.then, item, looping)
                walk(s.else_ or [], item, looping)

    walk(skill.program.steps, item, bool(skill.program.for_each))
    objects = [g.object for g in skill.goals]
    for g in skill.goals:
        if scene.thing(g.object) is None or (g.on is not None and not place_ok(g.on)):
            problems.append(f'goal: "{g.object}"' + (f' on "{g.on}"' if g.on else '') + ' names something that is not in the scene')
        elif g.ink is not None and scene.thing(g.object).shape != "sheet":
            problems.append(f'goal: ink goes on a sheet, and "{g.object}" is not one')
        for name in g.after or []:
            if name not in objects or name == g.object:
                problems.append(f'goal: "{g.object}" is after "{name}", which is not the object of another goal')
            elif objects.count(name) > 1:
                problems.append(f'goal: "{g.object}" is after "{name}", which is the object of more than one goal, so it is unclear which')
    return problems


INK_SPACING = 0.005  # a drawing goal is checked at points this far apart along each stroke
INK_REACH = 0.004  # each of those points needs a mark this close
INK_COVERED = 0.9  # and this share of them must have one


def goal_met(goal: Goal, world: World) -> bool:
    if goal.fallen:
        return world.tilt(goal.object) > FALLEN_TILT
    if goal.ink is not None:
        points = []
        for stroke in goal.ink:
            corners = [world.point(goal.object, p) for p in stroke]
            for a, b in itertools.pairwise(corners):
                n = max(1, int(np.linalg.norm(b - a) / INK_SPACING))
                points += [a + (b - a) * i / n for i in range(n)]
            points.append(corners[-1])
        marks = np.array(world.ink).reshape(-1, 2)
        covered = sum(bool(len(marks)) and float(np.min(np.linalg.norm(marks - p, axis=1))) <= INK_REACH for p in points)
        return covered >= INK_COVERED * len(points)
    met = world.is_on(goal.object, goal.on, goal.offset or (0.0, 0.0)) and (not goal.stand or world.standing(goal.object))
    return not met if goal.not_ else met


def known_goals(skill: SkillInput, world: World) -> list[Goal]:
    return [g for g in skill.goals if world.scene.thing(g.object) and (g.on in (None, "table") or world.scene.thing(g.on.partition(".")[0]))]


def check_goals(skill: SkillInput, world: World, met_at: dict[str, int] | None = None) -> list[dict]:
    """Which of the skill's goals hold in the world as it is now. A goal with "after" holds only if each goal it names
    became true no later than it did (met_at, from the run); those that did not are listed under "out_of_order"."""
    results = []
    for g in known_goals(skill, world):
        result = {**g.dump(), "met": goal_met(g, world)}
        if g.after and result["met"] and met_at is not None:
            when = met_at.get(g.object, -1)
            late = [name for name in g.after if met_at.get(name, when + 1) > when]
            if late:
                result |= {"met": False, "out_of_order": late}
        results.append(result)
    return results
