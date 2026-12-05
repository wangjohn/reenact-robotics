"""Skills, benches and simulation runs: the operations the API and the agent share."""

from __future__ import annotations

import threading
import zlib
from dataclasses import dataclass, field

import numpy as np
from sqlalchemy import func, select, update

from . import db
from .runtime.executor import Recover, RunResult, policy_recover, run_skill, score_sort
from .runtime.reference import reference_skill
from .runtime.skill import SkillInput, export_files
from .sim.bench import BenchSpec
from .sim.world import World


class NotFound(Exception):
    """A skill, bench or run that does not exist. The API turns this into a 404."""


def get_bench(s, bench_id: int | None) -> db.Bench:
    """The bench with this id, or the first bench when no id is given."""
    bench = s.get(db.Bench, bench_id) if bench_id else s.scalar(select(db.Bench).order_by(db.Bench.id))
    if bench is None:
        raise NotFound("No such bench")
    return bench


def get_skill(s, skill_id: int) -> db.Skill:
    skill = s.get(db.Skill, skill_id)
    if skill is None:
        raise NotFound("No such skill")
    return skill


def get_simulation(s, sim_id: int) -> db.Simulation:
    row = s.get(db.Simulation, sim_id)
    if row is None:
        raise NotFound("No such simulation")
    return row


# --- benches -------------------------------------------------------------------


def ensure_defaults() -> None:
    """A fresh database gets the default bench and the hand-written reference skill."""
    with db.SessionLocal() as s:
        if s.scalar(select(func.count(db.Bench.id))) == 0:
            s.add(db.Bench(name="Sample bench", spec=BenchSpec.default().model_dump()))
            s.commit()
        if s.scalar(select(func.count(db.Skill.id))) == 0:
            save_skill(reference_skill(), evidence={"taught_by": "Written by hand."})
        # Runs and teaching sessions live in threads, so none survive a restart. Close the ones left open.
        s.execute(update(db.Simulation).where(db.Simulation.status == "running")
                  .values(status="failed", result={"status": "failed", "reason": "The server restarted during this run."}))
        s.execute(update(db.Session).where(db.Session.status == "working").values(status="error"))
        s.commit()


def shuffle_bench(seed: int) -> db.Bench:
    with db.SessionLocal() as s:
        bench = db.Bench(name=f"Shuffled bench {seed}", spec=BenchSpec.shuffled(seed).model_dump())
        s.add(bench)
        s.commit()
        return bench


# --- skills --------------------------------------------------------------------


def save_skill(skill: SkillInput, *, evidence: dict | None = None, session_id: int | None = None) -> db.Skill:
    """Save a new version. A new version is never approved: editing clears approval."""
    with db.SessionLocal() as s:
        latest = s.scalar(select(func.max(db.Skill.version)).where(db.Skill.name == skill.name)) or 0
        row = db.Skill(
            name=skill.name,
            version=latest + 1,
            description=skill.description,
            intent=skill.intent,
            program=skill.program.to_json(),
            checks=[c.model_dump() for c in skill.checks],
            evidence=evidence or {},
            approved=False,
            session_id=session_id,
        )
        s.add(row)
        s.commit()
        return row


def skill_input(row: db.Skill) -> SkillInput:
    return SkillInput.model_validate(
        {"name": row.name, "description": row.description, "intent": row.intent, "program": row.program, "checks": row.checks}
    )


def skill_json(row: db.Skill) -> dict:
    return {
        "id": row.id, "name": row.name, "version": row.version, "description": row.description,
        "intent": row.intent, "program": row.program, "checks": row.checks, "evidence": row.evidence,
        "approved": row.approved, "session_id": row.session_id, "created_at": row.created_at.isoformat(),
        "files": export_files(skill_input(row), row.evidence),
    }


def latest_skills() -> list[db.Skill]:
    with db.SessionLocal() as s:
        newest = select(db.Skill.name, func.max(db.Skill.version).label("v")).group_by(db.Skill.name).subquery()
        return list(
            s.scalars(
                select(db.Skill).join(newest, (db.Skill.name == newest.c.name) & (db.Skill.version == newest.c.v)).order_by(db.Skill.name)
            )
        )


# --- simulation runs -----------------------------------------------------------


@dataclass
class LiveRun:
    """A run in progress. Readers poll it; when it ends it is written to the database."""

    world: World
    events: list[dict] = field(default_factory=list)
    stop: threading.Event = field(default_factory=threading.Event)


live_runs: dict[int, LiveRun] = {}


