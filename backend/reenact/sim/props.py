"""What makes the simulated bench look like a real one, modeled as meshes: the table's frame, the gripper's shell,
the arm's control box and cables, and the everyday things on the table.

They are for looks only. Each thing is a dict of finish name -> (vertices, faces), in meters, standing
at the origin of its own frame with z up. sim/look.py places them on the table.
"""

from __future__ import annotations

import numpy as np
from PIL import Image, ImageDraw, ImageFont

Mesh = tuple[np.ndarray, np.ndarray]  # vertices (n, 3) and triangles (m, 3), wound counter-clockwise seen from outside


def _join(*parts: Mesh) -> Mesh:
    verts, faces, at = [], [], 0
    for v, f in parts:
        verts.append(v)
        faces.append(f + at)
        at += len(v)
    return np.vstack(verts), np.vstack(faces)


def _outline(w: float, d: float, r: float, n: int = 6) -> np.ndarray:
    """A rounded rectangle, w wide and d deep, as points going counter-clockwise."""
    r = max(min(r, w / 2, d / 2), 1e-5)
    points = []
    for i, (sx, sy) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        for a in np.linspace(0, np.pi / 2, n + 1) + i * np.pi / 2:
            points.append([sx * (w / 2 - r) + r * np.cos(a), sy * (d / 2 - r) + r * np.sin(a)])
    return np.array(points)


def _slab(w: float, d: float, h: float, r: float, bevel: float = 0.0004, at: tuple[float, float, float] = (0, 0, 0), corner: int = 6) -> Mesh:
    """A rounded rectangle w by d, h thick, with softened top and bottom edges. `at` is the center of its underside.
    Each flat face has a narrow rim of its own, so the softened edge's shading stays in the rim and the face reflects as one flat sheet."""
    bevel = min(bevel, h / 2.5, w / 4, d / 4)
    rim = bevel + min(bevel, w / 8, d / 8)
    n = 4 * (corner + 1)  # points in an outline
    rings = [np.c_[_outline(w - 2 * inset, d - 2 * inset, r - inset, corner), np.full(n, z)]
             for inset, z in [(rim, 0), (bevel, 0), (0, bevel), (0, h - bevel), (bevel, h), (rim, h)]]
    verts = np.vstack([*rings, [[0, 0, 0], [0, 0, h]]])
    faces = []
    for k in range(5):
        for i in range(n):
            a, b = k * n + i, k * n + (i + 1) % n
            faces += [[a, b, b + n], [a, b + n, a + n]]
    for i in range(n):
        faces += [[6 * n, (i + 1) % n, i], [6 * n + 1, 5 * n + i, 5 * n + (i + 1) % n]]
    return verts + np.array(at), np.array(faces)


_CUBE = np.array([[x, y, z] for z in (0, 1) for y in (-0.5, 0.5) for x in (-0.5, 0.5)])
_CUBE_FACES = np.array([[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]])


def _box(w: float, d: float, h: float, at: tuple[float, float, float]) -> Mesh:
    """A plain box, for parts too small for their edges to show. `at` is the center of its underside."""
    return _CUBE * [w, d, h] + np.array(at), _CUBE_FACES


def _lettering(text: str, height: float, at: tuple[float, float, float]) -> list[Mesh]:
    """A word as thin raised strips, one for each run of ink in each row of the drawn letters, centered on `at`."""
    font = ImageFont.load_default(size=20)
    left, top, right, bottom = font.getbbox(text)
    image = Image.new("L", (right - left, bottom - top))
    ImageDraw.Draw(image).text((-left, -top), text, fill=255, font=font)
    ink = np.asarray(image) > 110
    dot = height / 14  # a capital letter is about 14 rows tall at this font size
    strips = []
    for row, line in enumerate(ink):
        edges = np.flatnonzero(np.diff(np.r_[0, line.astype(int), 0]))
        for start, end in zip(edges[::2], edges[1::2]):
            x = ((start + end) / 2 - ink.shape[1] / 2) * dot
            strips.append(_box((end - start) * dot, dot, 0.00006, (at[0] + x, at[1] + (ink.shape[0] / 2 - row - 0.5) * dot, at[2])))
    return strips


