"""The HTTP API. The browser is a viewer and a remote control; everything real happens here."""

from __future__ import annotations

import io
import os
import random
import shutil
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from . import db, service, viewer
from .agent import loop as agent
from .runtime.executor import policy_recover, validate_program
from .runtime.skill import RECOVERIES, RECOVERY_LABELS, SkillInput
from .sim.bench import BenchSpec
from .sim.driver import REFERENCE
from .sim.world import World


def require_passcode(x_passcode: str | None = Header(default=None), passcode: str | None = None) -> None:
    """When APP_PASSCODE is set, every route requires it: as a header, or in the query for <img> and <video>."""
    expected = os.environ.get("APP_PASSCODE")
    if expected and expected not in (x_passcode, passcode):
        raise HTTPException(401, "Wrong or missing passcode.")


@asynccontextmanager
async def lifespan(_: FastAPI):
    service.ensure_defaults()
    yield


app = FastAPI(title="Reenact", lifespan=lifespan, dependencies=[Depends(require_passcode)])


def _found(value):
    if value is None:
        raise HTTPException(404, "Not found")
    return value


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "driver": REFERENCE, "recoveries": [{"id": r, "label": RECOVERY_LABELS[r]} for r in RECOVERIES]}


# --- the scene -------------------------------------------------------------------


@app.get("/api/scene")
def scene() -> dict:
    return viewer.scene_description()


@app.get("/api/scene/meshes")
def scene_meshes() -> Response:
    return Response(viewer.mesh_bytes(), media_type="application/octet-stream", headers={"cache-control": "public, max-age=86400"})


# --- benches ---------------------------------------------------------------------


def _bench_json(row: db.Bench) -> dict:
    return {"id": row.id, "name": row.name, "spec": row.spec, "created_at": row.created_at.isoformat()}


@app.get("/api/benches")
def list_benches() -> list[dict]:
    with db.SessionLocal() as s:
        return [_bench_json(b) for b in s.scalars(select(db.Bench).order_by(db.Bench.id))]


@app.post("/api/benches/shuffle")
def shuffle_bench() -> dict:
    return _bench_json(service.shuffle_bench(random.randrange(1, 10**6)))


@app.get("/api/benches/{bench_id}/pose")
def bench_pose(bench_id: int) -> Response:
    """Body poses for a bench at rest, so it can be drawn before anything runs."""
    with db.SessionLocal() as s:
        bench = _found(s.get(db.Bench, bench_id))
    return Response(viewer.pose_of(World(BenchSpec(**bench.spec))), media_type="application/octet-stream")


# --- skills ----------------------------------------------------------------------


@app.get("/api/skills")
def list_skills() -> list[dict]:
    return [service.skill_json(row) for row in service.latest_skills()]


@app.get("/api/skills/{skill_id}")
def get_skill(skill_id: int) -> dict:
    with db.SessionLocal() as s:
        return service.skill_json(_found(s.get(db.Skill, skill_id)))


@app.get("/api/skills/{skill_id}/versions")
def skill_versions(skill_id: int) -> list[dict]:
    with db.SessionLocal() as s:
        row = _found(s.get(db.Skill, skill_id))
        rows = s.scalars(select(db.Skill).where(db.Skill.name == row.name).order_by(db.Skill.version.desc()))
        return [{"id": r.id, "version": r.version, "approved": r.approved, "created_at": r.created_at.isoformat()} for r in rows]


@app.post("/api/skills")
def create_skill(skill: SkillInput) -> dict:
    """Save a hand-edited skill as a new, unapproved version."""
    problems = validate_program(skill.program)
    if problems:
        raise HTTPException(422, problems)
    return service.skill_json(service.save_skill(skill, evidence={"taught_by": "Edited by hand."}))


@app.post("/api/skills/{skill_id}/approve")
def approve_skill(skill_id: int) -> dict:
    with db.SessionLocal() as s:
        row = _found(s.get(db.Skill, skill_id))
        row.approved = True
        s.commit()
        return service.skill_json(row)


# --- simulations -----------------------------------------------------------------


class SimulationRequest(BaseModel):
    skill_id: int
    bench_id: int | None = None
    seed: int | None = None
    policy_noise: float = Field(default=0.0, ge=0, le=5)
    dynamics: bool = True
    checks_enabled: bool = True
    reader_silent: bool = False
    use_claude_recovery: bool = True


@app.post("/api/simulations")
def create_simulation(request: SimulationRequest) -> dict:
    try:
        sim_id = service.start_simulation(
            request.skill_id, request.bench_id, seed=request.seed or random.randrange(1, 10**6),
            policy_noise=request.policy_noise, dynamics=request.dynamics, checks_enabled=request.checks_enabled,
            reader_silent=request.reader_silent,
            recover=agent.claude_recover if request.use_claude_recovery else policy_recover,
        )
    except LookupError as error:
        raise HTTPException(404, str(error)) from error
    return service.simulation_status(sim_id)


@app.get("/api/simulations")
def list_simulations(skill_id: int | None = None, limit: int = 50) -> list[dict]:
    with db.SessionLocal() as s:
        query = select(db.Simulation).order_by(db.Simulation.id.desc()).limit(limit)
        if skill_id is not None:
            name = _found(s.get(db.Skill, skill_id)).name
            query = query.join(db.Skill, db.Skill.id == db.Simulation.skill_id).where(db.Skill.name == name)
        return [
            {"id": r.id, "skill_id": r.skill_id, "bench_id": r.bench_id, "kind": r.kind, "status": r.status,
             "options": r.options, "result": r.result, "n_frames": r.n_frames, "created_at": r.created_at.isoformat()}
            for r in s.scalars(query)
        ]