def start_simulation(
    skill_id: int,
    bench_id: int | None,
    *,
    kind: str = "run",
    seed: int = 1,
    policy_noise: float = 0.0,
    dynamics: bool = True,
    checks_enabled: bool = True,
    reader_silent: bool = False,
    tubes: int = 6,
    initial_state: dict | None = None,
    recover: Recover = policy_recover,
    wait: bool = False,
) -> int:
    """Start a run in a background thread and return its id. With wait=True, return when it ends."""
    with db.SessionLocal() as s:
        skill_row = get_skill(s, skill_id)
        if initial_state is not None:
            world = World.restore(initial_state, record=True)
        else:
            bench = get_bench(s, bench_id)
            world = World(BenchSpec(**bench.spec), tubes=tubes, seed=seed, dynamics=dynamics, record=True)
            world.faults.reader_silent = reader_silent
            bench_id = bench.id
        options = {"seed": seed, "policy_noise": policy_noise, "dynamics": world.dynamics, "checks_enabled": checks_enabled}
        row = db.Simulation(skill_id=skill_id, bench_id=bench_id, kind=kind, initial_state=world.snapshot(),
                            options=options, n_bodies=world.model.nbody)
        s.add(row)
        s.commit()
        sim_id, skill, approved = row.id, skill_input(skill_row), skill_row.approved

    live = LiveRun(world=world)
    live_runs[sim_id] = live
    world.record()

    def work() -> None:
        result, status = None, "failed"
        try:
            result = run_skill(skill, world, approved=approved, verification=not approved or kind == "verification",
                               policy_noise=policy_noise, seed=seed, recover=recover, checks_enabled=checks_enabled,
                               on_event=live.events.append, should_stop=live.stop.is_set)
            status = result.status
        except Exception as error:  # noqa: BLE001 - a bug in the run should be recorded, not lost in a thread
            result = RunResult(status="failed", reason=f"{type(error).__name__}: {error}")
            live.events.append({"type": "stopped", "reason": result.reason, "frame": len(world.recording.frames)})
        finally:
            with db.SessionLocal() as s:
                row = s.get(db.Simulation, sim_id)
                row.status = status
                row.result = {**result.to_dict(), "score": score_sort(world)}
                row.events = list(live.events)
                row.final_state = world.snapshot()
                row.n_frames = len(world.recording.frames)
                row.frames = world.recording.to_bytes()
                s.commit()
            live_runs.pop(sim_id, None)

    thread = threading.Thread(target=work, daemon=True, name=f"simulation-{sim_id}")
    thread.start()
    if wait:
        thread.join()
    return sim_id


def simulation_status(sim_id: int, after_event: int = 0) -> dict:
    live = live_runs.get(sim_id)
    with db.SessionLocal() as s:
        row = get_simulation(s, sim_id)
        events = live.events if live else row.events
        return {
            "id": row.id, "skill_id": row.skill_id, "bench_id": row.bench_id, "kind": row.kind,
            "status": "running" if live else row.status, "options": row.options, "result": None if live else row.result,
            "bench": row.initial_state["bench"], "fps": row.fps, "n_bodies": row.n_bodies,
            "n_frames": len(live.world.recording.frames) if live else row.n_frames,
            "events": events[after_event:], "n_events": len(events), "created_at": row.created_at.isoformat(),
        }


def simulation_frames(sim_id: int, start: int = 0) -> tuple[bytes, int]:
    """Raw float32 body poses [frames, bodies, 7] from frame `start`, and how many frames that is."""
    live = live_runs.get(sim_id)
    if live:
        frames = live.world.recording.frames[start:]
        return (np.stack(frames).astype(np.float32).tobytes() if frames else b""), len(frames)
    with db.SessionLocal() as s:
        row = get_simulation(s, sim_id)
        if row.frames is None:
            return b"", 0
        data = np.frombuffer(zlib.decompress(row.frames), np.float32).reshape(-1, row.n_bodies, 7)[start:]
        return data.tobytes(), len(data)


def rerun_simulation(sim_id: int, **overrides) -> int:
    """Run again from a saved run's starting state, with the same options unless overridden."""
    with db.SessionLocal() as s:
        row = get_simulation(s, sim_id)
        options = {**row.options, **overrides}
        return start_simulation(row.skill_id, row.bench_id, kind=row.kind, seed=options["seed"],
                                policy_noise=options["policy_noise"], checks_enabled=options["checks_enabled"],
                                initial_state={**row.initial_state, "dynamics": options["dynamics"]})


def stress_test(skill_id: int, bench_id: int | None, *, policy_noise: float, runs: int = 20) -> dict:
    """Run the skill many times with and without checks. Fast kinematic runs; not recorded."""
    with db.SessionLocal() as s:
        skill = skill_input(get_skill(s, skill_id))
        bench = BenchSpec(**get_bench(s, bench_id).spec)
    blank = {"correct": 0, "returned": 0, "misplaced": 0, "total": 0}
    totals = {"with_checks": dict(blank), "without_checks": dict(blank), "runs": runs, "policy_noise": policy_noise}
    for seed in range(1, runs + 1):
        for checks in (True, False):
            world = World(bench, seed=seed)
            run_skill(skill, world, verification=True, policy_noise=policy_noise, seed=seed, checks_enabled=checks)
            for key, value in score_sort(world).items():
                totals["with_checks" if checks else "without_checks"][key] += value
    return totals