def _lathe(profile: list[tuple[float, float]], n: int = 48, at: tuple[float, float, float] = (0, 0, 0)) -> Mesh:
    """Spins a profile of (radius, height) points about the z axis. The profile runs from the axis, up the outside, back to the axis."""
    angles = np.linspace(0, 2 * np.pi, n, endpoint=False)
    verts = np.array([[r * np.cos(a), r * np.sin(a), z] for r, z in profile for a in angles])
    faces = []
    for k in range(len(profile) - 1):
        for i in range(n):
            a, b = k * n + i, k * n + (i + 1) % n
            faces += [[a, b, b + n], [a, b + n, a + n]]
    return verts + np.array(at), np.array(faces)


def _curve(points: list[tuple[float, float, float]], rounds: int = 4) -> np.ndarray:
    """A smooth path through roughly these points: each round cuts every corner, and the ends stay where they are."""
    path = np.array(points, dtype=float)
    for _ in range(rounds):
        cut = np.empty((2 * len(path) - 2, 3))
        cut[0::2], cut[1::2] = 0.75 * path[:-1] + 0.25 * path[1:], 0.25 * path[:-1] + 0.75 * path[1:]
        path = np.vstack([path[:1], cut, path[-1:]])
    return path


def _tube(path: np.ndarray, r: float, m: int = 12) -> Mesh:
    """A round tube along a path, closed at both ends."""
    verts, side = [], None
    for i, p in enumerate(path):
        t = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
        t /= np.linalg.norm(t)
        if side is None:  # any direction across the path to start with, then carried along it so the tube never twists
            side = np.cross([0, 1, 0] if abs(t[1]) < 0.9 else [1, 0, 0], t)
        side = side - side.dot(t) * t
        side /= np.linalg.norm(side)
        for a in np.linspace(0, 2 * np.pi, m, endpoint=False):
            verts.append(p + r * (np.cos(a) * side + np.sin(a) * np.cross(t, side)))
    k = len(path)
    verts += [path[0], path[-1]]
    faces = []
    for i in range(k - 1):
        for j in range(m):
            a, b = i * m + j, i * m + (j + 1) % m
            faces += [[a, b, b + m], [a, b + m, a + m]]
    for j in range(m):
        faces += [[k * m, (j + 1) % m, j], [k * m + 1, (k - 1) * m + j, (k - 1) * m + (j + 1) % m]]
    return np.array(verts), np.array(faces)


def _moved(mesh: Mesh, frame: np.ndarray, origin: np.ndarray) -> Mesh:
    """The mesh with its x, y and z axes laid along the columns of `frame`, which must be right-handed."""
    return mesh[0] @ frame.T + origin, mesh[1]


