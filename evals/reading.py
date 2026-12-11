"""Grade what a skill wrote or drew on paper, by reading it.

The skill is run again in the simulator and the ink it left is drawn as a plain picture of the sheet from
straight above. A model that was told nothing about the task then reads that picture: for writing it types
out what it can read, and for a drawing it answers yes or no to statements a person wrote. The reader never
sees the prompt, the skill or Reenact's own goals, so Reenact cannot talk it into a pass.

    cd backend && uv run python ../evals/reading.py RUN_FOLDER   # read every drawing of a finished run again
"""

from __future__ import annotations

import base64
import io
import json
import math
import re

from PIL import Image, ImageDraw

SCALE = 4000  # pixels per meter of paper: a 3 cm letter is 120 pixels tall
MARGIN = 40
DOT = 0.0014  # meters: the radius of one ink dot, as the simulator draws it
PENCIL = (60, 60, 60)

READ = """This is a sheet of paper seen from straight above. A robot wrote on it with a pen that leaves a row of \
dots along each line it draws. The sheet may be turned on its side or upside down; read it the way that makes sense.

Type out exactly what is written, character for character, keeping capital and small letters and punctuation as \
they are drawn, with one line of your answer for each line of writing. Type only letters, digits and punctuation \
that were written: leave out anything that is a drawing (an arrow, a box, a line, a face), and do not stand a symbol in \
for it. Do not guess at what was meant: a letter you \
cannot make out is a "?". If there is no writing you can read, answer NOTHING. Answer with the writing only."""

SHOWS = """This is a sheet of paper seen from straight above. A robot drew on it with pens that leave a row of dots \
along each line they draw. The sheet may be turned on its side or upside down.

First describe in one or two sentences what is drawn, from the picture alone. Then say for each statement below \
whether the picture clearly shows it. Be strict: a shape that is open where it should be closed, lines that miss each \
other, or something you would not recognize without being told, is a no.

{statements}

Answer with JSON only: {{"drawn": "<your description>", "answers": [true or false for each statement, in order]}}"""


