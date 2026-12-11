import io
import json
import re
import time
import zipfile
from types import SimpleNamespace

import jwt
import numpy as np
import pytest
import yaml  # comes with uvicorn[standard]
from conftest import Block, Reply
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from reenact import db, service
from reenact.examples import RECORDINGS_DIR
from reenact.runtime.reference import example
from reenact.runtime.skill import SkillInput, import_files
from reenact.sim.driver import REFERENCE, Driver, DriverError
from reenact.sim.scene import SceneSpec
from reenact.sim.world import World


def wait_for(client, sim_id):
    for _ in range(600):
        status = client.get(f"/api/simulations/{sim_id}").json()
        if status["status"] != "running":
            return status
        time.sleep(0.05)
    raise AssertionError("simulation did not finish")


def skill_named(client, name):
    """The hand-written example by this name, added to the organization the first time a test asks for it."""
    found = next((s for s in client.get("/api/skills").json() if s["name"] == name), None)
    if found is None:
        skill, scene = example(name)
        service.save_skill(skill, service.save_scene(scene, name.replace("-", " ").capitalize()).id, evidence=service.HAND_WRITTEN)
        found = next(s for s in client.get("/api/skills").json() if s["name"] == name)
    return found


def test_each_scene_serves_its_own_geometry(client):
    scene = skill_named(client, "pen-to-tray")["scene_id"]
    geometry = client.get(f"/api/scenes/{scene}/geometry").json()
    assert "pen" in geometry["bodies"] and any(g["type"] == "mesh" for g in geometry["geoms"])
    meshes = client.get(f"/api/scenes/{scene}/meshes").content
    n = geometry["n_verts"]
    assert len(meshes) == n * 12 + -(-n * 3 // 4) * 4 + geometry["n_faces"] * 12  # positions, normals, faces
    normals = np.frombuffer(meshes, np.int8, n * 3, n * 12).reshape(-1, 3) / 127
    assert np.allclose(np.linalg.norm(normals, axis=1), 1, atol=0.02)  # drawn as given: the browser works none out
    assert len(client.get(f"/api/scenes/{scene}/pose").content) == geometry["n_bodies"] * 28


def test_scenes_share_one_mesh_file_a_browser_keeps(client):
    scenes = client.get("/api/scenes").json()
    names = {client.get(f"/api/scenes/{s['id']}/geometry").json()["mesh_file"] for s in scenes[:3]}
    assert len(names) == 1  # same arm and props everywhere, so one download serves every scene
    response = client.get(f"/api/meshes/{names.pop()}")
    assert response.content == client.get(f"/api/scenes/{scenes[0]['id']}/meshes").content
    assert "immutable" in response.headers["cache-control"]
    assert client.get("/api/meshes/nothing-by-this-name").status_code == 404


def test_a_run_is_saved_and_can_be_replayed_and_rerun(client):
    skill = skill_named(client, "stack-blocks")
    assert not skill["approved"]
    started = client.post("/api/simulations", json={"skill_id": skill["id"], "seed": 3, "use_claude_recovery": False}).json()
    done = wait_for(client, started["id"])
    assert done["status"] == "completed" and done["result"]["score"] == {"met": 4, "total": 4}

    response = client.get(f"/api/simulations/{started['id']}/frames")
    frames = np.frombuffer(response.content, np.float32).reshape(-1, done["n_bodies"], 7)
    assert len(frames) == done["n_frames"] == int(response.headers["x-frame-count"]) > 100
    assert not np.allclose(frames[0], frames[-1])  # things moved

    again = wait_for(client, client.post(f"/api/simulations/{started['id']}/rerun").json()["id"])
    assert again["n_frames"] == done["n_frames"] and again["result"] == done["result"]
    assert len(client.get(f"/api/simulations?skill_id={skill['id']}").json()) == 2


def test_shuffle_saves_a_new_scene_the_skill_still_works_on(client):
    skill = skill_named(client, "sort-blocks")
    scene = client.post(f"/api/scenes/{skill['scene_id']}/shuffle").json()
    assert scene["id"] != skill["scene_id"] and scene["id"] in [s["id"] for s in client.get("/api/scenes").json()]
    started = client.post("/api/simulations", json={"skill_id": skill["id"], "scene_id": scene["id"], "use_claude_recovery": False}).json()
    assert wait_for(client, started["id"])["result"]["score"] == {"met": 6, "total": 6}


def test_a_skill_cannot_run_on_a_scene_it_does_not_fit(client):
    pen, stack = skill_named(client, "pen-to-tray"), skill_named(client, "stack-blocks")
    response = client.post("/api/simulations", json={"skill_id": pen["id"], "scene_id": stack["scene_id"]})
    # Said for a person: what is wrong, without the step name and the fix that the model is given.
    assert response.status_code == 422 and response.json()["detail"] == 'This skill can\'t run on this scene: "pen" is not a movable thing in the scene. Teach it again to fix it.'
    assert service.cannot_run(['draw: nothing in the scene can write. Build the scene again with "marks": true on the pen or pencil']) \
        == "This skill can't run on this scene: nothing in the scene can write. Teach it again to fix it."


def test_editing_a_skill_makes_a_new_unapproved_version(client):
    skill = skill_named(client, "pen-to-tray")
    assert client.post(f"/api/skills/{skill['id']}/approve").json()["approved"]
    body = {k: skill[k] for k in ("name", "description", "program", "goals")} | {"intent": skill["intent"] + "\nMore."}
    edited = service.save_skill(SkillInput.model_validate(body), skill["scene_id"], version_of=skill["id"])
    assert edited.version == skill["version"] + 1 and not edited.approved and edited.root_id == skill["root_id"]
    # Another skill that happens to have the same name is a skill of its own, listed beside it.
    other = service.save_skill(SkillInput.model_validate(body), skill["scene_id"])
    assert other.version == 1 and other.root_id == other.id
    listed = [k for k in client.get("/api/skills").json() if k["name"] == "pen-to-tray"]
    assert {(k["id"], k["version"]) for k in listed} == {(edited.id, edited.version), (other.id, 1)}
    body["program"] = {"steps": [{"op": "pick", "object": "the_floor"}]}
    with pytest.raises(service.Invalid):
        service.save_skill(SkillInput.model_validate(body), skill["scene_id"])


def test_a_skill_downloads_as_an_agent_skills_folder_that_reads_back(client):
    skill = skill_named(client, "sort-blocks")  # its description has a colon, which plain YAML would misread
    response = client.get(f"/api/skills/{skill['id']}/download")
    assert response.headers["content-disposition"] == f'attachment; filename="sort-blocks-v{skill["version"]}.zip"'
    folder = zipfile.ZipFile(io.BytesIO(response.content))
    assert folder.namelist() == [f"sort-blocks/{p}" for p in (
        "SKILL.md", "checks.json", "evidence/evidence.json", "program.json", "references/FORMAT.md", "scene.json")]
    read = lambda path: folder.read(f"sort-blocks/{path}").decode()
    front = yaml.safe_load(read("SKILL.md").split("---\n")[1])
    assert front["name"] == "sort-blocks" and front["description"] == skill["description"]
    assert front["metadata"] == {"reenact-version": str(skill["version"])}
    assert "`references/FORMAT.md`" in read("SKILL.md")
    again = import_files(read("SKILL.md"), json.loads(read("program.json")), json.loads(read("checks.json")))
    assert again == example("sort-blocks")[0] and json.loads(read("scene.json"))["things"]

    # Once a person approves it, the folder says so.
    approved = client.post(f"/api/skills/{skill['id']}/approve").json()
    folder = zipfile.ZipFile(io.BytesIO(client.get(f"/api/skills/{skill['id']}/download").content))
    front = yaml.safe_load(read("SKILL.md").split("---\n")[1])
    assert front["metadata"] == {"reenact-version": str(skill["version"]), "reenact-approved": "true", "reenact-approved-at": approved["approved_at"]}


def test_a_skill_downloads_as_urscript_a_ur5e_could_follow(client):
    skill = skill_named(client, "stack-blocks")
    response = client.get(f"/api/skills/{skill['id']}/urscript")
    assert response.headers["content-disposition"] == f'attachment; filename="stack-blocks-v{skill["version"]}.script"'
    lines = [line.strip() for line in response.text.splitlines() if line.strip() and not line.startswith("#")]
    assert lines[0] == f"def reenact_stack_blocks_v{skill['version']}():" and lines[-2:] == ["stopj(2.0)", "end"]
    assert sum(line.startswith("def ") for line in lines) == lines.count("end") == 3  # the program and its two gripper calls
    # Below the gripper's two definitions, every line is one of the few calls the program is made of.
    number = r"-?\d+\.\d+"
    joints = rf"\[({number}(?:, {number}){{5}})\]"
    calls = (rf"movej\({joints}, a=1.0, v=0.5\)", rf"servoj\({joints}, 0, 0, ({number}), 0.1, 300\)(  # slowed for a real arm)?",
             rf"sleep\({number}\)", r"open_gripper\(\)", r"close_gripper\(\)  # fingers \d+ mm apart", r"stopj\(2.0\)", "end")
    body = lines[lines.index("end", 6) + 1:]
    assert all(any(re.fullmatch(call, line) for call in calls) for line in body), "a line no UR controller would know"
    # The gripper shuts once for each of the four blocks picked, and opens once to start and once to let each go. The
    # sim's fingers also narrow before a pick, to clear the neighbors: that is not a grasp and must not shut a real gripper.
    assert [line.split("(")[0] for line in body if "gripper" in line] == ["open_gripper"] + ["close_gripper", "open_gripper"] * 4
    # The path is one a real UR5e can follow: inside its joint ranges and under its joint speed limit (180 degrees a second).
    moves = [re.search(rf"{joints}, 0, 0, ({number})", line) for line in body if "servoj" in line]
    path, seconds = np.array([[float(a) for a in m.group(1).split(", ")] for m in moves]), np.array([float(m.group(2)) for m in moves])
    assert len(path) > 300 and np.abs(path).max() < 2 * np.pi
    assert (np.abs(np.diff(path, axis=0)).max(axis=1) / seconds[1:]).max() < np.pi

    # The path is planned for where things are: the same skill on a shuffled table gives another path, and says for where.
    shuffled = client.post(f"/api/scenes/{skill['scene_id']}/shuffle").json()
    moved = client.get(f"/api/skills/{skill['id']}/urscript?scene_id={shuffled['id']}").text
    places = lambda text: [line for line in text.splitlines() if re.match(r"#   \w+: x ", line)]
    assert len(places(moved)) == len(shuffled["spec"]["things"]) and places(moved) != places(response.text)
    assert [line for line in moved.splitlines() if "servoj" in line] != [line for line in response.text.splitlines() if "servoj" in line]

    # A skill that does not pass in simulation has no path worth writing out.
    idle, scene = example("stack-blocks")
    idle = idle.model_copy(update={"name": "stack-nothing", "program": idle.program.model_copy(update={"steps": idle.program.steps[:1]})})
    saved = service.save_skill(idle, service.save_scene(scene, "Stack nothing").id, evidence=service.HAND_WRITTEN)
    refused = client.get(f"/api/skills/{saved.id}/urscript")
    assert refused.status_code == 422 and "did not pass" in refused.json()["detail"]


def test_urscript_gives_a_step_the_sim_took_too_fast_the_time_a_real_arm_needs():
    from reenact.runtime.urscript import urscript

    at = lambda angle: np.array([angle, 0, 0, 0, 0, 0.0])
    text = urscript("swing", [(at(0), 0.03, False), (at(0.05), 0.03, False), (at(1.05), 0.03, False), (at(1.05), 0.0125, True)], 30)
    assert "servoj([0.05000, 0.00000, 0.00000, 0.00000, 0.00000, 0.00000], 0, 0, 0.0333, 0.1, 300)\n" in text
    assert "servoj([1.05000, 0.00000, 0.00000, 0.00000, 0.00000, 0.00000], 0, 0, 0.4000, 0.1, 300)  # slowed for a real arm\n" in text
    assert text.endswith("  close_gripper()  # fingers 25 mm apart\n  sleep(0.033)\n  stopj(2.0)\nend\n")


def test_stress_compares_checks_with_a_bare_policy(client):
    skill = skill_named(client, "stack-blocks")
    stats = client.post("/api/stress", json={"skill_id": skill["id"], "policy_noise": 1.0, "runs": 6}).json()
    assert stats["with_checks"]["total"] == 24
    assert stats["with_checks"]["met"] > stats["without_checks"]["met"]


def test_the_agent_builds_a_scene_writes_a_skill_and_tests_it(client, monkeypatch, tmp_path):
    """The whole teaching loop with Claude's replies scripted, so every tool runs for real."""
    from test_frames import make_video

    from reenact.agent import loop

    scene = {"name": "Two cubes", "things": [
        {"name": "cube", "size": [0.03, 0.03, 0.03], "pos": [0.1, 0.4], "color": "red"},
        {"name": "plate", "shape": "cylinder", "size": [0.12, 0.12, 0.006], "pos": [-0.15, 0.45], "fixed": True}]}
    skill = {"name": "cube-to-plate", "description": "Put the cube on the plate.", "intent": "## Goal\nCube on plate.",
             "program": {"steps": [{"op": "pick", "object": "cube"}, {"op": "place", "on": "plate"}]}, "goals": [{"object": "cube", "on": "plate"}]}
    script = [
        Reply(content=[Block(type="tool_use", id="1", name="build_scene", input=scene)]),
        Reply(content=[Block(type="tool_use", id="2", name="write_skill", input=skill | {"goals": [{"object": "ghost", "on": "plate"}]})]),
        Reply(content=[Block(type="tool_use", id="3", name="write_skill", input=skill)]),
        Reply(content=[Block(type="tool_use", id="4", name="build_scene", input=scene)]),
        Reply(content=[Block(type="tool_use", id="5", name="write_skill", input=skill)]),
        Reply(content=[Block(type="tool_use", id="6", name="run_simulation")]),
        Reply(content=[Block(type="tool_use", id="7", name="run_simulation", input={"video_time_s": 3.0})]),
        Reply(content=[Block(type="text", text="It works.")], stop_reason="end_turn"),
    ]
    seen = []

    def create(**request):
        seen.append(request["messages"][-1])
        return script[len(seen) - 1]

    checks = []

    def parse(**request):  # the separate check against the video: unreachable at first, then the scene is off,
        checks.append(request)  # then the video ends on credits, then the run made the change the video shows
        if len(checks) == 1:
            raise ConnectionError
        start, credits = request["system"] == loop.MATCH_SYSTEM, len(checks) == 3
        match = loop._Match(shows_table=not credits, matches=not start and not credits,
                            differences="plate is further left" if start else "Credits on a black screen" if credits else "None")
        return SimpleNamespace(parsed_output=match, model="scripted", usage=Block(type="usage"))

    monkeypatch.setattr(loop, "client", lambda: SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=create)),
                                                                messages=SimpleNamespace(parse=parse)))
    make_video(tmp_path / "demo.mp4")
    with open(tmp_path / "demo.mp4", "rb") as video:
        session = client.post("/api/sessions", data={"prompt": "Put the cube on the plate."}, files={"video": video}).json()
    assert session["scene_id"] is None
    assert client.post(f"/api/sessions/{session['id']}/note", json={"text": "The plate is further left."}).status_code == 200
    for _ in range(400):
        state = client.get(f"/api/sessions/{session['id']}").json()
        if state["status"] != "working":
            break
        time.sleep(0.05)
    assert state["status"] == "ready", state["log"]
    taught = client.get(f"/api/skills/{state['skill_id']}").json()
    evidence = taught["evidence"]
    assert not taught["retest"]
    monkeypatch.setitem(REFERENCE, "version", REFERENCE["version"] + 1)  # the driver changes: what it tested may no longer run
    assert client.get(f"/api/skills/{state['skill_id']}").json()["retest"]
    service.recheck_skills()  # only approved skills are run again by themselves
    assert client.get(f"/api/skills/{state['skill_id']}").json()["retest"]
    assert client.post(f"/api/skills/{state['skill_id']}/approve").status_code == 200
    service.recheck_skills()  # as on the next start: a run that meets every goal on the new driver settles it
    assert not client.get(f"/api/skills/{state['skill_id']}").json()["retest"]
    monkeypatch.setitem(REFERENCE, "version", REFERENCE["version"] + 1)  # and again, to one that no longer runs this skill
    monkeypatch.setattr(Driver, "pick", lambda *_, **__: (_ for _ in ()).throw(DriverError("no_room", "The fingers cannot get around cube")))
    for _ in range(2):  # the second time it is not run again
        service.recheck_skills()
    broken = client.get(f"/api/skills/{state['skill_id']}").json()
    assert broken["retest"] and broken["evidence"]["recheck"]["reason"] == "The fingers cannot get around cube"
    assert len(client.get(f"/api/simulations?skill_id={state['skill_id']}").json()) == 4  # two while teaching, two rechecks
    monkeypatch.undo()
    assert state["scene_id"] and evidence["verdict"] == "It works."
    assert evidence["video_checks"] == {"start": {"matches": False, "differences": "plate is further left"}, "end": {"matches": True, "differences": "None"}}
    assert "before the task:\nplate is further left" in seen[4]["content"][0]["content"][-1]["text"]  # Claude is told, so it can fix the scene
    # The video ended on credits, so nothing was judged there: Claude is asked for a moment that shows the table.
    told = seen[6]["content"][0]["content"][-1]["text"]
    assert "Credits on a black screen\nNo check was made" in told and "video_time_s" in told
    # After the run, the change is judged: the simulation before and after it beside the video before and after the task.
    change = checks[-1]
    things = json.loads(change["messages"][0]["content"][0]["text"])
    cube = {when: next(t["position"] for t in things[f"things {when} the run"] if t["name"] == "cube") for when in ("before", "after")}
    assert cube["before"][:2] == [0.1, 0.4] and abs(cube["after"][0] + 0.15) < 0.03
    assert [b["text"] for b in change["messages"][0]["content"] if b["type"] == "text"][1:] == [
        "The simulation before the run, from the front and from above:", "The video before the task:",
        "The simulation after the run, from the front and from above:", "The video after the task:"]
    assert sum(b["type"] == "image" for b in change["messages"][0]["content"]) == 6
    assert any("Note from the teacher: The plate is further left." in str(message) for message in seen)
    assert seen[2]["content"][0]["is_error"] and "ghost" in str(seen[2])  # the bad skill came back as an error to fix
    tools = [e for e in state["log"] if e["kind"] == "tool"]
    first_build, second_build = [e for e in tools if e["tool"] == "build_scene"]
    # What the progress page draws from: the check beside each scene and run, the run to replay, and how long it all took.
    assert "check" not in first_build and second_build["detail"] == "2 things"
    assert second_build["check"].items() >= {"moment": "start", "matches": False, "differences": "plate is further left"}.items()
    credits_run, run = tools[-2:]
    assert credits_run["check"].items() >= {"moment": "end", "unclear": True, "differences": "Credits on a black screen"}.items()  # not a fail
    assert 2.9 <= run["check"]["t"] <= 3.2  # the moment Claude chose, not the last frame
    assert run["detail"] == "1 of 1 goals met" and run["passed"] and run["check"]["matches"]
    assert client.get(f"/api/simulations/{run['simulation_id']}").json()["kind"] == "verification"
    assert client.get(f"/api/sessions/{session['id']}/images/{run['check']['frame']}").status_code == 200
    assert state["elapsed"] == round(state["log"][-1]["t"])


