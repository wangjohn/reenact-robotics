"""Scenes, skills and simulation runs: the operations the API and the agent share."""

from __future__ import annotations

import contextvars
import math
import multiprocessing
import threading
import zlib
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime

import numpy as np
from sqlalchemy import func, select, update

from . import db, examples
from .runtime.executor import Recover, RunResult, policy_recover, run_skill, validate_skill
from .runtime.skill import SkillInput, export_files, export_zip
from .runtime.urscript import urscript
from .sim.driver import REFERENCE
from .sim.scene import WALL, SceneSpec
from .sim.world import World


class NotFound(Exception):
    """A skill, scene or run that does not exist. The API turns this into a 404."""


class Invalid(Exception):
    """A request that cannot work, such as a skill that names things its scene does not have. A 422."""


def get(s, table, row_id: int, what: str):
    """This organization's row with this id, or NotFound."""
    row = s.get(table, row_id) if row_id else None
    if row is None or row.org != db.current_org.get():  # another organization's row does not exist for this one
        raise NotFound(f"No such {what}")
    return row


# --- scenes --------------------------------------------------------------------


_seeded: set[str | None] = set()
_seeding = threading.Lock()


def ensure_examples() -> None:
    """An organization's first visit gives it its own copy of the recorded sessions (see examples.py): skills taught from real videos."""
    org = db.current_org.get()
    if org in _seeded:
        return
    with _seeding:
        _remove_hand_written()
        examples.install_recordings()
        _seeded.add(org)


HAND_WRITTEN = {"taught_by": "Written by hand."}


def _remove_hand_written() -> None:
    """Organizations used to get the hand-written examples in examples/ too. Only skills taught from a real video ship now, so take
    those copies out, unless the organization has made a version of its own or started teaching from one."""
    with db.SessionLocal() as s:
        mine = s.scalars(select(db.Skill).where(db.Skill.org == db.current_org.get())).all()
        families: dict[int, list[db.Skill]] = {}
        for row in mine:
            families.setdefault(row.root_id, []).append(row)
        taught_from = set(s.scalars(select(db.Session.skill_id).where(db.Session.org == db.current_org.get())))
        gone = [row for family in families.values() if all(k.evidence == HAND_WRITTEN and k.session_id is None and k.id not in taught_from for k in family)
                for row in family]
        if gone:
            examples.delete_skills(s, gone)
            s.commit()


def close_open_runs() -> None:
    """Runs live in threads, so none survive a restart. Close the ones left open. (Teaching sessions are picked up again.)"""
    with db.SessionLocal() as s:
        s.execute(update(db.Simulation).where(db.Simulation.status == "running")
                  .values(status="failed", result={"status": "failed", "reason": "The server restarted during this run."}))
        s.commit()


def save_scene(scene: SceneSpec, name: str) -> db.Scene:
    with db.SessionLocal() as s:
        row = db.Scene(name=name, spec=scene.model_dump())
        s.add(row)
        s.commit()
        return row


def scene_spec(scene_id: int) -> SceneSpec:
    with db.SessionLocal() as s:
        return SceneSpec(**get(s, db.Scene, scene_id, "scene").spec)


def shuffle_scene(scene_id: int, seed: int) -> db.Scene:
    """The same things in new places, saved as a new scene."""
    with db.SessionLocal() as s:
        name = get(s, db.Scene, scene_id, "scene").name.split(" (shuffled")[0]
    return save_scene(scene_spec(scene_id).shuffled(seed), f"{name} (shuffled {seed})")


def words(name: str) -> str:
    """A thing's name as a person would say it: "red_bin" is "red bin"."""
    return name.replace("_", " ")


def move_thing(scene_id: int, name: str, pos: tuple[float, float]) -> db.Scene:
    """The same scene with one thing somewhere else, saved as a new scene: a teacher's correction.
    Dropped over another thing it rests on top of it, or inside it for a bin or cup. What rests on it moves along."""
    with db.SessionLocal() as s:
        title = get(s, db.Scene, scene_id, "scene").name.split(" (moved")[0]
    spec = scene_spec(scene_id)
    thing = spec.thing(name)
    if thing is None:
        raise NotFound(f"No thing named {name}")
    pos = (round(pos[0], 3), round(pos[1], 3))
    # What it could land on: anything under that spot, except itself and what rides on it. The highest resting height wins.
    riders = {name, *(t.name for t in spec.resting_on(name))}
    under = [t for t in spec.things if t.name not in riders and t.covers(pos)]
    support = max(under, key=lambda t: spec.base(t) + (WALL if t.shape in ("bin", "cup") else t.size[2]), default=None)
    if support is not None and thing.fixed:
        raise Invalid(f"The {words(name)} stays on the table. Put it beside the {words(support.name)}.")
    on = support.name if support else None
    for other in spec.things:
        # Beside a thing at the same level, but so close the two would be inside each other.
        if other.name not in riders and other.on == on and math.dist(pos, other.pos) < (min(thing.size[:2]) + min(other.size[:2])) / 2:
            raise Invalid(f"The {words(name)} would overlap the {words(other.name)} there. Drop it on top or further away.")
    try:
        return save_scene(spec.carried({name: (pos[0] - thing.pos[0], pos[1] - thing.pos[1])}, {name: on}), f"{title} (moved {name})")
    except ValueError as error:  # only the position changed, so the rule broken is the table's edge
        raise Invalid("That spot is off the table.") from error


