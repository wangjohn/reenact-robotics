"""Teaching sessions: what the teacher can do while Claude works, and how a session ends when something goes wrong.
Claude's replies are scripted, so every tool and route runs for real."""

import json
import time
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import anthropic
import httpx
import numpy as np
import pytest
from conftest import Block, Reply, Tokens
from test_frames import make_video

from reenact import db, spend
from reenact.agent import loop
from reenact.runtime.executor import RecoverRequest
from reenact.runtime.reference import example
from reenact.runtime.skill import RECOVERIES

SCENE = {"things": [{"name": "cube", "size": [0.03, 0.03, 0.03], "pos": [0.1, 0.4]},
                    {"name": "plate", "shape": "cylinder", "size": [0.12, 0.12, 0.006], "pos": [-0.15, 0.45], "fixed": True}]}
SKILL = {"name": "cube-on-plate", "description": "Put the cube on the plate.", "intent": "## Goal\nCube on plate.",
         "program": {"steps": [{"op": "pick", "object": "cube"}, {"op": "place", "on": "plate"}]}, "goals": [{"object": "cube", "on": "plate"}]}


def use(*names, **inputs):
    return Reply(content=[Block(type="tool_use", id=f"{name}-{i}", name=name, input=inputs.get(name, {})) for i, name in enumerate(names)])


def say(text):
    return Reply(content=[Block(type="text", text=text)], stop_reason="end_turn")


def wait_until(client, session_id, done=lambda state: state["status"] != "working"):
    for _ in range(400):
        state = client.get(f"/api/sessions/{session_id}").json()
        if done(state):
            return state
        time.sleep(0.02)
    raise AssertionError(f"still {state['status']}: {state['log']}")


def scene_id(client, name="Stack blocks"):
    return next(s["id"] for s in client.get("/api/scenes").json() if s["name"] == name)


def test_claude_asks_a_question_and_carries_on_with_the_answer(client, claude):
    seen = claude(use("ask_teacher", ask_teacher={"question": "Which block goes first?", "suggested_answers": ["Red", "Blue"]}), say("Not enough to go on."))
    session = client.post("/api/sessions", data={"prompt": "Stack them."}).json()
    assert client.post(f"/api/sessions/{session['id']}/answer", json={"text": ""}).status_code == 422
    asked = wait_until(client, session["id"], lambda state: state["question"])
    assert {"question": "Which block goes first?", "suggestions": ["Red", "Blue"]}.items() <= asked["question"].items()
    assert client.post(f"/api/sessions/{session['id']}/answer", json={"text": "Red"}).json() == {"ok": True}
    state = wait_until(client, session["id"])
    assert state["status"] == "declined" and state["question"] is None
    assert "The teacher answered: Red" in str(seen[1])
    assert {"kind": "question", "text": "Which block goes first?", "detail": "Red"}.items() <= state["log"][1].items()
    # Once it is over there is nothing to answer, add to or stop.
    assert client.post(f"/api/sessions/{session['id']}/answer", json={"text": "Blue"}).status_code == 409
    assert client.post(f"/api/sessions/{session['id']}/note", json={"text": "Wait"}).status_code == 409
    assert client.post(f"/api/sessions/{session['id']}/stop").json() == {"stopping": False}
    assert client.get(f"/api/sessions/{session['id']}?after={state['n_log']}").json()["log"] == []


def test_claude_carries_on_with_a_guess_when_nobody_answers_and_hears_a_late_answer(client, claude, monkeypatch):
    monkeypatch.setattr(loop, "ANSWER_WAIT", 0.05)
    question = {"question": "Which block goes first?", "suggested_answers": ["Red", "Blue"]}

    def answer_late(request):  # the teacher comes back while Claude is working on its guess
        assert client.post(f"/api/sessions/{session['id']}/answer", json={"text": "Blue"}).json() == {"ok": True}
        return use("look_at_scene")

    seen = claude(use("ask_teacher", ask_teacher=question), answer_late, say("Blue first, then."))
    session = client.post("/api/sessions", data={"prompt": "Stack them.", "scene_id": scene_id(client)}).json()
    state = wait_until(client, session["id"])
    assert "Carry on with your best guess" in str(seen[1])
    assert 'Note from the teacher: My answer to "Which block goes first?": Blue' in str(seen[2])
    assert state["question"] is None
    assert "carrying on with a best guess" in state["log"][0]["detail"]
    assert any(e["text"] == 'You: My answer to "Which block goes first?": Blue' for e in state["log"])


