"""Where things are on the table, measured from a video frame instead of judged by eye.

Claude points, in pixels of one frame, at the four corners of a rectangle of known size lying on
the table (a sheet of letter paper unless it says otherwise) and at the spot where each thing
touches the table. The four corners fix the homography from the image to the table plane, which
turns every other pixel on that plane into meters. It needs no camera calibration and is exact for
points on the table; the error left is how well Claude points."""

from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw

LETTER = (0.2794, 0.2159)  # a sheet of letter paper with its long side facing the camera, meters
CENTER = (0.0, 0.47)  # where the rectangle's center goes in the scene: the middle of the arm's reach


def homography(src, dst) -> np.ndarray:
    """The 3x3 matrix that takes each of four src points to its dst point."""
    a, b = [], []
    for (x, y), (u, v) in zip(src, dst, strict=True):
        a += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        b += [u, v]
    return np.append(np.linalg.solve(np.array(a, float), np.array(b, float)), 1).reshape(3, 3)


def apply(h: np.ndarray, point) -> np.ndarray:
    x, y, w = h @ [point[0], point[1], 1]
    return np.array([x / w, y / w])


def measure(corners, points: dict, frame_size: tuple[int, int], size=LETTER, center=CENTER) -> dict:
    """Scene positions in meters for pixel points. corners go near left, near right, far right,
    far left as the camera sees them. A thing given one point gets its position; a thing given
    two (its two ends) gets the middle as its position and the distance between them as its length."""
    corners = np.asarray(corners, float)
    if corners.shape != (4, 2):
        raise ValueError("Give the rectangle's four corners, each as [x, y] in pixels.")
    # Near left, near right, far right, far left turn one way in the image (y points down).
    # Any other order, or three corners in a line, gives a table that is flipped or folded.
    edges = np.roll(corners, -1, axis=0) - corners
    following = np.roll(edges, -1, axis=0)
    if not (edges[:, 0] * following[:, 1] - edges[:, 1] * following[:, 0] < 0).all():
        raise ValueError("The corners must go near left, near right, far right, far left as the camera sees them, and outline the rectangle.")
    w, d = size
    table = homography(corners, [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)])
    table /= table[2] @ [*corners.mean(axis=0), 1]  # so a point on the table's side of the horizon has w > 0
    found = {}
    for name, pixels in points.items():
        pixels = np.asarray(pixels, float)
        if pixels.ndim != 2 or pixels.shape[1] != 2 or len(pixels) not in (1, 2):
            raise ValueError(f"{name}: give one point, or two for its two ends, each as [x, y] in pixels.")
        if not all(0 <= x <= frame_size[0] and 0 <= y <= frame_size[1] for x, y in pixels):
            raise ValueError(f"{name}: a point is outside the frame, which is {frame_size[0]} x {frame_size[1]} pixels.")
        if any(table[2] @ [x, y, 1] <= 0 for x, y in pixels):
            raise ValueError(f"{name}: a point is above the table's horizon, so it is not on the table.")
        ends = [apply(table, p) for p in pixels]
        thing = {"pos": [round(float(v), 3) + 0.0 for v in np.mean(ends, axis=0) + center]}
        if len(ends) == 2:
            thing["length"] = round(float(np.linalg.norm(ends[1] - ends[0])), 3)
        found[name] = thing
    return found


def mark(image: Image.Image, corners, points: dict) -> Image.Image:
    """The frame with the rectangle and the points drawn on it, so Claude can see what it pointed at."""
    image = image.convert("RGB")
    draw = ImageDraw.Draw(image)
    draw.polygon([tuple(c) for c in corners], outline=(0, 255, 120), width=3)
    for name, pixels in points.items():
        for x, y in pixels:
            draw.ellipse((x - 5, y - 5, x + 5, y + 5), fill=(255, 0, 200), outline=(255, 255, 255))
        x, y = pixels[0]
        draw.text((x + 8, y - 6), name, fill=(255, 255, 255), stroke_width=2, stroke_fill=(0, 0, 0))
    return image
