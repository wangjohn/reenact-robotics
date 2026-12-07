"""The authoring loop. Claude gets tools and decides the order; every tool runs
here on the server, beside the simulator. The transcript is append-only.

A session lives in its database row, not in this process. After every step the loop saves
what it would need to carry on (a checkpoint), and the teacher's answers, notes and Stop are
written to the row for the loop to read. The server running a session holds a lease on it:
its name and a heartbeat. When the heartbeat stops, any server takes the session over and
redoes the step that was cut short."""

from __future__ import annotations

import base64
import contextlib
import contextvars
import hashlib
import json
import logging
import os
import threading
import time
import uuid
import zlib
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import anthropic
import numpy as np
from PIL import Image
from pydantic import BaseModel, ValidationError
from sqlalchemy import or_, select, update

from .. import db, service, spend
from ..runtime.executor import RecoverRequest, policy_recover
from ..runtime.skill import RECOVERIES, RECOVERY_LABELS, Recovery, SkillInput, skill_markdown
from ..sim.driver import REFERENCE
from ..sim.scene import SceneSpec
from ..sim.world import World
from ..viewer import CAMERAS, render
from . import frames, ground
from .prompt import AGENT_SYSTEM, MATCH_SYSTEM, MODEL, MOVES_SYSTEM, RECOVER_SYSTEM, TOOLS

MAX_TURNS = 40
EFFORT = os.environ.get("REENACT_EFFORT", "high")  # for teaching; the evals compare others
ANSWER_WAIT = 600  # seconds Claude waits for an answer before carrying on with its best guess
POLL = 1.0  # seconds between looks at the row while waiting for that answer

WORKER = uuid.uuid4().hex  # this server, as written on the sessions it is running
HEARTBEAT = 15  # seconds between this server's signs of life
STALE = 60  # a session whose server has been silent this long is taken over
running: set[int] = set()  # the sessions with a thread in this process

TOOL_LABELS = {
    "sample_frames": "Picking keyframes from the video",
    "look_at_frame": "Looking closely at the video",
    "read_document": "Reading the protocol",
    "measure_table": "Measuring where things are",
    "build_scene": "Building the scene",
    "look_at_scene": "Looking at the scene",
    "ask_teacher": "Asking you a question",
    "write_skill": "Writing the skill",
    "run_simulation": "Running it in simulation",
}


def client() -> anthropic.Anthropic:
    return anthropic.Anthropic()


def _text(value) -> dict:
    return {"type": "text", "text": value if isinstance(value, str) else json.dumps(value, indent=2)}


def _image(image) -> dict:
    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": frames.jpeg_b64(image)}}


class ToolError(Exception):
    pass


class _Match(BaseModel):
    matches: bool
    differences: str


class _Moves(BaseModel):
    done: list[int | None]  # for each keyframe in order: the robot's first n moves are what it shows done, or None when it shows no table the robot has


ToolResult = tuple[list[dict], str, dict]


class Stopped(Exception):
    """The teacher pressed Stop."""


class Lost(Exception):
    """Another server has taken this session over, so this one must leave it alone."""


def since_start(row: db.Session) -> float:
    """Seconds since the session began, from its row, so any server tells the same time."""
    created = row.created_at if row.created_at.tzinfo else row.created_at.replace(tzinfo=UTC)  # SQLite drops the zone
    return round((datetime.now(UTC) - created).total_seconds(), 1)


