"""Pictures from a video. Claude receives frames, not video: an overview sheet of evenly spaced
moments so no step goes unseen, keyframes at the still moments between movements (uniform sampling
alone is known to do badly here), and any time range it asks to look at closely."""

from __future__ import annotations

import base64
import contextlib
import io
import itertools
import math

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFont

KEYFRAME_EDGE = 768  # longest side of a keyframe, about 450 tokens
CLOSE_EDGE = 1024  # a single frame Claude asks to look at
TILES = 30  # moments in the overview at most
GRID_EDGE = 2000  # longest side of a sheet; past 20 images in one request the API refuses anything bigger


def _picture(frame: av.VideoFrame, edge: int) -> Image.Image:
    """The frame upright, its longer side at most edge. Scaling happens while converting, which is cheap
    even for 4K. Phones store portrait video as landscape plus a rotation tag, which to_image() ignores."""
    scale = min(edge / max(frame.width, frame.height), 1)
    image = frame.to_image(width=round(frame.width * scale), height=round(frame.height * scale))
    return image.rotate(frame.rotation, expand=True) if frame.rotation else image


def _jpeg(image: Image.Image, quality: int = 82) -> bytes:
    buffer = io.BytesIO()
    image.convert("RGB").save(buffer, "JPEG", quality=quality)
    return buffer.getvalue()


def jpeg_b64(image: Image.Image) -> str:
    return base64.standard_b64encode(_jpeg(image)).decode()


def duration(path: str) -> float:
    with av.open(path) as container:
        stream = container.streams.video[0]
        if container.duration:
            return float(container.duration) / av.time_base
        if stream.duration:
            return float(stream.duration * stream.time_base)
        # Some recordings (a browser's, for one) say nothing about their length: read the packets' times, which needs no decoding.
        return max((float(p.pts * stream.time_base) for p in container.demux(stream) if p.pts is not None), default=0.0)


def _decode(path: str, start: float = 0.0):
    """(time in seconds, frame) from the keyframe at or before start to the end of the video."""
    with av.open(path) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"  # decode on every core

        def frames():
            for frame in container.decode(stream):
                yield float(frame.pts * stream.time_base) if frame.pts is not None else 0.0, frame

        timed = frames()
        if start > 0:
            with contextlib.suppress(av.FFmpegError):
                container.seek(int(start / stream.time_base), stream=stream)  # lands on the keyframe before start
            first = next(timed, None)
            if first is None or first[0] > start + 1e-6:  # some files' indexes send the seek too far: start over
                container.seek(0)
                timed = frames()
            else:
                yield first
        yield from timed


def frames_between(path: str, start: float, end: float, count: int, edge: int = 500) -> list[tuple[float, Image.Image]]:
    """count evenly spaced frames from start to end, in one pass from the keyframe before start.
    Fewer when frames are further apart than that, and the last frame for anything past the end."""
    wanted = [start + (end - start) * i / max(count - 1, 1) for i in range(count)]
    picked: dict[float, Image.Image] = {}
    last = None
    for time_s, frame in _decode(path, start):
        last = (time_s, frame)
        while wanted and time_s + 1e-6 >= wanted[0]:
            wanted.pop(0)
            picked.setdefault(time_s, _picture(frame, edge))
        if not wanted:
            break
    if last is None:
        raise ValueError("The video has no frames")
    if wanted:  # the range runs past the end
        picked.setdefault(last[0], _picture(last[1], edge))
    return list(picked.items())


def frame_at(path: str, t: float, edge: int = CLOSE_EDGE) -> tuple[float, Image.Image]:
    """The first frame at or after time t (or the last frame if t is past the end)."""
    t = t if math.isfinite(t) else duration(path)
    return frames_between(path, t, t, 1, edge)[0]


def sheet(moments: list[tuple[float, Image.Image]], edge: int, columns: int) -> Image.Image:
    """One picture of several moments in a grid, each with its time in the corner, at most edge pixels across."""
    columns, rows = min(columns, len(moments)), math.ceil(len(moments) / columns)
    width, height = moments[0][1].size
    scale = min(edge / (columns * width), edge / (rows * height), 1)
    tile = (round(width * scale), round(height * scale))
    grid = Image.new("RGB", (tile[0] * columns, tile[1] * rows), "white")
    draw = ImageDraw.Draw(grid)
    font = ImageFont.load_default(size=max(12, tile[1] // 10))
    for i, (t, image) in enumerate(moments):
        x, y = tile[0] * (i % columns), tile[1] * (i // columns)
        grid.paste(image.convert("RGB").resize(tile), (x, y))
        box = draw.textbbox((x + 4, y + 4), f"{t:.1f} s", font=font)
        draw.rectangle((box[0] - 3, box[1] - 2, box[2] + 3, box[3] + 2), fill="black")
        draw.text((x + 4, y + 4), f"{t:.1f} s", fill="white", font=font)
    return grid


def sample(path: str, max_frames: int | None = None) -> tuple[Image.Image, list[tuple[float, Image.Image]]]:
    """Everything Claude first sees of a video, from one pass through it: an overview sheet of up to TILES
    evenly spaced moments (one a second for short clips), and keyframes, which are the first frame, the
    last frame, and one still moment between each burst of movement. Still frames show where things ended
    up; a frame taken mid-movement is blurred and has a hand in the way."""
    length = max(duration(path), 0.1)
    if max_frames is None:
        max_frames = min(16, 8 + int(length // 20))  # longer videos have more steps
    gap = min(length / 80, 1.0)  # at least 80 candidates, so short clips keep fine timing
    candidates: list[tuple[float, bytes]] = []  # JPEG, so a long video fits in memory
    changes: list[float] = []  # how much each candidate differs from the one before
    previous = None

    def take(time_s: float, frame: av.VideoFrame) -> None:
        nonlocal previous
        image = _picture(frame, KEYFRAME_EDGE)
        small = np.asarray(image.resize((64, 36)).convert("L"), dtype=np.float32)
        changes.append(float(np.abs(small - previous).mean()) if previous is not None else 0.0)
        previous = small
        candidates.append((time_s, _jpeg(image, 95)))  # near lossless: it is compressed again when sent

    last, next_time = None, 0.0
    for time_s, frame in _decode(path):
        last = (time_s, frame)
        if time_s + 1e-6 >= next_time:
            take(time_s, frame)
            next_time = time_s + gap
    if last is None:
        raise ValueError("The video has no frames")
    if candidates[-1][0] != last[0]:  # the very last frame shows how the task ended
        take(*last)

    def picture(i: int) -> tuple[float, Image.Image]:
        return candidates[i][0], Image.open(io.BytesIO(candidates[i][1]))

    count = min(TILES, len(candidates), max(2, math.ceil(length)))
    spread = sorted({round(i * (len(candidates) - 1) / max(count - 1, 1)) for i in range(count)})
    overview = sheet([picture(i) for i in spread], 256 * 6, 6)  # landscape tiles 256 pixels across, about 47 tokens each

    # The biggest bursts of movement, spaced apart. Anything under a tenth of the biggest is noise.
    spacing = max(2, len(candidates) // (max_frames * 2))
    noise = max(changes) / 10
    bursts: list[int] = []
    for i in sorted(range(len(candidates)), key=lambda i: -changes[i]):
        if len(bursts) < max_frames - 1 and changes[i] > noise and all(abs(i - b) >= spacing for b in bursts):
            bursts.append(i)
    still = [min(range(a, b), key=lambda i: changes[i]) for a, b in itertools.pairwise(sorted(bursts))]
    return overview, [picture(i) for i in sorted({0, *still, len(candidates) - 1})]
