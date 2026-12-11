"""The eval cases and their grader (evals/run.py). Grading is plain code, so it runs here with no model."""

import importlib.util
import json
from pathlib import Path

import pytest
from test_sessions import say, use

from reenact import db
from reenact.runtime.reference import example
from reenact.runtime.skill import import_files
from reenact.sim.scene import SceneSpec

EVALS = Path(__file__).resolve().parents[2] / "evals"
spec = importlib.util.spec_from_file_location("evals_run", EVALS / "run.py")
evals = importlib.util.module_from_spec(spec)
spec.loader.exec_module(evals)
CASE_NAMES = sorted(p.name for p in (EVALS / "cases").iterdir())


def video_named(case: dict) -> Path | None:
    return case["folder"] / case["video"] if case.get("video") else None


def program_of(name: str) -> dict:
    return example(name)[0].model_dump(by_alias=True, exclude_none=True)


@pytest.mark.parametrize("name", CASE_NAMES)
def test_every_case_is_well_formed(name):
    case = evals.load_case(name)
    assert case["kind"] in ("rendered", "phone", "correction", "decline", "written")
    if case["kind"] == "written":  # no video: a prompt, a table kept with the evals, and what must be readable on the paper
        assert case["video"] is False and (case["folder"] / case["scene_file"]).exists() and ("reads" in case or "shows" in case)
    if "goals" in case:  # reference goals name things in the scene the case gives
        scene_name = case.get("scene") or case["correct"]["scene"]
        scene = example(scene_name.lower().replace(" ", "-"))[1]
        names = {t.name for t in scene.things} | {"table"}
        assert all(g["object"] in names and g.get("on", "table").partition(".")[0] in names for g in case["goals"])
    assert video_named(case) is None or video_named(case).exists()
    if case["kind"] in ("phone", "decline"):
        assert (case["folder"] / "expected.md").exists()  # what to film, and what a person grades the run against
    for file in (case.get("protocol"), case.get("rule_check"), case.get("render", {}).get("program")):
        assert file is None or (case["folder"] / file).exists()


def test_a_skill_that_follows_the_rule_passes_and_one_that_lists_names_is_caught():
    case = evals.load_case("sort-blocks-one-color")
    skill, scene = example("sort-blocks")
    graded = evals.grade(skill, scene, case["goals"])
    assert graded["ok"] and graded["own_ok"] and graded["met"] == 6
    check = json.loads((case["folder"] / case["rule_check"]).read_text())
    assert evals.grade(skill, SceneSpec.model_validate(check["scene"]), check["goals"])["ok"]

    # Only what the video shows, with goals written to match: the skill's own goals pass and the reference fails.
    shown = json.loads((case["folder"] / "demo-program.json").read_text())
    own_goals = [{"object": name, "on": "red_bin"} for name in ("block_1", "block_3", "block_6")]
    narrow = import_files("---\nname: red-only\ndescription: Reds.\n---\nReds.", shown, own_goals)
    graded = evals.grade(narrow, scene, case["goals"])
    assert graded["own_ok"] and not graded["ok"] and graded["met"] == 3  # a false pass
    assert not evals.grade(narrow, SceneSpec.model_validate(check["scene"]), check["goals"])["ok"]  # names it does not have


def test_identical_blocks_may_fill_the_tower_in_any_order():
    case = evals.load_case("jenga-tower")
    skill, scene = example("jenga-tower")
    swapped = [{**g, "object": f"block_{10 - int(g['object'].split('_')[1])}"} for g in case["goals"]]
    assert not evals.grade(skill, scene, swapped)["ok"]
    assert evals.grade(skill, scene, swapped, interchangeable=True)["ok"]


@pytest.mark.parametrize("name", ["block-tower", "pink-then-blue", "dominoes"])
def test_the_hand_written_example_passes_its_phone_case(name):
    case = evals.load_case(name)
    skill, scene = example(name)
    graded = evals.grade(skill, scene, case["goals"], case.get("interchangeable", False), case.get("one_push", False), case.get("anywhere", False),
                         case.get("tolerance"))
    assert graded["ok"], graded


