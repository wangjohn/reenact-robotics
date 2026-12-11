"""The HTTP API. The browser is a viewer and a remote control; everything real happens here."""

from __future__ import annotations

import hashlib
import io
import json
import os
import random
import shutil
import threading
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from functools import lru_cache

import jwt
from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import load_only

from . import db, examples, monitor, service, spend, viewer
from .agent import loop as agent
from .runtime.executor import policy_recover
from .runtime.skill import RECOVERIES, RECOVERY_LABELS
from .sim.driver import REFERENCE
from .sim.world import World


@lru_cache
def _signing_keys(url: str) -> jwt.PyJWKClient:
    return jwt.PyJWKClient(url)  # fetches the sign-in service's public keys and keeps them


def require_member(request: Request) -> tuple[str | None, str | None]:
    """Everything belongs to an organization, so every call needs a signed-in member of one.
    Returns the organization's id and the member's user id.

    The Next.js app adds the token (see proxy.ts). AUTH_JWKS_URL says where the sign-in service's public keys
    are. AUTH_DISABLED=1 turns the check off, for tests and for running the backend alone on your own machine.
    """
    if os.environ.get("AUTH_DISABLED") == "1" or request.url.path == "/api/health":
        return None, None
    url = os.environ.get("AUTH_JWKS_URL", "http://127.0.0.1:3000/api/auth/jwks")
    token = request.headers.get("authorization", "").removeprefix("Bearer ")
    try:
        key = _signing_keys(url).get_signing_key_from_jwt(token).key
        claims = jwt.decode(token, key, algorithms=["EdDSA"], options={"verify_aud": False, "require": ["exp", "sub"]})
    except jwt.PyJWTError as error:
        raise HTTPException(401, "Sign in to do this.") from error
    if not claims.get("org"):
        raise HTTPException(403, "Choose an organization first.")
    return claims["org"], claims["sub"]


async def as_organization(request: Request) -> None:
    """Check the caller, then make their organization the one this request reads and writes.

    This part is async so the setting reaches the route: a value set inside a worker thread would be lost.
    """
    org, user = await run_in_threadpool(require_member, request)
    db.current_org.set(org)
    db.current_user.set(user)
    if request.url.path != "/api/health":
        await run_in_threadpool(service.ensure_examples)


@asynccontextmanager
async def lifespan(_: FastAPI):
    service.close_open_runs()
    threading.Thread(target=agent.keep_sessions_alive, daemon=True, name="sessions").start()
    threading.Thread(target=service.recheck_skills, daemon=True, name="recheck").start()
    threading.Thread(target=monitor.keep_reporting, daemon=True, name="reports").start()
    yield
    agent.release()  # so the next server picks our sessions up at once


app = FastAPI(title="Reenact", lifespan=lifespan, dependencies=[Depends(as_organization)])
app.add_middleware(monitor.Watch)  # saves every 5xx and emails about it


@app.exception_handler(service.NotFound)
def not_found(_: Request, error: service.NotFound) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=404)


@app.exception_handler(service.Invalid)
def invalid(_: Request, error: service.Invalid) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=422)


@app.exception_handler(spend.OverBudget)
def over_budget(_: Request, error: spend.OverBudget) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=402)


@app.get("/api/spend")
def get_spend() -> dict:
    """What this organization has spent on teaching this month, and its limit, in dollars."""
    return spend.summary()


@app.get("/api/health")
def health() -> dict:
    with db.SessionLocal() as s:  # the uptime check calls this, so it must fail when the database is away
        s.execute(select(1))
    return {"ok": True, "driver": REFERENCE, "recoveries": [{"id": r, "label": RECOVERY_LABELS[r]} for r in RECOVERIES]}


# --- scenes ----------------------------------------------------------------------


def _scene_json(row: db.Scene) -> dict:
    return {"id": row.id, "name": row.name, "spec": row.spec, "created_at": row.created_at.isoformat()}


def _world(scene_id: int) -> World:
    return World(service.scene_spec(scene_id))


@app.get("/api/scenes")
def list_scenes() -> list[dict]:
    with db.SessionLocal() as s:
        return [_scene_json(row) for row in s.scalars(select(db.Scene).where(db.Scene.org == db.current_org.get()).order_by(db.Scene.id))]


