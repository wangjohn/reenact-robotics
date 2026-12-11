"""What a viewer needs to draw the world: every visible geom, attached to its body.

A recording is body poses per frame, so the browser only has to move bodies.
"""

from __future__ import annotations

import hashlib
import math
import threading

import mujoco
import numpy as np
from PIL import Image

from .sim.model import THING_GROUP
from .sim.world import World

_TYPES = {
    mujoco.mjtGeom.mjGEOM_BOX: "box",
    mujoco.mjtGeom.mjGEOM_CYLINDER: "cylinder",
    mujoco.mjtGeom.mjGEOM_CAPSULE: "capsule",
    mujoco.mjtGeom.mjGEOM_SPHERE: "sphere",
    mujoco.mjtGeom.mjGEOM_MESH: "mesh",
}


def geometry(model: mujoco.MjModel) -> dict:
    """Every visible geom of a model and the body it is attached to."""
    m = model
    geoms = []
    for g in range(m.ngeom):
        kind = _TYPES.get(int(m.geom_type[g]))
        if kind is None or m.geom_group[g] == 3:  # group 3 is the arm's collision capsules
            continue
        mat = int(m.geom_matid[g])
        rgba = m.mat_rgba[mat] if mat >= 0 else m.geom_rgba[g]
        geoms.append({
            "body": int(m.geom_bodyid[g]), "type": kind, "size": m.geom_size[g].round(5).tolist(),
            "pos": m.geom_pos[g].round(5).tolist(), "quat": m.geom_quat[g].round(6).tolist(),
            "rgba": np.asarray(rgba).round(3).tolist(), "mesh": int(m.geom_dataid[g]) if kind == "mesh" else None,
            "material": m.material(mat).name if mat >= 0 else None,
        })
    return {"n_bodies": int(m.nbody), "bodies": [m.body(b).name for b in range(m.nbody)], "geoms": geoms}


CREASE = math.cos(math.pi / 3.5)  # faces that turn less than this meet smoothly; sharper edges stay sharp
_shaded: dict[bytes, tuple[dict, bytes]] = {}
_shaded_lock = threading.Lock()