def test_blue_before_pink_breaks_the_order():
    case = evals.load_case("pink-then-blue")
    scene = example("pink-then-blue")[1]
    blue_first = program_of("pink-then-blue")
    blue_first["program"]["steps"].reverse()
    graded = evals.grade(import_files("---\nname: b\ndescription: B.\n---\nB.", blue_first["program"], case["goals"]), scene,
                         case["goals"])
    assert graded["met"] == len(case["goals"]) - 2 and not graded["ok"] and "blue_1 before pink_1, pink_2" in graded["why"]


def test_dominoes_laid_down_by_hand_are_not_knocked_over_by_a_push():
    case = evals.load_case("dominoes")
    scene = example("dominoes")[1]
    flat = program_of("dominoes")
    for step in flat["program"]["steps"]:
        step.pop("stand", None)
    graded = evals.grade(import_files("---\nname: f\ndescription: F.\n---\nF.", flat["program"], case["goals"]), scene,
                         case["goals"], one_push=True)
    assert graded["met"] == len(case["goals"]) and not graded["ok"] and "never all stood" in graded["why"]


def test_a_flat_block_cannot_take_a_standing_place_in_the_tower():
    case = evals.load_case("block-tower")
    scene = example("block-tower")[1]
    upright = program_of("block-tower")
    for step in upright["program"]["steps"]:
        if step["op"] == "place":
            step["stand"] = True
    tall = import_files("---\nname: t\ndescription: T.\n---\nT.", upright["program"], case["goals"])
    assert not evals.grade(tall, scene, case["goals"], interchangeable=True)["ok"]


def test_a_tower_built_elsewhere_passes_only_when_the_case_lets_it_move():
    case = evals.load_case("block-tower")
    scene = example("block-tower")[1]
    moved = program_of("block-tower")
    for step in moved["program"]["steps"]:
        if step["op"] == "place" and step["on"] == "table":
            step["offset"] = [step["offset"][0] - 0.05, step["offset"][1] - 0.05]
    tower = import_files("---\nname: m\ndescription: M.\n---\nM.", moved["program"], case["goals"])
    assert not evals.grade(tower, scene, case["goals"], interchangeable=True)["ok"]
    graded = evals.grade(tower, scene, case["goals"], interchangeable=True, anywhere=True)
    assert graded["ok"], graded


def test_the_phone_tower_allows_a_few_cm_but_not_touching_legs():
    case = evals.load_case("block-tower")
    scene = example("block-tower")[1]

    def spread_legs(by: float):
        program = program_of("block-tower")
        for step in program["program"]["steps"]:
            if step["op"] == "place" and step["on"] == "table" and step["offset"][0] != 0.12:
                step["offset"] = [0.12 + (by if step["offset"][0] > 0.12 else -by), step["offset"][1]]
        return import_files("---\nname: s\ndescription: S.\n---\nS.", program["program"], case["goals"])

    def grade(skill):
        return evals.grade(skill, scene, case["goals"], True, False, True, case["tolerance"])

    assert grade(spread_legs(0.03))["ok"]  # legs 6 cm apart where the clip shows 5
    assert not grade(spread_legs(0.0))["ok"]  # legs on top of each other


def test_a_case_is_taught_answered_graded_and_scored(client, claude, monkeypatch, tmp_path):
    monkeypatch.setattr(evals, "POLL", 0.02)
    case = evals.load_case("fix-sorted-bins")
    swapped = json.loads(json.dumps(example("sort-blocks")[0].model_dump(by_alias=True, exclude_none=True)))
    swapped["program"]["steps"][1]["then"][0]["on"], swapped["program"]["steps"][1]["else"][0]["on"] = "blue_bin", "red_bin"
    swapped["goals"] = case["goals"]
    claude(use("ask_teacher", ask_teacher={"question": "Both bins?", "suggested_answers": ["Yes", "No"]}),
           use("write_skill", write_skill=swapped), use("run_simulation"), say("Swapped. It works."))

    run = evals.teach(client, case)
    assert run["status"] == "ready" and run["questions"] == 1 and run["sims"] == 1 and run["turns"] == 4
    assert run["verdict"] == "Swapped. It works."
    assert (db.DATA_DIR / run["final_picture"].removeprefix("data/")).is_file()  # the table after the run, in the run folder
    graded = evals.score(case, run)
    assert graded["ok"] and graded["strict"] and graded["false_pass"] is False
    assert graded["asked_right"] is False  # the correction was plain, so the question was not needed

    (tmp_path / "run.json").write_text(json.dumps({"commit": "abc", "model": "m", "effort": "high", "repeats": 1, "started": "now"}))
    phone = {**run, **graded, "case": "pen-into-cup", "kind": "phone", "steps": 1, "ok": None, "strict": None, "dollars": 1.0, "repeat": 1}
    rows = [{**run, **graded, "case": case["name"], "kind": "correction", "steps": 6, "dollars": 2.5, "repeat": 1}, phone]
    (tmp_path / "results.jsonl").write_text("\n".join(json.dumps(r, default=str) for r in rows))
    assert "Waiting for a person to grade" in evals.report(tmp_path)
    (tmp_path / "hand-grades.json").write_text(json.dumps({"pen-into-cup#1": True}))
    card = evals.report(tmp_path)
    assert "| fix-sorted-bins | correction | 6 | 1 of 1 |" in card and "**phone**: success 1 of 1" in card
    assert "Total cost $3.50 over 2 sessions." in card and (tmp_path / "scorecard.md").exists()


