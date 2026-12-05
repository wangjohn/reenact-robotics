# Robot apprentice prototype: design

Written 2026-12-04. Companion to `research-and-requirements.md`, which holds the survey, market and
product requirements. This file is what gets built.

## 1. What it is

A web app where you teach a simulated lab robot a task by showing it a video. Claude watches the
video, asks when something is unclear, tests its work in simulation, and writes a skill: a readable folder holding the intent, a deterministic
program, and checks. The skill runs with no model in the loop, survives a rearranged bench, and calls
Claude only when something goes wrong that the program can't handle.

**The task.** The arm takes a sample tube from the input rack, seats it in a reader, presses start, and
moves it to the "keep" or "discard" rack depending on the reading.

## 2. The demo, beat by beat

| # | Beat | What the viewer sees | What it proves |
|---|---|---|---|
| 1 | Teach | Pick a bundled video. Keyframes appear. Claude asks: "The video shows the tube going to the left rack after the reading. What decides that, and what happens otherwise?" You answer. | One demonstration underdetermines intent; an apprentice asks |
| 2 | Save | The skill appears in three tabs: intent, program, checks | Output is readable and editable, not weights |
| 3 | Verify | The arm runs the skill in simulation. Claude compares the result with the video's last frame and gives a verdict | Self-checking before a human approves |
| 4 | Reuse | Press "Shuffle bench". Racks and reader move. The same skill runs correctly | Skill, not replay |
| 5 | Fail and recover | The learned "seat tube" step leaves the tube tilted. The check fails, the program retries. When retries run out, Claude reads the intent and picks an approved recovery | Code runs; the model handles exceptions |
| 6 | Reliability | Drag "policy noise", press "Run 20". Success with and without checks is shown side by side | Why the hybrid beats a bare learned policy |
| 7 | Compose (if time) | "Restock the input rack, then sort every tube" builds a new skill from two saved ones | The library compounds |

## 3. Screens

Decided 2026-12-04: three screens, one thing at a time, replacing the earlier three-column layout. Mockup:
https://claude.ai/artifact/PXb49aUogBPYzL2cVbSfZb (private to John).