def laptop(open_by: float = 1.92) -> dict[str, Mesh]:
    """A 14-inch laptop in the current MacBook Pro's shape, open, with the hinge along -y and the screen facing +y."""
    w, d, base, lid = 0.311, 0.2164, 0.0095, 0.0055
    pitch, rows = 0.0188, [[1.0] * 14, [1.0] * 13 + [1.5], [1.5] + [1.0] * 13, [1.75] + [1.0] * 11 + [1.75], [2.25] + [1.0] * 10 + [2.25], [1, 1, 1, 1.25, 5, 1.25, 1, 1, 1, 1]]
    well_w, well_d = 0.275, len(rows) * pitch + 0.003
    well_y = -d / 2 + 0.019 + well_d / 2  # just in front of the hinge
    names = ["esc F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 .", "` 1 2 3 4 5 6 7 8 9 0 - = delete", "tab Q W E R T Y U I O P [ ] \\",
             "caps A S D F G H J K L ; ' return", "shift Z X C V B N M , . / shift", "fn control option command . command option < ^ >"]
    keys, legends = [], []
    for row, widths in enumerate(rows):
        x = -well_w / 2 + 0.0015
        unit = (well_w - 0.003) / sum(widths)
        for width, name in zip(widths, names[row].split()):
            center = (x + width * unit / 2, well_y + well_d / 2 - 0.0015 - (row + 0.5) * pitch, base + 0.0002)
            keys.append(_slab(width * unit - 0.0022, pitch - 0.0022, 0.0009, 0.0018, 0.0003, center))
            if name != ".":  # the power button and the space bar are blank
                legends += _lettering(name, 0.0042 if len(name) == 1 else 0.0024, (center[0], center[1], base + 0.0011))
            x += width * unit
    # Speaker holes in a strip on each side of the keyboard, ports on both sides, and four feet.
    holes = [_box(0.0009, 0.0009, 0.0001, (sx * (well_w / 2 + 0.0035 + i * 0.0022), well_y + well_d / 2 - 0.004 - j * 0.0022, base - 0.00005))
             for sx in (-1, 1) for i in range(5) for j in range(48)]
    ports = [_box(0.0003, length, height, (sx * (w / 2 + 0.0001), -d / 2 + along, base / 2 - height / 2))
             for sx, along, length, height in [(1, 0.03, 0.017, 0.0036), (1, 0.055, 0.0086, 0.0027), (1, 0.071, 0.0086, 0.0027), (1, 0.086, 0.0036, 0.0036),
                                               (-1, 0.032, 0.0245, 0.0022), (-1, 0.064, 0.0086, 0.0027), (-1, 0.085, 0.0145, 0.0046)]]
    feet = [_lathe([(0, -0.001), (0.007, -0.001), (0.008, 0), (0, 0)], 20, (sx * (w / 2 - 0.022), sy * (d / 2 - 0.02), 0)) for sx in (-1, 1) for sy in (-1, 1)]

    # The lid stands on the hinge line. Its own x runs to the viewer's right, y up the screen and z out of the screen.
    up, out = np.array([0, np.cos(open_by), np.sin(open_by)]), np.array([0, np.sin(open_by), -np.cos(open_by)])
    frame, hinge = np.c_[[-1, 0, 0], up, out], np.array([0, -d / 2 + 0.004, base + 0.003])

    def on_lid(mesh: Mesh) -> Mesh:
        return _moved(mesh, frame, hinge)

    sw, sd = w - 0.012, d - 0.012  # the lit part of the screen, inside a thin black border
    # An editor on the screen: a file list down the left, then lines of code as thin strips, a few of them green.
    text, accent, step, tall, top = [], [], 0.0066, 0.0021, d - 0.026
    lines = [(0, 0.052, 1), (0, 0.118, 0), (1, 0.094, 0), (1, 0.141, 0), (2, 0.073, 0), (2, 0.126, 1), (2, 0.088, 0), (1, 0.034, 0), (0, 0, 0), (0, 0.061, 1), (0, 0.132, 0), (1, 0.107, 0),
             (2, 0.149, 0), (2, 0.066, 0), (3, 0.097, 1), (3, 0.121, 0), (2, 0.041, 0), (1, 0.083, 0), (1, 0.028, 0), (0, 0, 0), (0, 0.079, 0), (1, 0.136, 0), (1, 0.058, 1), (0, 0.024, 0)]
    for line, (indent, length, green) in enumerate(lines):
        if length:
            x = -sw / 2 + 0.072 + indent * 0.011
            (accent if green else text).append(_slab(length, tall, 0.0003, 0.0006, 0.00003, (x + length / 2, top - line * step, 0.0006)))
    side = [_slab(length, tall, 0.0003, 0.0006, 0.00003, (-sw / 2 + 0.012 + length / 2, top - line * step, 0.0006))
            for line, length in enumerate([0.03, 0.041, 0.026, 0.036, 0.044, 0.022, 0.033, 0.039, 0.028])]
    panel = _slab(0.058, sd - 0.0005, 0.00015, 0.004, 0.00003, (-sw / 2 + 0.0292, d / 2, 0.0006))  # the file list's darker column
    return {
        "aluminum": _join(_slab(w, d, base, 0.011), on_lid(_slab(w, d, lid, 0.011, at=(0, d / 2, -lid)))),
        "well": _join(_slab(well_w, well_d, 0.0003, 0.003, 0.0001, (0, well_y, base - 0.0001)), _slab(0.25, 0.012, 0.007, 0.0035, at=(0, -d / 2 + 0.006, base - 0.0035)), *holes, *ports, *feet),
        "keys": _join(*keys),
        "legend": _join(*legends),
        "trackpad": _slab(0.13, 0.08, 0.0002, 0.004, 0.00005, (0, d / 2 - 0.049, base - 0.0001)),
        "bezel": _join(on_lid(_slab(w - 0.004, d - 0.004, 0.0003, 0.009, 0.0001, (0, d / 2, 0))), on_lid(_slab(0.02, 0.0052, 0.0002, 0.0026, 0.00005, (0, d - 0.0125, 0.0006)))),
        "screen": on_lid(_slab(sw, sd, 0.0003, 0.006, 0.0001, (0, d / 2, 0.0003))),
        "panel": on_lid(panel),
        "glyphs": on_lid(_join(*text, *side)),
        "accent": on_lid(_join(*accent)),
    }


