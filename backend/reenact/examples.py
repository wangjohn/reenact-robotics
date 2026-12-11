"""What ships with the app so anyone can see Reenact work without filming anything.

- Example videos, in examples/videos/: listed in videos.json with the prompt to teach them with. Teaching
  from one runs the real teaching flow, as if the teacher had uploaded it.
- Recorded sessions, in examples/recordings/<name>/: finished teaching sessions, with their video, scene,
  skill versions and test runs. The progress page plays one back in a minute, at no cost, and it cannot fail.

Record a session from your own database (the backend's data folder) with:
    uv run python -m reenact.examples <session id> <name> ["Title"]
Each organization gets its own copy of a recording the first time it visits after the recording changes.

A recording's test runs are saved motion, so they show how the arm moved when they were made. After a change to how
the arm moves (a new REFERENCE["version"]), run them again with today's driver:
    uv run python -m reenact.examples replay [name ...]
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
from pathlib import Path

from sqlalchemy import func, select

from . import db
from .runtime.executor import run_skill
from .runtime.reference import EXAMPLES_DIR
from .runtime.skill import SkillInput
from .sim.driver import REFERENCE
from .sim.scene import SceneSpec
from .sim.world import World
from .viewer import keepsake, pictures

VIDEOS_DIR = EXAMPLES_DIR / "videos"
RECORDINGS_DIR = EXAMPLES_DIR / "recordings"


# --- example videos --------------------------------------------------------------


def videos() -> list[dict]:
    """name, title and prompt of each example video. The name is its file's name without .mp4."""
    manifest = VIDEOS_DIR / "videos.json"
    listed = json.loads(manifest.read_text()) if manifest.is_file() else []
    return [{"name": Path(v["file"]).stem, "title": v["title"], "prompt": v["prompt"]} for v in listed if (VIDEOS_DIR / v["file"]).is_file()]


def video_path(name: str) -> Path | None:
    return VIDEOS_DIR / f"{name}.mp4" if any(v["name"] == name for v in videos()) else None


# --- recorded sessions -----------------------------------------------------------


def _pictures(row: db.Session) -> set[str]:
    """The session's pictures that the progress page shows."""
    names = {k["image"] for k in row.keyframes}
    for entry in row.log:
        names |= {n for n in (entry.get("image"), (entry.get("check") or {}).get("frame")) if n}
    return names


def record(session_id: int, name: str, title: str) -> Path:
    """Write a finished session to examples/recordings/<name>/, replacing what was there."""
    with db.SessionLocal() as s:
        row = s.get(db.Session, session_id)
        if row is None or row.status == "working":
            raise SystemExit(f"Session {session_id} does not exist or has not finished.")
        skills = s.scalars(select(db.Skill).where(db.Skill.session_id == session_id).order_by(db.Skill.id)).all()
        runs = [s.get(db.Simulation, i) for i in sorted({e["simulation_id"] for e in row.log if e.get("simulation_id")})]
        scenes = {i: s.get(db.Scene, i) for i in {row.scene_id, *(k.scene_id for k in skills), *(r.scene_id for r in runs)} if i}
    folder = RECORDINGS_DIR / name
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    pictures = db.DATA_DIR / "sessions" / str(session_id)
    for picture in _pictures(row):
        shutil.copy(pictures / picture, folder / picture)
    video = None
    if row.video_path:
        video = "video" + Path(row.video_path).suffix
        shutil.copy(row.video_path, folder / video)
    for run in runs:
        (folder / f"run-{run.id}.bin").write_bytes(run.frames or b"")
    recording = {
        "title": title, "prompt": row.prompt, "status": row.status, "video": video, "video_name": row.video_name,
        "keyframes": row.keyframes, "log": row.log, "scene_id": row.scene_id, "skill_id": row.skill_id,
        "scenes": [{"id": i, "name": scene.name, "spec": scene.spec} for i, scene in scenes.items()],
        "skills": [{c: getattr(k, c) for c in ("id", "name", "description", "intent", "program", "goals", "scene_id", "evidence")} for k in skills],
        "runs": [{c: getattr(r, c) for c in ("id", "skill_id", "scene_id", "kind", "initial_state", "options", "status", "result", "events",
                                             "final_state", "fps", "n_frames", "n_bodies")} for r in runs],
    }
    (folder / "session.json").write_text(json.dumps(recording, indent=1))
    return folder


