"""Runs program.json step by step. No model is in the loop: the only way out to
Claude is the `recover` callback, and it is only called after a step's retries are
spent. A recovery is a choice from a fixed list."""

from __future__ import annotations

import random
import re
from collections.abc import Callable
from dataclasses import dataclass, field

from ..sim.bench import RACK_IDS
from ..sim.driver import Driver, DriverError
from ..sim.learned import seat_tube
from ..sim.world import World
from .skill import RECOVERIES, Branch, Program, SkillInput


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
    if request.step["op"] == "learned_skill":
        return {"recovery": "return_and_skip", "reason": "The tube would not seat. Returned it and moved on.", "source": "policy"}
    return {"recovery": "stop", "reason": "This failure needs a person.", "source": "policy"}


@dataclass
class RunResult:
    status: str = "completed"
    reason: str | None = None
    placed: list[dict] = field(default_factory=list)
    skipped: list[str] = field(default_factory=list)
    events: list[dict] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {"status": self.status, "reason": self.reason, "placed": self.placed, "skipped": self.skipped}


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
    on_event: Callable[[dict], None] | None = None,
    should_stop: Callable[[], bool] = lambda: False,
) -> RunResult:
    """Run a skill. Verification runs test a skill before a person has approved it;
    any other run requires approval."""
    if not approved and not verification:
        raise NotApproved(f'Skill "{skill.name}" is not approved. Only verification runs are allowed.')
    return _Run(skill, world, policy_noise, seed, recover, checks_enabled, on_event, should_stop).execute()


