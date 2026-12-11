"""Runs program.json step by step, as code. Today the only way out to
Claude is the `recover` callback, and it is only called after a step's retries are
spent. A recovery is a choice from a fixed list."""

from __future__ import annotations

import itertools
import random
import re
from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

from ..sim.driver import INK_LENGTH, Driver, DriverError
from ..sim.model import FINGER_OPEN
from ..sim.scene import SceneSpec
from ..sim.world import FALLEN_TILT, PLACE_TOLERANCE, World
from .skill import RECOVERIES, Branch, Call, Each, Goal, Place, Program, SkillInput, line_length, lines

# The learned-policy stand-in. No neural network runs: a step marked "learned" is the normal
# placement with this much random error (at noise = 1) added to where it lets go. Its success
# rates show the mechanism (checks and retries around an unreliable step), nothing about real models.
LEARNED_SIGMA_M = 0.006
# A forced slip lets go this far from the aim: off center, but still resting on what it was put on.
SLIP_M = 0.015


INK_M = float(INK_LENGTH.split()[0])
MAX_CALL_DEPTH = 8  # routines calling routines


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


def _places(program: Program):
    """Every place step of a program, wherever it is nested."""
    pending = [*program.steps, *(step for routine in (program.routines or {}).values() for step in routine.steps)]
    while pending:
        step = pending.pop()
        if isinstance(step, Place):
            yield step
        pending += [*getattr(step, "steps", ()), *getattr(step, "then", ()), *(getattr(step, "else_", None) or ())]


