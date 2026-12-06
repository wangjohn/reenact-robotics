"""Keyframes from a video. Claude receives sampled frames, not video. Frames are
chosen at the still moments between movements; uniform sampling is known to do badly here."""

from __future__ import annotations

import base64
import io
import itertools

import av
import numpy as np
from PIL import Image


def _fit(image: Image.Image, edge: int) -> Image.Image:
    """Shrinks the image so its longer side is at most edge, so portrait and landscape cost the same."""
    scale = edge / max(image.size)
    return image if scale >= 1 else image.resize((round(image.width * scale), round(image.height * scale)))


def _upright(frame: av.VideoFrame) -> Image.Image:
    """Phones store portrait video as landscape plus a rotation tag, which to_image() ignores."""
    image = frame.to_image()
    return image.rotate(frame.rotation, expand=True) if frame.rotation else image


def jpeg_b64(image: Image.Image, quality: int = 82) -> str:
    buffer = io.BytesIO()
    image.convert("RGB").save(buffer, "JPEG", quality=quality)
    return base64.standard_b64encode(buffer.getvalue()).decode()


def duration(path: str) -> float:
    with av.open(path) as container:
        return float(container.duration or 0) / av.time_base


def _decode(path: str):
    with av.open(path) as container:
        stream = container.streams.video[0]
        for frame in container.decode(stream):
            yield float(frame.pts * stream.time_base) if frame.pts is not None else 0.0, frame


def frame_at(path: str, t: float, edge: int = 1024) -> tuple[float, Image.Image]:
    """The first frame at or after time t (or the last frame if t is past the end)."""
    last = None
    for time_s, frame in _decode(path):
        last = (time_s, frame)
        if time_s >= t:
            break
    if last is None:
        raise ValueError("The video has no frames")
    return last[0], _fit(_upright(last[1]), edge)


def sample_keyframes(path: str, max_frames: int = 10, edge: int = 768) -> list[tuple[float, Image.Image]]:
    """The first frame, the last frame, and one still moment between each burst of movement.
    Still frames show where things ended up; a frame taken mid-movement is blurred and has a hand in the way."""
    gap = max(duration(path), 0.1) / 80  # look at about 80 candidates
    candidates: list[tuple[float, Image.Image]] = []
    changes: list[float] = []  # how much each candidate differs from the one before
    previous, next_time = None, 0.0
    for time_s, frame in _decode(path):
        if time_s + 1e-6 < next_time:
            continue
        next_time = time_s + gap
        image = _upright(frame)
        small = np.asarray(image.resize((64, 36)).convert("L"), dtype=np.float32)
        changes.append(float(np.abs(small - previous).mean()) if previous is not None else 0.0)
        previous = small
        candidates.append((time_s, _fit(image, edge)))
    if not candidates:
        raise ValueError("The video has no frames")

    # The biggest bursts of movement, spaced apart. Anything under a tenth of the biggest is noise.
    spacing = max(2, len(candidates) // (max_frames * 2))
    noise = max(changes) / 10
    bursts: list[int] = []
    for i in sorted(range(len(candidates)), key=lambda i: -changes[i]):
        if len(bursts) < max_frames - 1 and changes[i] > noise and all(abs(i - b) >= spacing for b in bursts):
            bursts.append(i)
    still = [min(range(a, b), key=lambda i: changes[i]) for a, b in itertools.pairwise(sorted(bursts))]
    return [candidates[i] for i in sorted({0, *still, len(candidates) - 1})]