def _fillet(corner: tuple[float, float], start: float, r: float) -> list[tuple[float, float]]:
    """A quarter circle of a profile, turning counter-clockwise from the angle `start` about `corner`."""
    return [(corner[0] + r * np.cos(a), corner[1] + r * np.sin(a)) for a in start + np.linspace(0, np.pi / 2, 6)]


def mug() -> dict[str, Mesh]:
    """A ceramic mug with coffee in it. The handle points along +x."""
    r, h, wall = 0.041, 0.095, 0.004
    outside = [(0, 0.0015), (r - 0.009, 0.0015), (r - 0.009, 0), *_fillet((r - 0.005, 0.005), -np.pi / 2, 0.005)]  # a foot ring, then the rounded base
    lip = [*_fillet((r - wall / 2, h - wall / 2), 0, wall / 2), *_fillet((r - wall / 2, h - wall / 2), np.pi / 2, wall / 2)]
    inside = [(r - wall, 0.02), *[(r - wall - 0.008 + 0.008 * np.cos(a), 0.02 - 0.008 * np.sin(a)) for a in np.linspace(0, np.pi / 2, 6)], (0, 0.012)]
    arc = np.linspace(-np.pi / 2, np.pi / 2, 28)
    grip = np.c_[r - 0.003 + 0.026 * np.cos(arc) ** 0.8, np.zeros(28), h * 0.5 + 0.03 * np.sin(arc)]  # a little squarer than a half circle
    return {"ceramic": _join(_lathe(outside + lip + inside, 72), _tube(grip, 0.0058, 16)),
            "coffee": _lathe([(0, 0.07), (r - wall, 0.07), (r - wall, 0.0775), (r - wall - 0.002, 0.077), (0, 0.077)], 72)}


def table(hx: float, hy: float, thick: float, height: float) -> dict[str, Mesh]:
    """What makes a board a table: a steel tube frame bolted together, leveling feet, and a wood strip around the edge.
    The top's upper face is z = 0 and its center is the origin; hx and hy are its half sizes."""
    leg, rail, inset, under = 0.05, 0.06, 0.04, -thick
    lx, ly = hx - inset - leg / 2, hy - inset - leg / 2  # where the legs stand
    steel = [_slab(leg, leg, height - thick - 0.03, 0.006, 0.001, (sx * lx, sy * ly, -height + 0.03)) for sx in (-1, 1) for sy in (-1, 1)]
    steel += [_slab(2 * lx - leg, 0.025, rail, 0.003, 0.0008, (0, sy * (ly + leg / 2 - 0.0125), under - rail)) for sy in (-1, 1)]
    steel += [_slab(0.025, 2 * ly - leg, rail, 0.003, 0.0008, (sx * (lx + leg / 2 - 0.0125), 0, under - rail)) for sx in (-1, 1)]
    feet = [_lathe([(0, 0), (0.02, 0), (0.024, 0.004), (0.024, 0.008), (0.012, 0.012), (0, 0.012)], 32, (sx * lx, sy * ly, -height)) for sx in (-1, 1) for sy in (-1, 1)]
    head = _join(_lathe([(0, 0), (0.0095, 0), (0.0095, 0.0012), (0, 0.0012)], 24), _lathe([(0, 0.0012), (0.0068, 0.0012), (0.0068, 0.0052), (0.006, 0.006), (0, 0.006)], 6))  # a washer and a hex head
    bolts = [_lathe([(0, 0.012), (0.006, 0.012), (0.006, 0.03), (0, 0.03)], 16, (sx * lx, sy * ly, -height)) for sx in (-1, 1) for sy in (-1, 1)]  # the feet's threads
    for sx in (-1, 1):
        for sy in (-1, 1):
            for z in (under - 0.018, under - 0.042):  # two bolts through each face of each leg, into the rails
                bolts.append(_moved(head, np.c_[[1, 0, 0], [0, 0, -sy], [0, sy, 0]], np.array([sx * lx, sy * (ly + leg / 2), z])))
                bolts.append(_moved(head, np.c_[[0, 1, 0], [0, 0, sx], [sx, 0, 0]], np.array([sx * (lx + leg / 2), sy * ly, z])))
    banding = [_slab(2 * hx + 0.005, 0.0025, thick, 0.0008, 0.0006, (0, sy * (hy + 0.00125), under)) for sy in (-1, 1)]
    banding += [_slab(0.0025, 2 * hy, thick, 0.0008, 0.0006, (sx * (hx + 0.00125), 0, under)) for sx in (-1, 1)]
    return {"steel": _join(*steel), "well": _join(*feet), "bolt": _join(*bolts), "banding": _join(*banding)}


