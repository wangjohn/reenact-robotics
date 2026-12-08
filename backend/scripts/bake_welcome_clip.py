"""Saves the phone clip the public homepage plays beside its robot, and how the two line up in time.

The homepage's robot replays public/welcome/run.bin (bake_welcome.py). This puts a video of a person doing
the same task next to it: the clip is the clock, and each moment of the clip shows the run's frame that
`marks` pairs with it, so a block lands in the clip when it lands on the robot's table. Needs ffmpeg.

    uv run python scripts/bake_welcome_clip.py ../examples/videos/my-clip.mp4 --from 1.2 --to 17.5 \\
        --mark 4.1:310 --mark 9.8:705

--from and --to trim the clip (in seconds). Each --mark pairs a second of the trimmed clip with a frame of
the run (find one by scrubbing the run on the Review page: 30 frames a second). With no marks the clip is
stretched over the whole run. --crop W:H:X:Y keeps part of the picture (ffmpeg's crop, in the clip's pixels), and
--rate plays the clip slower on the page (0.5 is half speed), for a person who works faster than the robot. Writes public/welcome/clip.mp4, public/welcome/clip.webp (its first frame,
shown until it plays) and app/welcome/clip.json.
"""

import argparse
import json
import subprocess
from itertools import pairwise
from pathlib import Path

ROOT = Path(__file__).parents[2]
OUT = ROOT / "public" / "welcome"
WIDTH = 640  # the homepage shows the clip at most about 320 CSS pixels wide


def seconds(clip: Path) -> float:
    probe = ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(clip)]
    return float(subprocess.run(probe, capture_output=True, text=True, check=True).stdout)


def run_frames() -> int:
    bodies = json.loads((OUT / "geometry.json").read_text())["n_bodies"]
    return (OUT / "run.bin").stat().st_size // (4 * 7 * bodies)


def lineup(duration: float, frames: int, marks: list[tuple[float, int]]) -> list[list[float]]:
    """The clip's seconds paired with the run's frames, from the clip's start to its end, always moving forward."""
    points = sorted([(0.0, 0), *marks, (duration, frames - 1)])
    for (t0, f0), (t1, f1) in pairwise(points):
        assert t0 < t1 and f0 <= f1 < frames, f"marks must move forward through the clip and the run: {points}"
    return [[round(t, 3), f] for t, f in points]


def main() -> None:
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("clip", type=Path)
    args.add_argument("--from", dest="start", type=float, default=0.0)
    args.add_argument("--to", dest="end", type=float)
    args.add_argument("--mark", action="append", default=[], help="SECONDS:FRAME")
    args.add_argument("--crop", help="W:H:X:Y")
    args.add_argument("--rate", type=float, default=1.0)
    a = args.parse_args()

    end = a.end if a.end is not None else seconds(a.clip)
    trim = ["-ss", str(a.start), "-to", str(end), "-i", str(a.clip)]
    scale = (f"crop={a.crop}," if a.crop else "") + f"scale={WIDTH}:-2"
    OUT.mkdir(parents=True, exist_ok=True)
    # Small and quiet: no sound, H.264 for every browser, the index first so it starts before it has all arrived.
    subprocess.run(["ffmpeg", "-v", "error", "-y", *trim, "-an", "-vf", f"{scale},fps=30", "-c:v", "libx264", "-preset", "slow",
                    "-crf", "28", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(OUT / "clip.mp4")], check=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", *trim, "-frames:v", "1", "-vf", scale, "-quality", "80", str(OUT / "clip.webp")], check=True)

    duration = seconds(OUT / "clip.mp4")
    marks = [(float(t), int(f)) for t, f in (m.split(":") for m in a.mark)]
    width, height = (int(v) for v in subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", str(OUT / "clip.mp4")],
        capture_output=True, text=True, check=True).stdout.strip().split(","))
    clip = {"width": width, "height": height, "rate": a.rate, "marks": lineup(duration, run_frames(), marks)}
    (ROOT / "app" / "welcome" / "clip.json").write_text(json.dumps(clip) + "\n")
    print(f"Saved a {duration:.1f} s clip, {(OUT / 'clip.mp4').stat().st_size // 1024} KB, lined up at {len(clip['marks'])} points")


if __name__ == "__main__":
    main()