class _Run:
    def __init__(self, skill, world, noise, seed, recover, checks, slip, on_event, should_stop):
        self.skill, self.world, self.noise = skill, world, noise
        # The places things must end up that stay put: on the table or on a fixed thing.
        ends = [world.point(g.on, g.offset or (0.0, 0.0)) for g in known_goals(skill, world) if g.on and (g.on == "table" or world.thing(g.on.partition(".")[0]).fixed)]
        # And the places the program itself sets things down that stay put: a goal may not say where (a domino that must fall).
        ends += [world.point(p.on, p.offset or (0.0, 0.0)) for p in _places(skill.program)
                 if p.on == "table" or getattr(world.scene.thing(p.on.partition(".")[0]), "fixed", False)]
        self.driver = Driver(world, keep_clear=ends)
        self.rng = random.Random(seed)
        self.recover, self.checks, self.on_event, self.should_stop = recover, checks, on_event, should_stop
        self.slip = slip  # the path of the step to make slip; cleared once it has
        self.result = RunResult()
        self.item: str | None = None  # the thing the loop is on
        self.index = 0  # and how many things the loop took before it
        self.carrying: str | None = None  # the thing last picked
        self.picked_from = np.zeros(2)
        self.met_at: dict[str, int] = {}  # goal (by object) -> when it last became true, as a count of events
        self.calls: list[tuple[str, dict[str, str]]] = []  # the call steps being run (path, parameters), outermost first

    def emit(self, type_: str, **data) -> None:
        frame = len(self.world.recording.frames) if self.world.recording else 0
        event = {"type": type_, "t": round(self.world.data.time, 3), "frame": frame, **data}
        if self.calls and "path" in data:
            event["within"] = [path for path, _ in self.calls]  # the call steps this one runs inside
        if type_ == "step_ok" and data.get("op") in ("place", "push", "draw", "grip", "move"):
            self.note_goals()
        self.result.events.append(event)
        if self.on_event:
            self.on_event(event)

    def note_goals(self) -> None:
        """Remembers when each goal became true, so that a goal with "after" can be checked for its order. Goals only
        become true when the robot moves something, so it is enough to look after each step that can."""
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
                self.each(self.world.scene.group(parse_for_each(program)), program.steps, "steps")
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

    def each(self, things, steps, path: str) -> None:
        """Run the steps once for every one of the things, with "item" standing for it."""
        outer = self.item, self.index
        items = [t.name for t in things]
        for index, item in enumerate(items):
            self.item, self.index, self.carrying = item, index, None
            self.emit("item_start", item=item, index=index, total=len(items))
            try:
                self.run_steps(steps, path)
                self.emit("item_done", item=item)
            except _SkipItem as skip:
                self.result.skipped.append(item)
                self.emit("item_skipped", item=item, reason=str(skip))
        self.item, self.index = outer

    def run_steps(self, steps, path: str) -> None:
        for i, step in enumerate(steps):
            if self.should_stop():
                raise _Stop("Stopped by the user.")
            here = f"{path}.{i}"
            if isinstance(step, Each):
                self.each(ordered(self.world.scene.group(step.in_), step.ordered_by, step.order), step.steps, f"{here}.steps")
            elif isinstance(step, Call):
                self.call(step, here)
            elif isinstance(step, Branch):
                taken = evaluate(self.bound_condition(step.if_), self.world.scene, self.item)
                self.emit("step_ok", path=here, op="branch", detail=f"{step.if_} is {str(taken).lower()}")
                self.run_steps(step.then if taken else (step.else_ or []), f"{here}.{'then' if taken else 'else'}")
            else:
                self.run_step(step, here)

    def call(self, step: Call, path: str) -> None:
        routine = (self.skill.program.routines or {}).get(step.routine)
        if routine is None:
            raise _Stop(f'There is no routine "{step.routine}"')
        if len(self.calls) >= MAX_CALL_DEPTH:
            raise _Stop(f'Routines call each other more than {MAX_CALL_DEPTH} deep')
        bound = {param: self.thing_name(step.with_.get(param, param)) for param in routine.params}
        self.emit("step_ok", path=path, op="call", detail=step.routine)
        self.calls.append((path, bound))
        try:
            self.run_steps(routine.steps, f"routines.{step.routine}.steps")
        finally:
            self.calls.pop()

    def thing_name(self, ref: str) -> str:
        """A name in a step as the world knows it: "item" is the thing the loop is on, and inside a routine a
        parameter is the thing the call set it to. A spot keeps its suffix ("tray.spot_2")."""
        name, dot, spot = ref.partition(".")
        if self.calls and name in self.calls[-1][1]:
            name = self.calls[-1][1][name]
        elif name == "item":
            if self.item is None:
                raise StepFailure('"item" only means something inside a for_each or an each')
            name = self.item
        return name + dot + spot

    def bound_condition(self, condition: str) -> str:
        match = re.match(r"\s*(\w+)\.", condition)
        if match and self.calls and match.group(1) in self.calls[-1][1]:
            return condition.replace(match.group(1), self.calls[-1][1][match.group(1)], 1)
        return condition

    def run_step(self, step, path: str) -> None:
        attempts = 1 + ((step.retries or 0) if self.checks else 0)
        slip = path == self.slip and step.op == "place" and bool(step.learned)
        if slip:
            self.slip = None  # only the first time: a recovery's own try, and later items, run as usual
        reason = ""
        for attempt in range(1, attempts + 1):
            self.emit("step_start", path=path, op=step.op, attempt=attempt, attempts=attempts)
            start = self.driver.joints
            try:
                self.emit("step_ok", path=path, op=step.op, detail=self.attempt(step, again=attempt > 1, slip=slip))
                return
            except (StepFailure, DriverError, KeyError) as error:
                reason = str(error).strip('"')
                self.emit("step_failed", path=path, op=step.op, attempt=attempt, reason=reason, forced=slip)
                if np.array_equal(self.driver.joints, start):
                    break  # the arm was never moved (the driver refused the move, say), so the same try would fail the same way
        if self.checks:  # a bare policy carries on regardless
            self.escalate(step, path, reason)

    def attempt(self, step, again: bool = False, slip: bool = False) -> str | None:
        """One try at a step. Raises when it does not succeed."""
        w, d = self.world, self.driver
        if step.op in ("move", "grip", "wait"):
            return self.primitive(step)
        if step.op in ("pick", "push"):
            name = self.thing_name(step.object)
            if step.op == "push":
                d.push(name, step.direction)
                return f"{name} pushed"
            where = w.position(name)[:2]
            aside = d.pick(name)
            self.carrying, self.picked_from = name, where
            return name + (f", after moving {' and '.join(aside)} out of the way" if aside else "")
        if step.op == "draw":
            sheet = self.thing_name(step.on)
            before = len(w.ink)
            d.draw(sheet, [[w.point(sheet, p) for p in line] for line in lines(step.strokes)])
            if self.checks and len(w.ink) == before:
                raise StepFailure(f"The pen left no mark on {sheet}")
            return f"drew {len(step.strokes)} strokes on {sheet}"

        name = self.carrying
        if again and name and w.held != name:  # the last try left it somewhere; fetch it
            d.pick(name)
        on = self.thing_name(step.on)
        target = None if on == "table" else w.thing(on.partition(".")[0])
        offset = tuple(np.add(step.offset or (0.0, 0.0), np.multiply(step.step or (0.0, 0.0), self.index)))
        aim = w.point(on, offset)
        sigma = self.noise * LEARNED_SIGMA_M if step.learned else 0.0
        let_go_at = aim + np.array([self.rng.gauss(0, sigma), self.rng.gauss(0, sigma)])
        if slip:
            angle = self.rng.uniform(0, 2 * np.pi)
            let_go_at = aim + SLIP_M * np.array([np.cos(angle), np.sin(angle)])
        into = target is not None and target.shape in ("bin", "cup")
        d.place(let_go_at, step.yaw, drop_from=w.position(target.name)[2] + w.half_height(target.name) if into else None, stand=bool(step.stand))
        if self.checks and name and not w.is_on(name, on, offset):
            raise StepFailure(f"{name} did not end up on {on}")
        if self.checks and name and step.stand and not w.standing(name):
            raise StepFailure(f"{name} did not stay standing")
        self.carrying = None  # it is where it belongs; a later recovery must not touch it
        return f"{name} on {on}"

    def primitive(self, step) -> str:
        """One low-level step: move the tool, open or close the fingers, or wait."""
        w, d = self.world, self.driver
        if step.op == "wait":
            d.wait(step.seconds)
            return f"waited {step.seconds:g} s"
        if step.op == "grip":
            if not step.close:
                d.grip(close=False)
                d.open_to(FINGER_OPEN * 2 if step.width is None else step.width)
                self.carrying = None
                return "opened" if step.width is None else f"opened to {step.width * 100:g} cm"
            held = d.grip(close=True)
            if held:
                self.carrying, self.picked_from = held, w.position(held)[:2]
            return f"holding {held}" if held else "closed"
        speed = step.speed
        if step.by is not None:
            target = d.position + np.asarray(step.by, dtype=float)
            yaw = step.yaw
            if step.until_touch:
                gone = d.move_until(step.by, float(np.linalg.norm(step.by)), speed=speed or 0.05)
                return f"touched after {gone * 100:.1f} cm"
            d.go(target, yaw, step.tilt, straight=True, speed=speed)
            return "moved"
        to = self.thing_name(step.to)
        name = to.partition(".")[0]
        xy = w.point(to, step.offset or (0.0, 0.0))
        top = 0.0 if name == "table" else w.top(name)
        frame = 0.0 if name == "table" else w.yaw(name)
        yaw = None if step.yaw is None else frame + step.yaw
        d.go([xy[0], xy[1], top + step.height], yaw, step.tilt, straight=bool(step.straight), speed=speed)
        return f"at {to}"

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