class _Run:
    def __init__(self, skill, world, noise, seed, recover, checks, on_event, should_stop):
        self.skill, self.world, self.noise = skill, world, noise
        self.driver = Driver(world)
        self.rng = random.Random(seed)
        self.recover, self.checks, self.on_event, self.should_stop = recover, checks, on_event, should_stop
        self.result = RunResult()
        self.item = None
        self.origin = None

    def emit(self, type_: str, **data) -> None:
        event = {"type": type_, "t": round(self.world.data.time, 3), "frame": self._frame(), **data}
        self.result.events.append(event)
        if self.on_event:
            self.on_event(event)

    def _frame(self) -> int:
        return len(self.world.recording.frames) if self.world.recording else 0

    def execute(self) -> RunResult:
        program = self.skill.program
        try:
            rack = parse_for_each(program)
            if rack is None:
                self.run_steps(program.steps, {}, "steps")
            else:
                items = self.world.tubes_in(rack)
                for index, tube in enumerate(items):
                    self.item, self.origin = tube, rack
                    self.emit("item_start", item=tube.id, index=index, total=len(items))
                    try:
                        variables: dict[str, float] = {}
                        self.run_steps(program.steps, variables, "steps")
                        placed_in = tube.rack if tube.at == "rack" else None
                        if placed_in:
                            self.result.placed.append({"tube": tube.id, "rack": placed_in, "reading": variables.get("reading")})
                        self.emit("item_done", item=tube.id, placed_in=placed_in, reading=variables.get("reading"))
                    except _SkipItem as skip:
                        self.result.skipped.append(tube.id)
                        self.emit("item_skipped", item=tube.id, reason=str(skip))
            self.driver.home()
            self.emit("completed")
        except _Stop as stop:
            self.result.status, self.result.reason = "stopped", str(stop)
            self.emit("stopped", reason=str(stop))
        return self.result

    def run_steps(self, steps, variables, path: str) -> None:
        for i, step in enumerate(steps):
            if self.should_stop():
                raise _Stop("Stopped by the user.")
            here = f"{path}.{i}"
            if isinstance(step, Branch):
                taken = evaluate(step.if_, variables)
                self.emit("step_ok", path=here, op="branch", detail=f"{step.if_} is {str(taken).lower()}")
                self.run_steps(step.then if taken else (step.else_ or []), variables, f"{here}.{'then' if taken else 'else'}")
            else:
                self.run_step(step, variables, here)

    def run_step(self, step, variables, path: str) -> None:
        attempts = 1 + ((step.retries or 0) if self.checks else 0)
        reason = ""
        for attempt in range(1, attempts + 1):
            self.emit("step_start", path=path, op=step.op, attempt=attempt, attempts=attempts)
            try:
                if attempt > 1 and step.op == "learned_skill":
                    self.regrasp()
                detail = self.attempt(step, variables)
                self.emit("step_ok", path=path, op=step.op, detail=detail)
                return
            except (StepFailure, DriverError) as error:
                reason = str(error)
                self.emit("step_failed", path=path, op=step.op, attempt=attempt, reason=reason)
        if self.checks:  # a bare policy carries on regardless
            self.escalate(step, variables, path, reason)

    def attempt(self, step, variables) -> str | None:
        """One try at a step. Raises StepFailure or DriverError when it does not succeed."""
        w, d = self.world, self.driver
        if step.op == "pick":
            tube = self.item or w.tube_in_reader()
            if tube is None:
                raise StepFailure("There is no tube to pick")
            d.pick(tube)
            self.require("gripper_holding")
        elif step.op == "move_to":
            d.travel_to(d.named_point(step.target))
        elif step.op == "press":
            d.press(step.target)
        elif step.op == "read":
            if step.from_ != "reader.value":
                raise StepFailure(f'Cannot read from "{step.from_}"')
            value = d.read_sensor("reader.value")
            if value is None:
                if not self.checks:
                    variables[step.into] = 0.0
                    return "no reading; carried on"
                raise StepFailure("The reader gave no reading")
            variables[step.into] = value
            return f"{step.into} = {value}"
        elif step.op == "place":
            rack = parse_free_slot(step.target)
            if self.checks and w.free_slot(rack) is None:
                raise StepFailure(f"{rack} is full")
            return f"{rack} slot {d.place_in_rack(rack) + 1}"
        elif step.op == "learned_skill":
            if step.target != "reader.slot":
                raise StepFailure(f'No learned skill for target "{step.target}"')
            outcome = seat_tube(w, d, noise=self.noise, timeout_s=step.timeout_s, rng=self.rng)
            if self.checks:
                self.require(step.success, f'Learned skill ended "{outcome}"')
            return outcome
        return None

    def check(self, name: str) -> bool:
        d = self.driver
        if name == "tube_seated":
            return d.read_sensor("reader.sample_present") is True
        if name == "gripper_holding":
            return d.read_sensor("gripper.holding") is True
        if name == "reading_available":
            return d.read_sensor("reader.value") is not None
        return any(r != self.origin and self.world.free_slot(r) is not None for r in RACK_IDS)

    def require(self, name: str, context: str = "") -> None:
        if not self.check(name):
            raise StepFailure(f'Check "{name}" failed' + (f". {context}" if context else ""))

    def regrasp(self) -> None:
        """Take the tube back out of the reader (if it is there) and hold it above the slot."""
        stuck = self.world.tube_in_reader()
        if stuck:
            self.driver.pick(stuck)
        self.driver.travel_to(self.driver.named_point("reader.above_slot"))

    def escalate(self, step, variables, path, reason) -> None:
        if step.on_fail == "stop":
            raise _Stop(reason)
        self.emit("escalate", path=path, op=step.op, reason=reason)
        tube = self.world.tube_in_reader()
        decision = self.recover(
            RecoverRequest(
                skill=self.skill,
                step=step.model_dump(by_alias=True, exclude_none=True),
                reason=reason,
                item=self.item.id if self.item else None,
                allowed=RECOVERIES,
                state={
                    "holding": self.driver.read_sensor("gripper.holding"),
                    "tube_in_reader": tube.state if tube else None,
                    "reading": self.world.reader_value,
                },
            )
        )
        # Whatever comes back, only a recovery from the fixed list is ever carried out.
        recovery = decision.get("recovery") if decision.get("recovery") in RECOVERIES else "stop"
        self.emit("recovery", recovery=recovery, reason=decision.get("reason", ""), source=decision.get("source", "claude"))
        if recovery == "stop":
            raise _Stop(reason)
        if recovery == "return_and_skip":
            stuck = self.world.tube_in_reader()
            if stuck:
                self.driver.pick(stuck)
            if self.world.held_tube() and self.origin:
                self.driver.place_in_rack(self.origin)
            raise _SkipItem(decision.get("reason") or reason)
        # One more try. If it fails again the run stops; it does not loop.
        try:
            if recovery == "regrasp_and_retry" or step.op == "learned_skill":
                self.regrasp()
            self.emit("step_ok", path=path, op=step.op, detail=self.attempt(step, variables))
        except (StepFailure, DriverError) as error:
            raise _Stop(f'{error} (after recovery "{recovery}")') from error