def test_a_correction_that_keeps_the_old_skill_is_graded_not_a_crash(client, claude, monkeypatch):
    monkeypatch.setattr(evals, "POLL", 0.02)
    case = evals.load_case("fix-sorted-bins")
    claude(say("The skill already does this."))
    run = evals.teach(client, case)
    assert run["status"] == "ready" and run["skill_id"] and run["verdict"] == "The skill already does this."
    graded = evals.score(case, run)
    assert graded["ok"] is False and graded["false_pass"] is True  # the unchanged skill passes its own goals, not the reference


def test_writing_is_graded_by_a_reader_who_was_told_nothing(client, claude, monkeypatch, tmp_path):
    monkeypatch.setattr(evals, "POLL", 0.02)
    monkeypatch.syspath_prepend(str(EVALS))
    import reading

    seen = []

    def reader(_client, _model, image, text):  # stands in for the model: it gets the picture and nothing about the task
        seen.append((image.size, text))
        return "ROBOT" if "Type out" in text else '{"drawn": "a word", "answers": [true, false]}'

    monkeypatch.setattr(reading, "_ask", reader)
    case = evals.load_case("write-robot")
    word = {"text": "ROBOT", "at": [0, 0], "height": 0.03}
    claude(use("write_skill", write_skill={"name": "write-robot", "description": "Writes ROBOT.", "intent": "Write it.", "program": {"steps": [
        {"op": "pick", "object": "pencil"}, {"op": "draw", "on": "paper", "strokes": [word]}]}, "goals": [{"object": "paper", "ink": [word]}]}),
        use("run_simulation"), say("Written."))
    run = evals.teach(client, case) | {"repeat": 1}
    assert run["status"] == "ready" and run["sims"] == 1
    graded = evals.score(case, run, tmp_path)
    assert graded["ok"] and graded["false_pass"] is False and graded["paper"]["read"] == "ROBOT" and 0.025 < graded["paper"]["height_m"] < 0.035
    assert (tmp_path / "paper" / "write-robot-1.png").is_file() and "ROBOT" not in seen[0][1]  # the reader is not told the answer
    # The same paper against a case it does not meet: Reenact's own goals hold, the reader disagrees, so it is a false pass.
    graded = evals.score(case | {"reads": "Robot", "shows": ["a", "b"], "letter_height": [0.05, 0.07]}, run, tmp_path)
    assert graded["ok"] is False and graded["false_pass"] is True
    assert "it reads 'ROBOT', not 'Robot'" in graded["paper"]["why"] and "does not see: b" in graded["paper"]["why"] and "3.0 cm tall" in graded["paper"]["why"]
    assert reading.same_writing(" pick \n\nplace ", "pick\nplace") and not reading.same_writing("pick place", "pick\nplace")


def test_a_task_reenact_cannot_do_yet_passes_only_when_it_is_not_let_through():
    case = evals.load_case("blocks-into-envelope")
    run = {"status": "declined", "questions": 0, "sims": 0}
    assert evals.score(case, run)["ok"] is True
    assert evals.score(case, run | {"status": "failed"})["ok"] is True
    graded = evals.score(case, run | {"status": "ready"})
    assert graded["ok"] is False and graded["false_pass"] is True
