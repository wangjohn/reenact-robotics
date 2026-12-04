# Reenact Robotics

Teach a simulated lab robot a task by showing it a video. Claude watches the video, asks when
something is unclear, tests its work in simulation, and writes a **skill**: a readable folder holding
the intent, a deterministic program, and checks. The skill runs with no model in the loop, survives a
rearranged bench, and calls Claude only when something goes wrong that the program can't handle.

The first task: an arm takes a sample tube from the input rack, seats it in a reader, presses start,
and moves it to the keep or discard rack depending on the reading.

- [docs/design.md](docs/design.md) is what gets built: the demo beats, screens, architecture, skill
  format and build order.
- [docs/research-and-requirements.md](docs/research-and-requirements.md) holds the survey, market
  and product requirements.

## Run it

```bash
npm install
cp .env.example .env.local   # add ANTHROPIC_API_KEY (or run `ant auth login`)
npm run dev                  # http://localhost:3000
npm test                     # the executor, driver and skill rules
```

Without credentials everything except teaching works: on the first screen choose
**Open the hand-written skill** to go straight to review, then run it, shuffle the bench, and open
the stress test.

## How it is laid out

```
app/{page,working,review}      the three screens: Show, Claude works, Review
app/api/{agent,recover}        the only two calls to Claude
agent/                         tool definitions, the browser-driven loop, keyframe sampling
runtime/skill.ts               skill schema, store, export
runtime/executor.ts            program interpreter: checks, retries, escalation
sim/scene.ts                   the bench, objects, shuffle
sim/driver.ts                  the only code that moves the arm; publishes limits and enforces them
sim/learned.ts                 the learned-policy stand-in
skills/sort-samples/           the hand-written reference skill
components/                    the component kit and the 3D bench view
```

## Rules the code enforces

- Only the driver moves the arm, and it rejects anything outside its published limits.
- The executor never calls Claude except through `/api/recover`, and only after a step's retries
  are spent.
- A recovery is a choice from a fixed list. Claude cannot emit motion at run time.
- An unapproved skill only runs as a verification run. Editing a skill clears its approval.

Each of these has a test in `tests/executor.test.ts`.

## What is simulated

- Grasping is faked by attaching the tube to the gripper. There is no physics engine.
- Object positions come from the simulator, not from a camera.
- The learned step is a scripted stand-in with noise you control. Its success rates show the
  mechanism and are not evidence about real action models.
- The driver is shaped like a Model Hardware Standard driver and does not use the standard.
- Claude receives sampled frames, not video.

## Not built yet

This is the scaffold. Still to do, in the order of the design doc:

- The arm itself: a UR5 model and inverse kinematics. Today a floating gripper moves along the
  driver's path.
- Bundled demo videos and recorded agent runs to replay when a live call fails.
- The agent loop has not been run against the live API yet. It builds and fails cleanly without
  credentials; its tools are exercised only through the screens.
- Video in step with the simulation, composing skills, pass and fail colours, the evaluation over
  ten videos.
