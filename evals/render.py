"""Film a skill running in the simulator, from a camera the agent never sees.

The rendered cases use these as their demonstration video. The camera is set apart from the app's own
"front" and "top" pictures on purpose: otherwise the video's first frame would be the very picture
the agent gets of its own scene.

    cd backend && uv run python ../evals/render.py EXAMPLE_OR_FOLDER OUT.mp4
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import av
import mujoco
import numpy as np

from reenact.runtime.executor import run_skill
from reenact.runtime.reference import EXAMPLES_DIR
from reenact.runtime.skill import import_files
from reenact.sim.scene import SceneSpec
from reenact.sim.world import World

FPS = 15
SIZE = (854, 480)  # width, height: a phone video's shape, landscape
CAMERA = ([0.05, 0.45, 0.05], 1.25, -62.0, -38.0)  # lookat, distance, azimuth, elevation: from the robot's left, higher up


def load(folder: Path, program: Path | None = None):
    """The skill and scene in a folder laid out like examples/. `program` swaps in another program.json,
    for a demonstration that shows only part of the task."""
    program_json = json.loads((program or folder / "program.json").read_text())
    skill = import_files((folder / "SKILL.md").read_text(), program_json, json.loads((folder / "checks.json").read_text()))
    return skill, SceneSpec.model_validate_json((folder / "scene.json").read_text())


def film(folder: Path, out: Path, program: Path | None = None) -> None:
    skill, scene = load(folder, program)
    world = World(scene)
    renderer = mujoco.Renderer(world.model, SIZE[1], SIZE[0])
    cam = mujoco.MjvCamera()
    cam.lookat[:], cam.distance, cam.azimuth, cam.elevation = CAMERA
    shots: list[np.ndarray] = []
    next_time = 0.0

    def shoot() -> None:
        renderer.update_scene(world.data, cam)
        shots.append(renderer.render().copy())

    def record() -> None:  # the world calls this after every step of time; keep one picture per frame
        nonlocal next_time
        if world.data.time >= next_time:
            next_time += 1 / FPS
            shoot()

    mujoco.mj_forward(world.model, world.data)
    for _ in range(FPS):  # a still second before anything moves
        shoot()
    world.record = record
    result = run_skill(skill, world, verification=True)
    for _ in range(FPS * 2):  # and two still seconds at the end, to show where things ended up
        shoot()
    renderer.close()
    if result.status != "completed":
        raise SystemExit(f"The skill did not complete: {result.reason}")

    out.parent.mkdir(parents=True, exist_ok=True)
    with av.open(str(out), "w") as container:
        stream = container.add_stream("libx264", rate=FPS, options={"crf": "26"})
        stream.width, stream.height, stream.pix_fmt = *SIZE, "yuv420p"
        for shot in shots:
            for packet in stream.encode(av.VideoFrame.from_ndarray(shot, format="rgb24")):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)
    print(f"{out}: {len(shots) / FPS:.0f} s, {out.stat().st_size // 1024} KB")


if __name__ == "__main__":
    name, out, *rest = sys.argv[1:]
    folder = Path(name) if Path(name).is_dir() else EXAMPLES_DIR / name
    film(folder, Path(out), Path(rest[0]) if rest else None)