def ordered(things: list, by: str | None, order) -> list:
    """The things of a loop in the order it takes them: as the scene lists them, by a property's size, or by a
    list of its values, with things whose value is not in the list last."""
    if by is None:
        return things
    if by not in _PROPERTIES:
        raise ValueError(f'each: cannot order by "{by}". Properties: {", ".join(_PROPERTIES)}.')
    value = _PROPERTIES[by]
    if isinstance(order, list):
        return sorted(things, key=lambda t: order.index(value(t)) if value(t) in order else len(order))
    return sorted(things, key=lambda t: "" if value(t) is None else value(t), reverse=order == "descending")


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

    routines = skill.program.routines or {}

    def place_ok(ref: str, params=()) -> bool:
        if ref == "table":
            return True
        name, _, spot = ref.partition(".")
        if name in params:
            return True
        thing = scene.thing(name)
        return thing is not None and (not spot or spot in thing.spots)

    asked: dict[str | None, float] = {}  # meters of line asked of each marker

    def walk(steps, item, looping: bool, params=()) -> None:
        held = None  # the thing the step before picked up, when the program names it
        for s in steps:
            if s.op != "draw":
                held = scene.thing(s.object) if s.op == "pick" else None
            if s.op in ("pick", "push"):
                if s.object == "item" and not looping:
                    problems.append(f'{s.op} "item" needs a for_each or an each')
                elif s.object != "item" and s.object not in params and (scene.thing(s.object) is None or scene.thing(s.object).fixed):
                    problems.append(f'{s.op}: "{s.object}" is not a movable thing in the scene')
            elif s.op == "place" and not place_ok(s.on, params) and not (looping and s.on == "item"):
                problems.append(f'place: "{s.on}" is not a thing or spot in the scene')
            elif s.op == "place" and s.on == "table" and s.offset is None:
                problems.append('place: "table" needs an offset, the point on the table')
            elif s.op == "draw" and s.on not in params and (scene.thing(s.on) is None or scene.thing(s.on).shape != "sheet"):
                problems.append(f'draw: "{s.on}" is not a sheet in the scene')
            elif s.op == "draw" and not any(t.marks for t in scene.things):
                problems.append('draw: nothing in the scene can write. Build the scene again with "marks": true on the pen or pencil')
            elif s.op == "draw" and held is not None and not held.marks:
                problems.append(f'draw: "{held.name}" does not write. Pick up a thing that has "marks": true in the scene')
            elif s.op == "draw":
                sheet, drawn = scene.thing(s.on), lines(s.strokes)
                if sheet is not None and any(not (abs(x) <= sheet.size[0] / 2 and abs(y) <= sheet.size[1] / 2) for line in drawn for x, y in line):
                    xs, ys = [x for line in drawn for x, _ in line], [y for line in drawn for _, y in line]
                    problems.append(f'draw: the strokes run off "{s.on}". They span x {min(xs):.3f} to {max(xs):.3f} and y {min(ys):.3f} to {max(ys):.3f}, '
                                    f'and the sheet is x ±{sheet.size[0] / 2:.3f}, y ±{sheet.size[1] / 2:.3f}. Make it smaller or move it')
                who = held.name if held is not None else None
                asked[who] = asked.get(who, 0.0) + line_length(s.strokes)
                if asked[who] > INK_M:
                    problems.append(f'draw: {who or "the pen"} is asked for {asked[who]:.2f} m of line and holds about {INK_LENGTH}. '
                                    f'Draw smaller (writing takes about twice a capital\'s height of line for each letter), or use another pen for part of it')
            elif s.op == "move" and s.to is not None:
                if s.to.partition(".")[0] == "item" and not looping:
                    problems.append('move to "item" needs a for_each or an each')
                elif s.to.partition(".")[0] != "item" and not place_ok(s.to, params):
                    problems.append(f'move: "{s.to}" is not a thing or spot in the scene')
                elif s.to == "table" and s.offset is None:
                    problems.append('move: "table" needs an offset, the point on the table')
            elif s.op == "call":
                routine = routines.get(s.routine)
                if routine is None:
                    problems.append(f'call: there is no routine "{s.routine}"')
                    continue
                for param in routine.params:
                    value = s.with_.get(param)
                    if value is None:
                        problems.append(f'call {s.routine}: "{param}" is not set')
                    elif not (value in params or (value == "item" and looping) or place_ok(value)):
                        problems.append(f'call {s.routine}: "{param}" is set to "{value}", which is not a thing in the scene')
                for extra in set(s.with_) - set(routine.params):
                    problems.append(f'call {s.routine}: it has no parameter "{extra}"')
            elif s.op == "each":
                group = scene.group(s.in_)
                if not group:
                    problems.append(f'each: no thing in the scene has group "{s.in_}"')
                try:
                    ordered(group, s.ordered_by, s.order)
                except ValueError as error:
                    problems.append(str(error))
                walk(s.steps, group[0].name if group else None, True, params)
            elif s.op == "branch":
                try:
                    if not params or s.if_.partition(".")[0].strip() not in params:
                        evaluate(s.if_, scene, item)
                except (ValueError, TypeError) as error:
                    problems.append(str(error))
                walk(s.then, item, looping, params)
                walk(s.else_ or [], item, looping, params)

    def calls(steps):
        for s in steps:
            if s.op == "call":
                yield s.routine
            for inner in (getattr(s, "steps", None) or [], getattr(s, "then", None) or [], getattr(s, "else_", None) or []):
                yield from calls(inner)

    def loops(name, seen) -> bool:
        return name in seen or any(loops(c, seen | {name}) for c in calls(routines[name].steps) if c in routines)

    for name, routine in routines.items():
        walk(routine.steps, item, True, tuple(routine.params))
        if loops(name, frozenset()):
            problems.append(f'routine "{name}" calls itself, directly or through another routine')

    walk(skill.program.steps, item, bool(skill.program.for_each))
    objects = [g.object for g in skill.goals]
    for g in skill.goals:
        if scene.thing(g.object) is None or (g.on is not None and not place_ok(g.on)):
            problems.append(f'goal: "{g.object}"' + (f' on "{g.on}"' if g.on else '') + ' names something that is not in the scene')
        elif g.ink is not None and scene.thing(g.object).shape != "sheet":
            problems.append(f'goal: ink goes on a sheet, and "{g.object}" is not one')
        elif g.by is not None and not (scene.thing(g.by) and scene.thing(g.by).marks):
            problems.append(f'goal: ink "by" "{g.by}", which is not a thing that marks in the scene')
        for name in g.after or []:
            if name not in objects or name == g.object:
                problems.append(f'goal: "{g.object}" is after "{name}", which is not the object of another goal')
            elif objects.count(name) > 1:
                problems.append(f'goal: "{g.object}" is after "{name}", which is the object of more than one goal, so it is unclear which')
    return problems


