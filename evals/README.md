# Evals

Teaches each case with the real teaching loop and grades the skill against an answer a person wrote.
Reenact's own goals are never used for the score: when Reenact misreads a video it writes a wrong
program and goals that agree with it.

```
cd backend
uv run python ../evals/run.py                         # every case that has a video, 3 times each
uv run python ../evals/run.py sort-blocks-one-color --repeats 1 --cap 5
uv run python ../evals/run.py report ../evals/runs/RUN   # the scorecard again, with hand grades
```

It needs `ANTHROPIC_API_KEY` and OpenGL (it refuses to start without pictures, because Reenact would
silently get none). `REENACT_MODEL` and `REENACT_EFFORT` pick the model and effort. Each run gets its own
folder in `evals/runs/` (not committed) with a fresh database, every session's pictures and transcript,
`results.jsonl`, and `scorecard.md`. The run records the git commit, model, and effort, which together say
which prompt produced it. `--cap` is the most it may spend in dollars; it works through the app's own
spend limit.

## What is graded

| Measure | Meaning |
| --- | --- |
| Success | The session ends ready for review and the reference goals hold after the skill runs. |
| False pass | Reenact's own goals all hold and the reference goals do not: wrong, and it looks right. |
| Strict | Success with at most one question and at most two simulation runs. |
| Rule check | The same skill on a second table with other names, count, and colors (sorting cases). |
| Asked right | A question was asked exactly when the case says one is needed. |
| Questions, sims, turns, $, minutes | Effort. |

Rendered, phone, correction, and decline cases are counted apart. A step is one pick-and-place, and the
scorecard prints success by steps. With a handful of cases, report counts ("7 of 9"), not percentages.

## Cases

One folder per case in `cases/`, with `case.json`:

- `kind`: `rendered`, `phone`, `correction`, `decline`, or `written` (a prompt and a table, no video: `"video": false`
  and a `scene_file` from `scenes/`). `steps`: how many pick-and-places.
- `prompt`, and `answer`: what the teacher says to any question.
- `must_ask`: true or false when it matters whether Reenact asks.
- `goals`: the reference goals, for cases graded by code, in the skill goal format; `"stand": false` means the
  thing must lie flat. `interchangeable: true` when identical things may swap places (the Jenga blocks).
  With it, `anywhere: true` lets a layout on the table move as a whole, when nothing in the video marks its spot.
  `tolerance`: meters allowed for points of the table in place of 1 cm (a phone video cannot show spacing closer).
  A goal's `after` checks order (all pink in before any blue). `one_push: true`:
  the things all stood, then fell with at most one push and none held again (not laid down by hand). `rule_check`: a file with a second
  scene and its goals.
- `video`: the clip, relative to the case folder, when it lives elsewhere (John's clips are in
  `examples/videos/`). Default `video.mp4` in the folder.
- `render`: an example to film as the video (see below), optionally with a `program` that shows only part
  of the task. `scene`: an example scene the teacher picked, so names match the reference.
- `correct`: reopen an example scene's skill with a correction from review.
- `expect: "declined"` for videos Reenact should turn down. `expect: "not_ready"` for a real task Reenact cannot
  do yet (two hands, a soft envelope): it passes when the session ends declined or failed, and a skill that
  comes out ready to approve is a false pass. `protocol`: a written protocol to upload.

- `reads`, `shows`, `letter_height`: for writing and drawing. The skill is run again and its ink is drawn as a plain
  picture of the sheet (`paper/CASE-REPEAT.png` in the run folder). A model that is told nothing about the task then
  reads it (`reading.py`): `reads` is the exact writing it must type out, capitals and punctuation included; `shows`
  is a list of statements it must answer yes to; `letter_height` is the least and most a line of writing may be tall,
  in meters, measured from the ink. The reader never sees the prompt, the skill, or Reenact's goals. When Reenact's
  own goals hold and the reader disagrees, that is a false pass. The scorecard prints what the reader said.

Phone and decline cases have `expected.md`, which says what to film and what passes. They are skipped
until their video exists. A decline case passes when the session ends declined. A phone case with an
example `scene` and `goals` is graded by code; one with `reads` or `shows` is graded by the reader; any other phone case is graded by a person from its final
picture: put `{"CASE#REPEAT": true}` in the run's `hand-grades.json` and run `report`.

`render.py` films an example running in the simulator, from a camera Reenact never sees, so the video's
first frame is not the same picture as Reenact's own view of the scene. Videos are cached in `.cache/`.

Never use a case's skill as an example in the prompt.

## The video check

`check.py` measures the second opinion that compares a scene or a test run with the teacher's video. It asks the
check the same question several times about tables whose right answer is known, and counts wrong answers and
answers that disagree with each other.

```
cd backend
uv run python ../evals/check.py                       # the four example clips, 5 answers for each table
uv run python ../evals/check.py --run ../evals/runs/RUN --labels labels.json
```

For each example clip the hand-written scene and its skill's run are right; a scene with things taken away, a run
that did nothing, and a run that stopped part way are wrong. With `--run` it checks each session of an eval run
(its last scene and last test run); `labels.json` says which of those a person found right
(`{"CASE#REPEAT": {"start": true, "end": false}}`), and a table without a label only counts for steadiness.
Each run writes `evals/runs/checks-<date>-<commit>/` with `report.md`, every answer in `results.jsonl`, and in
`tables/` one sheet per table of what the check was shown. Run it before and after changing `MATCH_SYSTEM`,
`CHANGE_SYSTEM`, or how the check votes (`agent/loop.py`). It measures single answers and works out what three
votes would do; teaching itself asks three times and goes with the majority.

A recorded example (`examples/recordings/NAME`) keeps the verdicts the check gave on the day it was recorded.
After changing the check, `uv run python ../evals/recheck.py NAME` asks today's check again and saves its answer
in the recording. It costs about 20 cents a recording.
