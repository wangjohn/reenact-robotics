"""Teach every eval case with the real loop and grade the skills against answers a person wrote.

    cd backend && uv run python ../evals/run.py [CASE ...] [--repeats 3] [--cap 30]
    cd backend && uv run python ../evals/run.py report ../evals/runs/RUN

Each run gets its own folder in evals/runs with a fresh database, so the app's own data is never touched.
It needs ANTHROPIC_API_KEY. REENACT_MODEL and REENACT_EFFORT choose the model and effort; the run
folder records them with the git commit, which together say which prompt produced the result.
See evals/README.md for what is graded and how.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

EVALS = Path(__file__).resolve().parent
CASES = EVALS / "cases"
SESSION_LIMIT = 30 * 60  # seconds before a session is stopped
SEED = 7  # the seed the teaching loop's own test run uses
POLL = 2  # seconds between looks at a session


def load_case(name: str) -> dict:
    folder = CASES / name
    case = json.loads((folder / "case.json").read_text())
    return {"name": name, "folder": folder, **case}


# --- grading: plain code, no model ----------------------------------------------------


def grade(skill, scene, goals: list[dict], interchangeable: bool = False, one_push: bool = False, anywhere: bool = False,
          tolerance: float | None = None) -> dict:
    """Run a skill on a scene with the reference goals in place of its own, so the executor checks them, order
    ("after") included. Goals that name a thing the scene lacks count as missed (the executor's own check would
    skip them). `"stand": false` means the thing must lie down. With `interchangeable`, any of the things the
    goals name may fill each place, each at most once: identical blocks make one tower. Also only with
    `interchangeable`: `anywhere` lets the places on the table move together, for a layout whose spot nothing in
    the video marks, and `tolerance` (meters) replaces the executor's 1 cm for points of the table, since a phone
    video cannot show spacing that closely. `one_push`: every goal's thing stood at some point, and after that
    none was held again and there was at most one push step, so they fell together and were not laid down."""
    import numpy as np

    from reenact.runtime.executor import check_goals, goal_met, run_skill, validate_skill
    from reenact.runtime.skill import Goal
    from reenact.sim.world import World

    # Validate against the reference goals too: on a second table the skill's own goals name things that are
    # not there, and that alone is no failure.
    graded = skill.model_copy(update={"goals": [Goal(**g) for g in goals]})
    problems = validate_skill(graded, scene)
    if problems:
        return {"ok": False, "own_ok": False, "met": 0, "total": len(goals), "why": "; ".join(problems)}
    world = World(scene)
    names = {thing.name for thing in scene.things}
    things = list(dict.fromkeys(g["object"] for g in goals))
    after = []  # after each finished step: whether every goal's thing stood, what was held, and the step's op

    def watch(event: dict) -> None:
        if event["type"] == "step_ok":
            after.append((all(n in names and world.standing(n) for n in things), world.held, event["op"]))

    result = run_skill(graded, world, verification=True, seed=SEED, on_event=watch)
    own = check_goals(skill, world)  # the skill's own goals at the end, for false passes (their order is not checked)

    def lying_wrong(goal: dict, name: str) -> bool:
        return goal.get("stand") is False and world.standing(name)

    if interchangeable:  # match goals to things one to one, so a thing that could fill two places fills the right one

        def spot(goal: dict) -> np.ndarray:
            return np.asarray(goal.get("offset") or (0.0, 0.0), dtype=float)

        def holds(goal: dict, name: str) -> bool:
            if name not in names or goal.get("on", "table").partition(".")[0] not in names | {"table"}:
                return False
            if tolerance and goal.get("on") == "table":  # a looser spot; standing or lying still exactly as asked
                near = np.linalg.norm(world.position(name)[:2] - spot(goal)) <= tolerance
                return bool(near) and (not goal.get("stand") or world.standing(name)) and not lying_wrong(goal, name)
            return goal_met(Goal(**{**goal, "object": name}), world) and not lying_wrong(goal, name)

        def matched(goals: list[dict]) -> int:
            options = [[name for name in things if holds(goal, name)] for goal in goals]
            filled: dict[str, int] = {}

            def fill(i: int, tried: set) -> bool:
                for name in options[i]:
                    if name not in tried:
                        tried.add(name)
                        if name not in filled or fill(filled[name], tried):
                            filled[name] = i
                            return True
                return False

            return sum(fill(i, set()) for i in range(len(goals)))

        layouts = [goals]
        anchor = next((g for g in goals if g.get("on") == "table"), None)
        if anywhere and anchor:  # the same layout moved so that one of the things is at the anchor goal's spot
            for name in things:
                if name in names:
                    shift = world.position(name)[:2] - spot(anchor)
                    layouts.append([{**g, "offset": (spot(g) + shift).tolist()} if g.get("on") == "table" else g for g in goals])
        met = max(map(matched, layouts))
    else:
        met = sum(r["met"] and not lying_wrong(r, r["object"]) for r in result.goals)
    why = [result.reason or "", f"{met} of {len(goals)} reference goals met" if met < len(goals) else ""]
    why += [f"{r['object']} before {', '.join(r['out_of_order'])}" for r in result.goals if "out_of_order" in r]
    # Low-level steps can push too, so this asks what happened, not which op did it: everything stood at some
    # point, and after that none of them was held again and there was at most one push step.
    stood = max((i for i, (all_up, _, _) in enumerate(after) if all_up), default=None)
    later = after[stood + 1:] if stood is not None else []
    pushed_right = stood is not None and not any(held in things for _, held, _ in later) and sum(op == "push" for *_, op in later) <= 1
    if one_push and not pushed_right:
        why.append("they never all stood" if stood is None else "after they all stood, one was held again or pushed more than once")
    return {"ok": met == len(goals) and (pushed_right or not one_push), "own_ok": bool(own) and all(g["met"] for g in own),
            "met": met, "total": len(goals), "why": "; ".join(filter(None, why))}


# --- one session ------------------------------------------------------------------------


def video_for(case: dict) -> Path | None:
    """The case's video: a file in its folder, or a demonstration filmed in the simulator (kept in evals/.cache)."""
    if "render" in case:
        from render import EXAMPLES_DIR, film

        example, program = EXAMPLES_DIR / case["render"]["example"], case["render"].get("program")
        program = case["folder"] / program if program else None
        # Named by what goes into the film, so a changed example, program or camera films it again.
        inputs = [*sorted(example.iterdir()), *([program] if program else []), EVALS / "render.py"]
        out = EVALS / ".cache" / f"{case['name']}-{hashlib.sha256(b''.join(f.read_bytes() for f in inputs)).hexdigest()[:12]}.mp4"
        if not out.exists():
            partial = out.with_suffix(".partial.mp4")
            film(example, partial, program)
            partial.rename(out)  # only a finished film is kept
        return out
    if case.get("video") is False:  # a written case: the prompt and a table, no video
        return None
    path = case["folder"] / case.get("video", "video.mp4")
    return path if path.exists() else None