@app.post("/api/scenes/{scene_id}/shuffle")
def shuffle_scene(scene_id: int) -> dict:
    return _scene_json(service.shuffle_scene(scene_id, random.randrange(1, 10**6)))


class Move(BaseModel):
    thing: str
    pos: tuple[float, float]


@app.post("/api/scenes/{scene_id}/move")
def move_thing(scene_id: int, body: Move) -> dict:
    """The scene with one thing moved where the teacher dragged it, saved as a new scene."""
    return _scene_json(service.move_thing(scene_id, body.thing, body.pos))


# What a viewer needs to draw a scene, worked out once per scene: scenes never change, a change is a new scene.
# The meshes are kept apart, by a hash of their bytes, because every scene shares them: the arm and the props come from
# the code, not from anything an organization made, so serving them by name to any member gives nothing away.
_mesh_files: dict[str, bytes] = {}
_mesh_lock = threading.Lock()


@lru_cache(maxsize=256)
def _scene_view(org: str | None, scene_id: int) -> tuple[dict, bytes, bytes]:  # org is in the key: another org's scene id is not found
    world = _world(scene_id)
    layout, meshes = viewer.shaded_meshes(world.model)
    geometry = {**viewer.geometry(world.model), **layout, "things": [t.name for t in world.scene.things]}
    name = hashlib.sha256(meshes + json.dumps(layout).encode()).hexdigest()[:24]
    return {**geometry, "mesh_file": name}, viewer.pose_of(world), meshes


def _view(scene_id: int) -> tuple[dict, bytes, bytes]:
    """A scene's geometry, pose and mesh bytes. Also makes its meshes available by name from /api/meshes."""
    view = _scene_view(db.current_org.get(), scene_id)
    with _mesh_lock:
        if view[0]["mesh_file"] not in _mesh_files and len(_mesh_files) >= 8:
            _mesh_files.pop(next(iter(_mesh_files)), None)
        _mesh_files[view[0]["mesh_file"]] = view[2]
    return view


@app.get("/api/scenes/{scene_id}/geometry")
def scene_geometry(scene_id: int) -> dict:
    """What a viewer needs to draw this scene: its geoms, which body each belongs to, which bodies are things a teacher may move,
    and `mesh_file`, the name to fetch its meshes by from /api/meshes."""
    return _view(scene_id)[0]


@app.get("/api/meshes/{name}")
def mesh_file(name: str) -> Response:
    """Mesh bytes by the name /geometry gave. The name changes when the bytes do, so a browser keeps them for good.
    A name this server has not given out since it started is not found; the browser then asks by scene instead."""
    with _mesh_lock:
        meshes = _mesh_files.get(name)
    if meshes is None:
        raise HTTPException(404, "Ask for the scene's geometry first.")
    return Response(meshes, media_type="application/octet-stream", headers={"cache-control": "private, max-age=31536000, immutable"})


@app.get("/api/scenes/{scene_id}/meshes")
def scene_meshes(scene_id: int) -> Response:
    """The same bytes as /api/meshes, by scene."""
    return Response(_view(scene_id)[2], media_type="application/octet-stream", headers={"cache-control": "private, max-age=86400"})


@app.get("/api/scenes/{scene_id}/pose")
def scene_pose(scene_id: int) -> Response:
    """Body poses for a scene at rest, so it can be drawn before anything runs."""
    return Response(_view(scene_id)[1], media_type="application/octet-stream")


# --- skills ----------------------------------------------------------------------


@app.get("/api/skills")
def list_skills() -> list[dict]:
    return [service.skill_json(row) for row in service.latest_skills()]


@app.get("/api/skills/{skill_id}")
def get_skill(skill_id: int) -> dict:
    with db.SessionLocal() as s:
        return service.skill_json(service.get(s, db.Skill, skill_id, "skill"))


@app.get("/api/skills/{skill_id}/download")
def download_skill(skill_id: int) -> Response:
    """The skill as a zipped Agent Skills folder."""
    with db.SessionLocal() as s:
        row = service.get(s, db.Skill, skill_id, "skill")
        body, filename = service.skill_zip(s, row), f"{row.name}-v{row.version}.zip"
    return Response(body, media_type="application/zip", headers={"content-disposition": f'attachment; filename="{filename}"'})