def mount() -> dict[str, Mesh]:
    """The plate an arm is bolted to, with its four bolts. The arm stands at the origin."""
    cap = [(0, 0.006), (0.0065, 0.006), (0.0065, 0.0125), (0.0058, 0.0135), (0, 0.0135)]
    return {"aluminum": _slab(0.2, 0.2, 0.006, 0.014, 0.0008), "bolt": _join(*[_lathe(cap, 20, (sx * 0.08, sy * 0.08, 0)) for sx in (-1, 1) for sy in (-1, 1)])}


def gripper() -> dict[str, Mesh]:
    """The shell of a parallel gripper's body: a coupling on the arm's flange, a black housing, and the rail the fingers slide on.
    It stands on the flange with the fingers' side at z = 0.024, and the fingers slide along x."""
    screws = [_lathe([(0, 0), (0.0028, 0), (0.0028, 0.0012), (0, 0.0012)], 12, (sx * 0.038, sy * 0.014, 0.024)) for sx in (-1, 1) for sy in (-1, 1)]
    return {
        "aluminum": _join(_lathe([(0, 0), (0.0375, 0), (0.0375, 0.007), (0, 0.007)], 48), _slab(0.086, 0.016, 0.001, 0.002, 0.0003, (0, 0, 0.0238))),
        "anodized": _slab(0.094, 0.044, 0.0175, 0.01, 0.0015, (0, 0, 0.0065)),
        "bolt": _join(*screws),
        "accent": _box(0.008, 0.0004, 0.002, (0.03, -0.0221, 0.014)),  # a status light
    }


def finger() -> dict[str, Mesh]:
    """One gripper finger: a carriage on the rail, a machined blade and a rubber pad. It stands on the rail and grips toward -x."""
    blade = _join(_slab(0.016, 0.026, 0.014, 0.002, 0.0008, (0.004, 0, 0)), _slab(0.006, 0.022, 0.112, 0.0015, 0.0008, (0.001, 0, 0.012)))
    screws = [_moved(_lathe([(0, 0), (0.0022, 0), (0.0022, 0.001), (0, 0.001)], 12), np.c_[[0, 1, 0], [0, 0, 1], [1, 0, 0]], np.array([0.004, 0, z])) for z in (0.022, 0.04)]
    return {"aluminum": blade, "bolt": _join(*screws), "well": _slab(0.002, 0.02, 0.05, 0.0008, 0.0005, (-0.003, 0, 0.073))}


