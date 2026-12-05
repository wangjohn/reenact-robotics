"""The HTTP API. The browser is a viewer and a remote control; everything real happens here."""

from __future__ import annotations

import io
import os
import random
import shutil
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select

from . import db, service, viewer
from .agent import loop as agent
from .runtime.executor import policy_recover
from .runtime.skill import RECOVERIES, RECOVERY_LABELS, SkillInput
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


@app.exception_handler(service.NotFound)
def not_found(_: Request, error: service.NotFound) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=404)


@app.exception_handler(service.Invalid)
def invalid(_: Request, error: service.Invalid) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, status_code=422)


def _found(value):
    if value is None:
        raise HTTPException(404, "Not found")
    return value


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "driver": REFERENCE, "recoveries": [{"id": r, "label": RECOVERY_LABELS[r]} for r in RECOVERIES]}


# --- scenes ----------------------------------------------------------------------


def _scene_json(row: db.Scene) -> dict:
    return {"id": row.id, "name": row.name, "spec": row.spec, "created_at": row.created_at.isoformat()}


def _world(scene_id: int) -> World:
    return World(service.scene_spec(scene_id))


@app.get("/api/scenes")
def list_scenes() -> list[dict]:
    with db.SessionLocal() as s:
        return [_scene_json(row) for row in s.scalars(select(db.Scene).order_by(db.Scene.id))]


@app.post("/api/scenes/{scene_id}/shuffle")
def shuffle_scene(scene_id: int) -> dict:
    return _scene_json(service.shuffle_scene(scene_id, random.randrange(1, 10**6)))


@app.get("/api/scenes/{scene_id}/geometry")
def scene_geometry(scene_id: int) -> dict:
    """What a viewer needs to draw this scene: its geoms, and which body each belongs to."""
    return viewer.geometry(_world(scene_id).model)


@app.get("/api/scenes/{scene_id}/meshes")
def scene_meshes(scene_id: int) -> Response:
    return Response(viewer.mesh_bytes(_world(scene_id).model), media_type="application/octet-stream",
                    headers={"cache-control": "private, max-age=86400"})


@app.get("/api/scenes/{scene_id}/pose")
def scene_pose(scene_id: int) -> Response:
    """Body poses for a scene at rest, so it can be drawn before anything runs."""
    return Response(viewer.pose_of(_world(scene_id)), media_type="application/octet-stream")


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
def create_skill(skill: SkillInput, scene_id: int) -> dict:
    """Save a hand-edited skill as a new, unapproved version."""
    return service.skill_json(service.save_skill(skill, scene_id, evidence={"taught_by": "Edited by hand."}))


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
    scene_id: int | None = None  # defaults to the scene the skill was written for
    seed: int | None = None
    policy_noise: float = Field(default=0.0, ge=0, le=5)
    checks_enabled: bool = True
    use_claude_recovery: bool = True


@app.post("/api/simulations")
def create_simulation(request: SimulationRequest) -> dict:
    sim_id = service.start_simulation(
        request.skill_id, request.scene_id, seed=request.seed or random.randrange(1, 10**6),
        policy_noise=request.policy_noise, checks_enabled=request.checks_enabled,
        recover=agent.claude_recover if request.use_claude_recovery else policy_recover,
    )
    return service.simulation_status(sim_id)


@app.get("/api/simulations")
def list_simulations(skill_id: int | None = None, limit: int = 50) -> list[dict]:
    with db.SessionLocal() as s:
        query = select(db.Simulation).order_by(db.Simulation.id.desc()).limit(limit)
        if skill_id is not None:
            name = _found(s.get(db.Skill, skill_id)).name
            query = query.join(db.Skill, db.Skill.id == db.Simulation.skill_id).where(db.Skill.name == name)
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
    return service.simulation_status(service.rerun_simulation(sim_id))


class StressRequest(BaseModel):
    skill_id: int
    scene_id: int | None = None
    policy_noise: float = Field(default=0.5, ge=0, le=5)
    runs: int = Field(default=10, ge=1, le=30)


@app.post("/api/stress")
def stress(request: StressRequest) -> dict:
    return service.stress_test(request.skill_id, request.scene_id, policy_noise=request.policy_noise, runs=request.runs)


# --- teaching sessions -----------------------------------------------------------


def _session_json(row: db.Session, after: int = 0) -> dict:
    live = agent.live_sessions.get(row.id)
    return {
        "id": row.id, "status": row.status, "prompt": row.prompt, "correction": row.correction,
        "video_name": row.video_name, "has_video": bool(row.video_path), "has_protocol": bool(row.protocol),
        "scene_id": row.scene_id, "skill_id": row.skill_id, "keyframes": row.keyframes,
        "log": row.log[after:], "n_log": len(row.log), "question": live.question if live else None,
        "created_at": row.created_at.isoformat(),
    }


@app.post("/api/sessions")
def create_session(
    prompt: str = Form(""),
    scene_id: int | None = Form(None),
    skill_id: int | None = Form(None),
    correction: str | None = Form(None),
    protocol: UploadFile | None = File(None),
    video: UploadFile | None = File(None),
) -> dict:
    """Start teaching. Without a scene, Claude builds one from the video. With skill_id and
    correction, reopen an existing skill for a change."""
    with db.SessionLocal() as s:
        row = db.Session(prompt=prompt, correction=correction, scene_id=scene_id, base_skill_id=skill_id,
                         protocol=protocol.file.read().decode("utf-8", "replace") if protocol else None)
        if scene_id:
            _found(s.get(db.Scene, scene_id))
        if skill_id:  # carry the earlier session's video forward so Claude can look again
            skill = _found(s.get(db.Skill, skill_id))
            row.scene_id = row.scene_id or skill.scene_id
            earlier = s.get(db.Session, skill.session_id or 0)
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


@app.post("/api/sessions/{session_id}/note")
def note(session_id: int, body: Answer) -> dict:
    """Something the teacher wants changed while Claude is still working. Claude reads it at its next step."""
    live = agent.live_sessions.get(session_id)
    if not live:
        raise HTTPException(409, "This session has finished.")
    live.notes.append(body.text)
    return {"ok": True}


@app.post("/api/sessions/{session_id}/stop")
def stop_session(session_id: int) -> dict:
    live = agent.live_sessions.get(session_id)
    if live:
        live.stop.set()
        live.answered.set()  # in case it is waiting on a question
    return {"stopping": live is not None}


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
