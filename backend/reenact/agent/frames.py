"""Keyframes from a video. Claude receives sampled frames, not video. Frames are
chosen where the picture changes most; uniform sampling is known to do badly here."""

from __future__ import annotations

import base64
import io

import av
import numpy as np
from PIL import Image


def _fit(image: Image.Image, width: int) -> Image.Image:
    if image.width <= width:
        return image
    return image.resize((width, round(image.height * width / image.width)))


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


def frame_at(path: str, t: float, width: int = 1024) -> tuple[float, Image.Image]:
    """The first frame at or after time t (or the last frame if t is past the end)."""
    last = None
    for time_s, frame in _decode(path):
        last = (time_s, frame)
        if time_s >= t:
            break
    if last is None:
        raise ValueError("The video has no frames")
    return last[0], _fit(last[1].to_image(), width)


def sample_keyframes(path: str, max_frames: int = 10, width: int = 768) -> list[tuple[float, Image.Image]]:
    """The first frame, the last frame, and the moments of greatest change between them."""
    total = max(duration(path), 0.1)
    gap = total / 80  # look at about 80 candidates
    candidates: list[tuple[float, Image.Image, float]] = []
    previous, next_time = None, 0.0
    for time_s, frame in _decode(path):
        if time_s + 1e-6 < next_time:
            continue
        next_time = time_s + gap
        image = frame.to_image()
        small = np.asarray(image.resize((64, 36)).convert("L"), dtype=np.float32)
        change = float(np.abs(small - previous).mean()) if previous is not None else float("inf")
        previous = small
        candidates.append((time_s, _fit(image, width), change))
    if not candidates:
        raise ValueError("The video has no frames")
    last = candidates[-1]
    candidates[-1] = (last[0], last[1], float("inf"))  # always keep the end state

    min_gap = total / (max_frames * 2)
    chosen: list[tuple[float, Image.Image]] = []
    for time_s, image, _ in sorted(candidates, key=lambda c: -c[2]):
        if len(chosen) >= max_frames:
            break
        if all(abs(time_s - c[0]) >= min_gap for c in chosen):
            chosen.append((time_s, image))
    return sorted(chosen, key=lambda c: c[0])