def wiring(edge: float, floor: float) -> dict[str, Mesh]:
    """What an arm is wired to: a control box on the floor under the table, an emergency stop on the table, and their cables,
    which run off the table's back edge at y = `edge` and down to the box. The arm stands at the origin on a table whose top is z = 0."""
    w, d, h = 0.46, 0.27, 0.42
    bx, by = 0.22, edge + 0.3  # the box's center
    back, low = by - d / 2, floor + 0.012
    box = _slab(w, d, h, 0.012, 0.003, (bx, by, low))
    door = _slab(w - 0.03, 0.002, h - 0.03, 0.006, 0.0008, (bx, by + d / 2, low + 0.015))
    handle = _slab(0.012, 0.012, 0.09, 0.003, 0.001, (bx + w / 2 - 0.045, by + d / 2 + 0.002, low + h / 2 - 0.045))
    feet = [_lathe([(0, 0), (0.014, 0), (0.014, 0.012), (0, 0.012)], 20, (bx + sx * (w / 2 - 0.04), by + sy * (d / 2 - 0.04), floor)) for sx in (-1, 1) for sy in (-1, 1)]
    glands = [_moved(_lathe([(0, 0), (0.011, 0), (0.011, 0.01), (0.008, 0.016), (0, 0.016)], 6), np.c_[[1, 0, 0], [0, 0, 1], [0, -1, 0]], np.array([x, back, low + 0.06])) for x in (bx - 0.1, bx)]

    stop = np.array([0.2, edge + 0.07, 0])  # where the emergency stop stands
    button = _lathe([(0, 0.04), (0.016, 0.04), (0.016, 0.046), (0.021, 0.048), (0.021, 0.054), (0.017, 0.059), (0.009, 0.062), (0, 0.0625)], 40, tuple(stop))
    collar = _lathe([(0, 0.04), (0.019, 0.04), (0.019, 0.044), (0, 0.044)], 40, tuple(stop))
    hang = edge - 0.011  # where a cable hangs behind the table
    arm = _curve([(0, -0.06, 0.03), (0, -0.1, 0.03), (0.01, -0.125, 0.007), (0.03, hang + 0.03, 0.007), (0.035, hang, 0.004), (0.04, hang - 0.004, -0.06),
                  (0.07, hang, floor + 0.3), (0.1, hang + 0.02, floor + 0.02), (bx - 0.1, back - 0.09, floor + 0.012), (bx - 0.1, back - 0.05, low + 0.06), (bx - 0.1, back - 0.012, low + 0.06)])
    lead = _curve([(stop[0], stop[1] - 0.035, 0.02), (stop[0], stop[1] - 0.05, 0.02), (stop[0] + 0.01, hang + 0.02, 0.004), (stop[0] + 0.012, hang, 0.003), (stop[0] + 0.014, hang - 0.003, -0.05),
                   (bx + 0.02, hang, floor + 0.3), (bx + 0.03, hang + 0.03, floor + 0.03), (bx, back - 0.08, floor + 0.01), (bx, back - 0.05, low + 0.06), (bx, back - 0.012, low + 0.06)])
    plug = _moved(_lathe([(0, 0), (0.013, 0), (0.013, 0.03), (0.009, 0.036), (0, 0.036)], 24), np.c_[[1, 0, 0], [0, 0, 1], [0, -1, 0]], np.array([0, -0.045, 0.03]))  # where the cable leaves the arm's base
    return {
        "cabinet": _join(box, door),
        "well": _join(handle, *feet, _tube(arm, 0.007), _tube(lead, 0.0035, 8), plug),
        "bolt": _join(*glands, collar),
        "hazard": _slab(0.072, 0.072, 0.04, 0.008, 0.002, tuple(stop)),
        "stop": button,
    }


def notebook() -> dict[str, Mesh]:
    """A closed hardcover notebook with an elastic band, lying flat. Its spine runs along -x."""
    w, d = 0.13, 0.21
    covers = _join(_slab(w, d, 0.0018, 0.006), _slab(w, d, 0.0018, 0.006, at=(0, 0, 0.0122)), _slab(0.004, d, 0.014, 0.0015, at=(-w / 2 + 0.002, 0, 0)))
    return {
        "cover": covers,
        "paper": _slab(w - 0.006, d - 0.006, 0.0106, 0.004, 0.0002, (0.001, 0, 0.0017)),
        "well": _slab(0.007, d + 0.0012, 0.0148, 0.0008, 0.0003, (w / 2 - 0.022, 0, -0.0004)),  # the elastic band
    }


def pen() -> dict[str, Mesh]:
    """A click pen lying along x, resting on its side at z = 0."""
    lie = np.c_[[0, 1, 0], [0, 0, 1], [1, 0, 0]]  # the pen's length runs along x, and its clip is on top
    rest = np.array([-0.07, 0, 0.0048])
    barrel = _lathe([(0, 0.022), (0.0048, 0.022), (0.0048, 0.128), (0, 0.128)], 24)
    metal = _join(_lathe([(0, 0), (0.0012, 0), (0.0042, 0.02), (0.0042, 0.022), (0, 0.022)], 24),  # the tip
                  _lathe([(0, 0.128), (0.0042, 0.128), (0.0042, 0.131), (0.0026, 0.131), (0.0026, 0.139), (0, 0.139)], 24),  # the ring and the button
                  _slab(0.004, 0.0022, 0.036, 0.0008, at=(0, 0.0058, 0.09)))  # the clip
    return {"pen": _moved(barrel, lie, rest), "aluminum": _moved(metal, lie, rest)}