def test_a_video_that_shows_no_task_ends_with_claudes_explanation(client, monkeypatch, tmp_path):
    from test_frames import make_video

    from reenact.agent import loop

    script = [Reply(content=[Block(type="tool_use", id="1", name="sample_frames")]),
              Reply(content=[Block(type="text", text="This video shows a gorilla, not a task.")], stop_reason="end_turn")]
    calls = iter(script)
    monkeypatch.setattr(loop, "client", lambda: SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=lambda **_: next(calls)))))
    make_video(tmp_path / "gorilla.mp4")
    with open(tmp_path / "gorilla.mp4", "rb") as video:
        session = client.post("/api/sessions", data={"prompt": "Do what the video shows."}, files={"video": video}).json()
    for _ in range(200):
        state = client.get(f"/api/sessions/{session['id']}").json()
        if state["status"] != "working":
            break
        time.sleep(0.05)
    assert state["status"] == "declined" and state["scene_id"] is None and state["skill_id"] is None
    assert [e["text"] for e in state["log"][-2:]] == ["This video shows a gorilla, not a task.", "Stopped without writing a skill"]
    assert next(calls, None) is None  # no further calls to Claude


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


def test_every_call_needs_a_member_and_organizations_share_nothing(client, monkeypatch):
    private = Ed25519PrivateKey.generate()
    monkeypatch.delenv("AUTH_DISABLED")
    monkeypatch.setattr(jwt.PyJWKClient, "get_signing_key_from_jwt", lambda *_: SimpleNamespace(key=private.public_key()))

    def token(key=private, **claims):
        return {"authorization": "Bearer " + jwt.encode({"sub": "user-1", "exp": time.time() + 60, **claims}, key, algorithm="EdDSA")}

    one, two = token(org="org-1"), token(org="org-2")

    # Who gets in at all.
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/skills").status_code == 401
    assert client.get("/api/skills", headers=token(Ed25519PrivateKey.generate(), org="org-1")).status_code == 401
    assert client.get("/api/skills", headers=token(org="org-1", exp=time.time() - 60)).status_code == 401
    assert client.get("/api/skills", headers=token()).status_code == 403

    # Each organization gets its own copy of the examples (one per recorded session), and cannot see the other's.
    mine, theirs = client.get("/api/skills", headers=one).json(), client.get("/api/skills", headers=two).json()
    assert len(mine) == len(theirs) == len(list(RECORDINGS_DIR.glob("*/session.json"))) and not {s["id"] for s in mine} & {s["id"] for s in theirs}
    skill = mine[0]
    run = client.post("/api/simulations", json={"skill_id": skill["id"], "use_claude_recovery": False}, headers=one).json()
    session = client.post("/api/sessions", data={"prompt": "Stack the blocks."}, headers=one).json()
    reads = [f"/api/skills/{skill['id']}", f"/api/scenes/{skill['scene_id']}/geometry", f"/api/scenes/{skill['scene_id']}/pose",
             f"/api/simulations/{run['id']}", f"/api/simulations/{run['id']}/frames", f"/api/simulations?skill_id={skill['id']}",
             f"/api/sessions/{session['id']}", f"/api/sessions/{session['id']}/video", f"/api/sessions/{session['id']}/images/frame_0.jpg"]
    writes = [(f"/api/skills/{skill['id']}/approve", None), (f"/api/scenes/{skill['scene_id']}/shuffle", None),
              ("/api/simulations", {"skill_id": skill["id"]}), ("/api/stress", {"skill_id": skill["id"]}),
              (f"/api/simulations/{run['id']}/stop", None), (f"/api/simulations/{run['id']}/rerun", None),
              *((f"/api/sessions/{session['id']}/{action}", {"text": "hi"}) for action in ("stop", "note", "answer"))]
    for path in reads:
        assert client.get(path, headers=two).status_code == 404, path
    for path, body in writes:
        assert client.post(path, json=body, headers=two).status_code == 404, path
    assert client.post("/api/sessions", data={"prompt": "Change it.", "skill_id": skill["id"]}, headers=two).status_code == 404
    assert run["id"] not in {r["id"] for r in client.get("/api/simulations", headers=two).json()}
    assert skill["scene_id"] not in {s["id"] for s in client.get("/api/scenes", headers=two).json()}

    # The owner still can.
    for path in reads[:7]:
        assert client.get(path, headers=one).status_code == 200, path

    # An approval remembers who gave it and when.
    approved = client.post(f"/api/skills/{skill['id']}/approve", headers=one).json()
    assert approved["approved"] and approved["approved_by"] == "user-1" and approved["approved_at"]
    again = client.post(f"/api/skills/{skill['id']}/approve", headers=token(org="org-1", sub="user-2")).json()
    assert (again["approved_by"], again["approved_at"]) == ("user-1", approved["approved_at"])  # the first approval stands
    client.post(f"/api/sessions/{session['id']}/stop", headers=one)
    client.post(f"/api/simulations/{run['id']}/stop", headers=one)