def ink_picture(world) -> Image.Image | None:
    """The sheets and the ink on them from straight above, as the robot's side sees them. None when nothing is drawn."""
    sheets = [t for t in world.scene.things if t.shape == "sheet"]
    if not world.ink or not sheets:
        return None
    corners = [world.point(t.name, (x * t.size[0] / 2, y * t.size[1] / 2)) for t in sheets for x in (-1, 1) for y in (-1, 1)]
    left, right = min(c[0] for c in corners), max(c[0] for c in corners)
    near, far = min(c[1] for c in corners), max(c[1] for c in corners)

    def px(p) -> tuple[float, float]:
        return MARGIN + (p[0] - left) * SCALE, MARGIN + (far - p[1]) * SCALE

    image = Image.new("RGB", (round((right - left) * SCALE) + 2 * MARGIN, round((far - near) * SCALE) + 2 * MARGIN), (205, 205, 205))
    draw = ImageDraw.Draw(image)
    for t in sheets:
        outline = [px(world.point(t.name, (x * t.size[0] / 2, y * t.size[1] / 2))) for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        draw.polygon(outline, fill=(255, 255, 255), outline=(150, 150, 150))
    colors = getattr(world, "ink_colors", None)  # per mark, when the simulator records which pen drew it
    r = DOT * SCALE
    for i, mark in enumerate(world.ink):
        x, y = px(mark)
        color = tuple(round(255 * c) for c in colors[i][:3]) if colors else PENCIL
        draw.ellipse([x - r, y - r, x + r, y + r], fill=color)
    return image


def letter_height(world) -> float | None:
    """How tall one line of writing is, in meters: the short side of the tightest box around the ink, turned any way."""
    if len(world.ink) < 2:
        return None
    best = None
    for degrees in range(0, 180, 5):
        a = math.radians(degrees)
        across = [x * math.cos(a) + y * math.sin(a) for x, y in world.ink]
        up = [-x * math.sin(a) + y * math.cos(a) for x, y in world.ink]
        box = (max(across) - min(across), max(up) - min(up))
        if best is None or box[0] * box[1] < best[0] * best[1]:
            best = box
    return min(best)


def _ask(client, model: str, image: Image.Image, text: str) -> str:
    data = io.BytesIO()
    image.save(data, "PNG")
    picture = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": base64.b64encode(data.getvalue()).decode()}}
    response = client.messages.create(model=model, max_tokens=2000, messages=[{"role": "user", "content": [picture, {"type": "text", "text": text}]}])
    return "".join(block.text for block in response.content if block.type == "text").strip()


def same_writing(read: str, wanted: str) -> bool:
    """Exactly the same characters, line by line. Only the space around and between words may differ."""
    def lines(text: str) -> list[str]:
        return [" ".join(line.split()) for line in text.strip().splitlines() if line.strip()]
    return lines(read) == lines(wanted)


def read_paper(client, model: str, image: Image.Image, reads: str | None = None, shows: list[str] | None = None) -> dict:
    """What a reader who knows nothing of the task makes of the picture: {"ok", "read"?, "drawn"?, "answers"?}."""
    result: dict = {"ok": True}
    if reads is not None:
        result["read"] = _ask(client, model, image, READ)
        result["ok"] = same_writing(result["read"], reads)
    if shows:
        statements = "\n".join(f"{n}. {s}" for n, s in enumerate(shows, 1))
        answer = _ask(client, model, image, SHOWS.format(statements=statements))
        found = re.search(r"\{.*\}", answer, re.DOTALL)
        try:
            parsed = json.loads(found.group(0)) if found else {}
        except json.JSONDecodeError:
            parsed = {}
        answers = [a is True for a in parsed.get("answers", [])]
        result.update(drawn=parsed.get("drawn", answer), answers=answers)
        result["ok"] = result["ok"] and len(answers) == len(shows) and all(answers)
    return result


def grade_paper(case: dict, skill, scene, picture_path=None, client=None, model: str | None = None) -> dict:
    """Run the skill, read what it left on the paper, and compare with the case's `reads`, `shows` and `letter_height`.
    {"ok", "own_ok", "why", "ink_m", "height_m", ...what the reader said}. A skill that cannot run fails."""
    from reenact.runtime.executor import check_goals, run_skill, validate_skill
    from reenact.sim.world import World

    problems = validate_skill(skill, scene)
    if problems:
        return {"ok": False, "own_ok": False, "why": "; ".join(problems)}
    world = World(scene)
    run_skill(skill, world, verification=True, seed=7)
    own = check_goals(skill, world)
    own_ok = bool(own) and all(g["met"] for g in own)
    image = ink_picture(world)
    if image is None:
        return {"ok": False, "own_ok": own_ok, "why": "nothing was drawn"}
    if picture_path:
        image.save(picture_path)
    length = sum(math.dist(a, b) for a, b in zip(world.ink, world.ink[1:]) if math.dist(a, b) < 0.006)
    graded = {"own_ok": own_ok, "ink_m": round(length, 3), "height_m": round(letter_height(world) or 0.0, 4)}
    if client is None:
        from reenact.agent.loop import client as make_client
        from reenact.agent.prompt import MODEL

        client, model = make_client(), model or MODEL
    graded.update(read_paper(client, model, image, case.get("reads"), case.get("shows")))
    why = []
    if "read" in graded and not same_writing(graded["read"], case["reads"]):
        why.append(f"it reads {graded['read']!r}, not {case['reads']!r}")
    if "answers" in graded and not all(graded["answers"]) or ("shows" in case and len(graded.get("answers", [])) != len(case["shows"])):
        missed = [s for s, a in zip(case["shows"], graded.get("answers", [])) if not a] or case["shows"]
        why.append("the reader does not see: " + "; ".join(missed))
    if "letter_height" in case:
        low, high = case["letter_height"]
        if not low <= graded["height_m"] <= high:
            graded["ok"] = False
            why.append(f"the writing is {graded['height_m'] * 100:.1f} cm tall, not {low * 100:g} to {high * 100:g} cm")
    graded["why"] = "; ".join(why)
    return graded