def test_another_server_carries_a_session_on_after_its_server_dies(client, claude):
    """The first server dies while the session waits on a question. The next one redoes that step from the
    last checkpoint: the same question is still open, the teacher answers it, and the session finishes."""
    question = {"question": "Which block goes first?", "suggested_answers": ["Red", "Blue"]}
    asks = [use("ask_teacher", ask_teacher=question)] * 3
    seen = claude(use("look_at_scene"), *asks, say("Not enough to go on."))
    session = client.post("/api/sessions", data={"prompt": "Stack them.", "scene_id": scene_id(client)}).json()
    asked = wait_until(client, session["id"], lambda state: state["question"])["question"]

    with db.locked(session["id"]) as row:  # the server goes quiet, and its thread with it
        row.worker, row.heartbeat_at = "a-server-that-died", datetime.now(UTC) - timedelta(seconds=loop.STALE + 1)
    while session["id"] in loop.running:
        time.sleep(0.01)
    loop.tend()

    assert wait_until(client, session["id"], lambda state: len(seen) == 3)["question"] == asked  # same question, same clock
    assert seen[2] == seen[1]  # the new server sent Claude the conversation as it stood at the checkpoint

    loop.release()  # a clean shutdown hands the session over at once, without waiting for the lease to run out
    while session["id"] in loop.running:
        time.sleep(0.01)
    loop.tend()
    assert wait_until(client, session["id"], lambda state: len(seen) == 4)["question"] == asked

    assert client.post(f"/api/sessions/{session['id']}/answer", json={"text": "Red"}).json() == {"ok": True}
    state = wait_until(client, session["id"])
    assert state["status"] == "declined" and "The teacher answered: Red" in str(seen[4])
    assert [e["text"] for e in state["log"] if e["kind"] in ("tool", "question")] == ["Looking at the scene", "Asking you a question", "Which block goes first?"]


def test_stop_ends_a_session_that_is_waiting_on_a_question(client, claude):
    claude(use("ask_teacher", ask_teacher={"question": "Ready?"}))
    session = client.post("/api/sessions", data={"prompt": "Stack them."}).json()
    wait_until(client, session["id"], lambda state: state["question"])
    assert client.post(f"/api/sessions/{session['id']}/stop").json() == {"stopping": True}
    state = wait_until(client, session["id"])
    assert state["status"] == "stopped" and state["log"][-1]["text"] == "Stopped"
    assert session["id"] not in loop.running


def test_a_tool_that_cannot_run_tells_claude_why(client, claude):
    """Nothing here crashes the session: each problem goes back to Claude as an error it can act on."""
    seen = claude(
        use("sample_frames", "look_at_frame", "read_document", "look_at_scene", "write_skill", "run_simulation", "fly",
            look_at_frame={"time_s": 1}, write_skill=SKILL),
        say("I need a video."),
    )
    session = client.post("/api/sessions", data={"prompt": "Do it."}).json()
    state = wait_until(client, session["id"])
    results = seen[1]["content"]
    assert all(r["is_error"] for r in results) and len(results) == 7
    assert [r["content"][0]["text"].split(".")[0] for r in results] == [
        "No video was provided", "No video was provided", "No written protocol was uploaded", "There is no scene yet",
        "There is no scene yet", "There is no skill yet", 'Unknown tool "fly"']
    assert [e["status"] for e in state["log"] if e["kind"] == "tool"] == ["failed"] * 7