def test_stress_refuses_a_scene_the_skill_does_not_fit(client):
    pen, stack = skill_named(client, "pen-to-tray"), skill_named(client, "stack-blocks")
    assert client.post("/api/stress", json={"skill_id": pen["id"], "scene_id": stack["scene_id"]}).status_code == 422


def test_missing_things_are_404_not_crashes(client):
    assert client.post("/api/stress", json={"skill_id": 9999}).status_code == 404
    assert client.post("/api/simulations", json={"skill_id": 9999}).status_code == 404
    assert client.post("/api/simulations", json={"skill_id": 1, "scene_id": 9999}).status_code == 404
    assert client.get("/api/simulations/9999/frames").status_code == 404


def test_runs_left_open_by_a_restart_are_closed(client):
    from reenact import db, service

    with db.SessionLocal() as s:
        row = db.Simulation(skill_id=1, scene_id=1, initial_state={}, options={})
        s.add(row)
        s.commit()
        sim_id = row.id
    service.close_open_runs()
    assert client.get(f"/api/simulations/{sim_id}").json()["status"] == "failed"


def test_dragging_a_thing_saves_a_scene_with_it_moved(client):
    skill = skill_named(client, "sort-blocks")
    geometry = client.get(f"/api/scenes/{skill['scene_id']}/geometry").json()
    name = geometry["things"][0]
    assert name in geometry["bodies"]  # the viewer finds a thing's body by its name

    moved = client.post(f"/api/scenes/{skill['scene_id']}/move", json={"thing": name, "pos": [0.3, 0.42]}).json()
    assert moved["id"] != skill["scene_id"] and next(t for t in moved["spec"]["things"] if t["name"] == name)["pos"] == [0.3, 0.42]
    started = client.post("/api/simulations", json={"skill_id": skill["id"], "scene_id": moved["id"], "use_claude_recovery": False}).json()
    assert wait_for(client, started["id"])["result"]["score"] == {"met": 6, "total": 6}

    for pos, words in (([0.9, 0.5], "off the table"),):
        response = client.post(f"/api/scenes/{moved['id']}/move", json={"thing": name, "pos": pos})
        assert response.status_code == 422 and words in response.json()["detail"]
    bin_ = next(t for t in moved["spec"]["things"] if t["fixed"])
    response = client.post(f"/api/scenes/{moved['id']}/move", json={"thing": bin_["name"], "pos": [0.3, 0.42]})
    assert response.status_code == 422 and "stays on the table" in response.json()["detail"]