@app.get("/api/skills/{skill_id}/urscript")
def download_urscript(skill_id: int, scene_id: int | None = None) -> Response:
    """The skill's path on a scene (its own, unless another is named) as a URScript program for a UR5e."""
    body, filename = service.skill_urscript(skill_id, scene_id)
    return Response(body, media_type="text/plain", headers={"content-disposition": f'attachment; filename="{filename}"'})


@app.post("/api/skills/{skill_id}/approve")
def approve_skill(skill_id: int) -> dict:
    with db.SessionLocal() as s:
        row = service.get(s, db.Skill, skill_id, "skill")
        if not row.approved:  # approving again keeps the first approval
            row.approved, row.approved_by, row.approved_at = True, db.current_user.get(), datetime.now(UTC)
            s.commit()
        return service.skill_json(row)


# --- simulations -----------------------------------------------------------------


class SimulationRequest(BaseModel):
    skill_id: int
    scene_id: int | None = None  # defaults to the scene the skill was written for
    seed: int | None = None
    policy_noise: float = Field(default=0.0, ge=0, le=5)
    checks_enabled: bool = True
    slip: str | None = None  # a learned step's path, e.g. "steps.7": it misses on every try, the first time it runs
    use_claude_recovery: bool = True


@app.post("/api/simulations")
def create_simulation(request: SimulationRequest) -> dict:
    sim_id = service.start_simulation(
        request.skill_id, request.scene_id, seed=request.seed or random.randrange(1, 10**6),
        policy_noise=request.policy_noise, checks_enabled=request.checks_enabled, slip=request.slip,
        recover=agent.claude_recover if request.use_claude_recovery else policy_recover,
    )
    return service.simulation_status(sim_id)


@app.get("/api/simulations")
def list_simulations(skill_id: int | None = None, limit: int = 50) -> list[dict]:
    row = db.Simulation
    with db.SessionLocal() as s:
        # Only what the list shows. A run's recording and states are large, and reading them for 50 runs is slow.
        shown = load_only(row.skill_id, row.scene_id, row.kind, row.status, row.options, row.result, row.n_frames, row.created_at)
        query = select(row).options(shown).where(row.org == db.current_org.get()).order_by(row.id.desc()).limit(limit)
        if skill_id is not None:
            root = service.get(s, db.Skill, skill_id, "skill").root_id  # runs of every version of this skill
            query = query.join(db.Skill, db.Skill.id == db.Simulation.skill_id).where(db.Skill.root_id == root)
        return [
            {"id": r.id, "skill_id": r.skill_id, "scene_id": r.scene_id, "kind": r.kind, "status": r.status,
             "options": r.options, "result": r.result, "n_frames": r.n_frames, "created_at": r.created_at.isoformat()}
            for r in s.scalars(query)
        ]


@app.get("/api/simulations/{sim_id}")
def get_simulation(sim_id: int, after_event: int = 0) -> dict:
    return service.simulation_status(sim_id, after_event)


@app.get("/api/simulations/{sim_id}/frames")
def get_frames(sim_id: int, start: int = 0) -> Response:
    data, count = service.simulation_frames(sim_id, start)
    return Response(data, media_type="application/octet-stream", headers={"x-frame-count": str(count)})


@app.post("/api/simulations/{sim_id}/stop")
def stop_simulation(sim_id: int) -> dict:
    service.simulation_status(sim_id)  # not found unless it is this organization's run
    live = service.live_runs.get(sim_id)
    if live:
        live.stop.set()
    return {"stopping": live is not None}


@app.post("/api/simulations/{sim_id}/rerun")
def rerun(sim_id: int) -> dict:
    """Run again from the saved starting state with the same seed and options."""
    return service.simulation_status(service.rerun_simulation(sim_id, recover=agent.claude_recover))


class StressRequest(BaseModel):
    skill_id: int
    scene_id: int | None = None
    policy_noise: float = Field(default=0.5, ge=0, le=5)
    runs: int = Field(default=10, ge=1, le=30)


@app.post("/api/stress")
def stress(request: StressRequest) -> dict:
    return service.stress_test(request.skill_id, request.scene_id, policy_noise=request.policy_noise, runs=request.runs)