def teach(client, case: dict) -> dict:
    """Start a session the way the app does, answer questions with the case's answer, and wait for the end."""
    from sqlalchemy import func, select

    from reenact import db
    from reenact.agent.loop import TOOL_LABELS

    client.get("/api/scenes")  # the organization's first visit, before anything is added to it

    def example_scene(title: str) -> int:
        """A hand-written example's scene, with its skill, added for this case. The app itself only ships recorded sessions."""
        from reenact import service
        from reenact.runtime.reference import example

        skill, scene = example(title.lower().replace(" ", "-"))
        row = service.save_scene(scene, title)
        service.save_skill(skill, row.id, evidence=service.HAND_WRITTEN)
        return row.id

    form: dict = {"prompt": case.get("prompt", "")}
    if "scene" in case:  # the teacher picked an example scene instead of having one built from the video
        form["scene_id"] = example_scene(case["scene"])
    if "scene_file" in case:  # a table kept with the evals, for cases that have no example scene
        from reenact import service
        from reenact.sim.scene import SceneSpec

        spec = SceneSpec.model_validate_json((case["folder"] / case["scene_file"]).read_text())
        form["scene_id"] = service.save_scene(spec, Path(case["scene_file"]).stem.replace("-", " ").capitalize()).id
    if "correct" in case:  # reopen an example's skill with a change from review
        with db.SessionLocal() as s:
            form["skill_id"] = s.scalar(select(func.min(db.Skill.id)).where(db.Skill.scene_id == example_scene(case["correct"]["scene"])))
        form["correction"] = case["correct"]["correction"]
    video = video_for(case)
    files = {"video": (video.name, video.read_bytes(), "video/mp4")} if video else {}
    if "protocol" in case:
        files["attachments"] = ("protocol.md", (case["folder"] / case["protocol"]).read_bytes(), "text/markdown")
    session = client.post("/api/sessions", data=form, files=files or None).json()

    started, answered = time.time(), set()
    while True:
        state = client.get(f"/api/sessions/{session['id']}").json()
        if state["status"] != "working":
            break
        question = state.get("question")
        if question and not question.get("assumed") and question["asked_at"] not in answered:  # asking again gets a new time
            answered.add(question["asked_at"])
            client.post(f"/api/sessions/{session['id']}/answer", json={"text": case.get("answer") or "Use your best judgment."})
        if time.time() - started > SESSION_LIMIT:
            client.post(f"/api/sessions/{session['id']}/stop")
        time.sleep(POLL)

    with db.SessionLocal() as s:
        row = s.get(db.Session, session["id"])
        calls = [b["name"] for m in row.transcript if m["role"] == "assistant" for b in m["content"]
                 if isinstance(b, dict) and b.get("type") == "tool_use"]
        turns = sum(m["role"] == "assistant" for m in row.transcript)
        skill_id = row.skill_id or row.base_skill_id  # a correction may end by keeping the skill it started from
        skill = s.get(db.Skill, skill_id) if skill_id else None
        verdict = (skill.evidence or {}).get("verdict") if skill else None
        runs = TOOL_LABELS["run_simulation"]
        images = [e["image"] for e in row.log if e.get("image") and e["text"] == runs]  # the table after each simulation run
        errors = [e["text"] for e in row.log if e["kind"] == "error"]
    return {"session": session["id"], "status": state["status"], "skill_id": skill_id, "turns": turns,
            "questions": calls.count("ask_teacher"), "builds": calls.count("build_scene"), "sims": calls.count("run_simulation"),
            "minutes": round((time.time() - started) / 60, 1), "verdict": verdict, "errors": errors,
            "final_picture": f"data/sessions/{session['id']}/{images[-1]}" if images else None}