def test_a_thing_dropped_on_another_rests_on_it_and_moves_with_it(client):
    scene_id = skill_named(client, "sort-blocks")["scene_id"]
    under, *_ = things = next(s for s in client.get("/api/scenes").json() if s["id"] == scene_id)["spec"]["things"]
    bottom, top, other = (t["name"] for t in things[:3])

    stacked = client.post(f"/api/scenes/{scene_id}/move", json={"thing": top, "pos": under["pos"]}).json()
    assert next(t for t in stacked["spec"]["things"] if t["name"] == top)["on"] == bottom
    world = World(SceneSpec(**stacked["spec"]))
    world.advance(world.data.qpos[:6].copy(), 1.0)  # let it settle: it stays on top
    assert world.position(top)[2] > world.position(bottom)[2] + 0.025 and np.allclose(world.position(top)[:2], under["pos"], atol=0.005)

    # Moving the bottom block carries the top one; dropping a third on the stack lands on the top.
    carried = client.post(f"/api/scenes/{stacked['id']}/move", json={"thing": bottom, "pos": [0.2, 0.4]}).json()
    assert next(t for t in carried["spec"]["things"] if t["name"] == top)["pos"] == [0.2, 0.4]
    third = client.post(f"/api/scenes/{carried['id']}/move", json={"thing": other, "pos": [0.205, 0.4]}).json()
    assert next(t for t in third["spec"]["things"] if t["name"] == other)["on"] == top

    # Into a bin, and off it again onto the table.
    bin_ = next(t for t in third["spec"]["things"] if t["shape"] == "bin")
    binned = client.post(f"/api/scenes/{third['id']}/move", json={"thing": other, "pos": bin_["pos"]}).json()
    world = World(SceneSpec(**binned["spec"]))
    world.advance(world.data.qpos[:6].copy(), 1.0)
    assert world.is_on(other, bin_["name"])
    back = client.post(f"/api/scenes/{binned['id']}/move", json={"thing": other, "pos": [0.0, 0.62]}).json()
    assert next(t for t in back["spec"]["things"] if t["name"] == other)["on"] is None

    near = client.post(f"/api/scenes/{back['id']}/move", json={"thing": other, "pos": [0.225, 0.4]})  # beside the stack, too close
    assert near.status_code == 422 and "overlap" in near.json()["detail"]


def test_hand_written_examples_from_an_earlier_visit_are_taken_out_unless_changed(client):
    kept = skill_named(client, "stack-blocks")
    service.save_skill(example("stack-blocks")[0], kept["scene_id"], session_id=None, version_of=kept["id"], evidence={"taught_by": "Edited."})
    gone = skill_named(client, "sort-blocks")  # what an organization got on its first visit before only recorded skills shipped
    shuffled = client.post(f"/api/scenes/{gone['scene_id']}/shuffle").json()  # with a run on its own scene and one on another: both go first
    with db.SessionLocal() as s:
        s.add_all(db.Simulation(skill_id=gone["id"], scene_id=scene, initial_state={}, options={}, status="completed") for scene in (gone["scene_id"], shuffled["id"]))
        s.commit()
    service._seeded.clear()
    names = {s["name"] for s in client.get("/api/skills").json()}
    assert "stack-blocks" in names and "sort-blocks" not in names
    assert not {gone["scene_id"], shuffled["id"]} & {s["id"] for s in client.get("/api/scenes").json()}  # its scenes went with it