# --- examples --------------------------------------------------------------------


@app.get("/api/examples")
def list_examples() -> dict:
    """Videos to teach from without filming one, and finished sessions to watch. See examples.py."""
    return {"videos": examples.videos(), "recordings": examples.recordings()}


@app.get("/api/examples/videos/{name}")
def example_video(name: str) -> FileResponse:
    path = examples.video_path(name)
    if path is None:
        raise HTTPException(404, "No such example video.")
    return FileResponse(path)


# --- teaching sessions -----------------------------------------------------------


def _session_json(row: db.Session, after: int = 0) -> dict:
    # Seconds of work so far. Once the session ends, the time of its last log line.
    elapsed = agent.since_start(row) if row.status == "working" else row.log[-1].get("t", 0) if row.log else 0
    return {
        "id": row.id, "status": row.status, "prompt": row.prompt, "correction": row.correction,
        "video_name": row.video_name, "has_video": bool(row.video_path), "has_protocol": bool(row.protocol),
        "scene_id": row.scene_id, "skill_id": row.skill_id, "keyframes": row.keyframes,
        "log": row.log[after:], "n_log": len(row.log), "question": row.question if row.status == "working" else None,
        "created_at": row.created_at.isoformat(), "elapsed": round(elapsed),
    }


def own_session(session_id: int) -> None:
    """Not found unless the session is this organization's. For the routes that do not read the row themselves."""
    with db.SessionLocal() as s:
        service.get(s, db.Session, session_id, "session")


mine = [Depends(own_session)]


MAX_ATTACHED = 10  # files on one session
MAX_NOTES = 100_000  # bytes in one text file; Claude reads all of it on every turn


def _attached(files: list[UploadFile]) -> tuple[list[str], list[Image.Image]]:
    """What the teacher attached, as written notes and pictures. A picture is turned upright (phones store a
    rotation tag instead) and made small enough to send to Claude."""
    if len(files) > MAX_ATTACHED:
        raise HTTPException(400, f"Attach at most {MAX_ATTACHED} files.")
    notes, pictures = [], []
    for file in files:
        data = file.file.read()
        if (file.content_type or "").startswith("image/"):
            try:
                picture = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
            except (OSError, ValueError, Image.DecompressionBombError) as error:
                raise HTTPException(400, f"Could not read {file.filename}. Attach a JPEG or PNG picture.") from error
            picture.thumbnail((1568, 1568))
            pictures.append(picture)
        elif b"\0" in data or len(data) > MAX_NOTES:
            raise HTTPException(400, f"Could not read {file.filename}. Attach a picture or a short text file.")
        else:
            notes.append(f"{file.filename}:\n{data.decode('utf-8', 'replace').strip()}")
    return notes, pictures


@app.post("/api/sessions")
def create_session(
    prompt: str = Form(""),
    scene_id: int | None = Form(None),
    skill_id: int | None = Form(None),
    correction: str | None = Form(None),
    attachments: list[UploadFile] = File([]),
    video: UploadFile | None = File(None),
    example_video: str | None = Form(None),
) -> dict:
    """Start teaching. Without a scene, Claude builds one from the video. With skill_id and
    correction, reopen an existing skill for a change. example_video names one of the app's videos to use.
    attachments are pictures and written notes, which Claude gets with the prompt."""
    spend.check()
    example = example_video and examples.video_path(example_video)
    if example_video and not example:
        raise HTTPException(404, "No such example video.")
    notes, pictures = _attached(attachments)
    carried = []  # pictures attached to the session a change starts from
    with db.SessionLocal() as s:
        row = db.Session(prompt=prompt, correction=correction, scene_id=scene_id, base_skill_id=skill_id,
                         worker=agent.WORKER, heartbeat_at=db._now(), protocol="\n\n".join(notes) or None)
        if scene_id:
            service.get(s, db.Scene, scene_id, "scene")
        if skill_id:  # carry the earlier session's video forward so Claude can look again
            skill = service.get(s, db.Skill, skill_id, "skill")
            row.scene_id = row.scene_id or skill.scene_id
            earlier = s.get(db.Session, skill.session_id or 0)
            if earlier and earlier.org == db.current_org.get():
                row.video_path, row.video_name, row.protocol = earlier.video_path, earlier.video_name, row.protocol or earlier.protocol
                row.prompt = row.prompt or earlier.prompt
                carried = sorted((db.DATA_DIR / "sessions" / str(earlier.id)).glob("attached-*.jpg"))
        s.add(row)
        s.commit()
        folder = db.DATA_DIR / "sessions" / str(row.id)
        folder.mkdir(parents=True, exist_ok=True)
        for n, picture in enumerate(pictures, 1):
            picture.save(folder / f"attached-{n}.jpg", "JPEG", quality=85)
        for path in [] if pictures else carried:
            shutil.copy(path, folder)
        if video and video.filename:
            path = folder / ("video" + os.path.splitext(video.filename)[1].lower()[:8])
            with path.open("wb") as out:
                shutil.copyfileobj(video.file, out)
            row.video_path, row.video_name = str(path), video.filename
            s.commit()
        elif example:
            row.video_path, row.video_name = str(shutil.copy(example, folder / "video.mp4")), example.name
            s.commit()
        agent.start_session(row.id)
        return _session_json(row)