def _crease(v: np.ndarray, f: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """One mesh as indexed triangles with a normal at each vertex: smooth along curves, sharp at real edges.

    MuJoCo keeps a mesh's corners apart where its file did, so first the corners at one spot are joined.
    Then each corner's normal is the sum of the normals of the faces around it that turn less than CREASE from its own,
    and corners at one spot with the same normal become one vertex.
    """
    p = v[f]
    normal = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    area = np.linalg.norm(normal, axis=1)
    f, normal = f[area > 1e-12], normal[area > 1e-12] / area[area > 1e-12, None]  # a face with no area draws nothing and has no normal
    _, first, weld = np.unique(np.round(v / 1e-6).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    corners = weld.ravel()[f].ravel()  # 3 per face, by joined vertex
    face = np.repeat(normal, 3, axis=0)
    # Every pair of corners at the same vertex, itself included.
    order = np.argsort(corners, kind="stable")
    at = corners[order]
    starts = np.flatnonzero(np.r_[True, at[1:] != at[:-1]])
    sizes = np.diff(np.r_[starts, len(at)])
    k = np.repeat(sizes, sizes)
    a = np.repeat(np.arange(len(at)), k)
    b = np.repeat(np.repeat(starts, sizes), k) + np.arange(len(a)) - np.repeat(np.cumsum(k) - k, k)
    a, b = order[a], order[b]
    near = np.einsum("ij,ij->i", face[a], face[b]) >= CREASE
    smooth = np.stack([np.bincount(a[near], face[b[near], axis], minlength=len(corners)) for axis in range(3)], axis=1)
    smooth /= np.maximum(np.linalg.norm(smooth, axis=1, keepdims=True), 1e-20)
    key = np.column_stack([corners, np.round(smooth * 1e4).astype(np.int64)])
    _, keep, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return v[first[corners[keep]]], smooth[keep], index.reshape(-1, 3)


def shaded_meshes(model: mujoco.MjModel) -> tuple[dict, bytes]:
    """Every mesh, ready to draw: where each one starts and how big it is, and the bytes.

    The bytes are all positions (float32 xyz), then all normals (int8 xyz, 127 is 1, padded to a multiple of 4 bytes),
    then all faces (uint32 triples, indexed per mesh). Normals that small look the same and download in a quarter of the bytes.
    The browser does no geometry work. Worked out once per set of meshes, since every scene shares them.
    """
    m = model
    name = hashlib.sha256(b"".join(a.tobytes() for a in (m.mesh_vert, m.mesh_face, m.mesh_vertadr, m.mesh_faceadr))).digest()
    with _shaded_lock:
        if name in _shaded:
            return _shaded[name]
    parts = [_crease(m.mesh_vert[m.mesh_vertadr[i]:m.mesh_vertadr[i] + m.mesh_vertnum[i]],
                     m.mesh_face[m.mesh_faceadr[i]:m.mesh_faceadr[i] + m.mesh_facenum[i]]) for i in range(m.nmesh)]
    layout, verts, faces = [], 0, 0
    for position, _, face in parts:
        layout.append({"vert_start": verts, "vert_count": len(position), "face_start": faces, "face_count": len(face)})
        verts, faces = verts + len(position), faces + len(face)
    normals = np.round(np.concatenate([part[1] for part in parts]) * 127).astype(np.int8).tobytes()
    data = b"".join([np.concatenate([part[0] for part in parts]).astype(np.float32).tobytes(),
                     normals + bytes(-len(normals) % 4),  # padded, so the faces start on a 4-byte boundary
                     np.concatenate([part[2] for part in parts]).astype(np.uint32).tobytes()])
    shaded = ({"meshes": layout, "n_verts": verts, "n_faces": faces}, data)
    with _shaded_lock:
        _shaded[name] = shaded
    return shaded


def pose_of(world: World) -> bytes:
    """One frame of body poses for a world that is not running."""
    return np.hstack([world.data.xpos, world.data.xquat]).astype(np.float32).tobytes()


_render_lock = threading.Lock()

CAMERAS = {
    # lookat, distance, azimuth, elevation
    "front": ([0.0, 0.4, 0.12], 1.5, -90.0, -28.0),
    "top": ([0.0, 0.47, 0.0], 1.3, 90.0, -89.0),
}


def render(world: World, camera: str = "front", width: int = 960, height: int = 600) -> Image.Image | None:
    """A picture from MuJoCo's own renderer. Returns None when no OpenGL is available."""
    return _render(world, *CAMERAS[camera], plan=camera == "top", width=width, height=height)


def closeup(world: World, width: int = 960, height: int = 600) -> Image.Image | None:
    """The paper from straight above, filling the picture, turned as the plan is. None when nothing is drawn, or with no OpenGL.
    From the other cameras a drawing is a few pixels high, too small to read or to see which stroke is off."""
    sheets = [t for t in world.scene.things if t.shape == "sheet"]
    if not world.ink or not sheets:
        return None
    corners = np.array([world.point(t.name, (x * t.size[0] / 2, y * t.size[1] / 2)) for t in sheets for x in (-1, 1) for y in (-1, 1)])
    low, high = corners.min(axis=0), corners.max(axis=0)
    across, up = (high - low) * 1.15  # a margin, so the edges of the paper show
    tall = max(up, across * height / width)  # what the picture must show from top to bottom, in meters
    distance = tall / (2 * math.tan(math.radians(world.model.vis.global_.fovy) / 2))
    return _render(world, [*(low + high) / 2, 0.0], distance, 90.0, -90.0, plan=True, width=width, height=height)


def pictures(world: World) -> list[Image.Image]:
    """The world from each camera, then the close-up of the paper when something is drawn. Empty with no OpenGL."""
    return [image for image in (*(render(world, camera) for camera in CAMERAS), closeup(world)) if image is not None]


def keepsake(views: list[Image.Image]) -> Image.Image | None:
    """The one picture kept of a moment, from `pictures`: the view from the front, and under it the close-up of the paper
    when there is one. None when there are no pictures."""
    if len(views) <= len(CAMERAS):
        return views[0] if views else None
    front, extra = views[0], views[len(CAMERAS):]
    both = Image.new("RGB", (front.width, front.height + sum(image.height for image in extra)))
    top = 0
    for image in (front, *extra):
        both.paste(image, (0, top))
        top += image.height
    return both


def _render(world: World, lookat, distance: float, azimuth: float, elevation: float, *, plan: bool, width: int, height: int) -> Image.Image | None:
    cam = mujoco.MjvCamera()
    cam.lookat[:], cam.distance, cam.azimuth, cam.elevation = lookat, distance, azimuth, elevation
    cam.orthographic = plan  # a flat plan view: perspective makes a tower look off-center
    with _render_lock:  # an OpenGL context belongs to one thread at a time
        try:
            renderer = mujoco.Renderer(world.model, height, width)
        except Exception:  # noqa: BLE001 - any failure to get a GL context means "no renderer here"
            return None
        try:
            mujoco.mj_forward(world.model, world.data)
            option = mujoco.MjvOption()
            if plan:  # a plan of the table: no arm in the way, and no shadows, which read as extra things
                option.geomgroup[:] = [g == THING_GROUP for g in range(6)]
                renderer.scene.flags[mujoco.mjtRndFlag.mjRND_SHADOW] = False
            renderer.update_scene(world.data, cam, option)
            return Image.fromarray(renderer.render())
        finally:
            renderer.close()

