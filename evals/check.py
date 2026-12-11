"""Measures the video check: the second opinion that compares a scene or a test run with the teacher's video.

    cd backend && uv run python ../evals/check.py [CLIP ...] [--repeats 5] [--cap 10]
    cd backend && uv run python ../evals/check.py --run ../evals/runs/RUN [--labels labels.json]

It asks the check the same question several times about tables whose right answer is known, and counts how often
it is wrong and how often it disagrees with itself. Two sources of tables:

- The example clips (examples/videos) with their hand-written scenes and skills. The scene and the skill's run are
  right; a scene with things taken away, a run that did nothing and a run that stopped part way are wrong.
- With --run, the sessions of an eval run folder: each session's last scene and last test run. Whether those are
  right is for a person to say, in a labels file: {"CASE#REPEAT": {"start": true, "end": false}}. Without a label
  a table only counts for steadiness. A run that did nothing is always wrong.

It needs ANTHROPIC_API_KEY and OpenGL. Nothing here is run in CI. See evals/README.md.
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from itertools import combinations
from pathlib import Path

EVALS = Path(__file__).resolve().parent
SEED = 7  # the seed the teaching loop's own test run uses
AT_ONCE = 6  # questions asked at the same time

# What makes each example clip's table wrong: the things taken away from the scene, and how many of the skill's
# steps a run that stops part way gets through (dominoes stood up and never pushed, half a tower, only the pink blocks in).
WRONG = {
    "block-tower": {"missing": ["block_5", "block_6", "block_7", "block_8"], "part": 8},
    "dominoes": {"missing": ["domino_2", "domino_4", "domino_6", "domino_8", "domino_9"], "part": 18},
    "pink-then-blue": {"missing": ["basket"], "part": 1},
    "smiley-face": {"missing": ["paper"]},
}


def example_tables(clips: list[str]) -> list[dict]:
    """Right and wrong tables for the example clips. Each is {name, moment, expect, prompt, video, world, before}."""
    from reenact.runtime.executor import run_skill
    from reenact.runtime.reference import EXAMPLES_DIR, example
    from reenact.sim.scene import SceneSpec
    from reenact.sim.world import World

    prompts = {v["file"]: v["prompt"] for v in json.loads((EXAMPLES_DIR / "videos" / "videos.json").read_text())}
    tables = []
    for clip in clips or sorted(WRONG):
        skill, scene = example(clip)
        wrong, video = WRONG[clip], EXAMPLES_DIR / "videos" / f"{clip}.mp4"

        def add(kind: str, moment: str, expect: bool, world, before=None, clip=clip, video=video) -> None:
            tables.append({"name": f"{clip}/{moment}/{kind}", "moment": moment, "expect": expect, "prompt": prompts[video.name],
                           "video": str(video), "world": world, "before": before})

        def after(steps: int | None, skill=skill, scene=scene) -> World:
            world = World(scene)
            program = skill.program if steps is None else skill.program.model_copy(update={"steps": skill.program.steps[:steps]})
            run_skill(skill.model_copy(update={"program": program}), world, verification=True, seed=SEED)
            return world

        add("right", "start", True, World(scene))
        add("things-missing", "start", False, World(SceneSpec(things=[t for t in scene.things if t.name not in wrong["missing"]])))
        add("right", "end", True, after(None), World(scene))
        add("nothing-done", "end", False, World(scene), World(scene))
        if "part" in wrong:
            add("part-done", "end", False, after(wrong["part"]), World(scene))
    return tables


def run_tables(folder: Path, labels: dict) -> list[dict]:
    """Each session of an eval run: its last scene against the start of its video, and its last test run against the
    change the video shows. Read straight from the run's database file, which is left as it is."""
    from reenact.sim.scene import SceneSpec
    from reenact.sim.world import World

    data = sqlite3.connect(f"file:{folder / 'data' / 'reenact.db'}?mode=ro", uri=True)
    tables = []
    for line in (folder / "results.jsonl").read_text().splitlines():
        result = json.loads(line)
        key = f"{result['case']}#{result['repeat']}"
        row = data.execute("select prompt, scene_id, skill_id, state from sessions where id = ?", (result["session"],)).fetchone()
        video = folder / "data" / "sessions" / str(result["session"]) / "video.mp4"
        if not row or not row[1] or not video.exists():
            continue  # declined before a scene was built, or taught without a video
        prompt, scene_id, skill_id, state = row
        times = (json.loads(state) if state else {}).get("video_times", {})

        def add(kind: str, moment: str, expect, world, before=None, key=key, prompt=prompt, video=video, times=times) -> None:
            tables.append({"name": f"{folder.name[:17]}/{key}/{moment}/{kind}", "moment": moment, "expect": expect, "prompt": prompt,
                           "video": str(video), "times": times, "world": world, "before": before})

        scene = SceneSpec(**json.loads(data.execute("select spec from scenes where id = ?", (scene_id,)).fetchone()[0]))
        add("as-taught", "start", labels.get(key, {}).get("start"), World(scene))
        run = data.execute("select initial_state, final_state from simulations where skill_id = ? and kind = 'verification' "
                           "and final_state is not null order by id desc", (skill_id or 0,)).fetchone()
        if run:
            before = World.restore(json.loads(run[0]))
            add("as-taught", "end", labels.get(key, {}).get("end"), World.restore(json.loads(run[1])), before)
            add("nothing-done", "end", False, World.restore(json.loads(run[0])), before)
    return tables


