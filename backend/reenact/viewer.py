"""What a viewer needs to draw the world: every visible geom, attached to its body.

A recording is body poses per frame, so the browser only has to move bodies.
"""

from __future__ import annotations

import threading
from functools import lru_cache

import mujoco
import numpy as np
from PIL import Image

from .sim.model import build_model
from .sim.world import World

_TYPES = {
    mujoco.mjtGeom.mjGEOM_BOX: "box",
    mujoco.mjtGeom.mjGEOM_CYLINDER: "cylinder",
    mujoco.mjtGeom.mjGEOM_CAPSULE: "capsule",
    mujoco.mjtGeom.mjGEOM_SPHERE: "sphere",
    mujoco.mjtGeom.mjGEOM_MESH: "mesh",
}


@lru_cache(maxsize=1)
def scene_description() -> dict:
    m = build_model()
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
    meshes = [
        {"vert_start": int(m.mesh_vertadr[i]), "vert_count": int(m.mesh_vertnum[i]),
         "face_start": int(m.mesh_faceadr[i]), "face_count": int(m.mesh_facenum[i])}
        for i in range(m.nmesh)
    ]
    return {"n_bodies": int(m.nbody), "bodies": [m.body(b).name for b in range(m.nbody)], "geoms": geoms, "meshes": meshes,
            "n_verts": int(m.nmeshvert), "n_faces": int(m.nmeshface)}


@lru_cache(maxsize=1)
def mesh_bytes() -> bytes:
    """All mesh vertices (float32 xyz) followed by all faces (uint32 triples, indexed per mesh)."""
    m = build_model()
    return m.mesh_vert.astype(np.float32).tobytes() + m.mesh_face.astype(np.uint32).tobytes()


def pose_of(world: World) -> bytes:
    """One frame of body poses for a world that is not running."""
    return np.hstack([world.data.xpos, world.data.xquat]).astype(np.float32).tobytes()


_render_lock = threading.Lock()

CAMERAS = {
    # lookat, distance, azimuth, elevation
    "front": ([0.0, 0.4, 0.12], 1.5, -90.0, -28.0),
    "top": ([0.0, 0.45, 0.0], 1.25, 90.0, -89.0),
}


def render(world: World, camera: str = "front", width: int = 960, height: int = 600) -> Image.Image | None:
    """A picture from MuJoCo's own renderer. Returns None when no OpenGL is available."""
    lookat, distance, azimuth, elevation = CAMERAS[camera]
    cam = mujoco.MjvCamera()
    cam.lookat[:], cam.distance, cam.azimuth, cam.elevation = lookat, distance, azimuth, elevation
    with _render_lock:  # an OpenGL context belongs to one thread at a time
        try:
            renderer = mujoco.Renderer(world.model, height, width)
        except Exception:  # noqa: BLE001 - any failure to get a GL context means "no renderer here"
            return None
        try:
            mujoco.mj_forward(world.model, world.data)
            renderer.update_scene(world.data, cam)
            return Image.fromarray(renderer.render())
        finally:
            renderer.close()