INK_SPACING = 0.005  # a drawing goal is checked at points this far apart along each stroke
INK_REACH = 0.004  # each of those points needs a mark this close
INK_COVERED = 0.9  # and this share of them must have one


def _ink_gaps(goal: Goal, world: World) -> tuple[list[int], int]:
    """The strokes of an ink goal that have a point with no mark near it (one entry per such point), and how many points were checked."""
    marks = np.array(world.marks_by(goal.by)).reshape(-1, 2)
    gaps, total = [], 0
    for number, stroke in enumerate(lines(goal.ink), 1):
        corners = [world.point(goal.object, p) for p in stroke]
        points = [corners[-1]]
        for a, b in itertools.pairwise(corners):
            n = max(1, int(np.linalg.norm(b - a) / INK_SPACING))
            points += [a + (b - a) * i / n for i in range(n)]
        total += len(points)
        gaps += [number for p in points if not len(marks) or float(np.min(np.linalg.norm(marks - p, axis=1))) > INK_REACH]
    return gaps, total


def goal_met(goal: Goal, world: World) -> bool:
    if goal.fallen:
        return world.tilt(goal.object) > FALLEN_TILT
    if goal.ink is not None:
        gaps, total = _ink_gaps(goal, world)
        return total - len(gaps) >= INK_COVERED * total
    resting = world.held != goal.object  # a thing still in the gripper rests nowhere, even held right over its place
    met = resting and world.is_on(goal.object, goal.on, goal.offset or (0.0, 0.0)) and (not goal.stand or world.standing(goal.object))
    return not met if goal.not_ else met