@app.get("/api/sessions")
def list_sessions() -> list[dict]:
    """The sessions still at work, newest first: what the sidebar lists beside the skills. Never the log."""
    with db.SessionLocal() as s:
        rows = s.scalars(
            select(db.Session)
            .options(load_only(db.Session.prompt, db.Session.base_skill_id, db.Session.question, db.Session.created_at))
            .where(db.Session.org == db.current_org.get(), db.Session.status == "working")
            .order_by(db.Session.id.desc())
        )
        return [
            {"id": row.id, "prompt": row.prompt, "base_skill_id": row.base_skill_id,
             "asking": bool(row.question and not row.question.get("assumed")), "created_at": row.created_at.isoformat()}
            for row in rows
        ]


@app.get("/api/sessions/{session_id}")
def get_session(session_id: int, after: int = 0) -> dict:
    with db.SessionLocal() as s:
        return _session_json(service.get(s, db.Session, session_id, "session"), after)


class Answer(BaseModel):
    text: str = Field(min_length=1)


@app.post("/api/sessions/{session_id}/answer", dependencies=mine)
def answer(session_id: int, body: Answer) -> dict:
    with db.locked(session_id) as row:
        if row.status != "working" or not row.question:
            raise HTTPException(409, "This session is not waiting for an answer.")
        if row.question.get("assumed"):  # Claude went ahead on a guess, so the answer reaches it as a note
            text = f'My answer to "{row.question["question"]}": {body.text}'
            row.inbox = {**row.inbox, "notes": [*row.inbox.get("notes", []), text]}
        else:
            row.inbox = {**row.inbox, "answer": body.text}
        row.question = None
    return {"ok": True}


@app.post("/api/sessions/{session_id}/note", dependencies=mine)
def note(session_id: int, body: Answer) -> dict:
    """Something the teacher wants changed while Claude is still working. Claude reads it at its next step."""
    with db.locked(session_id) as row:
        if row.status != "working":
            raise HTTPException(409, "This session has finished.")
        row.inbox = {**row.inbox, "notes": [*row.inbox.get("notes", []), body.text]}
    return {"ok": True}


@app.post("/api/sessions/{session_id}/stop", dependencies=mine)
def stop_session(session_id: int) -> dict:
    with db.locked(session_id) as row:
        working = row.status == "working"
        if working:
            row.inbox = {**row.inbox, "stop": True}
    return {"stopping": working}


@app.get("/api/sessions/{session_id}/images/{name}", dependencies=mine)
def session_image(session_id: int, name: str) -> FileResponse:
    path = db.DATA_DIR / "sessions" / str(session_id) / os.path.basename(name)
    if not path.is_file() or path.suffix != ".jpg":
        raise HTTPException(404, "Not found")
    return FileResponse(path)


@app.get("/api/sessions/{session_id}/video")
def session_video(session_id: int) -> FileResponse:
    with db.SessionLocal() as s:
        row = service.get(s, db.Session, session_id, "session")
    if not row.video_path or not os.path.isfile(row.video_path):
        raise HTTPException(404, "This session has no video.")
    return FileResponse(row.video_path)