# --- skills --------------------------------------------------------------------


def cannot_run(problems: list[str]) -> str:
    """Why a skill cannot run on a scene, for a person. The problems are written for the model that writes skills
    ('draw: nothing in the scene can write. Build the scene again with ...'), so this keeps what is wrong in the first
    one and leaves out its step name and the fix, which a person makes by teaching the skill again."""
    what = problems[0].partition(": ")[2] or problems[0]
    return f"This skill can't run on this scene: {what.partition('. ')[0].rstrip('.')}. Teach it again to fix it."


def save_skill(skill: SkillInput, scene_id: int, *, evidence: dict | None = None, session_id: int | None = None,
               version_of: int | None = None) -> db.Skill:
    """Save a skill: a new version of the skill with id `version_of` (any of its versions), or else a new skill.
    A new version is never approved: editing clears approval."""
    problems = validate_skill(skill, scene_spec(scene_id))
    if problems:
        raise Invalid("\n".join(f"- {p}" for p in problems))
    with db.SessionLocal() as s:
        root = get(s, db.Skill, version_of, "skill").root_id if version_of else None
        latest = s.scalar(select(func.max(db.Skill.version)).where(db.Skill.root_id == root)) if root else 0
        row = db.Skill(
            root_id=root, name=skill.name, version=latest + 1, description=skill.description, intent=skill.intent,
            program=skill.program.to_json(), goals=[g.dump() for g in skill.goals],
            scene_id=scene_id, evidence=evidence or {}, approved=False, session_id=session_id,
        )
        s.add(row)
        s.flush()
        row.root_id = row.root_id or row.id  # a new skill is its own root
        s.commit()
        return row


def utc_iso(when: datetime | None) -> str | None:
    """A saved time as text that says it is UTC. SQLite hands times back without their zone."""
    return when and (when if when.tzinfo else when.replace(tzinfo=UTC)).isoformat()


def skill_input(row: db.Skill) -> SkillInput:
    return SkillInput.model_validate(
        {"name": row.name, "description": row.description, "intent": row.intent, "program": row.program, "goals": row.goals}
    )


def _retest(row: db.Skill) -> bool:
    """A taught skill that no run has finished with every goal met on this version of the driver: an older one may
    have made moves this one refuses."""
    return row.session_id is not None and not row.evidence.get("recorded") and row.evidence.get("driver_version") != REFERENCE["version"]


def recheck_skills() -> None:
    """After a deploy that changed the driver: run again, with no model, the newest version of each approved skill
    that no run has finished on this driver, in every organization, one at a time. A run that meets every goal settles
    it (see start_simulation). Otherwise why it stopped is kept in its evidence, for the Skills and Review pages.
    Each skill is rechecked once for a version of the driver."""
    version = REFERENCE["version"]
    with db.SessionLocal() as s:
        newest = {(row.org, row.root_id): row for row in s.scalars(select(db.Skill).order_by(db.Skill.version))}
        due = [(row.id, row.org) for row in newest.values()
               if row.approved and _retest(row) and (row.evidence.get("recheck") or {}).get("driver_version") != version]
    for skill_id, org in due:
        db.current_org.set(org)
        try:
            sim_id = start_simulation(skill_id, kind="verification", wait=True)
            with db.SessionLocal() as s:
                result = s.get(db.Simulation, sim_id).result
            reason = result["reason"] or f"{result['score']['met']} of {result['score']['total']} goals were met"
        except Invalid as error:  # the skill no longer fits its scene
            reason = str(error)
        with db.SessionLocal() as s:
            row = s.get(db.Skill, skill_id)
            if _retest(row):
                row.evidence = {**row.evidence, "recheck": {"driver_version": version, "reason": reason}}
                s.commit()