def goal_why(goal: Goal, world: World) -> str | None:
    """Why a goal is not met, in the simulator's numbers, so a repair starts from a reason and not a guess."""
    if goal.ink is not None:
        gaps, total = _ink_gaps(goal, world)
        strokes = ", ".join(str(n) for n in sorted(set(gaps)))
        whose = f" from {goal.by}" if goal.by else ""
        return (f"{len(gaps)} of the {total} points checked along the strokes have no ink{whose} within {INK_REACH * 1000:.0f} mm "
                f"(strokes {strokes}, counting from 1, with each line of an arc or of writing counted)")
    if goal.fallen or goal.not_ or goal.on is None:
        return None
    target = None if goal.on == "table" else world.thing(goal.on.partition(".")[0])
    if target is not None and target.shape in ("bin", "cup"):
        return None
    off = float(np.linalg.norm(world.position(goal.object)[:2] - world.point(goal.on, goal.offset or (0.0, 0.0))))
    if off > PLACE_TOLERANCE:
        return f"{goal.object} is {off * 100:.1f} cm from that place; {PLACE_TOLERANCE * 100:.0f} cm is allowed"
    if target is not None and world.position(goal.object)[2] <= world.position(target.name)[2]:
        return f"{goal.object} is not above {target.name}"
    return f"{goal.object} is not standing on end" if goal.stand and not world.standing(goal.object) else None


def known_goals(skill: SkillInput, world: World) -> list[Goal]:
    return [g for g in skill.goals if world.scene.thing(g.object) and (g.on in (None, "table") or world.scene.thing(g.on.partition(".")[0]))]


def check_goals(skill: SkillInput, world: World, met_at: dict[str, int] | None = None) -> list[dict]:
    """Which of the skill's goals hold in the world as it is now. A goal with "after" holds only if each goal it names
    became true no later than it did (met_at, from the run); those that did not are listed under "out_of_order"."""
    results = []
    for g in known_goals(skill, world):
        result = {**g.dump(), "met": goal_met(g, world)}
        if not result["met"] and goal_why(g, world):
            result["why"] = goal_why(g, world)
        if g.after and result["met"] and met_at is not None:
            when = met_at.get(g.object, -1)
            late = [name for name in g.after if met_at.get(name, when + 1) > when]
            if late:
                result |= {"met": False, "out_of_order": late}
        results.append(result)
    return results