class AgentSession:
    def __init__(self, session_id: int):
        self.id = session_id
        with db.SessionLocal() as s:
            row = s.get(db.Session, session_id)
            self.prompt, self.correction = row.prompt, row.correction
            self.video, self.video_name, self.protocol = row.video_path, row.video_name, row.protocol
            self.scene_id, self.skill_id = row.scene_id, row.skill_id or row.base_skill_id
            state = row.state  # empty for a new session, the last checkpoint for one picked up after a restart
            self.keyframes: list[float] = [k["t"] for k in row.keyframes]
        self.dir = db.DATA_DIR / "sessions" / str(session_id)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.skill_scene: int | None = state.get("skill_scene")  # the scene the current skill was saved for
        self.video_checks: dict[str, dict] = state.get("video_checks", {})  # "start", "end" and "moves": whether the simulation matched the video there
        self.images = state.get("images", 0)
        self.notes_read = 0  # how much of the inbox this step has used; the checkpoint clears that much
        self.answer_read = False
        self.entry = 0  # the log line of the tool that is running

    # --- the row: the log the teacher watches, and what the teacher sends -------------

    @contextlib.contextmanager
    def row(self) -> Iterator[db.Session]:
        """The session's row, for reading and changing. Only the server that holds the lease may touch it."""
        with db.locked(self.id) as row:
            if row.worker != WORKER:
                raise Lost
            yield row

    def _update(self, **fields) -> None:
        with self.row() as row:
            for key, value in fields.items():
                setattr(row, key, value)

    def log(self, kind: str, text: str, **extra) -> int:
        with self.row() as row:
            # t: seconds since teaching started, so the page can say how long each stage took
            entry = {"id": len(row.log) + 1, "kind": kind, "text": text, "t": since_start(row), **extra}
            row.log = [*row.log, entry]
            return entry["id"]

    def update_log(self, entry_id: int, **patch) -> None:
        with self.row() as row:
            row.log = [{**e, **patch} if e["id"] == entry_id else e for e in row.log]

    def stop_if_asked(self) -> None:
        with self.row() as row:
            if row.inbox.get("stop"):
                raise Stopped

    def new_notes(self) -> list[str]:
        """Corrections the teacher sent since the last look."""
        with self.row() as row:
            notes = row.inbox.get("notes", [])[self.notes_read:]
        self.notes_read += len(notes)
        return notes

    def save_image(self, image) -> str:
        self.images += 1
        name = f"image-{self.images}.jpg"
        image.convert("RGB").save(self.dir / name, "JPEG", quality=82)
        return name

    def picture(self, views: list) -> dict:
        return {"image": self.save_image(views[0])} if views else {}

    def scene(self) -> SceneSpec:
        if not self.scene_id:
            raise ToolError("There is no scene yet. Call build_scene first.")
        return service.scene_spec(self.scene_id)

    @staticmethod
    def views(world: World) -> list:
        """Pictures of the world from each camera. Empty when the server has no OpenGL."""
        return [image for image in (render(world, camera) for camera in CAMERAS) if image is not None]

    def judge(self, world: World, views: list, said: str, frame) -> dict:
        """A second Claude, which sees only the pictures, judges whether the simulated table is arranged as the video frame shows."""
        spend.check(spend.GRACE)
        response = client().messages.parse(
            model=MODEL,
            max_tokens=4000,
            system=MATCH_SYSTEM,
            output_config={"effort": "low"},
            output_format=_Match,
            messages=[{"role": "user", "content": [_text({"things": world.describe()}), _text("The simulation, from the front and from above:"),
                                                   *map(_image, views), _text(said), _image(frame)]}],
        )
        spend.record(response, self.id)
        return response.parsed_output.model_dump()

    def check_against_video(self, moment: str, world: World, views: list) -> tuple[list[dict], dict]:
        """Judges whether the simulated table matches the video's first ("start") or last ("end") frame.
        Returns (content for Claude, what to add to the log line)."""
        self.video_checks.pop(moment, None)
        if not self.video or not views:
            return [], {}
        which = "first" if moment == "start" else "last"
        said = f"The {which} frame of the video:"
        try:
            _, frame = frames.frame_at(self.video, 0 if moment == "start" else float("inf"))
            check = self.video_checks[moment] = self.judge(world, views, said, frame)
        except Exception:  # noqa: BLE001 - the check is a second opinion; teaching goes on without it
            return [], {}
        verdict = f"matches the video's {which} frame" if check["matches"] else f"does not match the video's {which} frame:\n{check['differences']}"
        # The page shows the video's frame beside the simulation's picture.
        return [_text(said), _image(frame), _text(f"A separate check found that the simulation {verdict}")], {"check": {**check, "moment": moment, "frame": self.save_image(frame)}}

    def check_moves(self, run: db.Simulation) -> tuple[list[dict], dict]:
        """Checks the run against the video move by move, not only at the end. A second Claude says how many of the run's
        moves the person has finished at each keyframe; the simulation is then judged at each move that a keyframe shows done.
        The last move is left to the check of the last frame. Returns (content for Claude, what to add to the log line)."""
        self.video_checks.pop("moves", None)
        moves = [e for e in run.events if e["type"] == "step_ok" and e.get("op") == "place"]
        with db.SessionLocal() as s:
            keyframes = s.get(db.Session, self.id).keyframes[1:-1]  # the first and last frames have checks of their own
        if not self.video or len(moves) < 2 or not keyframes or run.frames is None:
            return [], {}
        pictures = {k["image"]: Image.open(self.dir / k["image"]) for k in keyframes}
        try:
            spend.check(spend.GRACE)
            listed = "\n".join(f"{n}. {move['detail']}" for n, move in enumerate(moves, 1))
            response = client().messages.parse(
                model=MODEL, max_tokens=2000, system=MOVES_SYSTEM, output_config={"effort": "low"}, output_format=_Moves,
                messages=[{"role": "user", "content": [_text(f"The robot's moves, in order:\n{listed}"),
                                                       *[b for k in keyframes for b in (_text(f"t = {k['t']:.1f} s"), _image(pictures[k["image"]]))]]}],
            )
            spend.record(response, self.id)
            done = response.parsed_output.done
        except Exception:  # noqa: BLE001 - a second opinion, as above
            return [], {}
        if len(done) != len(keyframes):  # out of step with the keyframes, so no answer can be trusted
            return [], {}
        # The latest keyframe of each move. The last move of a finished run is the last frame's check.
        last = len(moves) - (run.status == "completed")
        shown = {n: k for k, n in zip(keyframes, done, strict=True) if n is not None and 1 <= n <= last}
        poses = np.frombuffer(zlib.decompress(run.frames), np.float32).reshape(-1, run.n_bodies, 7)
        tasks = []
        for n, keyframe in sorted(shown.items()):
            world = World.restore(run.initial_state)
            world.pose_things(poses[max(moves[n - 1]["frame"] - 1, 0)])
            views = self.views(world)
            if views:
                tasks.append((n, keyframe, world, views))

        def judge(task):
            _, keyframe, world, views = task
            try:
                return self.judge(world, views, f"The video at {keyframe['t']:.1f} s:", pictures[keyframe["image"]])
            except Exception:  # noqa: BLE001
                return None

        with ThreadPoolExecutor(4) as pool:  # each in its own copy of the context, which says whose spending it is
            verdicts = list(pool.map(lambda task: contextvars.copy_context().run(judge, task), tasks))
        checks, content = [], []
        for (n, keyframe, _, views), verdict in zip(tasks, verdicts, strict=True):
            if verdict is None:
                continue
            checks.append({"move": n, "of": len(moves), "what": moves[n - 1]["detail"], "t": keyframe["t"], **verdict,
                           "frame": keyframe["image"], "image": self.save_image(views[0])})
            line = f"Move {n} ({checks[-1]['what']}) against the video at {keyframe['t']:.1f} s: "
            if verdict["matches"]:
                content.append(_text(line + "matches."))
            else:
                content += [_text(line + f"does not match:\n{verdict['differences']}\nThe video then, and the simulation after that move:"),
                            _image(pictures[keyframe["image"]]), *map(_image, views)]
        if not checks:
            return [], {}
        self.video_checks["moves"] = [{k: c[k] for k in ("move", "what", "t", "matches", "differences")} for c in checks]
        intro = "A separate check also compared the table after each move with the moment of the video that shows it. If a difference comes from a slip in the video, do not copy it:"
        return [_text(intro), *content], {"moves": checks}

    # --- tools -------------------------------------------------------------------

    # Each tool returns (content for Claude, a short summary for the log, more fields for the log line such as its picture).

    def run_tool(self, name: str, args: dict) -> ToolResult:
        if name not in TOOL_LABELS:
            raise ToolError(f'Unknown tool "{name}"')
        return getattr(self, f"tool_{name}")(args)

    def tool_sample_frames(self, args: dict) -> ToolResult:
        if not self.video:
            raise ToolError("No video was provided. Work from the teacher's prompt and the scene.")
        overview, picked = frames.sample(self.video, int(args["max_frames"]) if args.get("max_frames") else None)
        names = [self.save_image(image) for _, image in picked]
        self.keyframes = [round(t, 2) for t, _ in picked]
        self._update(keyframes=[{"t": t, "image": n} for t, n in zip(self.keyframes, names)])
        content = [_text("The whole video at evenly spaced moments, each with its time in the corner:"), _image(overview),
                   _text("Keyframes, at the still moments between movements:"),
                   *[block for t, image in picked for block in (_text(f"t = {t:.1f} s"), _image(image))]]
        return content, f"{len(picked)} frames", {"image": self.save_image(overview)}

    def tool_look_at_frame(self, args: dict) -> ToolResult:
        if not self.video:
            raise ToolError("No video was provided.")
        start = float(args["time_s"])
        if args.get("end_s") is None:
            t, image = frames.frame_at(self.video, start)
            return [_text(f"t = {t:.1f} s"), _image(image)], f"{t:.1f} seconds in", {"image": self.save_image(image)}
        end = float(args["end_s"])
        if end <= start:
            raise ToolError("end_s must be after time_s.")
        moments = frames.frames_between(self.video, start, end, min(max(int(args.get("count") or 8), 2), 8))
        span = f"{moments[0][0]:.1f} s to {moments[-1][0]:.1f} s"
        grid = frames.sheet(moments, frames.GRID_EDGE, 4)
        said = f"{len(moments)} moments from {span}, each with its time in the corner" if len(moments) > 1 else f"Only one frame there, at {moments[0][0]:.1f} s"
        return [_text(f"{said}:"), _image(grid)], span, {"image": self.save_image(grid)}

    def tool_measure_table(self, args: dict) -> ToolResult:
        if not self.video:
            raise ToolError("No video was provided.")
        t, image = frames.frame_at(self.video, float(args.get("time_s") or 0))
        corners, points = args.get("corners"), args.get("points") or {}
        try:
            found = ground.measure(corners, points, image.size, args.get("size") or ground.LETTER, args.get("center") or ground.CENTER)
        except (ValueError, TypeError) as error:
            raise ToolError(f"Could not measure: {error}") from error
        marked = ground.mark(image, corners, points)
        return [_text(f"The frame at t = {t:.1f} s with your points marked. Check each one sits where its thing touches the table:"),
                _image(marked), _text(found)], f"{len(found)} things", {"image": self.save_image(marked)}

    def tool_read_document(self, args: dict) -> ToolResult:
        if not self.protocol:
            raise ToolError("No written protocol was uploaded.")
        return [_text(self.protocol)], f"{len(self.protocol)} characters", {}

    def tool_build_scene(self, args: dict) -> ToolResult:
        try:
            scene = SceneSpec.model_validate({"things": args.get("things")})
            world = World(scene)
        except (ValidationError, ValueError) as error:
            raise ToolError(f"The scene is not valid:\n{error}") from error
        self.scene_id = service.save_scene(scene, str(args.get("name") or "Scene from video")).id
        self._update(scene_id=self.scene_id)
        views = self.views(world)
        self.video_checks = {}  # the old scene's checks say nothing about this one
        check, checked = self.check_against_video("start", world, views)
        again = " The skill was written for the old scene: call write_skill again." if self.skill_id else ""
        content = [_text(f"Built.{again} The scene from the front and from above:"), *map(_image, views), *check]
        return content, f"{len(scene.things)} things", {**self.picture(views), **checked}

    def tool_look_at_scene(self, args: dict) -> ToolResult:
        world = World(self.scene())
        return [_text({"things": world.describe(), "driver": REFERENCE}), *map(_image, self.views(world))], f"{len(world.scene.things)} things", {}

    def tool_ask_teacher(self, args: dict) -> ToolResult:
        asking = {"question": str(args["question"]), "suggestions": [str(a) for a in args.get("suggested_answers", [])]}
        with self.row() as row:
            # After a restart this step runs again: the same question keeps its clock, and an answer may already be in.
            if (row.question or {}).get("question") != asking["question"] and "answer" not in row.inbox:
                row.question = {**asking, "asked_at": time.time()}
        while True:
            with self.row() as row:
                if row.inbox.get("stop"):
                    raise Stopped
                if "answer" in row.inbox:
                    answer, self.answer_read = row.inbox["answer"], True
                    break
                if row.question.get("assumed") or time.time() - row.question["asked_at"] >= ANSWER_WAIT:
                    # The question stays open. A later answer reaches Claude the way a note does.
                    row.question = {**row.question, "assumed": True}
                    return [_text(f"No answer after {ANSWER_WAIT // 60} minutes. Carry on with your best guess and say in the skill's Clarifications that it is an assumption. "
                                  "If the teacher answers later it arrives as a note from the teacher.")], "No answer yet, carrying on with a best guess", {}
            time.sleep(POLL)
        self.log("question", asking["question"], detail=answer)
        return [_text(f"The teacher answered: {answer}")], answer, {}

    def tool_write_skill(self, args: dict) -> ToolResult:
        try:
            skill = SkillInput.model_validate(args)
            evidence = {"video": self.video_name, "prompt": self.prompt, "keyframes": self.keyframes, "session_id": self.id}
            row = service.save_skill(skill, self.scene_id if self.scene() else 0, evidence=evidence, session_id=self.id)
        except ValidationError as error:
            problems = "\n".join(f"- {'.'.join(map(str, e['loc']))}: {e['msg']}" for e in error.errors())
            raise ToolError(f"The skill is not valid:\n{problems}") from error
        except service.Invalid as error:
            raise ToolError(f"The skill does not fit the scene:\n{error}") from error
        self.skill_id, self.skill_scene = row.id, self.scene_id
        self.video_checks.pop("end", None)  # those checks were of the skill this one replaces
        self.video_checks.pop("moves", None)
        self._update(skill_id=row.id)
        return [_text(f"Saved {row.name}, version {row.version}.")], f"{row.name} v{row.version}", {}

    def tool_run_simulation(self, args: dict) -> ToolResult:
        if not self.skill_id:
            raise ToolError("There is no skill yet. Call write_skill first.")
        if self.skill_scene != self.scene_id:
            raise ToolError("The skill has not been saved for the current scene. Call write_skill first.")
        sim_id = service.start_simulation(self.skill_id, self.scene_id, kind="verification", seed=7)
        self.update_log(self.entry, simulation_id=sim_id)  # so the page can show the run while it happens
        service.wait_for_simulation(sim_id)
        status = service.simulation_status(sim_id)
        with db.SessionLocal() as s:
            run = s.get(db.Simulation, sim_id)
            s.expunge(run)
        world = World.restore(run.final_state)
        events = [json.dumps({k: v for k, v in e.items() if k not in ("frame", "t")}) for e in status["events"] if e["type"] != "step_start"]
        result = status["result"]
        views = self.views(world)
        check, checked = self.check_against_video("end", world, views)
        moves, checked_moves = self.check_moves(run)
        content = [_text({k: result[k] for k in ("status", "reason", "goals", "skipped")}), _text("Event log:\n" + "\n".join(events)),
                   *map(_image, views), *check, *moves]
        score = result["score"]
        passed = result["status"] == "completed" and score["met"] == score["total"]
        summary = f"{score['met']} of {score['total']} goals met" + (f". {result['reason']}" if result["reason"] else "")
        return content, summary, {"passed": passed, **self.picture(views), **checked, **checked_moves}

    # --- the loop ----------------------------------------------------------------

    def kickoff(self) -> str:
        parts = [
            "The teacher chose an existing scene. Call look_at_scene to see it." if self.scene_id else "There is no scene yet. Build one from the video.",
            f"The teacher gave a video: {self.video_name}." if self.video else "The teacher gave no video.",
            "They also uploaded a written protocol." if self.protocol else "There is no written protocol.",
            f"What they asked for:\n{self.prompt}" if self.prompt else "",
        ]
        if self.skill_id and self.correction:
            with db.SessionLocal() as s:
                skill = s.get(db.Skill, self.skill_id)
                parts += [
                    f"A skill already exists. Its SKILL.md:\n{skill_markdown(skill.name, skill.description, skill.intent)}",
                    f"Its program.json:\n{json.dumps(skill.program, indent=2)}",
                    f"Its goals:\n{json.dumps(skill.goals, indent=2)}",
                    f"The teacher reviewed it and wants this changed:\n{self.correction}",
                ]
        return "\n\n".join(p for p in parts if p)

    def run(self) -> None:
        try:
            self._loop()
        except Lost:  # another server has the session now, so leave without a word
            pass
        except Stopped:
            self.log("done", "Stopped")
            self._update(status="stopped")
        except spend.OverBudget as error:
            self.log("error", str(error))
            self._update(status="stopped")
        except anthropic.AuthenticationError:
            self._fail("The server has no valid Anthropic credentials.")
        except anthropic.RateLimitError:
            self._fail("Rate limited by the Claude API. Wait a moment and try again.")
        except anthropic.APIStatusError as error:
            self._fail(f"Claude API error: {error.message}")
        except anthropic.APIConnectionError:
            self._fail("Could not reach the Claude API.")
        except Exception as error:  # noqa: BLE001 - anything else is a bug; show it on the session, not in a dead thread
            message = str(error)
            if "api_key" in message or "auth_token" in message or "credentials" in message.lower():
                message = "The server has no Anthropic credentials. Set ANTHROPIC_API_KEY."
            with contextlib.suppress(Lost):
                self._fail(message)

    def _fail(self, message: str) -> None:
        self.log("error", message)
        self._update(status="error")

    def _loop(self) -> None:
        api = client()
        messages: list[dict] = self._restore() or [{"role": "user", "content": self.kickoff()}]
        for _ in range(MAX_TURNS):
            self.stop_if_asked()
            spend.check(spend.GRACE)  # a session that has started may finish, unless it goes far over
            response = api.beta.messages.create(
                model=MODEL,
                max_tokens=16000,
                system=AGENT_SYSTEM,
                tools=TOOLS,
                thinking={"type": "adaptive", "display": "summarized"},
                output_config={"effort": EFFORT},
                # If a safety classifier declines the request, the API re-runs it on a fallback model.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                cache_control={"type": "ephemeral"},
                messages=messages,
            )
            messages.append({"role": "assistant", "content": response.content})
            spend.record(response, self.id)
            last_note = None
            for block in response.content:
                if block.type == "thinking" and block.thinking:
                    self.log("thinking", block.thinking)
                elif block.type == "text" and block.text.strip():
                    last_note = block.text
                    self.log("note", block.text)
            if response.stop_reason == "refusal":
                raise RuntimeError("Claude declined this request.")
            if response.stop_reason == "max_tokens":
                raise RuntimeError("Claude's reply was cut off. Try again.")

            calls = [b for b in response.content if b.type == "tool_use"]
            notes = self.new_notes()
            for text in notes:
                self.log("note", f"You: {text}")
            if not calls and notes:  # Claude was finishing, but the teacher has more to say
                messages.append({"role": "user", "content": [_text(f"Note from the teacher: {text}") for text in notes]})
                continue
            if not calls:
                self._finish(last_note)
                self._checkpoint(messages)  # for the record
                return
            results = []
            for call in calls:
                self.stop_if_asked()
                self.entry = entry = self.log("tool", TOOL_LABELS.get(call.name, call.name), tool=call.name, status="running")
                try:
                    content, summary, more = self.run_tool(call.name, dict(call.input))
                    self.update_log(entry, status="ok", detail=summary, **more)
                    results.append({"type": "tool_result", "tool_use_id": call.id, "content": content})
                except ToolError as error:
                    self.update_log(entry, status="failed", detail=str(error))
                    results.append({"type": "tool_result", "tool_use_id": call.id, "content": [_text(str(error))], "is_error": True})
            results += [_text(f"Note from the teacher: {text}") for text in notes]
            messages.append({"role": "user", "content": results})
            self._checkpoint(messages)
        raise RuntimeError(f"Stopped after {MAX_TURNS} turns without finishing.")

    def _finish(self, verdict: str | None) -> None:
        if not self.skill_id:
            self.log("done", "Stopped without writing a skill")  # Claude's last note says why
            self._update(status="declined")
            return
        with db.SessionLocal() as s:
            skill = s.get(db.Skill, self.skill_id)
            skill.evidence = {**skill.evidence, "verdict": verdict, "video_checks": self.video_checks}
            s.commit()
        self.log("done", "Ready for you to review")
        self._update(status="ready")

    # --- carrying on after a restart -------------------------------------------------

    def _checkpoint(self, messages: list[dict]) -> None:
        """A step is finished: save everything the loop needs to carry on from here, on this server or another.
        Each picture goes in the session's folder and the conversation keeps its file name."""

        def keep(value):
            if isinstance(value, BaseModel):
                value = value.model_dump(exclude_none=True)
            if isinstance(value, dict):
                if value.get("type") == "image":
                    data = value["source"]["data"]
                    name = f"sent-{hashlib.sha256(data.encode()).hexdigest()[:16]}.jpg"
                    if not (self.dir / name).exists():
                        (self.dir / name).write_bytes(base64.b64decode(data))
                    return {"type": "image", "file": name}
                return {k: keep(v) for k, v in value.items()}
            if isinstance(value, list):
                return [keep(v) for v in value]
            return value

        transcript = keep(messages)
        with self.row() as row:
            row.transcript = transcript
            row.state = {"skill_scene": self.skill_scene, "video_checks": self.video_checks, "images": self.images, "n_log": len(row.log)}
            # What this step read from the teacher is now part of the conversation, so it can leave the inbox.
            inbox = {**row.inbox, "notes": row.inbox.get("notes", [])[self.notes_read:]}
            if self.answer_read:
                inbox.pop("answer", None)
            row.inbox = inbox
        self.notes_read, self.answer_read = 0, False

    def _restore(self) -> list[dict]:
        """The conversation as of the last checkpoint, pictures put back. Empty for a new session.
        Log lines written after that checkpoint belong to the step that was cut short, which runs again."""

        def load(value):
            if isinstance(value, dict):
                if value.get("type") == "image":
                    data = base64.b64encode((self.dir / value["file"]).read_bytes()).decode()
                    return {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": data}}
                return {k: load(v) for k, v in value.items()}
            if isinstance(value, list):
                return [load(v) for v in value]
            return value

        with self.row() as row:
            row.log = row.log[: row.state.get("n_log", 0)]
            transcript = row.transcript
        return load(transcript)


def start_session(session_id: int) -> None:
    running.add(session_id)
    # The thread works for the same organization as whoever started it.
    work = contextvars.copy_context()
    threading.Thread(target=work.run, args=(_run, session_id), daemon=True, name=f"session-{session_id}").start()


def _run(session_id: int) -> None:
    try:
        AgentSession(session_id).run()
    finally:
        running.discard(session_id)  # so this server stops vouching for it, and the lease runs out if it is still open


def tend() -> None:
    """One round of the lease: say this server's sessions are alive, and take over any whose server has gone quiet."""
    now = datetime.now(UTC)
    table = db.Session
    abandoned = (table.status == "working") & or_(table.heartbeat_at.is_(None), table.heartbeat_at < now - timedelta(seconds=STALE))
    taken = []
    with db.SessionLocal() as s:
        # Only sessions with a live thread here: one whose thread died must let its lease run out.
        s.execute(update(table).where(table.id.in_(list(running)), table.worker == WORKER).values(heartbeat_at=now))
        for session_id, org in s.execute(select(table.id, table.org).where(abandoned)).all():
            # The update only lands for one server, so two that see the same abandoned session cannot both take it.
            if session_id not in running and s.execute(update(table).where(table.id == session_id, abandoned).values(worker=WORKER, heartbeat_at=now)).rowcount:
                taken.append((session_id, org))
        s.commit()
    for session_id, org in taken:
        db.current_org.set(org)
        start_session(session_id)


def keep_sessions_alive() -> None:
    """Runs in its own thread for as long as the server does."""
    while True:
        try:
            tend()
        except Exception:  # a database hiccup must not end the heartbeat; the next round tries again
            logging.getLogger(__name__).exception("Could not renew the teaching sessions' lease")
        time.sleep(HEARTBEAT)


def release() -> None:
    """On the way down: give up this server's sessions, so the next server takes them over without waiting."""
    with db.SessionLocal() as s:
        s.execute(update(db.Session).where(db.Session.worker == WORKER, db.Session.status == "working").values(worker=None, heartbeat_at=None))
        s.commit()


# --- the one call at run time --------------------------------------------------


class _Decision(BaseModel):
    recovery: Recovery
    reason: str


def claude_recover(request: RecoverRequest) -> dict:
    """Ask Claude to choose a recovery from the fixed list. Falls back to the fixed policy."""
    try:
        prompt = "\n\n".join([
            f"SKILL.md:\n{skill_markdown(request.skill.name, request.skill.description, request.skill.intent)}",
            f"Failed step:\n{json.dumps(request.step)}",
            f"Why it failed: {request.reason}",
            f"Current tube: {request.item}" if request.item else "",
            f"Sensor state:\n{json.dumps(request.state)}",
            "Allowed recoveries:\n" + "\n".join(f"- {r}: {RECOVERY_LABELS[r]}" for r in RECOVERIES),
        ])
        spend.check()
        response = client().messages.parse(
            model=MODEL,
            max_tokens=4000,
            system=RECOVER_SYSTEM,
            output_config={"effort": "low"},
            output_format=_Decision,
            messages=[{"role": "user", "content": prompt}],
        )
        spend.record(response)
        if response.stop_reason == "refusal" or response.parsed_output is None:
            raise RuntimeError("no usable recovery")
        return {**response.parsed_output.model_dump(), "source": "claude"}
    except Exception as error:  # noqa: BLE001 - a run must never die because Claude was unreachable
        fallback = policy_recover(request)
        why = "This month's limit is reached" if isinstance(error, spend.OverBudget) else "Reenact could not be reached"
        return {**fallback, "reason": f"{fallback['reason']} ({why}; used the fixed policy.)"}
