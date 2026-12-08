"""Saves what the public homepage draws: the scene and one run of the skill Reenact learned from the block tower
phone clip (the block-tower recording in examples/recordings), so the robot reenacts the clip shown beside it.

The homepage has no backend to ask, because its visitors are not signed in. Run this again after a
change to how scenes are built or how the arm moves:

    AUTH_DISABLED=1 uv run uvicorn reenact.api:app --port 8000 &
    uv run python scripts/bake_welcome.py
"""

import json
import time
import urllib.request
from pathlib import Path

API = "http://127.0.0.1:8000/api"
OUT = Path(__file__).parents[2] / "public" / "welcome"


def get(path: str) -> bytes:
    return urllib.request.urlopen(API + path).read()


def main() -> None:
    recording = next(r for r in json.loads(get("/examples"))["recordings"] if r["name"] == "block-tower")
    session = json.loads(get(f"/sessions/{recording['session_id']}"))
    skill = json.loads(get(f"/skills/{session['skill_id']}"))
    start = urllib.request.Request(API + "/simulations", json.dumps({"skill_id": skill["id"]}).encode(), {"content-type": "application/json"})
    run = json.loads(urllib.request.urlopen(start).read())
    while run["status"] == "running":
        time.sleep(1)
        run = json.loads(get(f"/simulations/{run['id']}"))
    assert run["status"] == "completed", run["result"]

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "geometry.json").write_bytes(get(f"/scenes/{skill['scene_id']}/geometry"))
    (OUT / "meshes.bin").write_bytes(get(f"/scenes/{skill['scene_id']}/meshes"))
    (OUT / "run.bin").write_bytes(get(f"/simulations/{run['id']}/frames"))  # 7 floats per body per frame, at 30 frames a second
    print(f"Saved {run['n_frames']} frames to {OUT}")


if __name__ == "__main__":
    main()