def skill_json(row: db.Skill) -> dict:
    return {
        "id": row.id, "root_id": row.root_id, "name": row.name, "version": row.version, "description": row.description,
        "intent": row.intent, "program": row.program, "goals": row.goals, "scene_id": row.scene_id, "evidence": row.evidence,
        "approved": row.approved, "approved_by": row.approved_by,
        "retest": _retest(row),
        "approved_at": utc_iso(row.approved_at), "session_id": row.session_id, "created_at": row.created_at.isoformat(),
    }


def skill_zip(s, row: db.Skill) -> bytes:
    """The skill's folder, zipped: SKILL.md, the program, the checks, its scene and how it was taught."""
    scene = s.get(db.Scene, row.scene_id) if row.scene_id else None
    return export_zip(export_files(skill_input(row), row.evidence, scene.spec if scene else None, row.version,
                                   approval=(row.approved_by, utc_iso(row.approved_at)) if row.approved else None))


def skill_urscript(skill_id: int, scene_id: int | None = None) -> tuple[str, str]:
    """The skill as a URScript program for a real UR5e, and a file name for it: the joints the arm was told to follow
    on a fresh run, with no model, on the given scene (the table as it is now: shuffled, dragged or measured) or the
    one it was taught on. The path is planned for where that scene's things are. Only a run that meets every goal is
    written out."""
    with db.SessionLocal() as s:  # closed before the run, which takes seconds
        row = get(s, db.Skill, skill_id, "skill")
        skill, name, scene_id = skill_input(row), f"{row.name}-v{row.version}", scene_id or row.scene_id
    scene = scene_spec(scene_id)
    problems = validate_skill(skill, scene)
    if problems:
        raise Invalid(cannot_run(problems))
    world = World(scene, record=True)
    result = run_skill(skill, world, verification=True)
    if result.status != "completed" or not all(g["met"] for g in result.goals) or not world.recording.commands:
        raise Invalid("This skill did not pass a run on this table just now, so there is no path to write out. Run it to see why.")
    return urscript(name, world.recording.commands, world.recording.fps, scene.things), f"{name}.script"


def latest_skills() -> list[db.Skill]:
    with db.SessionLocal() as s:
        mine = db.Skill.org == db.current_org.get()
        newest = select(db.Skill.root_id, func.max(db.Skill.version).label("v")).where(mine).group_by(db.Skill.root_id).subquery()
        return list(
            s.scalars(
                select(db.Skill).join(newest, (db.Skill.root_id == newest.c.root_id) & (db.Skill.version == newest.c.v)).where(mine).order_by(db.Skill.id)
            )
        )


# --- simulation runs -----------------------------------------------------------


@dataclass
class LiveRun:
    """A run in progress. Readers poll it; when it ends it is written to the database."""

    world: World
    events: list[dict] = field(default_factory=list)
    stop: threading.Event = field(default_factory=threading.Event)
    thread: threading.Thread | None = None


live_runs: dict[int, LiveRun] = {}


def start_simulation(
    skill_id: int,
    scene_id: int | None = None,
    *,
    kind: str = "run",
    seed: int = 1,
    policy_noise: float = 0.0,
    checks_enabled: bool = True,
    slip: str | None = None,
    initial_state: dict | None = None,
    recover: Recover = policy_recover,
    wait: bool = False,
) -> int:
    """Start a run in a background thread and return its id. With wait=True, return when it ends.
    Runs on the given scene, or on the scene the skill was written for."""
    with db.SessionLocal() as s:
        skill_row = get(s, db.Skill, skill_id, "skill")
        skill, approved = skill_input(skill_row), skill_row.approved
        scene_id = scene_id or skill_row.scene_id
        scene = SceneSpec(**get(s, db.Scene, scene_id, "scene").spec)
    problems = validate_skill(skill, scene)
    if problems:
        raise Invalid(cannot_run(problems))
    world = World.restore(initial_state, record=True) if initial_state else World(scene, record=True)
    with db.SessionLocal() as s:
        row = db.Simulation(skill_id=skill_id, scene_id=scene_id, kind=kind, initial_state=world.snapshot(), n_bodies=world.model.nbody,
                            options={"seed": seed, "policy_noise": policy_noise, "checks_enabled": checks_enabled, "slip": slip})
        s.add(row)
        s.commit()
        sim_id = row.id

    live = LiveRun(world=world)
    live_runs[sim_id] = live
    world.record()

    def work() -> None:
        try:
            result = run_skill(skill, world, approved=approved, verification=not approved or kind == "verification",
                               policy_noise=policy_noise, seed=seed, recover=recover, checks_enabled=checks_enabled, slip=slip,
                               on_event=live.events.append, should_stop=live.stop.is_set)
        except Exception as error:  # noqa: BLE001 - a bug in the run should be recorded, not lost in a thread
            result = RunResult(status="failed", reason=f"{type(error).__name__}: {error}")
            live.events.append({"type": "stopped", "reason": result.reason, "frame": len(world.recording.frames)})
        finally:
            with db.SessionLocal() as s:
                row = s.get(db.Simulation, sim_id)
                row.status = result.status
                row.result = result.to_dict()
                row.events = list(live.events)
                row.final_state = world.snapshot()
                row.n_frames = len(world.recording.frames)
                row.frames = world.recording.to_bytes()
                taught = s.get(db.Skill, skill_id)
                if _retest(taught) and result.status == "completed" and all(g["met"] for g in result.goals):
                    taught.evidence = {**taught.evidence, "driver_version": REFERENCE["version"], "recheck": None}
                s.commit()
            live_runs.pop(sim_id, None)

    # The thread works for the same organization as the request, so a recovery Claude chooses is counted as its spending.
    live.thread = thread = threading.Thread(target=contextvars.copy_context().run, args=(work,), daemon=True, name=f"simulation-{sim_id}")
    thread.start()
    if wait:
        thread.join()
    return sim_id