def replay(name: str) -> Path:
    """Run a recording's test runs again with today's arm driver, from the scenes as recorded, and save the new motion
    in place of the old. Refuses a run that no longer ends as it did, so the session's story stays true."""
    folder = RECORDINGS_DIR / name
    data = json.loads((folder / "session.json").read_text())
    skills = {k["id"]: k for k in data["skills"]}
    scenes = {x["id"]: x["spec"] for x in data["scenes"]}
    for run in data["runs"]:
        skill = SkillInput.model_validate({c: skills[run["skill_id"]][c] for c in ("name", "description", "intent", "program", "goals")})
        world = World(SceneSpec(**scenes[run["scene_id"]]), record=True)
        start, events = world.snapshot(), []
        world.record()
        result = run_skill(skill, world, verification=True, **run["options"], on_event=events.append).to_dict()
        was = run["result"]
        if (result["status"], [g["met"] for g in result["goals"]]) != (was["status"], [g["met"] for g in was["goals"]]):
            raise SystemExit(f"{name}, run {run['id']}: ended differently with today's driver ({result['status']}: {result['reason']}).")
        run.update(initial_state=start, status=result["status"], result=result, events=events, final_state=world.snapshot(),
                   n_frames=len(world.recording.frames))
        evidence = skills[run["skill_id"]]["evidence"]
        evidence["driver_version"] = REFERENCE["version"]  # the driver whose motion the recording now shows
        (folder / f"run-{run['id']}.bin").write_bytes(world.recording.to_bytes())
        picture = keepsake(pictures(world))  # how the run ended, where the session's log shows it
        for entry in data["log"] if picture else ():
            if entry.get("simulation_id") == run["id"] and entry.get("image"):
                picture.convert("RGB").save(folder / entry["image"], "JPEG", quality=82)
    (folder / "session.json").write_text(json.dumps(data, indent=1))
    return folder


def _key(folder: Path) -> str:
    """Changes whenever the recording does, so a new recording replaces the old one."""
    return f"{folder.name}@{hashlib.sha256((folder / 'session.json').read_bytes()).hexdigest()[:12]}"


def _installed(s, key: str) -> db.Session | None:
    return s.scalars(select(db.Session).where(db.Session.org == db.current_org.get(),
                                              db.Session.state["recording"].as_string() == key)).first()


def _install(folder: Path) -> None:
    """Copy one recording into the current organization, with new ids for everything in it."""
    data = json.loads((folder / "session.json").read_text())
    with db.SessionLocal() as s:
        scenes = {x["id"]: db.Scene(name=x["name"], spec=x["spec"]) for x in data["scenes"]}
        s.add_all(scenes.values())
        row = db.Session(prompt=data["prompt"], status=data["status"], video_name=data["video_name"], keyframes=data["keyframes"],
                         state={"recording": _key(folder)})
        s.add(row)
        s.flush()
        skills, root = {}, None  # the recording's skills are the versions of one new skill
        for k in data["skills"]:
            skills[k["id"]] = skill = db.Skill(**{**k, "id": None, "scene_id": scenes[k["scene_id"]].id, "version": len(skills) + 1,
                                                 "session_id": row.id, "evidence": {**k["evidence"], "session_id": row.id, "recorded": True}})
            s.add(skill)
            s.flush()
            root = skill.root_id = root or skill.id
        runs = {r["id"]: db.Simulation(**{**r, "id": None, "skill_id": skills[r["skill_id"]].id, "scene_id": scenes[r["scene_id"]].id},
                                       frames=(folder / f"run-{r['id']}.bin").read_bytes()) for r in data["runs"]}
        s.add_all(runs.values())
        s.flush()
        row.log = [{**e, "simulation_id": runs[e["simulation_id"]].id} if e.get("simulation_id") else e for e in data["log"]]
        row.scene_id = scenes[data["scene_id"]].id if data["scene_id"] else None
        row.skill_id = skills[data["skill_id"]].id if data["skill_id"] else None
        target = db.DATA_DIR / "sessions" / str(row.id)
        target.mkdir(parents=True, exist_ok=True)
        for file in folder.iterdir():
            if file.suffix == ".jpg" or file.name == data["video"]:
                shutil.copy(file, target / file.name)
        if data["video"]:
            row.video_path = str(target / data["video"])
        s.commit()


