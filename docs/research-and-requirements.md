# Robot apprentice: survey, requirements, and what "really good" looks like

Written 2026-12-03 for the Anthropic Labs take-home. Working notes, not the submission.

**Sourcing.** "Checked" means the page was read directly, in this session or in the first-customer side
chat (which read four Anthropic pages). Everything else was read by a research agent or comes from search
summaries; re-read any source before citing it in the submission. All lab benchmark numbers are
self-reported.

**Decision (John, 2026-12-03):** position the product as the teaching layer on top of MHS, not a standalone
"Claude Robotics". Stack: MHS connects the hardware, Agent Skills package the result, and the product turns
a person's demonstration into a verified skill.

## 1. The one-paragraph position

Anthropic has already built the hardware interface: the Model Hardware Standard (MHS), a research preview
that lets agents operate lab and factory devices, with enforced safety limits and deterministic code files
for anything fast. What is missing is how a non-programmer gets a task into that system. The apprentice is
that teaching layer: show it a video, answer one question, get a readable skill that is checked in
simulation and still works when the bench is rearranged.

## 2. Survey

### 2.1 Anthropic's own work (the strongest "why Anthropic" material)

| Item | What it says | Status |
|---|---|---|
| [Model Hardware Standard](https://www.anthropic.com/news/model-hardware-standard-research-preview), Aug 2026 | Standard driver per device; a reference file lists capabilities and enforced safety limits; agent reaches devices by MCP, command line or code files; agent packages long or fast work as deterministic scripts. Model-agnostic, to be open-sourced. | Checked |
| MHS partners | Genentech, University of Washington, Carnegie Mellon, HHMI Janelia (projects). Tecan is adding support for Fluent liquid handlers. Universal Robots "has had early access… and plans to add support" (say "plans to", not "supports"). Doosan Robotics is testing it on arms. Also Automata, QIAGEN, Danaher, AWS, Hugging Face. | Checked |
| MHS gaps | Comes from the Beneficial Deployments team, not Labs. Not yet open-sourced. Says Claude "learns about the physical world through text and images"; nothing on video, demonstrations or simulation. | Checked |
| [How Claude performs on robotics tasks](https://www.anthropic.com/research/claude-plays-robotics), Jul 2026 | Direct low-level manipulation completes 0–5.5% of tasks. The most consistent gains between model generations are on high-level interfaces (writing controllers, supervising a pretrained policy). Best supervisors close most of the gap to the policy alone and add uplift on tasks the policy can't do. | Checked |
| Same study | "Real-time control would require roughly 83 Hz; current non-reasoning inference runs at ~0.2-0.4 Hz." | Checked |
| [Project Fetch](https://www.anthropic.com/research/project-fetch-robot-dog), Nov 2025 | Non-roboticists with Claude did 7 of 8 robot-dog tasks vs 6 of 8, in about half the time. | Agent-read |
| [Project Fetch phase two](https://www.anthropic.com/research/project-fetch-phase-two), Jun 2026 | Opus 4.7 in Claude Code, unaided: 9 min 35 s on the four shared tasks vs 181 min (team with Claude) and 361 min (team without). Precise ball manipulation and autonomous fetching failed. | Checked |
| [Vision docs](https://platform.claude.com/docs/en/build-with-claude/vision) | Images only, no video input; coordinates are "approximate". Up to 600 images per request (100 on 200k-context models). | Checked |
| Fable 5.2 launch page | RoboDojo Sim 64.9% vs 27.6% for the previous Fable. Control method not stated. | Agent-read |

### 2.2 Research closest to the idea

- **LongVIL** ([arXiv 2509.05368](https://arxiv.org/html/2509.05368)): video to code over seven atomic
  functions with a reflection pass. Exact match 0.81 for 1–4 actions, 0.25 for 9–18 actions. 17 of 20 tasks
  on a real UR5e; failures were mostly gripper misalignment.
- **SeeDo** ([arXiv 2410.08792](https://arxiv.org/html/2410.08792)): human video to pick-and-place plan.
  21.6–60.5% exact-plan success by task type. Uniform frame sampling scored 0%; keyframe selection matters.
  Spatial errors dominate.
- **Gemini Robotics ER 2** (Google, Jul 2026): a "brain" model that takes video natively, finds moments in
  video at 91.3%, and hands motion to an action model. Preview API.
- **Pattern:** short tasks work, long ones don't yet; "which object" and spatial relations are the main
  errors; keyframes plus a verify pass are what help.

### 2.3 Products

| Who | What they do | Why it matters |
|---|---|---|
| Standard Bots "Agent" | Chat that asks questions and builds a routine; own arms only | Closest on the apprentice interaction; no video |
| Trener Robotics (Acteris) | Chat to job on UR, ABB, FANUC; sold through 15+ integrators | Closest on existing cobots; narrow to machine tending |
| Skild S1 | Human video as a prompt to a neural policy, about 66% per-step success | Same input, opposite output: opaque policy, not a program |
| FANUC + Google, KUKA, Vention, ABB, Mbodi | Language or voice to robot program, demo or announced | Language-to-program is no longer whitespace |
| Google (Gemini Robotics-ER 2, Intrinsic Flowstate) | Native video input plus a skill-based robot builder, now in one company | The biggest threat; likely to ship on Gemini-partnered arms first |
| RoboTwin, Hirebotics | Instrumented or phone-based demonstration for painting | Demonstration-to-program exists per application |
| Opentrons AI | Chat to liquid-handler protocol, shipping | Lab scripting by language is crowded |
| Medra, Lila, Ginkgo | Run their own autonomous labs | Services, not tools for a lab's own bench |
| READY Robotics (ForgeOS) | Vendor-neutral no-code layer; shut down Aug 2024 | Robot makers resisted a neutral layer |

Hand-guiding on cobots records waypoints and paths, not intent; conditionals and vision are added by hand.

**Do not claim:** nobody does natural-language cobot programming; nobody learns from human video; LLMs
don't talk to UR arms (community MCP servers exist).

**Defensible whitespace:** ordinary video as the task spec, compiled to a readable, editable,
simulation-checked program, on equipment the customer already owns, that re-grounds when the scene changes.
No shipped product was found combining these. It is a feature gap more than a moat: the moat argument is
MHS distribution plus the skill library a site accumulates.

### 2.4 Market facts (all agent-read)

- 5.08M industrial robots operating in 2025; about 66,000 cobots installed that year (IFR).
- Integration cost rules of thumb run 1.5–6x robot price; the cited studies are from 2014–2016.
- Evidence that changeover blocks small manufacturers is qualitative only. No recent survey quantifies it.
- Under ISO 10218:2025 the application risk assessment sits with the integrator, which is the end user if
  it integrates itself.

## 3. Buyer and market

**Decision (John, 2026-12-04): research labs are the first customer.** Test benches at device and
electronics makers are the second segment and the bridge into manufacturing. In both, the owner of the equipment is the
buyer, and the channel is the MHS preview plus device makers adding support.

| | Test benches (side chat's pick) | Research labs (this session's pick) |
|---|---|---|
| Who | Validation labs and test-station or fixture loading at device and electronics makers | Bench scientists running multi-instrument workflows, arm moving labware between devices |
| For | Thinly served; tasks change with every product revision; one demo shows only the pass path, so the clarifying question ("what if it fails?") is natural | This is what the named MHS partners do (Genentech's assay spans a liquid handler, an arm and a plate reader); standard labware makes re-grounding tractable; slow cycles tolerated |
| Against | These users can often already write Python and say test coverage is their pain; Mobot (2022) sold "record a video, get a robot test" and delivered it with human staff | Slow grant budgets; most lab work is liquid handling, where chat-to-protocol is crowded (Opentrons) |

Why labs: the "can't program" user is real there and the MHS partners are named labs. The test-bench user
who already writes Python undercuts the core pitch unless the user is the technician, not the test
engineer. The prototype keeps the test bench's mechanics (a branch on a result) in a lab setting.

**Dropped:** contract packing and kitting of soft items (a grasping problem with AI-picking incumbents),
3D-print farms (one fixed task), palletizing, machine tending, bin picking, welding paths.

**Size and revenue.** No trustworthy market size was found for either segment. Approved skills run without
the model, so token revenue is small; pricing would be per seat or per cell, justified by re-teaching on
every task change.

**Where John's "shop that owns the robot" holds and where it doesn't.** It holds in labs. In factories the
shop is the user, but integrators own the safety sign-off, the customer relationship and the engineering
hours; Trener and Jacobi both sell through them. Manufacturing is the expansion path, entered through
integrators and Universal Robots' MHS support, starting with kitting and pick-place re-teach, not machine
tending (where four competitors converge).

**Strongest objection:** MHS could make this a feature Anthropic ships inside Claude Code, not a product.
Answer: that is an argument for Labs building it, and the take-home asks for an Anthropic product.

## 4. Capability prediction (draft)

> By December 2027, a general frontier model given a sub-two-minute human demonstration video and one
> clarifying answer will write a correct program over a fixed primitive library for tabletop tasks of up to
> ten steps, at least 90% of the time within two simulation-checked attempts, with no robot-specific
> training.

- **Signals:** LongVIL's 0.81 on short tasks with a 2024 model; high-level robot control improving every
  Claude generation; Project Fetch going from 2x uplift with humans to Claude alone in ten months; Google
  showing reliable moment-finding in video; MHS already using "agent writes code, device runs it".
- **Readiness today:** workable to about four steps; not yet at ten; no native video in Claude.
- **Limits:** spatial precision, contact-rich tasks, progress estimation, sim-to-real.
- **How it could be wrong:** spatial reasoning plateaus; long-sequence accuracy stays low; in-context action
  models (Skild S1) make programs unnecessary.

## 5. Product requirements

**Teach**
1. Accept a phone video plus a prompt. Select keyframes; do not sample uniformly.
2. Ask at least one clarifying question when the demonstration is ambiguous (by color or by position?
   does order matter? what volume?).
3. State what it cannot do and why, instead of producing a wrong program.

**Skill**
4. Output a folder: demo video, readable program over primitives, preconditions, success check, the
   clarifications given. Objects are referred to by role or attribute, never by coordinates.
5. Editable in plain language and by hand; versioned; composable with other skills.

**Verify**
6. Run in simulation, compare the result with the demonstration's end state, repair, and show the diff.
7. Human approval before any hardware run.

**Run**
8. Today an approved skill runs mostly as a program, and the model is called only on an unhandled
   exception. As models get reliable, steps move from the program to the model, with the program as the
   fallback. The skill's checks decide when a step moves.
9. Graduated autonomy: simulation only, then step-through at reduced speed, then unattended.

**Answers to the six questions the EM will ask**

| Question | Answer |
|---|---|
| Locating objects outside a simulator | The model names the object and gives an approximate point. A calibrated camera and conventional pose estimation give the grasp pose. In labs, labware definitions and deck positions do most of this. |
| Grasp failure | Primitives return success or failure from gripper sensing. Retry and abort branches are written into the skill at teaching time. |
| Between slow model calls | The existing motion planner and servo loop. Models run at about 0.3 Hz against about 83 Hz needed, and MHS code files exist for this reason. |
| Safety and responsibility | Limits are enforced by the device (the MHS reference file), not the model. A human approves a readable program. The deployer keeps the risk assessment. |
| Sim-to-real | Simulation checks logic (order, objects, end state), not contact physics. First real runs are supervised and slow. |
| Why not an action model | No robot data, an inspectable artifact, available by public API today. Use an action model as one primitive where dexterity needs it. The skill does not change when a model takes over more of its steps. |
| Isn't this just MHS plus a prompt? | The new parts are video as the specification and checking the result against the demonstration. MHS's own page names text and images as Claude's only window on the physical world. |
| Where is revenue if skills use few tokens today? | Per bench per month to start; value recurs with every task change. Usage grows as the model runs more of each skill. |
| What if Google ships it first? | Likely on Gemini-partnered arms. The defense is a vendor-neutral standard and a readable output a site can approve and keep. |

## 6. Prototype requirements (4–6 hours)

**Must**
- Public link, passcode-gated, spend-capped key. Next.js on Vercel, three.js, UR5 model, hand-written
  inverse kinematics, grasping faked by parenting. No physics engine.
- Scene: a lab bench with the test bench's mechanics. The arm takes a sample tube from a rack, loads it
  into a reader, presses start, and moves it to a "keep" or "discard" rack depending on the reading.
  Primitives: pick, place, press. The demo video shows only one outcome, so the clarifying question is
  what to do on the other.
- The simulated UR5 is exposed to Claude as a small set of driver tools shaped like an MHS driver
  (capabilities and enforced limits in a reference file). The README says it stands in for one and does
  not use MHS.
- Two or three bundled demo videos; 8–12 labeled keyframes sent to Claude with a scene description.
- Beat 1, teach: Claude asks one disambiguating question, then returns a program as structured output.
- Beat 2, save: a readable skill (markdown plus JSON) shown on screen.
- Beat 3, reuse: shuffle the scene and re-run the same skill successfully.
- One verify pass: render, compare with the demo's final frame, show Claude's verdict.
- A cached known-good program per bundled video, so a bad model run cannot sink the demo.

**Should**
- Compose two skills from a prompt. Edit a skill in plain language. One case where verify catches a real
  error and repairs it.

**Cut first:** video upload, streaming, gripper mesh, multi-round repair.

**Say plainly in the README:** grasping is faked, there is no physics, object positions come from the
simulator, and frames stand in for video.

## 7. What a really good version looks like

- **Ten minutes from video to an approved skill**, taught by the person who does the task.
- **It asks the right question.** One demonstration underdetermines intent; a good apprentice finds the
  ambiguity that matters and asks only that.
- **It knows its limits.** It declines tasks outside its primitives and says which step is the problem.
- **Correction is cheap.** "No, the other rack" or a second video updates the skill; the skill keeps a
  history of what it was told.
- **Skills outlive the scene and the device.** The same skill re-grounds on a rearranged bench and ports to
  another MHS device with the same capabilities.
- **Trust is earned and visible.** Each skill carries its record: runs, interventions, failures. Autonomy
  rises with that record.
- **A site's skill library compounds.** New tasks are mostly compositions of old ones; this is the moat.
- **Hybrid where needed.** Dexterous steps call an action model as a primitive inside a program a human can
  still read.

**Metrics:** time to first approved skill; share of skills that pass on a rearranged scene without
re-teaching; interventions per hundred runs; share of new tasks built from existing skills.

## 8. Open items

- Where the take-home code repo lives (not in this repo).
- Re-read the agent-read sources before quoting numbers in the submission.
