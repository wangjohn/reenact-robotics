"""The everyday things on the table, modeled as meshes: a laptop, a mug, a notebook and a pen.

They are for looks only. Each thing is a dict of finish name -> (vertices, faces), in meters, standing
at the origin of its own frame with z up. sim/look.py places them on the table.
"""

from __future__ import annotations

import numpy as np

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


def _slab(w: float, d: float, h: float, r: float, bevel: float = 0.0004, at: tuple[float, float, float] = (0, 0, 0)) -> Mesh:
    """A rounded rectangle w by d, h thick, with softened top and bottom edges. `at` is the center of its underside."""
    bevel = min(bevel, h / 2.5, w / 4, d / 4)
    n = 28  # points in an outline
    rings = [np.c_[_outline(w - 2 * inset, d - 2 * inset, r - inset), np.full(n, z)] for inset, z in [(bevel, 0), (0, bevel), (0, h - bevel), (bevel, h)]]
    verts = np.vstack([*rings, [[0, 0, 0], [0, 0, h]]])
    faces = []
    for k in range(3):
        for i in range(n):
            a, b = k * n + i, k * n + (i + 1) % n
            faces += [[a, b, b + n], [a, b + n, a + n]]
    for i in range(n):
        faces += [[4 * n, (i + 1) % n, i], [4 * n + 1, 3 * n + i, 3 * n + (i + 1) % n]]
    return verts + np.array(at), np.array(faces)


def _lathe(profile: list[tuple[float, float]], n: int = 48) -> Mesh:
    """Spins a profile of (radius, height) points about the z axis. The profile runs from the axis, up the outside, back to the axis."""
    angles = np.linspace(0, 2 * np.pi, n, endpoint=False)
    verts = np.array([[r * np.cos(a), r * np.sin(a), z] for r, z in profile for a in angles])
    faces = []
    for k in range(len(profile) - 1):
        for i in range(n):
            a, b = k * n + i, k * n + (i + 1) % n
            faces += [[a, b, b + n], [a, b + n, a + n]]
    return verts, np.array(faces)


def _tube(path: np.ndarray, r: float, m: int = 12) -> Mesh:
    """A round tube along a path that lies in the x-z plane, closed at both ends."""
    verts = []
    for i, p in enumerate(path):
        t = path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]
        t /= np.linalg.norm(t)
        side = np.array([t[2], 0, -t[0]])  # across the path, in its plane
        for a in np.linspace(0, 2 * np.pi, m, endpoint=False):
            verts.append(p + r * (np.cos(a) * side + np.sin(a) * np.array([0, 1, 0])))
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
    keys = []
    for row, widths in enumerate(rows):
        x = -well_w / 2 + 0.0015
        unit = (well_w - 0.003) / sum(widths)
        for width in widths:
            keys.append(_slab(width * unit - 0.0022, pitch - 0.0022, 0.0009, 0.0018, 0.0003, (x + width * unit / 2, well_y + well_d / 2 - 0.0015 - (row + 0.5) * pitch, base + 0.0002)))
            x += width * unit

    # The lid stands on the hinge line. Its own x runs to the viewer's right, y up the screen and z out of the screen.
    up, out = np.array([0, np.cos(open_by), np.sin(open_by)]), np.array([0, np.sin(open_by), -np.cos(open_by)])
    frame, hinge = np.c_[[-1, 0, 0], up, out], np.array([0, -d / 2 + 0.004, base + 0.003])

    def on_lid(mesh: Mesh) -> Mesh:
        return _moved(mesh, frame, hinge)

    sw, sd = w - 0.012, d - 0.012  # the lit part of the screen, inside a thin black border
    text, accent = [], []
    for line, (indent, length, green) in enumerate([(0, 0.07, 1), (0, 0.15, 0), (1, 0.11, 0), (1, 0.17, 0), (2, 0.09, 1), (2, 0.14, 0), (1, 0.06, 0), (0, 0.04, 0), (0, 0, 0), (0, 0.12, 1), (1, 0.16, 0), (1, 0.08, 0), (0, 0.05, 0)]):
        if length:
            x, y = -sw / 2 + 0.07 + indent * 0.014, d - 0.03 - line * 0.011
            (accent if green else text).append(_slab(length, 0.0034, 0.0002, 0.001, 0.00005, (x + length / 2, y, 0.0006)))
    side = [_slab(0.036, 0.0034, 0.0002, 0.001, 0.00005, (-sw / 2 + 0.03, d - 0.03 - line * 0.011, 0.0006)) for line in range(0, 9, 2)]
    return {
        "aluminum": _join(_slab(w, d, base, 0.011), on_lid(_slab(w, d, lid, 0.011, at=(0, d / 2, -lid)))),
        "well": _join(_slab(well_w, well_d, 0.0003, 0.003, 0.0001, (0, well_y, base - 0.0001)), _slab(0.25, 0.012, 0.007, 0.0035, at=(0, -d / 2 + 0.006, base - 0.0035))),
        "keys": _join(*keys),
        "trackpad": _slab(0.13, 0.08, 0.0002, 0.004, 0.00005, (0, d / 2 - 0.049, base - 0.0001)),
        "bezel": _join(on_lid(_slab(w - 0.004, d - 0.004, 0.0003, 0.009, 0.0001, (0, d / 2, 0))), on_lid(_slab(0.02, 0.0052, 0.0002, 0.0026, 0.00005, (0, d - 0.0125, 0.0006)))),
        "screen": on_lid(_slab(sw, sd, 0.0003, 0.006, 0.0001, (0, d / 2, 0.0003))),
        "glyphs": on_lid(_join(*text, *side)),
        "accent": on_lid(_join(*accent)),
    }


def mug() -> dict[str, Mesh]:
    """A ceramic mug with coffee in it. The handle points along +x."""
    r, h, wall = 0.041, 0.095, 0.0035
    body = _lathe([(0, 0), (r - 0.004, 0), (r, 0.004), (r, h - 0.002), (r - wall / 2, h), (r - wall, h - 0.002), (r - wall, 0.012), (0, 0.012)])
    arc = np.linspace(-np.pi / 2, np.pi / 2, 16)
    handle = _tube(np.c_[r - 0.004 + 0.027 * np.cos(arc), np.zeros(16), h * 0.52 + 0.027 * np.sin(arc)], 0.0055)
    return {"ceramic": _join(body, handle), "coffee": _lathe([(0, 0.072), (r - wall, 0.072), (r - wall, 0.078), (0, 0.078)])}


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