def delete_skills(s, skills: list[db.Skill], sessions: list[db.Session] = ()) -> None:
    """Delete these skills with their runs (and these sessions), then each of their scenes that nothing else uses."""
    runs = s.scalars(select(db.Simulation).where(db.Simulation.skill_id.in_([k.id for k in skills]))).all()
    scenes = {k.scene_id for k in skills} | {r.scene_id for r in runs} | {row.scene_id for row in sessions}
    for group in (runs, skills, sessions):  # one flush each, so a row goes before the rows it points at (Postgres checks)
        for gone in group:
            s.delete(gone)
        s.flush()
    for scene_id in scenes - {None}:  # unless something else uses it now
        used = any(s.scalar(select(func.count()).select_from(table).where(table.scene_id == scene_id))
                   for table in (db.Skill, db.Simulation, db.Session))
        if not used:
            s.delete(s.get(db.Scene, scene_id))


def _remove_stale() -> None:
    """Take out the current organization's copies of recordings that changed or no longer ship, with their skills and runs."""
    current = {_key(folder.parent) for folder in RECORDINGS_DIR.glob("*/session.json")}
    with db.SessionLocal() as s:
        recorded = s.scalars(select(db.Session).where(db.Session.org == db.current_org.get(), db.Session.state["recording"].as_string().is_not(None)))
        for row in [r for r in recorded if r.state["recording"] not in current]:
            delete_skills(s, s.scalars(select(db.Skill).where(db.Skill.session_id == row.id)).all(), [row])
            shutil.rmtree(db.DATA_DIR / "sessions" / str(row.id), ignore_errors=True)
        s.commit()


def install_recordings() -> None:
    """Give the current organization the recordings it does not have yet, in place of any old copies."""
    _remove_stale()
    for folder in sorted(RECORDINGS_DIR.glob("*/session.json")):
        with db.SessionLocal() as s:
            missing = _installed(s, _key(folder.parent)) is None
        if missing:
            _install(folder.parent)


def recordings() -> list[dict]:
    """name, title, prompt and session id of each recording, as this organization has it."""
    found = []
    with db.SessionLocal() as s:
        for folder in sorted(RECORDINGS_DIR.glob("*/session.json")):
            row = _installed(s, _key(folder.parent))
            if row:
                found.append({"name": folder.parent.name, "title": json.loads(folder.read_text())["title"], "prompt": row.prompt, "session_id": row.id})
    return found


if __name__ == "__main__":
    if sys.argv[1:2] == ["replay"]:
        for each in sys.argv[2:] or sorted(folder.parent.name for folder in RECORDINGS_DIR.glob("*/session.json")):
            print(replay(each))
        raise SystemExit
    if len(sys.argv) not in (3, 4):
        raise SystemExit(__doc__)
    session, name = int(sys.argv[1]), sys.argv[2]
    print(record(session, name, sys.argv[3] if len(sys.argv) == 4 else name.replace("-", " ").capitalize()))