def score(case: dict, run: dict, folder: Path | None = None) -> dict:
    """Code grades for one session. Writing and drawing cases (`reads`, `shows`) are read from the paper by a model that
    knows nothing of the task. Other phone cases with no reference goals wait for a person (see report)."""
    from reenact import db, service

    expect = case.get("expect", "ready")
    graded: dict = {"ok": None, "false_pass": None, "rule_ok": None}
    if expect == "declined":
        graded["ok"] = run["status"] == "declined"
    elif expect == "not_ready":  # a task Reenact cannot do yet: turning it down or failing is right, a skill ready to approve is not
        graded.update(ok=run["status"] in ("declined", "failed"), false_pass=run["status"] == "ready")
    elif run["status"] != "ready":
        graded.update(ok=False, false_pass=False)
    elif "reads" in case or "shows" in case:
        from reading import grade_paper

        with db.SessionLocal() as s:
            row = s.get(db.Skill, run["skill_id"])
            skill, scene = service.skill_input(row), service.scene_spec(row.scene_id)
        picture = None
        if folder:
            (folder / "paper").mkdir(exist_ok=True)
            picture = folder / "paper" / f"{case['name']}-{run['repeat']}.png"
        result = grade_paper(case, skill, scene, picture)
        graded.update(ok=result["ok"], false_pass=result["own_ok"] and not result["ok"], paper=result)
    elif "goals" in case:
        with db.SessionLocal() as s:
            row = s.get(db.Skill, run["skill_id"])
            skill, scene = service.skill_input(row), service.scene_spec(row.scene_id)
        result = grade(skill, scene, case["goals"], case.get("interchangeable", False), case.get("one_push", False), case.get("anywhere", False),
                       case.get("tolerance"))
        graded.update(ok=result["ok"], false_pass=result["own_ok"] and not result["ok"], reference=result)
        if "rule_check" in case:  # the same skill on a second table with another count and mix of colors
            from reenact.sim.scene import SceneSpec

            check = json.loads((case["folder"] / case["rule_check"]).read_text())
            graded["rule_ok"] = grade(skill, SceneSpec.model_validate(check["scene"]), check["goals"])["ok"]
    must_ask = case.get("must_ask")
    graded["asked_right"] = None if must_ask is None else (run["questions"] > 0) == must_ask
    graded["strict"] = None if graded["ok"] is None else graded["ok"] and run["questions"] <= 1 and run["sims"] <= 2
    return graded


