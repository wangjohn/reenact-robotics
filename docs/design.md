# Reenact: early vision (rough draft)

Written 2026-12-04, cut down 2026-12-05. This is an early sketch of the product, not a spec. The
backend is still changing, so this file says nothing about how the code is laid out; [architecture.md](architecture.md)
covers that. `research-and-requirements.md` holds the survey, market and product requirements.

## 1. What it is

A web app where you teach a simulated robot arm a tabletop task by showing it a video. Claude watches
the video, builds a simulated scene to match, asks when something is unclear, tests its work in simulation, and writes a skill: a readable folder
holding the intent, a program, and checks. Today the skill runs mostly as code, survives a rearranged
bench, and calls Claude only when something goes wrong that the program can't handle. The skill is the
part meant to last: as models get more reliable, they run more of its steps and the program becomes the
fallback.

**The first tasks.** Put a pen in a tray, sort blocks by color, pack a kit, stack blocks, build a
Jenga tower. One arm, a tabletop, rigid things. (The first version was a single lab task: sorting
sample tubes by a reader's value. The demo beats below still use it as their example.)

**Principles**

- Things are named by role (`tray`, `kit_tray.spot_2`), never by table coordinates, so a skill
  survives a shuffled scene.
- Today the program is code. Claude is called at run time only after a step's retries are spent, and it
  can only choose from a fixed list of approved recoveries.
- The skill outlasts that split. Its intent, roles and checks do not depend on who carries a step out,
  so a step can move from the program to the model once the model passes the step's checks as often as
  the code does. This handover is planned, not built.
- Only the driver moves the arm, and it enforces the limits.
- A skill is for verification runs only until a person approves it. Editing it clears the approval.

## 2. The demo, beat by beat

| # | Beat | What the viewer sees | What it proves |
|---|---|---|---|
| 1 | Teach | Pick a bundled video. Keyframes appear. Claude asks: "The video shows the tube going to the left rack after the reading. What decides that, and what happens otherwise?" You answer. | One demonstration underdetermines intent; an apprentice asks |
| 2 | Save | The skill appears in three tabs: intent, program, checks | Output is readable and editable, not weights |
| 3 | Verify | The arm runs the skill in simulation. Claude compares what the run changed with what the video changed from its first frame to its last, and gives a verdict | Self-checking before a human approves |
| 4 | Reuse | Press "Shuffle bench". Racks and reader move. The same skill runs correctly | Skill, not replay |
| 5 | Fail and recover | The learned "seat tube" step leaves the tube tilted. The check fails, the program retries. When retries run out, Claude reads the intent and picks an approved recovery | Today code runs the routine steps; the model handles exceptions |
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
- **Brand palette 3 (green, tangerine, blue).** Each color has a job:

| Role | Color | Soft | Ink | Used for |
|---|---|---|---|---|
| Primary | `#0E7C5A` | `#E2F4EC` | `#0A5A41` | Logo mark, Approve, status pill, active tab, progress, fixed-motion step tags |
| Second | `#FF7A1A` | `#FFEDDD` | `#99400A` | The running step, "Needs review", learned-step tags |
| Third | `#2B6CB0` | `#E4EEF8` | `#1E4E80` | Sensing and logic step tags (read, branch) |
| Ground | `#F4F6F3` | | | Page background |
| Neutrals | `#111113` text, `#52525B` secondary, `#E4E4E7` borders, `#18181B` code blocks | | | |

  Open point: green is the brand color, so pass and fail states need their own treatment (not plain
  green for success).

Canvas with every option tried: https://claude.ai/artifact/PXb49aUogBPYzL2cVbSfZb (private to John). The
chosen frame is "G2 color 3: green, tangerine, blue". None of the canvas frames were checked by rendering.

## 4. The learned-skill stand-in

Some steps (seating a tube) are the kind a learned action model would do. The prototype uses a
scripted controller with the same interface and noise you control. No neural network runs. The
screen labels it "simulated learned policy (stand-in for an action model such as π0)". Its success
rates show the mechanism and are not evidence about real action models.

## 5. Claude's role

**Authoring is an agent loop.** Claude gets tools (sample frames from the video, look at one frame,
read an uploaded document, list the bench, ask the teacher, write the skill, run a simulation,
compare the result with the video) and decides the order. Screen 2 shows each call as it happens.

**At run time**, today, Claude is called only to pick an approved recovery. Later the model runs the
steps it passes the checks on, and the program is the fallback.

**Evaluation (planned).** Record about ten videos of tasks from 3 to 12 steps, run the loop on each,
and report how often the program is right by number of steps. This is first-hand evidence for the
capability prediction.

## 6. Open questions

- Decided 2026-12-05: Claude builds the scene from the video and goes straight on; the scene is the
  first thing the teacher sees, and they can correct it or stop while Claude works.
- Decided 2026-12-05: no real action model for now; the stand-in stays.
- How well does Claude estimate a scene from a phone video? Untested.
- Playing Jenga (pulling blocks out) needs pushing and a friction grasp.

## 7. Known limits to state plainly

- Object positions come from the simulator, not from a camera.
- Grasping is an attachment from straight above, not friction. Things themselves are real physics bodies.
- The learned step is a scripted stand-in.
- The driver is shaped like a Model Hardware Standard driver and does not use the standard.
- Claude receives sampled frames, not video.