def wait_for_simulation(sim_id: int) -> None:
    """Returns when the run has ended and is saved."""
    live = live_runs.get(sim_id)
    if live and live.thread:
        live.thread.join()


def simulation_status(sim_id: int, after_event: int = 0) -> dict:
    live = live_runs.get(sim_id)
    with db.SessionLocal() as s:
        row = get(s, db.Simulation, sim_id, "simulation")
        events = live.events if live else row.events
        return {
            "id": row.id, "skill_id": row.skill_id, "scene_id": row.scene_id, "kind": row.kind,
            "status": "running" if live else row.status, "options": row.options, "result": None if live else row.result,
            "fps": row.fps, "n_bodies": row.n_bodies,
            "n_frames": len(live.world.recording.frames) if live else row.n_frames,
            "events": events[after_event:], "n_events": len(events), "created_at": row.created_at.isoformat(),
        }


def simulation_frames(sim_id: int, start: int = 0) -> tuple[bytes, int]:
    """Raw float32 body poses [frames, bodies, 7] from frame `start`, and how many frames that is."""
    with db.SessionLocal() as s:
        row = get(s, db.Simulation, sim_id, "simulation")
    live = live_runs.get(sim_id)
    if live:
        frames = live.world.recording.frames[start:]
        return (np.stack(frames).astype(np.float32).tobytes() if frames else b""), len(frames)
    if row.frames is None:
        return b"", 0
    data = np.frombuffer(zlib.decompress(row.frames), np.float32).reshape(-1, row.n_bodies, 7)[start:]
    return data.tobytes(), len(data)


def rerun_simulation(sim_id: int, recover: Recover = policy_recover) -> int:
    """Run again from a saved run's starting state, with the same seed and options."""
    with db.SessionLocal() as s:
        row = get(s, db.Simulation, sim_id, "simulation")
        return start_simulation(row.skill_id, row.scene_id, kind=row.kind, initial_state=row.initial_state, recover=recover, **row.options)


def _stress_run(job: tuple[str, str, float, int, bool]) -> tuple[bool, dict]:
    skill, scene, noise, seed, checks = job
    world = World(SceneSpec.model_validate_json(scene))
    result = run_skill(SkillInput.model_validate_json(skill), world, verification=True, policy_noise=noise, seed=seed, checks_enabled=checks)
    return checks, result.to_dict()["score"]


def stress_test(skill_id: int, scene_id: int | None, *, policy_noise: float, runs: int = 10) -> dict:
    """Run the skill many times with and without checks and count the goals met. Not recorded.
    The runs are spread over worker processes, one per core."""
    with db.SessionLocal() as s:
        row = get(s, db.Skill, skill_id, "skill")
        skill, scene = skill_input(row), scene_spec(scene_id or row.scene_id)
    problems = validate_skill(skill, scene)
    if problems:
        raise Invalid(cannot_run(problems))
    skill, scene = skill.model_dump_json(by_alias=True), scene.model_dump_json()
    jobs = [(skill, scene, policy_noise, seed, checks) for seed in range(1, runs + 1) for checks in (True, False)]
    totals = {key: {"met": 0, "total": 0, "perfect_runs": 0} for key in ("with_checks", "without_checks")}
    with ProcessPoolExecutor(mp_context=multiprocessing.get_context("spawn")) as pool:
        for checks, score in pool.map(_stress_run, jobs):
            bucket = totals["with_checks" if checks else "without_checks"]
            bucket["met"] += score["met"]
            bucket["total"] += score["total"]
            bucket["perfect_runs"] += score["met"] == score["total"]
    return {**totals, "runs": runs, "policy_noise": policy_noise}