def test_claude_reads_the_video_the_protocol_and_a_chosen_scene(client, claude, tmp_path):
    seen = claude(use("read_document", "look_at_scene", "look_at_frame", look_at_frame={"time_s": 3}),
                  use("look_at_frame", look_at_frame={"time_s": 1, "end_s": 3, "count": 3}),
                  Reply(content=[Block(type="thinking", thinking="Gray, then white."), Block(type="text", text="Nothing to do.")], stop_reason="end_turn"))
    make_video(tmp_path / "demo.MP4")
    with open(tmp_path / "demo.MP4", "rb") as video:
        session = client.post("/api/sessions", data={"prompt": "Stack them.", "scene_id": scene_id(client)},
                              files={"video": video, "protocol": ("protocol.txt", b"Stack A on B.")}).json()
    assert session["has_video"] and session["has_protocol"] and session["video_name"] == "demo.MP4"
    state = wait_until(client, session["id"])
    assert "Call look_at_scene" in seen[0]["content"] and "written protocol" in seen[0]["content"]
    protocol, scene, frame = (r["content"] for r in seen[1]["content"])
    assert protocol[0]["text"] == "Stack A on B." and "block_a" in scene[0]["text"] and frame[1]["type"] == "image"
    closer = seen[2]["content"][0]["content"]  # a time range comes back as one labeled grid
    assert closer[0]["text"].startswith("3 moments from 1.0 s to 3.0 s, each with its time") and closer[1]["type"] == "image"
    assert [e["kind"] for e in state["log"]] == ["tool", "tool", "tool", "tool", "thinking", "note", "done"]

    # The picture Claude looked at and the video are served; nothing else in the folder is.
    image = state["log"][2]["image"]
    assert client.get(f"/api/sessions/{session['id']}/images/{image}").headers["content-type"] == "image/jpeg"
    assert client.get(f"/api/sessions/{session['id']}/video").status_code == 200
    for name in ("usage.jsonl", "video.mp4", "missing.jpg", "..%2F..%2Freenact.db"):
        assert client.get(f"/api/sessions/{session['id']}/images/{name}").status_code == 404, name
    transcript = str(loop.db.SessionLocal().get(loop.db.Session, session["id"]).transcript)
    assert "'file': 'sent-" in transcript and "base64" not in transcript  # each picture is kept as a file


def test_a_session_with_no_video_has_none_to_serve(client, claude):
    claude(say("Nothing to do."))
    session = client.post("/api/sessions", data={"prompt": "Do it."}).json()
    wait_until(client, session["id"])
    assert client.get(f"/api/sessions/{session['id']}/video").status_code == 404
    assert client.post("/api/sessions", data={"scene_id": 9999}).status_code == 404


def test_a_correction_reopens_the_skill_with_its_video_and_the_teachers_words(client, claude, tmp_path):
    claude(use("build_scene", build_scene=SCENE), use("write_skill", write_skill=SKILL), say("Written."))
    make_video(tmp_path / "demo.mp4")
    with open(tmp_path / "demo.mp4", "rb") as video:
        first = client.post("/api/sessions", data={"prompt": "Cube on the plate."}, files={"video": video}).json()
    first = wait_until(client, first["id"])
    assert first["status"] == "ready"

    seen = claude(say("Changed nothing."))
    second = client.post("/api/sessions", data={"skill_id": first["skill_id"], "correction": "Place it more gently."}).json()
    assert second["has_video"] and second["prompt"] == "Cube on the plate." and second["scene_id"] == first["scene_id"]
    assert second["correction"] == "Place it more gently."
    assert wait_until(client, second["id"])["status"] == "ready"
    kickoff = seen[0]["content"]
    assert "A skill already exists" in kickoff and '"object": "cube"' in kickoff and "wants this changed:\nPlace it more gently." in kickoff


def test_a_note_sent_as_claude_finishes_is_still_read(client, claude):
    def finishing(request):
        session_id = max(loop.running)
        client.post(f"/api/sessions/{session_id}/note", json={"text": "One more thing."})
        return say("Done.")

    seen = claude(finishing, say("Understood."))
    session = client.post("/api/sessions", data={"prompt": "Do it."}).json()
    state = wait_until(client, session["id"])
    assert seen[1]["content"][0]["text"] == "Note from the teacher: One more thing."
    assert [e["text"] for e in state["log"]][:3] == ["Done.", "You: One more thing.", "Understood."]


def api_error(kind, status):
    response = httpx.Response(status, request=httpx.Request("POST", "https://api.anthropic.com/v1/messages"))
    return kind("overloaded", response=response, body=None)