# --- small parsers: no eval, no free-form code ---------------------------------


def parse_for_each(program: Program) -> str | None:
    if not program.for_each:
        return None
    match = re.fullmatch(r"\s*tube\s+in\s+(\w+)\s*", program.for_each)
    if not match or match.group(1) not in RACK_IDS:
        raise ValueError(f'Unsupported for_each "{program.for_each}"')
    return match.group(1)


def parse_free_slot(target: str) -> str:
    match = re.fullmatch(r"(\w+)\.free_slot", target)
    if not match or match.group(1) not in RACK_IDS:
        raise StepFailure(f'Cannot place at "{target}"')
    return match.group(1)


_OPS = {">=": lambda a, b: a >= b, "<=": lambda a, b: a <= b, ">": lambda a, b: a > b,
        "<": lambda a, b: a < b, "==": lambda a, b: a == b, "!=": lambda a, b: a != b}


def evaluate(condition: str, variables: dict[str, float]) -> bool:
    """Evaluates conditions of the form `<variable> <op> <number>`, e.g. "reading >= 0.5"."""
    match = re.fullmatch(r"\s*(\w+)\s*(>=|<=|>|<|==|!=)\s*(-?\d+(?:\.\d+)?)\s*", condition)
    if not match:
        raise ValueError(f'Unsupported condition "{condition}"')
    name, op, number = match.groups()
    if name not in variables:
        raise ValueError(f'Condition uses "{name}" before it is read')
    return _OPS[op](variables[name], float(number))


def validate_program(program: Program) -> list[str]:
    """Static problems with a program, found without running it."""
    problems: list[str] = []
    try:
        parse_for_each(program)
    except ValueError as error:
        problems.append(str(error))
    known: set[str] = set()

    def walk(steps) -> None:
        for s in steps:
            if s.op == "read":
                known.add(s.into)
            elif s.op == "branch":
                name = (re.match(r"\s*(\w+)", s.if_) or [None, ""])[1]
                try:
                    evaluate(s.if_, {name: 0.0})
                except ValueError as error:
                    problems.append(str(error))
                if name and name not in known:
                    problems.append(f'Branch uses "{name}" before a read step sets it')
                walk(s.then)
                walk(s.else_ or [])
            elif s.op == "place" and not re.fullmatch(r"(input_rack|keep_rack|discard_rack)\.free_slot", s.target):
                problems.append(f'Cannot place at "{s.target}"')
            elif s.op in ("move_to", "press") and not re.fullmatch(r"reader\.(slot|above_slot|start_button)|home", s.target):
                problems.append(f'Unknown target "{s.target}"')

    walk(program.steps)
    return problems


def score_sort(world: World, threshold: float = 0.5) -> dict:
    """Where the tubes ended up: in the rack their reading calls for (keep at the threshold or
    higher), safely back in the input rack, or misplaced (the wrong rack, or left in the reader)."""
    correct = sum(
        1 for t in world.tubes if t.at == "rack" and t.rack == ("keep_rack" if t.value >= threshold else "discard_rack")
    )
    returned = len(world.tubes_in("input_rack"))
    return {"correct": correct, "returned": returned, "misplaced": len(world.tubes) - correct - returned, "total": len(world.tubes)}
