"""What ships with the app so anyone can see Reenact work without filming: example videos and recorded sessions."""

import json
import shutil
import zlib

import pytest
from sqlalchemy import func, select
from test_sessions import say, wait_until

from reenact import db, examples
from reenact.agent import loop
from reenact.sim.driver import REFERENCE


def test_a_recorded_session_is_there_to_watch_with_its_runs_and_pictures(client):
    listed = client.get("/api/examples").json()
    recording = next(r for r in listed["recordings"] if r["name"] == "dominoes")  # its first try was mirrored, so it ran twice
    session = client.get(f"/api/sessions/{recording['session_id']}").json()
    assert session["status"] == "ready" and session["has_video"]
    runs = [e["simulation_id"] for e in session["log"] if e.get("simulation_id")]
    assert len(runs) == 2
    for run in runs:  # each test run plays back from its saved frames
        sim = client.get(f"/api/simulations/{run}").json()
        assert sim["status"] == "completed" and client.get(f"/api/skills/{sim['skill_id']}").status_code == 200
        assert len(client.get(f"/api/simulations/{run}/frames").content) == sim["n_frames"] * sim["n_bodies"] * 7 * 4
    assert client.get(f"/api/sessions/{session['id']}/images/{session['keyframes'][0]['image']}").status_code == 200
    assert client.get(f"/api/sessions/{session['id']}/video").status_code == 200
    skill = client.get(f"/api/skills/{session['skill_id']}").json()
    assert skill["evidence"]["recorded"] and skill["evidence"]["session_id"] == session["id"] and skill["version"] >= 2

    examples.install_recordings()  # installing again adds nothing
    assert client.get("/api/examples").json()["recordings"] == listed["recordings"]


def test_teaching_from_an_example_video_uses_that_video(client, claude):
    claude(say("Nothing to learn here."))
    video = client.get("/api/examples").json()["videos"][0]
    assert client.get(f"/api/examples/videos/{video['name']}").headers["content-type"] == "video/mp4"
    session = client.post("/api/sessions", data={"prompt": video["prompt"], "example_video": video["name"]}).json()
    assert session["has_video"] and session["video_name"] == f"{video['name']}.mp4"
    assert client.get(f"/api/sessions/{session['id']}/video").content == (examples.VIDEOS_DIR / f"{video['name']}.mp4").read_bytes()
    wait_until(client, session["id"])
    assert client.post("/api/sessions", data={"example_video": "nope"}).status_code == 404
    assert client.get("/api/examples/videos/nope").status_code == 404


def test_a_finished_session_can_be_recorded_and_another_organization_gets_it(client, monkeypatch, tmp_path):
    watched = next(r for r in client.get("/api/examples").json()["recordings"] if r["name"] == "block-tower")
    monkeypatch.setattr(examples, "RECORDINGS_DIR", tmp_path)
    folder = examples.record(watched["session_id"], "again", "Again")
    assert {"session.json", "video.mp4"} <= {f.name for f in folder.iterdir()}

    token = db.current_org.set("org-recorded")
    try:
        examples.install_recordings()
        (theirs,) = examples.recordings()
        with db.SessionLocal() as s:
            copied = s.get(db.Session, theirs["session_id"])
            assert [e["text"] for e in copied.log] == [e["text"] for e in client.get(f"/api/sessions/{watched['session_id']}").json()["log"]]
            skill = s.scalar(select(db.Skill).where(db.Skill.session_id == copied.id))
        shutil.rmtree(folder)  # a recording that no longer ships is taken out, with its skill and runs
        examples.install_recordings()
        assert examples.recordings() == []
        with db.SessionLocal() as s:
            assert s.get(db.Session, copied.id) is None and s.get(db.Skill, skill.id) is None and s.get(db.Scene, skill.scene_id) is None
            assert not s.scalar(select(func.count(db.Simulation.id)).where(db.Simulation.skill_id == skill.id))
    finally:
        db.current_org.reset(token)
    assert theirs["title"] == "Again" and theirs["session_id"] != watched["session_id"] and copied.org == "org-recorded"
    with db.SessionLocal() as s:  # held by this server, so the session keeper does not run it
        going = db.Session(prompt="Stack them.", worker=loop.WORKER, heartbeat_at=db._now())
        s.add(going)
        s.commit()
    with pytest.raises(SystemExit):  # one that is still going cannot be recorded
        examples.record(going.id, "x", "x")
    with db.SessionLocal() as s:  # gone before its heartbeat goes stale and the keeper takes it over
        s.delete(s.get(db.Session, going.id))
        s.commit()


def test_recordings_show_how_the_arm_moves_today(monkeypatch, tmp_path):
    for folder in examples.RECORDINGS_DIR.glob("*/session.json"):  # saved motion goes stale when the driver changes
        taught = json.loads(folder.read_text())["skills"][-1]
        assert taught["evidence"].get("driver_version") == REFERENCE["version"], \
            f"{folder.parent.name} was recorded with an older arm driver. Run: uv run python -m reenact.examples replay"

    shutil.copytree(examples.RECORDINGS_DIR / "pink-then-blue", tmp_path / "copy")
    monkeypatch.setattr(examples, "RECORDINGS_DIR", tmp_path)
    session = tmp_path / "copy" / "session.json"
    data = json.loads(session.read_text())
    data["skills"][-1]["evidence"].pop("driver_version")
    data["runs"][0]["n_frames"] = 0
    session.write_text(json.dumps(data))
    examples.replay("copy")  # runs it again with today's driver and saves that motion
    again = json.loads(session.read_text())
    (run,) = again["runs"]
    assert again["skills"][-1]["evidence"]["driver_version"] == REFERENCE["version"]
    assert len(zlib.decompress((tmp_path / "copy" / f"run-{run['id']}.bin").read_bytes())) == run["n_frames"] * run["n_bodies"] * 7 * 4 > 0

    run["result"]["goals"][0]["met"] = False  # a run that would now end differently is refused, not saved over
    session.write_text(json.dumps(again))
    with pytest.raises(SystemExit, match="ended differently"):
        examples.replay("copy")