**1. Show.** Data gathering only. A drop zone for videos, the written protocol and bench photos; a bench
picker (stands in for the hardware standard's device file); a prompt box; a "Teach" button. Below it:
one-click examples for reviewers with no video, and the list of skills already taught on this bench.

**2. Claude works.** A live view of a real agent loop (section 7). Each tool call is one line. Claude's
reasoning appears as short text between them. The clarifying question appears here, mid-work, as a card
with suggested answers and a text box; the loop is paused until it is answered. A side column shows the
keyframes Claude used and a small live simulation. Failed attempts and Claude's fixes stay visible. Ends
with "Ready for you to review".

**3. Review.** The simulation fills the screen. On top of it: one plain-English status line ("Tube 2 of 6 ·
seating it in the reader · try 2 of 3") and the user's video in a corner, playing in step. A narrow rail of
four buttons opens one sidebar at a time:

- **Skill:** what it is for, the program with the running step highlighted, checks, what happens if
  something goes wrong.
- **Evidence:** what the user gave, what Claude assumed, how it was tested.
- **Log:** one line per event.
- **Stress test:** the policy-noise slider, "Run 20 times", and fault buttons (beats 5 and 6 live here).

A bottom bar holds a box to tell Claude what to change (which returns to screen 2), "Run again",
"Shuffle bench" and "Approve".

The flow is a loop: a correction on screen 3 reopens the agent loop on screen 2 with the existing skill.

## 3a. Visual design (locked 2026-12-04)

John chose these in order; each later choice refines the earlier one.

- **Not Claude's design language.** A product of its own that could sit beside Claude. Rejected: a
  Claude-like ivory, serif and clay look (reads as an imitation), plain default shadcn (looks like every
  new site), a dark stage, a glass look, a tinted Arc-style shell.
- **References John likes:** Spline (controls over a 3D view), Family (soft shapes, spring motion),
  Arc and Dia (warm, precise chrome).
- **Base look: "G2 Professional"** on the canvas. Light ground, white cards with hairline borders,
  16 px card radius, 10 px control radius, 44 px controls, Inter at weights 400 to 600, Geist Mono for
  code, underlined tabs, soft shadows only on floating elements.
- **Plain words first, code one tap away.** Program steps are numbered rows in plain language, each with
  a small tag carrying the real step name. The running step opens to show its code. A Steps / Code switch
  shows the whole `program.json`.
- **Brand palette 3 (green, tangerine, blue).** Each colour has a job:

| Role | Colour | Soft | Ink | Used for |
|---|---|---|---|---|
| Primary | `#0E7C5A` | `#E2F4EC` | `#0A5A41` | Logo mark, Approve, status pill, active tab, progress, fixed-motion step tags |
| Second | `#FF7A1A` | `#FFEDDD` | `#99400A` | The running step, "Not approved", learned-step tags |
| Third | `#2B6CB0` | `#E4EEF8` | `#1E4E80` | Sensing and logic step tags (read, branch) |
| Ground | `#F4F6F3` | | | Page background |
| Neutrals | `#111113` text, `#52525B` secondary, `#E4E4E7` borders, `#18181B` code blocks | | | |

  Open point: green is the brand colour, so pass and fail states need their own treatment (not plain
  green for success).

- **Build on shadcn/ui primitives, restyled.** Tailwind, Lucide icons, Motion for transitions,
  react-three-fiber with drei for the scene (replaces the earlier plain three.js choice). Versions and
  Vercel's AI Elements were recalled from memory and not checked.
- **Next step:** build the component kit (buttons, inputs, tabs, step rows, tags, code block, question
  card, tool-call line, status pill, drawers, tokens) in this style before the screens.

Canvas with every option tried: https://claude.ai/artifact/PXb49aUogBPYzL2cVbSfZb (private to John). The
chosen frame is "G2 colour 3: green, tangerine, blue". None of the canvas frames were checked by rendering.

## 4. Architecture

> **Superseded 2026-12-04 (John):** the simulator, executor, skill store and agent loop moved to a
> Python backend running MuJoCo, and every run is saved and replayable. The browser is a viewer.
> The rules below still hold. See the README for the current layout; the diagram and sections 7
> and 8 describe the earlier browser-side design.

```
Browser                                              Vercel routes            Claude
-------                                              -------------            ------
Agent loop   -- transcript + tool results ----------> /api/agent  -----------> next tool calls
  |-- tools run in the browser: frames, bench, ask the teacher, write skill, run simulation, compare
Skill store  (localStorage; export as a folder)
Executor     -- runs program.json step by step
  |-- classical primitives: move_to, pick, place, press   (inverse kinematics, joint interpolation)
  |-- learned primitive:    learned_skill                 (scripted noisy controller, stand-in)
  |-- checks:               sensor checks in code
  |-- on exhausted retries -- state + image + SKILL.md --> /api/recover ------> one approved recovery
Driver layer -- the only code that touches the arm; publishes reference.json (capabilities, limits)
Scene        -- three.js; ground-truth object poses
```

**Rules the code enforces**

- Only the driver layer moves the arm, and it rejects anything outside the limits in `reference.json`
  (workspace box, maximum speed).
- The executor never calls Claude except through `/api/recover`, and only after the step's retries are
  spent.
- A recovery is a choice from a fixed list. Claude cannot emit new motion at run time.
- A skill cannot run until Approve is pressed. Editing a skill clears the approval.

## 5. The skill folder

```
sort-samples/
  SKILL.md         intent: goal, preconditions, clarifications, recovery policy
  program.json     deterministic steps
  checks.json      named success conditions
  evidence/        keyframes, verification verdict, run history
```

**`SKILL.md` (example)**

```markdown
---
name: sort-samples
description: Read each sample tube and sort it into keep or discard.
---
## Goal
For each tube in the input rack: seat it in the reader, press start, and move it to the keep rack
if the reading is 0.5 or higher, otherwise to the discard rack.

## Taught by
One video (42 s) showing a single tube going to the keep rack.

## Clarifications
- Q: What decides which rack, and what happens otherwise?
  A: Keep if the reading is at least 0.5. Otherwise use the discard rack on the right.

## Preconditions
Input rack has at least one tube. Reader is empty. Target racks have a free slot.

## If something goes wrong
- Tube not seated after two tries: put it back in the input rack and skip it.
- Reader gives no reading: stop and call a person.
- A target rack is full: stop and call a person.
```

**`program.json` (shape)**

```json
{
  "for_each": "tube in input_rack",
  "steps": [
    { "op": "pick", "object": "tube" },
    { "op": "move_to", "target": "reader.above_slot" },
    { "op": "learned_skill", "instruction": "seat the tube in the reader",
      "target": "reader.slot", "timeout_s": 10, "success": "tube_seated",
      "retries": 2, "on_fail": "escalate" },
    { "op": "press", "target": "reader.start_button" },
    { "op": "read", "from": "reader.value", "into": "reading" },
    { "op": "pick", "object": "tube" },
    { "op": "branch", "if": "reading >= 0.5",
      "then": [ { "op": "place", "target": "keep_rack.free_slot" } ],
      "else": [ { "op": "place", "target": "discard_rack.free_slot" } ] }
  ]
}
```

Objects are named by role (`reader.slot`, `keep_rack.free_slot`), never by coordinates. Roles are bound to
positions when a run starts, which is why the skill survives a shuffled bench.

**Step types:** `pick`, `place`, `move_to`, `press`, `read`, `learned_skill`, `branch`, `for_each`.

**Checks:** `tube_seated` (reader's sample-present sensor), `gripper_holding`, `rack_slot_free`,
`reading_available`. All are code. The one perceptual check is the verify pass in beat 3.

**Approved recoveries:** retry the step, re-grasp and retry, return the tube and skip it, stop and call a
person.

## 6. The learned-skill stand-in

A scripted controller with the interface a real action model would have. No neural network runs.

- Each tick it reads the slot's true position from the scene, adds random error scaled by the policy-noise
  slider, moves the gripper 30% of the way sideways, and descends once the error looks small.
- At the rim, the true offset is compared with a 2 mm clearance: seated, tilted on the rim, or timed out.
- A tilted tube is a real scene state, so the sensor check fails and the retry has something to re-grasp.
- The screen labels it "simulated learned policy (stand-in for an action model such as π0)".

## 7. Calls to Claude

**Authoring is an agent loop** (decided 2026-12-04), not fixed calls. Claude gets tools and decides the
order; screen 2 shows each call as it happens.

| Tool | What it does | Runs where |
|---|---|---|
| `sample_frames` | Returns labelled keyframes from the video | Browser |
| `look_at_frame` | Returns one frame at a given time, full size | Browser |
| `read_document` | Returns the text of an uploaded protocol | Server |
| `list_bench` | Returns objects, roles and the driver's capabilities and limits | Browser |
| `ask_teacher` | Pauses the loop and shows a question; returns the answer | Browser |
| `write_skill` | Saves or patches `SKILL.md`, the program and checks | Browser |
| `run_simulation` | Runs the skill headless; returns the event log and a final render | Browser |
| `compare_with_video` | Returns the final render beside the video's last frame | Browser |

The simulator lives in the browser, so the loop is driven from the client: each turn posts the transcript
to `/api/agent`, which calls Claude and returns the next tool calls. A correction from screen 3 starts the
same loop with the current skill and the user's instruction (this replaces `/api/edit`).

**Run time is unchanged:** `/api/recover` is the only call, made after a step's retries are spent, and it
returns one approved recovery and a reason.

Model: `claude-opus-5-5`. Each bundled example has a recorded run that can be replayed if a live call
fails, labelled as a recording when shown.

**Evaluation (new).** Record about ten videos of tasks from 3 to 12 steps, run the loop on each, and report
how often the program is right by number of steps. This is first-hand evidence for the capability
prediction.

## 8. Stack and layout

Next.js on Vercel; plain three.js with `urdf-loader`; a UR5 model; box gripper; hand-written damped
least-squares inverse kinematics; `@anthropic-ai/sdk`. Passcode gate and a spend-capped key.

```
app/{page,working,review}    the three screens
app/api/{agent,recover}/route.ts
components/{Intake,AgentLog,QuestionCard,BenchView,Drawer}.tsx
agent/{tools,loop}.ts        tool definitions and the client-driven loop
sim/scene.ts                 bench, objects, shuffle
sim/ik.ts                    inverse kinematics
sim/driver.ts                reference.json, limit enforcement, primitives
sim/learned.ts               stand-in policy
runtime/executor.ts          program interpreter, checks, retries, escalation
runtime/skill.ts             schema, store, export
public/demos/                bundled videos and cached results
```

## 9. Build order

The budget is about 1.5 weeks, not six hours (recruiter's guidance, 2026-12-04). Order of work; day
estimates are guesses.

| Days | Work | Done when |
|---|---|---|
| 1–2 | Scaffold, deploy, arm and bench, inverse kinematics, driver, classical primitives | Arm sorts one tube from a hand-written program on a public link |
| 3 | Executor: branch, loop, checks, retries; shuffle; learned stand-in and tilted state | Same program works after shuffle; a tilt is caught and retried |
| 4–5 | Agent loop, tools, screen 2, the question card | A video produces a skill that runs |
| 6 | Screen 3: status line, synced video, drawers, correction loop, approval gate, recover route | All seven beats work |
| 7 | Record videos, run the evaluation, record replays | Results table exists |
| 8–9 | Polish the scene and motion, README, passcode, test as a stranger; write the two documents | Submission ready |

**Cut in this order:** compose (beat 7), fault buttons, synced video, Run 20 statistics.

**Never cut:** teach with a question, the readable skill, shuffle and re-run, one caught-and-retried
failure.

## 10. What John has to do himself

- Record two or three phone videos with props: marker pens as tubes, a mug as the reader, two trays. One
  for sorting, one for restocking.
- Create the repo and the Vercel project, and a spend-capped API key.

## 11. What the README must say

- Grasping is faked by attaching the tube to the gripper. There is no physics engine.
- Object positions come from the simulator, not from a camera.
- The learned step is a scripted stand-in with noise you control. Its success rates show the mechanism and
  are not evidence about real action models.
- The driver is shaped like a Model Hardware Standard driver and does not use the standard.
- Claude receives sampled frames, not video.