def question(table: dict) -> tuple[dict, list]:
    """What the check is asked about a table, built the way the teaching loop builds it, and the pictures in it."""
    from reenact.agent import frames
    from reenact.agent.loop import AgentSession, video_check_request

    times, before = table.get("times", {}), table["before"]
    first = frames.frame_at(table["video"], times.get("start", 0))[1]
    frame = first if table["moment"] == "start" else frames.frame_at(table["video"], times.get("end", float("inf")))[1]
    views, before_views = AgentSession.views(table["world"]), AgentSession.views(before) if before else []
    shown = [first, *before_views, *([frame] if before else []), *views]
    return video_check_request(table["moment"], table["world"], views, first, frame, before, before_views, table["prompt"]), shown


def picture(shown: list, path: Path) -> None:
    """What the check is shown for a table, on one sheet, so a person can see that its label is right."""
    from PIL import Image

    row = [image.resize((round(image.width * 360 / image.height), 360)) for image in shown]
    sheet = Image.new("RGB", (sum(image.width for image in row), 360), "white")
    x = 0
    for image in row:
        sheet.paste(image, (x, 0))
        x += image.width
    path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(path, quality=80)


def of_three(wrong: int, asked: int) -> float:
    """The chance that two of three answers are wrong, when `wrong` of `asked` answers were: what three votes would do."""
    threes = list(combinations(range(asked), 3))
    return sum(sum(i < wrong for i in three) >= 2 for three in threes) / len(threes) if threes else wrong / max(asked, 1)


def report(folder: Path) -> str:
    """The scorecard for a folder of answers. Counts, not percentages, except where three votes are worked out."""
    answers = [json.loads(line) for line in (folder / "results.jsonl").read_text().splitlines() if line.strip()]
    meta = json.loads((folder / "run.json").read_text())
    names = list(dict.fromkeys(a["name"] for a in answers))
    lines = [f"# Video check: {folder.name}", "",
             f"Commit {meta['commit']}, model {meta['model']}, {meta['repeats']} answers for each table, started {meta['started']}.", "",
             "| Table | Should say | Said it matches | Wrong | All agree | One difference it gave |", "| --- | --- | --- | --- | --- | --- |"]
    totals = {True: [0, 0, 0.0, 0], False: [0, 0, 0.0, 0]}  # for right and wrong tables: wrong answers, answers, of three, tables
    split = unsure = 0
    for name in names:
        mine = [a for a in answers if a["name"] == name]
        said = [a["matches"] and a["shows_table"] for a in mine]
        expect = mine[0]["expect"]
        wrong = sum(s != expect for s in said) if expect is not None else None
        split += len(set(said)) > 1
        unsure += sum(not a["shows_table"] for a in mine)
        if expect is not None:
            total = totals[expect]
            total[0], total[1], total[2], total[3] = total[0] + wrong, total[1] + len(said), total[2] + of_three(wrong, len(said)), total[3] + 1
        gave = next((a["differences"].splitlines()[0][:160] for a in mine if not a["matches"] and a["differences"]), "")
        lines.append(f"| {name} | {'-' if expect is None else 'matches' if expect else 'differs'} | {sum(said)} of {len(said)} | "
                     f"{'-' if wrong is None else wrong} | {'yes' if len(set(said)) == 1 else 'no'} | {gave.replace('|', '/')} |")

    def count(expect: bool) -> str:
        wrong, asked, three, tables = totals[expect]
        return f"{wrong} of {asked} answers wrong; with three votes about {three:.1f} of {tables} tables wrong" if asked else "none asked"

    lines += ["", f"- **Right tables called different** (a false fail): {count(True)}",
              f"- **Wrong tables called matching** (a false pass): {count(False)}",
              f"- **Tables where the answers disagreed**: {split} of {len(names)}",
              f"- Answers that said the video does not show the table: {unsure} of {len(answers)}",
              f"- Cost ${sum(a['dollars'] for a in answers):.2f} for {len(answers)} answers."]
    text = "\n".join(lines) + "\n"
    (folder / "report.md").write_text(text)
    return text