@pytest.mark.parametrize(("reply", "shown"), [
    (api_error(anthropic.AuthenticationError, 401), "The server has no valid Anthropic credentials."),
    (api_error(anthropic.RateLimitError, 429), "Rate limited by the Claude API. Wait a moment and try again."),
    (api_error(anthropic.InternalServerError, 529), "Claude API error: overloaded"),
    (anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.anthropic.com")), "Could not reach the Claude API."),
    (Reply(content=[], stop_reason="refusal"), "Claude declined this request."),
    (Reply(content=[], stop_reason="max_tokens"), "Claude's reply was cut off. Try again."),
    (KeyError("content"), "'content'"),
])
def test_a_failed_call_to_claude_ends_the_session_with_a_reason(client, claude, reply, shown):
    claude(reply)
    session = client.post("/api/sessions", data={"prompt": "Do it."}).json()
    state = wait_until(client, session["id"])
    assert state["status"] == "error" and state["log"][-1].items() >= {"id": state["n_log"], "kind": "error", "text": shown}.items()
    assert session["id"] not in loop.running


def test_a_session_that_never_finishes_is_cut_off(client, claude, monkeypatch):
    monkeypatch.setattr(loop, "MAX_TURNS", 3)
    claude(*[use("look_at_scene")] * 3)
    session = client.post("/api/sessions", data={"prompt": "Do it.", "scene_id": scene_id(client)}).json()
    state = wait_until(client, session["id"])
    assert state["status"] == "error" and state["log"][-1]["text"] == "Stopped after 3 turns without finishing."


def recover_request(item="block_a"):
    skill, _ = example("stack-blocks")
    return RecoverRequest(skill=skill, step={"op": "place", "on": "mat"}, reason="block_a did not end up on mat", item=item, allowed=RECOVERIES, state={})


def test_claude_chooses_a_recovery_from_the_fixed_list(monkeypatch):
    asked = []

    def parse(**request):
        asked.append(request)
        return SimpleNamespace(stop_reason="end_turn", parsed_output=loop._Decision(recovery="retry", reason="It only slipped."),
                               model="scripted", usage=Tokens())

    monkeypatch.setattr(loop, "client", lambda: SimpleNamespace(messages=SimpleNamespace(parse=parse)))
    assert loop.claude_recover(recover_request()) == {"recovery": "retry", "reason": "It only slipped.", "source": "claude"}
    prompt = asked[0]["messages"][0]["content"]
    assert "block_a did not end up on mat" in prompt and all(f"- {r}:" in prompt for r in RECOVERIES)


@pytest.mark.parametrize("reply", [ConnectionError(), SimpleNamespace(stop_reason="refusal", parsed_output=None)])
def test_a_run_falls_back_to_the_fixed_policy_when_claude_cannot_choose(monkeypatch, reply):
    def parse(**_):
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(loop, "client", lambda: SimpleNamespace(messages=SimpleNamespace(parse=parse)))
    decision = loop.claude_recover(recover_request())
    assert decision["recovery"] == "return_and_skip" and decision["source"] == "policy" and "used the fixed policy" in decision["reason"]
    assert loop.claude_recover(recover_request(item=None))["recovery"] == "stop"


def test_teaching_pauses_when_the_months_money_is_spent(client, claude, monkeypatch, capsys):
    before = client.get("/api/spend").json()["spent"]
    costly = Reply(content=[Block(type="tool_use", id="1", name="look_at_scene")], usage=Tokens(input_tokens=1000, output_tokens=1000))  # 3 cents

    # A session that has started may finish a little over the limit. After it, nothing new starts.
    monkeypatch.setenv("ORG_BUDGET_USD", str(before + 0.02))
    claude(costly, say("That is all I can do."))
    session = client.post("/api/sessions", data={"prompt": "Stack them.", "scene_id": scene_id(client)}).json()
    assert wait_until(client, session["id"])["status"] == "declined"  # Claude's own ending, not a cut-off
    state = client.get("/api/spend").json()
    assert state["spent"] == pytest.approx(before + 0.03) and "Your organization has used its" in state["paused"]
    with db.SessionLocal() as s:  # each call is marked with its session, so a session's cost can be read
        assert s.query(db.Usage).filter_by(session_id=session["id"]).count() == 2
    refused = client.post("/api/sessions", data={"prompt": "Again."})
    assert refused.status_code == 402 and refused.json()["detail"] == state["paused"]
    assert "This month's limit is reached" in loop.claude_recover(recover_request())["reason"]  # a run carries on without Claude

    # A session that goes far over is stopped, and says why.
    monkeypatch.setenv("ORG_BUDGET_USD", str(before + 0.04))
    monkeypatch.setattr(spend, "GRACE", 0.01)
    claude(costly, say("Never reached."))
    session = client.post("/api/sessions", data={"prompt": "Stack them.", "scene_id": scene_id(client)}).json()
    state = wait_until(client, session["id"])
    assert state["status"] == "stopped" and "Your organization has used its" in state["log"][-1]["text"]

    # The limit for everyone pauses an organization that has money left. Last month's spending does not count.
    monkeypatch.setenv("ORG_BUDGET_USD", "1000")
    monkeypatch.setenv("SITE_BUDGET_USD", "0.01")
    assert "Reenact has reached its limit" in client.post("/api/sessions", data={"prompt": "Again."}).json()["detail"]
    assert "Reenact has reached its limit" in client.get("/api/spend").json()["paused"]
    monkeypatch.setenv("SITE_BUDGET_USD", "not a number")  # a mistyped setting falls back to the usual limit
    with db.SessionLocal() as s:
        s.add(db.Usage(model="scripted", tokens={}, dollars=5000, created_at=datetime.now(UTC) - timedelta(days=32)))
        s.commit()
    assert client.get("/api/spend").json() == {"spent": pytest.approx(before + 0.06), "limit": 1000, "paused": None}

    # One organization can be given a different limit from the command line.
    spend.main(["acme", "20"])
    assert "acme    $0.00 of $20.00 this month" in capsys.readouterr().out
    token = db.current_org.set("acme")
    assert spend.summary() == {"spent": 0, "limit": 20, "paused": None}
    db.current_org.reset(token)
    with pytest.raises(SystemExit):
        spend.main(["acme"])


def test_a_reply_another_model_finished_is_priced_per_attempt():
    declined = SimpleNamespace(model="claude-opus-5-5", input_tokens=1_000_000, output_tokens=0)
    served = SimpleNamespace(model="claude-opus-4-8", input_tokens=0, output_tokens=1_000_000)
    assert spend.cost(SimpleNamespace(model="claude-opus-4-8", usage=SimpleNamespace(iterations=[declined, served]))) == 4 + 25


def test_claude_measures_where_things_are_from_pixels(client, claude, tmp_path):
    """A camera 45 cm back and 45 cm up looks down at a sheet of letter paper. Pointing at the right pixels
    gives positions on the table to the millimeter, whatever the perspective."""

    def pixel(x, y):  # where a point on the table, in meters from the paper's center, shows in a 1024 x 576 frame
        eye, ahead = np.array([0, -0.45, 0.45]), np.array([0, 1, -1]) / np.sqrt(2)
        right, down = np.array([1, 0, 0]), np.cross(ahead, [1, 0, 0])
        v = np.array([x, y, 0]) - eye
        return [512 + 900 * (v @ right) / (v @ ahead), 288 + 900 * (v @ down) / (v @ ahead)]

    w, d = 0.2794 / 2, 0.2159 / 2
    corners = [pixel(-w, -d), pixel(w, -d), pixel(w, d), pixel(-w, d)]
    points = {"cube": [pixel(0.2, 0.15)], "pen": [pixel(-0.25, -0.05), pixel(-0.1, 0.03)]}
    seen = claude(use("measure_table", measure_table={"corners": corners, "points": points}),
                  use("measure_table", measure_table={"corners": corners[::-1], "points": points}), say("Done."))
    make_video(tmp_path / "demo.mp4", width=1024, height=576)
    with open(tmp_path / "demo.mp4", "rb") as video:
        session = client.post("/api/sessions", data={"prompt": "Move the cube."}, files={"video": video}).json()
    state = wait_until(client, session["id"])
    measured = json.loads(seen[1]["content"][0]["content"][2]["text"])
    assert measured == {"cube": {"pos": [0.2, 0.62]}, "pen": {"pos": [-0.175, 0.46], "length": 0.17}}
    flipped = seen[2]["content"][0]
    assert flipped["is_error"] and "near left, near right" in flipped["content"][0]["text"]
    assert [e["status"] for e in state["log"] if e["kind"] == "tool"] == ["ok", "failed"]


def two_moves(client, claude, monkeypatch, tmp_path, done):
    """A real session whose skill makes two moves, from a video with a still moment between them. done is what the
    keyframe matcher says of that moment. Returns the session's state, what Claude was sent, and what was judged."""
    scene = {"things": [{"name": "cube", "size": [0.03, 0.03, 0.03], "pos": [0.1, 0.4]}, {"name": "dice", "size": [0.03, 0.03, 0.03], "pos": [0.2, 0.4]},
                        {"name": "plate", "shape": "cylinder", "size": [0.12, 0.12, 0.006], "pos": [-0.15, 0.45], "fixed": True},
                        {"name": "tray", "shape": "box", "size": [0.12, 0.12, 0.006], "pos": [0.0, 0.6], "fixed": True}]}
    skill = {**SKILL, "program": {"steps": [{"op": "pick", "object": "cube"}, {"op": "place", "on": "plate"},
                                            {"op": "pick", "object": "dice"}, {"op": "place", "on": "tray"}]},
             "goals": [{"object": "cube", "on": "plate"}, {"object": "dice", "on": "tray"}]}
    seen = claude(use("sample_frames"), use("build_scene", build_scene={"name": "Two moves", **scene}), use("write_skill", write_skill=skill),
                  use("run_simulation"), say("Done."))
    create = loop.client().beta.messages.create
    judged = []

    def parse(**request):  # the matcher says `done`; a keyframe judged against a move does not match
        if request["system"] == loop.MOVES_SYSTEM:
            assert "1. cube on plate\n2. dice on tray" in request["messages"][0]["content"][0]["text"]
            return SimpleNamespace(parsed_output=loop._Moves(done=done), model="scripted", usage=Tokens())
        judged.append(request)
        middle = "The video at" in str(request["messages"])
        return SimpleNamespace(parsed_output=loop._Match(matches=not middle, differences="the white block is further left" if middle else "None"),
                               model="scripted", usage=Tokens())

    monkeypatch.setattr(loop, "client", lambda: SimpleNamespace(beta=SimpleNamespace(messages=SimpleNamespace(create=create)), messages=SimpleNamespace(parse=parse)))
    make_video(tmp_path / "demo.mp4", seconds=6, shades=(60, 130, 200))  # three still stretches: before, between and after the two moves
    with open(tmp_path / "demo.mp4", "rb") as video:
        session = client.post("/api/sessions", data={"prompt": "Cube on the plate, dice on the tray."}, files={"video": video}).json()
    state = wait_until(client, session["id"])
    assert state["status"] == "ready", state["log"]
    return state, seen, judged


def test_each_move_of_a_run_is_checked_against_the_keyframe_that_shows_it(client, claude, monkeypatch, tmp_path):
    state, seen, judged = two_moves(client, claude, monkeypatch, tmp_path, [1])
    run = next(e for e in state["log"] if e.get("tool") == "run_simulation")
    middle = state["keyframes"][1]
    [move] = run["moves"]
    assert move.items() >= {"move": 1, "of": 2, "what": "cube on plate", "t": middle["t"], "matches": False, "frame": middle["image"]}.items()
    assert client.get(f"/api/sessions/{state['id']}/images/{move['image']}").status_code == 200
    # The simulation was judged as it stood after the first move: the cube on the plate, the dice not yet moved.
    [at_move] = [r for r in judged if "The video at" in str(r["messages"])]
    things = {t["name"]: t["position"] for t in json.loads(at_move["messages"][0]["content"][0]["text"])["things"]}
    assert abs(things["cube"][0] + 0.15) < 0.03 and abs(things["dice"][0] - 0.2) < 0.01
    assert "Move 1 (cube on plate) against the video at" in str(seen[4]) and "the white block is further left" in str(seen[4])
    evidence = client.get(f"/api/skills/{state['skill_id']}").json()["evidence"]
    assert evidence["video_checks"]["moves"] == [{"move": 1, "what": "cube on plate", "t": middle["t"], "matches": False, "differences": "the white block is further left"}]


@pytest.mark.parametrize("done", [[None], [], [1, 1], [2]], ids=["a slip in the video", "no answer", "out of step", "the last move"])
def test_a_moment_the_robot_never_reaches_is_not_held_against_it(client, claude, monkeypatch, tmp_path, done):
    """The person fumbled or did things in another order, so the keyframe matches no move of the robot's, or the matcher's
    answer cannot be trusted: no move is checked and nothing fails. The last move is the last frame's to check."""
    state, seen, judged = two_moves(client, claude, monkeypatch, tmp_path, done)
    run = next(e for e in state["log"] if e.get("tool") == "run_simulation")
    assert "moves" not in run and run["passed"] and "Move 1" not in str(seen[4])
    assert all("The video at" not in str(r["messages"]) for r in judged)
    assert "moves" not in client.get(f"/api/skills/{state['skill_id']}").json()["evidence"]["video_checks"]
