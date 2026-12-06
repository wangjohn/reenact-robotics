"""Pictures from a video. Claude receives frames, not video: an overview sheet of evenly spaced
moments so no step goes unseen, keyframes at the still moments between movements (uniform sampling
alone is known to do badly here), and any time range it asks to look at closely."""

from __future__ import annotations

import base64
import io
import itertools
import math

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFont

GRID_EDGE = 2000  # longest side of a sheet; past 20 images in one request the API refuses anything bigger


def _fit(image: Image.Image, edge: int) -> Image.Image:
    """Shrinks the image so its longer side is at most edge, so portrait and landscape cost the same."""
    scale = edge / max(image.size)
    return image if scale >= 1 else image.resize((round(image.width * scale), round(image.height * scale)))


def _upright(frame: av.VideoFrame) -> Image.Image:
    """Phones store portrait video as landscape plus a rotation tag, which to_image() ignores."""
    image = frame.to_image()
    return image.rotate(frame.rotation, expand=True) if frame.rotation else image


def _jpeg(image: Image.Image, quality: int = 82) -> bytes:
    buffer = io.BytesIO()
    image.convert("RGB").save(buffer, "JPEG", quality=quality)
    return buffer.getvalue()


def jpeg_b64(image: Image.Image, quality: int = 82) -> str:
    return base64.standard_b64encode(_jpeg(image, quality)).decode()


def duration(path: str) -> float:
    with av.open(path) as container:
        return float(container.duration or 0) / av.time_base


def _decode(path: str, start: float = 0.0):
    """(time in seconds, frame) from the keyframe at or before start to the end of the video."""
    with av.open(path) as container:
        stream = container.streams.video[0]
        stream.thread_type = "AUTO"  # decode on every core
        if start > 0:
            container.seek(int(start / stream.time_base), stream=stream)  # lands on the keyframe before start
        for frame in container.decode(stream):
            yield float(frame.pts * stream.time_base) if frame.pts is not None else 0.0, frame


def frame_at(path: str, t: float, edge: int = 1024) -> tuple[float, Image.Image]:
    """The first frame at or after time t (or the last frame if t is past the end)."""
    last = None
    for time_s, frame in _decode(path, t if math.isfinite(t) else duration(path)):
        last = (time_s, frame)
        if time_s >= t:
            break
    if last is None:
        raise ValueError("The video has no frames")
    return last[0], _fit(_upright(last[1]), edge)


def sheet(moments: list[tuple[float, Image.Image]], edge: int, columns: int) -> Image.Image:
    """One picture of several moments in a grid, each with its time in the corner, at most edge pixels across."""
    width, height = moments[0][1].size
    scale = min(edge / (min(columns, len(moments)) * width), edge / (math.ceil(len(moments) / columns) * height), 1)
    tile = (round(width * scale), round(height * scale))
    grid = Image.new("RGB", (tile[0] * min(columns, len(moments)), tile[1] * math.ceil(len(moments) / columns)), "white")
    draw = ImageDraw.Draw(grid)
    font = ImageFont.load_default(size=max(12, tile[1] // 10))
    for i, (t, image) in enumerate(moments):
        x, y = tile[0] * (i % columns), tile[1] * (i // columns)
        grid.paste(image.convert("RGB").resize(tile), (x, y))
        label = f"{t:.1f} s"
        box = draw.textbbox((x + 4, y + 4), label, font=font)
        draw.rectangle((box[0] - 3, box[1] - 2, box[2] + 3, box[3] + 2), fill="black")
        draw.text((x + 4, y + 4), label, fill="white", font=font)
    return grid


def frames_between(path: str, start: float, end: float, count: int, edge: int = 500) -> list[tuple[float, Image.Image]]:
    """count evenly spaced frames from start to end, in one pass from the keyframe before start."""
    wanted = [start + (end - start) * i / max(count - 1, 1) for i in range(count)]
    picked: list[tuple[float, Image.Image]] = []
    last = None
    for time_s, frame in _decode(path, start):
        last = (time_s, frame)
        while wanted and time_s + 1e-6 >= wanted[0]:
            wanted.pop(0)
            if not picked or picked[-1][0] != time_s:
                picked.append((time_s, _fit(_upright(frame), edge)))
        if not wanted:
            break
    if last is None:
        raise ValueError("The video has no frames")
    if wanted and (not picked or picked[-1][0] != last[0]):  # the range runs past the end
        picked.append((last[0], _fit(_upright(last[1]), edge)))
    return picked


def sample(path: str, max_frames: int | None = None, edge: int = 768, tiles: int = 30) -> tuple[Image.Image, list[tuple[float, Image.Image]]]:
    """Everything Claude first sees of a video, from one pass through it: an overview sheet of up to tiles
    evenly spaced moments (one a second for short clips), and keyframes, which are the first frame, the
    last frame, and one still moment between each burst of movement. Still frames show where things ended
    up; a frame taken mid-movement is blurred and has a hand in the way."""
    length = max(duration(path), 0.1)
    if max_frames is None:
        max_frames = min(16, 8 + int(length // 20))  # longer videos have more steps
    gap = min(length / 80, 1.0)  # at least 80 candidates, so short clips keep fine timing
    candidates: list[tuple[float, bytes]] = []  # JPEG, so a long video fits in memory
    changes: list[float] = []  # how much each candidate differs from the one before
    previous, next_time, last = None, 0.0, None
    for time_s, frame in _decode(path):
        last = (time_s, frame)
        if time_s + 1e-6 < next_time:
            continue
        next_time = time_s + gap
        image = _upright(frame)
        small = np.asarray(image.resize((64, 36)).convert("L"), dtype=np.float32)
        changes.append(float(np.abs(small - previous).mean()) if previous is not None else 0.0)
        previous = small
        candidates.append((time_s, _jpeg(_fit(image, edge), 90)))
        last = None
    if not candidates:
        raise ValueError("The video has no frames")
    if last is not None:  # the very last frame fell between candidates; it shows how the task ended
        image = _upright(last[1])
        changes.append(float(np.abs(np.asarray(image.resize((64, 36)).convert("L"), dtype=np.float32) - previous).mean()))
        candidates.append((last[0], _jpeg(_fit(image, edge), 90)))

    def picture(i: int) -> tuple[float, Image.Image]:
        return candidates[i][0], Image.open(io.BytesIO(candidates[i][1]))

    # The overview: evenly spaced in time, one a second for short clips.
    count = min(tiles, len(candidates), max(2, math.ceil(length)))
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
