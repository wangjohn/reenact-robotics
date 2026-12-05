import time

import numpy as np
import pytest
from fastapi.testclient import TestClient

from reenact.api import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def wait_for(client, sim_id):
    for _ in range(600):
        status = client.get(f"/api/simulations/{sim_id}").json()
        if status["status"] != "running":
            return status
        time.sleep(0.05)
    raise AssertionError("simulation did not finish")


def test_scene_describes_every_body_and_serves_meshes(client):
    scene = client.get("/api/scene").json()
    assert "tube-1" in scene["bodies"] and any(g["type"] == "mesh" for g in scene["geoms"])
    meshes = client.get("/api/scene/meshes").content
    assert len(meshes) == scene["n_verts"] * 12 + scene["n_faces"] * 12


def test_a_run_is_saved_and_can_be_replayed_and_rerun(client):
    skill = client.get("/api/skills").json()[0]
    assert skill["name"] == "sort-samples" and not skill["approved"]
    started = client.post("/api/simulations", json={"skill_id": skill["id"], "seed": 3, "dynamics": False, "use_claude_recovery": False}).json()
    done = wait_for(client, started["id"])
    assert done["status"] == "completed" and done["result"]["score"]["correct"] == 6

    response = client.get(f"/api/simulations/{started['id']}/frames")
    frames = np.frombuffer(response.content, np.float32).reshape(-1, done["n_bodies"], 7)
    assert len(frames) == done["n_frames"] == int(response.headers["x-frame-count"]) > 100
    assert not np.allclose(frames[0], frames[-1])  # things moved

    picture = client.get(f"/api/simulations/{started['id']}/image")
    assert picture.status_code in (200, 503)  # 503 where the machine has no OpenGL
    if picture.status_code == 200:
        assert picture.headers["content-type"] == "image/jpeg" and len(picture.content) > 5000

    again = wait_for(client, client.post(f"/api/simulations/{started['id']}/rerun").json()["id"])
    assert again["n_frames"] == done["n_frames"] and again["result"] == done["result"]
    assert len(client.get(f"/api/simulations?skill_id={skill['id']}").json()) == 2


def test_shuffle_saves_a_new_bench_the_skill_still_works_on(client):
    skill = client.get("/api/skills").json()[0]
    bench = client.post("/api/benches/shuffle").json()
    assert bench["id"] in [b["id"] for b in client.get("/api/benches").json()]
    assert len(client.get(f"/api/benches/{bench['id']}/pose").content) == client.get("/api/scene").json()["n_bodies"] * 28
    started = client.post("/api/simulations", json={"skill_id": skill["id"], "bench_id": bench["id"], "dynamics": True, "use_claude_recovery": False}).json()
    assert wait_for(client, started["id"])["result"]["score"]["correct"] == 6


def test_editing_a_skill_makes_a_new_unapproved_version(client):
    skill = client.get("/api/skills").json()[0]
    approved = client.post(f"/api/skills/{skill['id']}/approve").json()
    assert approved["approved"]
    edited = client.post("/api/skills", json={k: skill[k] for k in ("name", "description", "program", "checks")} | {"intent": skill["intent"] + "\nMore."}).json()
    assert edited["version"] == skill["version"] + 1 and not edited["approved"]
    assert client.post("/api/skills", json={"name": "bad", "description": "x", "intent": "x", "program": {"steps": [{"op": "place", "target": "the_floor"}]}}).status_code == 422


def test_stress_compares_checks_with_a_bare_policy(client):
    skill = client.get("/api/skills").json()[0]
    stats = client.post("/api/stress", json={"skill_id": skill["id"], "policy_noise": 0.7, "runs": 6}).json()
    assert stats["with_checks"]["total"] == 36
    assert stats["with_checks"]["misplaced"] == 0 < stats["without_checks"]["misplaced"]


def test_a_session_without_credentials_fails_cleanly(client, monkeypatch):
    for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    session = client.post("/api/sessions", data={"prompt": "Sort the tubes."}).json()
    for _ in range(100):
        state = client.get(f"/api/sessions/{session['id']}").json()
        if state["status"] != "working":
            break
        time.sleep(0.05)
    assert state["status"] == "error" and "credentials" in state["log"][-1]["text"].lower()


def test_passcode_is_enforced_when_set(client, monkeypatch):
    monkeypatch.setenv("APP_PASSCODE", "open-sesame")
    assert client.get("/api/skills").status_code == 401
    assert client.get("/api/skills", headers={"x-passcode": "open-sesame"}).status_code == 200


def test_missing_things_are_404_not_crashes(client):
    assert client.post("/api/stress", json={"skill_id": 9999}).status_code == 404
    assert client.post("/api/simulations", json={"skill_id": 9999}).status_code == 404
    assert client.post("/api/simulations", json={"skill_id": 1, "bench_id": 9999}).status_code == 404
    assert client.get("/api/simulations/9999/frames").status_code == 404


def test_runs_left_open_by_a_restart_are_closed(client):
    from reenact import db, service

    with db.SessionLocal() as s:
        row = db.Simulation(skill_id=1, initial_state={"bench": {}}, options={})
        s.add(row)
        s.commit()
        sim_id = row.id
    service.ensure_defaults()
    assert client.get(f"/api/simulations/{sim_id}").json()["status"] == "failed"