# --- the scorecard ----------------------------------------------------------------------


def report(folder: Path) -> str:
    """The scorecard for a run folder, with hand grades from hand-grades.json where a person has filled them in."""
    runs = [json.loads(line) for line in (folder / "results.jsonl").read_text().splitlines() if line.strip()]
    hand_file = folder / "hand-grades.json"
    hand = json.loads(hand_file.read_text()) if hand_file.exists() else {}
    for r in runs:
        key = f"{r['case']}#{r['repeat']}"
        if r["ok"] is None and hand.get(key) is not None:  # only cases with no code grade: phone videos
            r["ok"] = bool(hand[key])
            r["strict"] = r["ok"] and r["questions"] <= 1 and r["sims"] <= 2

    def count(rows, field):
        known = [r[field] for r in rows if r[field] is not None]
        return f"{sum(known)} of {len(known)}" if known else "-"

    meta = json.loads((folder / "run.json").read_text())
    lines = [f"# Scorecard: {folder.name}", "",
             f"Commit {meta['commit']}, model {meta['model']}, effort {meta['effort']}, {meta['repeats']} repeats, started {meta['started']}.", "",
             "| Case | Kind | Steps | Success | Strict | False pass | Rule check | Asked right | Questions | Sims | Turns | $ | Minutes |",
             "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for name in dict.fromkeys(r["case"] for r in runs):
        rows = [r for r in runs if r["case"] == name]

        def avg(field: str, rows=rows) -> str:
            return f"{sum(r[field] for r in rows) / len(rows):.1f}"

        lines.append(f"| {name} | {rows[0]['kind']} | {rows[0]['steps']} | {count(rows, 'ok')} | {count(rows, 'strict')} | "
                     f"{count(rows, 'false_pass')} | {count(rows, 'rule_ok')} | {count(rows, 'asked_right')} | {avg('questions')} | "
                     f"{avg('sims')} | {avg('turns')} | {sum(r['dollars'] for r in rows):.2f} | {avg('minutes')} |")
    lines += ["", "Totals, kept apart because they answer different questions:", ""]
    for kind in dict.fromkeys(r["kind"] for r in runs):
        rows = [r for r in runs if r["kind"] == kind]
        lines.append(f"- **{kind}**: success {count(rows, 'ok')}, strict {count(rows, 'strict')}, false passes {count(rows, 'false_pass')}")
    tasks = [r for r in runs if r["kind"] != "decline"]
    lines += ["", "Success by steps (one step is one pick-and-place):", ""]
    for steps in sorted({r["steps"] for r in tasks}):
        lines.append(f"- {steps} steps: {count([r for r in tasks if r['steps'] == steps], 'ok')}")
    papers = [r for r in runs if r.get("paper")]
    if papers:
        lines += ["", "What a reader who was told nothing made of each paper (pictures in `paper/`):", ""]
        for r in papers:
            p = r["paper"]
            said = repr(p["read"]) if "read" in p else p.get("drawn", "")
            lines.append(f"- {r['case']}#{r['repeat']}: {'pass' if p['ok'] else 'FAIL'}. {said}" + (f" ({p['why']})" if p.get("why") else ""))
    waiting = [f"{r['case']}#{r['repeat']}" for r in runs if r["ok"] is None]
    if waiting:
        lines += ["", f"Waiting for a person to grade (put true or false in hand-grades.json): {', '.join(waiting)}"]
    lines += ["", f"Total cost ${sum(r['dollars'] for r in runs):.2f} over {len(runs)} sessions."]
    from reenact.spend import PRICES

    if meta["model"] not in PRICES:
        lines.append(f"The app has no prices for {meta['model']}, so it counts it at older Opus prices: these dollars are too high.")
    text = "\n".join(lines) + "\n"
    (folder / "scorecard.md").write_text(text)
    return text


# --- the whole run ----------------------------------------------------------------------


def main() -> None:
    if sys.argv[1:2] == ["report"]:
        print(report(Path(sys.argv[2])))
        return
    parser = argparse.ArgumentParser()
    parser.add_argument("cases", nargs="*", help="case folder names; all of them when left out")
    parser.add_argument("--repeats", type=int, default=3)
    parser.add_argument("--cap", type=float, default=30.0, help="stop starting sessions past this many dollars")
    args = parser.parse_args()

    commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, cwd=EVALS, check=False).stdout.strip()
    dirty = subprocess.run(["git", "status", "--porcelain"], capture_output=True, text=True, cwd=EVALS, check=False).stdout.strip()
    folder = EVALS / "runs" / f"{datetime.now():%Y-%m-%d-%H%M%S}-{commit}"
    folder.mkdir(parents=True)
    # Set up before the app is imported: its own database, no sign-in, and the cap as the site's spend limit.
    os.environ.update(REENACT_DATA_DIR=str(folder / "data"), AUTH_DISABLED="1", SITE_BUDGET_USD=str(args.cap), ORG_BUDGET_USD=str(args.cap))
    os.environ.pop("DATABASE_URL", None)
    sys.path.insert(0, str(EVALS))

    from fastapi.testclient import TestClient
    from sqlalchemy import func, select

    from reenact import db
    from reenact.agent.loop import EFFORT
    from reenact.agent.prompt import MODEL
    from reenact.api import app
    from reenact.runtime.reference import example
    from reenact.sim.world import World
    from reenact.viewer import render

    if render(World(example("pen-to-tray")[1])) is None:
        raise SystemExit("This machine cannot render pictures, so the agent would get none. Install OpenGL (see the Makefile).")
    names = args.cases or sorted(p.name for p in CASES.iterdir() if (p / "case.json").exists())
    meta = {"commit": commit + ("+changes" if dirty else ""), "model": MODEL, "effort": EFFORT, "repeats": args.repeats,
            "started": datetime.now().isoformat(timespec="minutes"), "cases": names}
    (folder / "run.json").write_text(json.dumps(meta, indent=2) + "\n")

    def spent() -> float:
        with db.SessionLocal() as s:
            return s.scalar(select(func.coalesce(func.sum(db.Usage.dollars), 0.0)))

    with TestClient(app) as client, (folder / "results.jsonl").open("a") as out:
        for name, repeat in [(name, repeat) for name in names for repeat in range(1, args.repeats + 1)]:
            if spent() >= args.cap:
                print(f"Stopping: ${spent():.2f} spent, the cap is ${args.cap:.2f}")
                break
            case = load_case(name)
            if "correct" not in case and case.get("video") is not False and video_for(case) is None:
                if repeat == 1:
                    print(f"{name}: skipped, it has no video yet ({case['folder'] / case.get('video', 'video.mp4')})")
                continue
            before = spent()
            run = teach(client, case)
            run["dollars"] = round(spent() - before, 2)
            run.update(case=name, repeat=repeat, kind=case["kind"], steps=case.get("steps", 0))
            run.update(score(case, run, folder))
            out.write(json.dumps(run) + "\n")
            out.flush()
            print(f"{name}#{repeat}: {run['status']}, success {run['ok']}, {run['questions']} questions, "
                  f"{run['sims']} sims, ${run['dollars']:.2f}, {run['minutes']} min")
    print(report(folder))


if __name__ == "__main__":
    main()