def main() -> None:
    if sys.argv[1:2] == ["report"]:
        print(report(Path(sys.argv[2])))
        return
    parser = argparse.ArgumentParser()
    parser.add_argument("clips", nargs="*", help=f"example clips; all of them when left out: {', '.join(sorted(WRONG))}")
    parser.add_argument("--run", type=Path, action="append", default=[], help="an eval run folder whose sessions to check as well or instead")
    parser.add_argument("--labels", type=Path, help='which of a run\'s scenes and runs are right: {"CASE#REPEAT": {"start": true, "end": false}}')
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--cap", type=float, default=10.0, help="stop asking past this many dollars")
    args = parser.parse_args()

    commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, cwd=EVALS, check=False).stdout.strip()
    folder = EVALS / "runs" / f"checks-{datetime.now():%Y-%m-%d-%H%M%S}-{commit}"
    folder.mkdir(parents=True)
    os.environ["REENACT_DATA_DIR"] = str(folder / "data")  # before the app is imported, so its own data is never touched
    os.environ.pop("DATABASE_URL", None)

    from reenact.agent.prompt import MODEL

    labels = json.loads(args.labels.read_text()) if args.labels else {}
    tables = [t for run in args.run for t in run_tables(run, labels)] + (example_tables(args.clips) if args.clips or not args.run else [])
    from reenact import spend
    from reenact.agent.loop import judge_once

    for table in tables:
        table["request"], shown = question(table)
        if len(shown) < 3:
            raise SystemExit("This machine cannot render pictures, so the check would get none. Install OpenGL (see the Makefile).")
        picture(shown, folder / "tables" / f"{table['name'].replace('/', '--')}.jpg")
    if not tables:
        raise SystemExit("Nothing to check.")
    (folder / "run.json").write_text(json.dumps({"commit": commit, "model": MODEL, "repeats": args.repeats,
                                                 "started": datetime.now().isoformat(timespec="minutes")}, indent=2) + "\n")
    spent, lock = [0.0], threading.Lock()

    def one(job: tuple[dict, int]) -> None:
        table, repeat = job
        if spent[0] >= args.cap:
            return
        try:
            answer, response = judge_once(table["request"])
            dollars = spend.cost(response)
        except Exception as error:  # noqa: BLE001 - one lost answer must not lose the rest
            print(f"{table['name']}#{repeat}: no answer ({error})")
            return
        with lock:
            spent[0] += dollars
            with (folder / "results.jsonl").open("a") as out:
                out.write(json.dumps({"name": table["name"], "repeat": repeat, "moment": table["moment"], "expect": table["expect"],
                                      **answer, "dollars": round(dollars, 4)}) + "\n")
        print(f"{table['name']}#{repeat}: {'matches' if answer['matches'] else 'differs'}")

    with ThreadPoolExecutor(AT_ONCE) as pool:
        list(pool.map(one, [(table, repeat) for repeat in range(1, args.repeats + 1) for table in tables]))
    if spent[0] >= args.cap:
        print(f"Stopped at the cap: ${spent[0]:.2f} spent, the cap is ${args.cap:.2f}")
    print(report(folder))


if __name__ == "__main__":
    main()