@app.get("/api/simulations/{sim_id}")
def get_simulation(sim_id: int, after_event: int = 0) -> dict:
    try:
        return service.simulation_status(sim_id, after_event)
    except LookupError as error:
        raise HTTPException(404, str(error)) from error


@app.get("/api/simulations/{sim_id}/frames")
def get_frames(sim_id: int, start: int = 0) -> Response:
    try:
        data, count = service.simulation_frames(sim_id, start)
    except LookupError as error:
        raise HTTPException(404, str(error)) from error
    return Response(data, media_type="application/octet-stream", headers={"x-frame-count": str(count)})


@app.get("/api/simulations/{sim_id}/image")
def simulation_image(sim_id: int, camera: str = "front") -> Response:
    """The end of a finished run, drawn by MuJoCo's own renderer."""
    with db.SessionLocal() as s:
        row = _found(s.get(db.Simulation, sim_id))
    if row.final_state is None or camera not in viewer.CAMERAS:
        raise HTTPException(404, "No picture for this run yet.")
    image = viewer.render(World.restore(row.final_state), camera)
    if image is None:
        raise HTTPException(503, "This server has no OpenGL, so MuJoCo cannot render pictures here.")
    buffer = io.BytesIO()
    image.save(buffer, "JPEG", quality=88)
    return Response(buffer.getvalue(), media_type="image/jpeg")


@app.post("/api/simulations/{sim_id}/stop")
def stop_simulation(sim_id: int) -> dict:
    live = service.live_runs.get(sim_id)
    if live:
        live.stop.set()
    return {"stopping": live is not None}


@app.post("/api/simulations/{sim_id}/rerun")
def rerun(sim_id: int) -> dict:
    """Run again from the saved starting state with the same seed and options."""
    try:
        return service.simulation_status(service.rerun_simulation(sim_id))
    except LookupError as error:
        raise HTTPException(404, str(error)) from error


class StressRequest(BaseModel):
    skill_id: int
    bench_id: int | None = None
    policy_noise: float = Field(default=0.3, ge=0, le=5)
    runs: int = Field(default=20, ge=1, le=50)


@app.post("/api/stress")
def stress(request: StressRequest) -> dict:
    return service.stress_test(request.skill_id, request.bench_id, policy_noise=request.policy_noise, runs=request.runs)


# --- teaching sessions -----------------------------------------------------------


def _session_json(row: db.Session, after: int = 0) -> dict:
    live = agent.live_sessions.get(row.id)
    return {
        "id": row.id, "status": row.status, "prompt": row.prompt, "correction": row.correction,
        "video_name": row.video_name, "has_video": bool(row.video_path), "has_protocol": bool(row.protocol),
        "bench_id": row.bench_id, "skill_id": row.skill_id, "keyframes": row.keyframes,
        "log": row.log[after:], "n_log": len(row.log), "question": live.question if live else None,
        "created_at": row.created_at.isoformat(),
    }


@app.post("/api/sessions")
def create_session(
    prompt: str = Form(""),
    bench_id: int | None = Form(None),
    skill_id: int | None = Form(None),
    correction: str | None = Form(None),
    protocol: UploadFile | None = File(None),
    video: UploadFile | None = File(None),
) -> dict:
    """Start teaching. With skill_id and correction, reopen an existing skill for a change."""
    with db.SessionLocal() as s:
        bench = s.get(db.Bench, bench_id) if bench_id else s.scalar(select(db.Bench).order_by(db.Bench.id))
        row = db.Session(prompt=prompt, correction=correction, bench_id=_found(bench).id, base_skill_id=skill_id,
                         protocol=protocol.file.read().decode("utf-8", "replace") if protocol else None)
        if skill_id:  # carry the earlier session's video forward so Claude can look again
            earlier = s.get(db.Session, _found(s.get(db.Skill, skill_id)).session_id or 0)
            if earlier:
                row.video_path, row.video_name, row.protocol = earlier.video_path, earlier.video_name, row.protocol or earlier.protocol
                row.prompt = row.prompt or earlier.prompt
        s.add(row)
        s.commit()
        if video and video.filename:
            folder = db.DATA_DIR / "sessions" / str(row.id)
            folder.mkdir(parents=True, exist_ok=True)
            path = folder / ("video" + os.path.splitext(video.filename)[1].lower()[:8])
            with path.open("wb") as out:
                shutil.copyfileobj(video.file, out)
            row.video_path, row.video_name = str(path), video.filename
            s.commit()
        agent.start_session(row.id)
        return _session_json(row)


@app.get("/api/sessions/{session_id}")
def get_session(session_id: int, after: int = 0) -> dict:
    with db.SessionLocal() as s:
        return _session_json(_found(s.get(db.Session, session_id)), after)


class Answer(BaseModel):
    text: str = Field(min_length=1)


@app.post("/api/sessions/{session_id}/answer")
def answer(session_id: int, body: Answer) -> dict:
    live = agent.live_sessions.get(session_id)
    if not live or not live.question:
        raise HTTPException(409, "This session is not waiting for an answer.")
    live.answer = body.text
    live.answered.set()
    return {"ok": True}


@app.get("/api/sessions/{session_id}/images/{name}")
def session_image(session_id: int, name: str) -> FileResponse:
    path = db.DATA_DIR / "sessions" / str(session_id) / os.path.basename(name)
    if not path.is_file() or path.suffix != ".jpg":
        raise HTTPException(404, "Not found")
    return FileResponse(path)


@app.get("/api/sessions/{session_id}/video")
def session_video(session_id: int) -> FileResponse:
    with db.SessionLocal() as s:
        row = _found(s.get(db.Session, session_id))
    if not row.video_path or not os.path.isfile(row.video_path):
        raise HTTPException(404, "This session has no video.")
    return FileResponse(row.video_path)
