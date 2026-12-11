"""Asks today's video check again about a recorded example session, and saves its answer in the recording.

    cd backend && uv run python ../evals/recheck.py NAME [NAME ...]

A recording (examples/recordings/NAME) keeps the verdicts the check gave on the day it was recorded. When the check
itself is changed, those verdicts are the old check's. This asks the check as it is now, the way the teaching loop
asks it: the last skill's scene against the start of the video, and its last test run against the change the video
shows. A frame that does not show the table leaves the saved verdict as it was.

It needs ANTHROPIC_API_KEY and OpenGL, and costs about 20 cents a recording. Nothing here is run in CI.
"""

from __future__ import annotations

import json
import sys


def recheck(name: str) -> dict:
    from reenact.agent.loop import (
        AgentSession,
        judge,
        video_check_request,
        video_frames,
    )
    from reenact.examples import RECORDINGS_DIR
    from reenact.sim.scene import SceneSpec
    from reenact.sim.world import World

    folder = RECORDINGS_DIR / name
    data = json.loads((folder / "session.json").read_text())
    skill = next(k for k in data["skills"] if k["id"] == data["skill_id"])
    run = [r for r in data["runs"] if r["skill_id"] == skill["id"]][-1]
    scene = World(SceneSpec(**next(x["spec"] for x in data["scenes"] if x["id"] == skill["scene_id"])))
    before, after = World.restore(run["initial_state"]), World.restore(run["final_state"])
    video = str(folder / data["video"])
    checks = dict(skill["evidence"].get("video_checks") or {})
    for moment, world, start in (("start", scene, None), ("end", after, before)):
        _, first, _, frame = video_frames(video, {}, moment)
        request = video_check_request(moment, world, AgentSession.views(world), first, frame, start, AgentSession.views(start) if start else [], data["prompt"])
        check, _ = judge(request)
        if check.pop("shows_table"):
            checks[moment] = check
    skill["evidence"]["video_checks"] = checks
    (folder / "session.json").write_text(json.dumps(data, indent=1))
    return checks


if __name__ == "__main__":
    if not sys.argv[1:]:
        raise SystemExit(__doc__)
    for each in sys.argv[1:]:
        print(each, json.dumps(recheck(each), indent=1))
