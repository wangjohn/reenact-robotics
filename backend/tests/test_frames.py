from pathlib import Path

import av
import numpy as np

from reenact.agent import frames


def make_video(path, seconds=4, fps=10, width=160, height=96, shades=(60, 200)):
    """A gray clip that changes shade suddenly, at evenly spaced times: by default once, at half time."""
    with av.open(str(path), "w") as container:
        stream = container.add_stream("mpeg4", rate=fps)
        stream.width, stream.height, stream.pix_fmt = width, height, "yuv420p"
        for i in range(seconds * fps):
            image = np.full((height, width, 3), shades[i * len(shades) // (seconds * fps)], np.uint8)
            for packet in stream.encode(av.VideoFrame.from_ndarray(image, format="rgb24")):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)


def test_keyframes_are_the_still_moments_around_a_change(tmp_path):
    path = tmp_path / "demo.mp4"
    make_video(path)
    assert 3.5 < frames.duration(str(path)) < 4.5
    overview, picked = frames.sample(str(path), max_frames=4)
    assert [round(float(np.asarray(image).mean()), -2) for _, image in picked] == [100, 200]  # one before the change, one after
    assert picked[0][0] == 0 and picked[-1][0] > 3.8  # the first and the very last frames
    assert overview.size == (160 * 4, 96)  # one moment a second, in a row
    t, image = frames.frame_at(str(path), 3.0)
    assert 2.9 <= t <= 3.2 and np.asarray(image).mean() > 150
    assert frames.frame_at(str(path), float("inf"))[0] > 3.8
    assert len(frames.jpeg_b64(image)) > 100
    moments = frames.frames_between(str(path), 1.0, 3.0, 3)
    assert [round(t, 1) for t, _ in moments] == [1.0, 2.0, 3.0]


def test_a_long_video_gets_a_full_overview_and_more_keyframes(tmp_path):
    path = tmp_path / "long.mp4"
    make_video(path, seconds=90, fps=2)
    overview, picked = frames.sample(str(path))
    assert overview.size == (160 * 6, 96 * 5)  # 30 moments, 6 across
    assert len(picked) == 2  # one change, so still only the moments before and after it; the budget (12) is a ceiling


def red_corner(image):
    """Where the red block sits, as fractions of the width and height."""
    pixels = np.asarray(image.convert("RGB")).astype(int)
    ys, xs = np.nonzero((pixels[..., 0] > 180) & (pixels[..., 1] < 80))
    return round(xs.mean() / image.width, 1), round(ys.mean() / image.height, 1)


def test_phone_video_comes_out_upright():
    """Phones store portrait video as landscape plus a rotation tag. This clip is stored 160x96 with a red
    block at the top left, tagged to be turned 90 degrees counterclockwise; a player shows it 96x160 with
    the block at the bottom left."""
    path = str(Path(__file__).parent / "phone-portrait.mp4")
    _, image = frames.frame_at(path, 0)
    assert image.size == (96, 160) and red_corner(image) == (0.2, 0.8)
    overview, picked = frames.sample(path, max_frames=4)
    assert {image.size for _, image in picked} == {(96, 160)} and overview.size == (96 * 2, 160)  # two upright moments
    _, small = frames.frame_at(path, 0, edge=80)
    assert small.size == (48, 80)  # the longer side is capped, so portrait costs the same as landscape
