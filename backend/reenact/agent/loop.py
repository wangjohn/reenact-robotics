"""The authoring loop. Claude gets tools and decides the order; every tool runs
here on the server, beside the simulator. The transcript is append-only."""

from __future__ import annotations

import contextvars
import json
import threading
from dataclasses import dataclass, field

import anthropic
from pydantic import BaseModel, ValidationError

from .. import db, service, spend
from ..runtime.executor import RecoverRequest, policy_recover
from ..runtime.skill import RECOVERIES, RECOVERY_LABELS, Recovery, SkillInput, skill_markdown
from ..sim.driver import REFERENCE
from ..sim.scene import SceneSpec
from ..sim.world import World
from ..viewer import CAMERAS, render
from . import frames
from .prompt import AGENT_SYSTEM, MATCH_SYSTEM, MODEL, RECOVER_SYSTEM, TOOLS

MAX_TURNS = 40
ANSWER_WAIT = 600  # seconds Claude waits for an answer before carrying on with its best guess

TOOL_LABELS = {
    "sample_frames": "Picking keyframes from the video",
    "look_at_frame": "Looking closely at a frame",
    "read_document": "Reading the protocol",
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


ToolResult = tuple[list[dict], str, str | None]


class Stopped(Exception):
    """The teacher pressed Stop."""


@dataclass
class LiveSession:
    """The parts of a teaching session that only exist while it runs."""

    question: dict | None = None
    answer: str | None = None
    answered: threading.Event = field(default_factory=threading.Event)
    lock: threading.Lock = field(default_factory=threading.Lock)  # so an answer and the end of the wait cannot cross
    notes: list[str] = field(default_factory=list)  # corrections the teacher sent while Claude works
    stop: threading.Event = field(default_factory=threading.Event)


live_sessions: dict[int, LiveSession] = {}


class AgentSession:
    def __init__(self, session_id: int):
        self.id = session_id
        self.live = live_sessions.setdefault(session_id, LiveSession())
        with db.SessionLocal() as s:
            row = s.get(db.Session, session_id)
            self.prompt, self.correction = row.prompt, row.correction
            self.video, self.video_name, self.protocol = row.video_path, row.video_name, row.protocol
            self.scene_id, self.skill_id = row.scene_id, row.base_skill_id
        self.dir = db.DATA_DIR / "sessions" / str(session_id)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.skill_scene: int | None = None  # the scene the current skill was saved for
        self.keyframes: list[float] = []
        self.video_checks: dict[str, dict] = {}  # "start" and "end": whether the simulation matched the video there
        self.images = 0

    # --- the log the teacher watches ---------------------------------------------

    def _update(self, **fields) -> None:
        with db.SessionLocal() as s:
            row = s.get(db.Session, self.id)
            for key, value in fields.items():
                setattr(row, key, value)
            s.commit()

    def log(self, kind: str, text: str, **extra) -> int:
        with db.SessionLocal() as s:
            row = s.get(db.Session, self.id)
            entry = {"id": len(row.log) + 1, "kind": kind, "text": text, **extra}
            row.log = [*row.log, entry]
            s.commit()
            return entry["id"]

    def update_log(self, entry_id: int, **patch) -> None:
        with db.SessionLocal() as s:
            row = s.get(db.Session, self.id)
            row.log = [{**e, **patch} if e["id"] == entry_id else e for e in row.log]
            s.commit()

    def save_image(self, image) -> str:
        self.images += 1
        name = f"image-{self.images}.jpg"
        image.convert("RGB").save(self.dir / name, "JPEG", quality=82)
        return name

    def scene(self) -> SceneSpec:
        if not self.scene_id:
            raise ToolError("There is no scene yet. Call build_scene first.")
        return service.scene_spec(self.scene_id)

    @staticmethod
    def views(world: World) -> list:
        """Pictures of the world from each camera. Empty when the server has no OpenGL."""
        return [image for image in (render(world, camera) for camera in CAMERAS) if image is not None]

    def check_against_video(self, moment: str, world: World, views: list) -> tuple[list[dict], str]:
        """Has a second Claude, which sees only the pictures, judge whether the simulated table matches
        the video's first ("start") or last ("end") frame. Returns (content for Claude, words to add to the log line)."""
        self.video_checks.pop(moment, None)
        if not self.video or not views:
            return [], ""
        which = "first" if moment == "start" else "last"
        try:
            _, frame = frames.frame_at(self.video, 0 if moment == "start" else float("inf"))
            pictures = [_text(f"The {which} frame of the video:"), _image(frame)]
            spend.check(spend.GRACE)
            response = client().messages.parse(
                model=MODEL,
                max_tokens=4000,
                system=MATCH_SYSTEM,
                output_config={"effort": "low"},
                output_format=_Match,
                messages=[{"role": "user", "content": [_text({"things": world.describe()}), _text("The simulation, from the front and from above:"),
                                                       *map(_image, views), *pictures]}],
            )
            spend.record(response)
            check = self.video_checks[moment] = response.parsed_output.model_dump()
        except Exception:  # noqa: BLE001 - the check is a second opinion; teaching goes on without it
            return [], ", could not be checked against the video"
        verdict = f"matches the video's {which} frame" if check["matches"] else f"does not match the video's {which} frame:\n{check['differences']}"
        return [*pictures, _text(f"A separate check found that the simulation {verdict}")], f", {verdict}"

    # --- tools -------------------------------------------------------------------

    # Each tool returns (content for Claude, a short summary for the log, an image name for the log).

    def run_tool(self, name: str, args: dict) -> ToolResult:
        if name not in TOOL_LABELS:
            raise ToolError(f'Unknown tool "{name}"')
        return getattr(self, f"tool_{name}")(args)

    def tool_sample_frames(self, args: dict) -> ToolResult:
        if not self.video:
            raise ToolError("No video was provided. Work from the teacher's prompt and the scene.")
        picked = frames.sample_keyframes(self.video, int(args.get("max_frames") or 10))
        names = [self.save_image(image) for _, image in picked]
        self.keyframes = [round(t, 2) for t, _ in picked]
        self._update(keyframes=[{"t": t, "image": n} for t, n in zip(self.keyframes, names)])
        content = [block for t, image in picked for block in (_text(f"t = {t:.1f} s"), _image(image))]
        return content, f"{len(picked)} keyframes", None

    def tool_look_at_frame(self, args: dict) -> ToolResult:
        if not self.video:
            raise ToolError("No video was provided.")
        t, image = frames.frame_at(self.video, float(args["time_s"]))
        return [_text(f"t = {t:.1f} s"), _image(image)], f"t = {t:.1f} s", self.save_image(image)

    def tool_read_document(self, args: dict) -> ToolResult:
        if not self.protocol:
            raise ToolError("No written protocol was uploaded.")
        return [_text(self.protocol)], f"{len(self.protocol)} characters", None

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
        check, verdict = self.check_against_video("start", world, views)
        again = " The skill was written for the old scene: call write_skill again." if self.skill_id else ""
        content = [_text(f"Built.{again} The scene from the front and from above:"), *map(_image, views), *check]
        return content, f"{len(scene.things)} things{verdict}", self.save_image(views[0]) if views else None

    def tool_look_at_scene(self, args: dict) -> ToolResult:
        world = World(self.scene())
        return [_text({"things": world.describe(), "driver": REFERENCE}), *map(_image, self.views(world))], f"{len(world.scene.things)} things", None

    def tool_ask_teacher(self, args: dict) -> ToolResult:
        question = {"question": str(args["question"]), "suggestions": [str(a) for a in args.get("suggested_answers", [])]}
        self.live.answered.clear()
        self.live.question = question
        self.live.answered.wait(ANSWER_WAIT)
        with self.live.lock:
            if not self.live.answered.is_set():
                # The question stays open. A later answer reaches Claude the way a note does.
                self.live.question = {**question, "assumed": True}
                return [_text(f"No answer after {ANSWER_WAIT // 60} minutes. Carry on with your best guess and say in the skill's Clarifications that it is an assumption. "
                              "If the teacher answers later it arrives as a note from the teacher.")], "No answer yet, carrying on with a best guess", None
            self.live.question = None
        if self.live.stop.is_set():
            raise Stopped
        self.log("question", question["question"], detail=self.live.answer)
        return [_text(f"The teacher answered: {self.live.answer}")], self.live.answer or "", None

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
        self.video_checks.pop("end", None)  # that check was of the skill this one replaces
        self._update(skill_id=row.id)
        return [_text(f"Saved {row.name}, version {row.version}.")], f"{row.name} v{row.version}", None

    def tool_run_simulation(self, args: dict) -> ToolResult:
        if not self.skill_id:
            raise ToolError("There is no skill yet. Call write_skill first.")
        if self.skill_scene != self.scene_id:
            raise ToolError("The skill has not been saved for the current scene. Call write_skill first.")
        sim_id = service.start_simulation(self.skill_id, self.scene_id, kind="verification", seed=7, wait=True)
        status = service.simulation_status(sim_id)
        with db.SessionLocal() as s:
            final = s.get(db.Simulation, sim_id).final_state
        world = World.restore(final)
        events = [json.dumps({k: v for k, v in e.items() if k not in ("frame", "t")}) for e in status["events"] if e["type"] != "step_start"]
        result = status["result"]
        views = self.views(world)
        check, verdict = self.check_against_video("end", world, views)
        content = [_text({k: result[k] for k in ("status", "reason", "goals", "skipped")}), _text("Event log:\n" + "\n".join(events)),
                   *map(_image, views), *check]
        summary = f"{result['status']}: {result['score']['met']} of {result['score']['total']} goals met (run {sim_id})"
        return content, summary + verdict, self.save_image(views[0]) if views else None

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
            self._fail(message)
        finally:
            live_sessions.pop(self.id, None)

    def _fail(self, message: str) -> None:
        self.log("error", message)
        self._update(status="error")

    def _loop(self) -> None:
        api = client()
        messages: list[dict] = [{"role": "user", "content": self.kickoff()}]
        for _ in range(MAX_TURNS):
            if self.live.stop.is_set():
                raise Stopped
            spend.check(spend.GRACE)  # a session that has started may finish, unless it goes far over
            response = api.beta.messages.create(
                model=MODEL,
                max_tokens=16000,
                system=AGENT_SYSTEM,
                tools=TOOLS,
                thinking={"type": "adaptive", "display": "summarized"},
                output_config={"effort": "high"},
                # If a safety classifier declines the request, the API re-runs it on a fallback model.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                cache_control={"type": "ephemeral"},
                messages=messages,
            )
            messages.append({"role": "assistant", "content": response.content})
            spend.record(response)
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
            notes, self.live.notes = self.live.notes, []  # a swap, so a note sent right now is not lost
            for text in notes:
                self.log("note", f"You: {text}")
            if not calls and notes:  # Claude was finishing, but the teacher has more to say
                messages.append({"role": "user", "content": [_text(f"Note from the teacher: {text}") for text in notes]})
                continue
            if not calls:
                self._finish(last_note)
                self._save_transcript(messages)
                return
            results = []
            for call in calls:
                if self.live.stop.is_set():
                    raise Stopped
                entry = self.log("tool", TOOL_LABELS.get(call.name, call.name), detail=call.name, status="running")
                try:
                    content, summary, image = self.run_tool(call.name, dict(call.input))
                    self.update_log(entry, status="ok", detail=summary, image=image)
                    results.append({"type": "tool_result", "tool_use_id": call.id, "content": content})
                except ToolError as error:
                    self.update_log(entry, status="failed", detail=str(error))
                    results.append({"type": "tool_result", "tool_use_id": call.id, "content": [_text(str(error))], "is_error": True})
            results += [_text(f"Note from the teacher: {text}") for text in notes]
            messages.append({"role": "user", "content": results})
            self._save_transcript(messages)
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

    def _save_transcript(self, messages: list[dict]) -> None:
        """Keep the conversation for the record, without the image data."""

        def strip(value):
            if isinstance(value, BaseModel):
                value = value.model_dump(exclude_none=True)
            if isinstance(value, dict):
                if value.get("type") == "image":
                    return {"type": "image", "omitted": True}
                return {k: strip(v) for k, v in value.items()}
            if isinstance(value, list):
                return [strip(v) for v in value]
            return value

        self._update(transcript=strip(messages))


def start_session(session_id: int) -> None:
    live_sessions[session_id] = LiveSession()
    # The thread works for the same organization as the request that started it.
    work = contextvars.copy_context()
    threading.Thread(target=work.run, args=(AgentSession(session_id).run,), daemon=True, name=f"session-{session_id}").start()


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
