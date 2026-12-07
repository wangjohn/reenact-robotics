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
`results.jsonl` and `scorecard.md`. The run records the git commit, model and effort, which together say
which prompt produced it. `--cap` is the most it may spend in dollars; it works through the app's own
spend limit.

## What is graded

| Measure | Meaning |
| --- | --- |
| Success | The session ends ready for review and the reference goals hold after the skill runs. |
| False pass | Reenact's own goals all hold and the reference goals do not: wrong, and it looks right. |
| Strict | Success with at most one question and at most two simulation runs. |
| Rule check | The same skill on a second table with other names, count and colors (sorting cases). |
| Asked right | A question was asked exactly when the case says one is needed. |
| Questions, sims, turns, $, minutes | Effort. |

Rendered, phone, correction and decline cases are counted apart. A step is one pick-and-place, and the
scorecard prints success by steps. With a handful of cases, report counts ("7 of 9"), not percentages.

## Cases

One folder per case in `cases/`, with `case.json`:

- `kind`: `rendered`, `phone`, `correction` or `decline`. `steps`: how many pick-and-places.
- `prompt`, and `answer`: what the teacher says to any question.
- `must_ask`: true or false when it matters whether Reenact asks.
- `goals`: the reference goals, for cases graded by code. `interchangeable: true` when identical things may
  swap places (the Jenga blocks). `rule_check`: a file with a second scene and its goals.
- `render`: an example to film as the video (see below), optionally with a `program` that shows only part
  of the task. `scene`: an example scene the teacher picked, so names match the reference.
- `correct`: reopen an example scene's skill with a correction from review.
- `expect: "declined"` for videos Reenact should turn down. `protocol`: a written protocol to upload.

Phone and decline cases have `expected.md`, which says what to film and what passes. They are skipped
until `video.mp4` is in the folder. A decline case passes when the session ends declined. A person grades
phone cases: put `{"CASE#REPEAT": true}` in the run's `hand-grades.json` and run `report`.

`render.py` films an example running in the simulator, from a camera Reenact never sees, so the video's
first frame is not the same picture as Reenact's own view of the scene. Videos are cached in `.cache/`.

Never use a case's skill as an example in the prompt.
