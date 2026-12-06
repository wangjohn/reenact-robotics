from pathlib import Path

import av
import numpy as np

from reenact.agent import frames


def make_video(path, seconds=4, fps=10, width=160, height=96):
    """A gray clip with one sudden change at half time."""
    with av.open(str(path), "w") as container:
        stream = container.add_stream("mpeg4", rate=fps)
        stream.width, stream.height, stream.pix_fmt = width, height, "yuv420p"
        for i in range(seconds * fps):
            image = np.full((height, width, 3), 60 if i < seconds * fps // 2 else 200, np.uint8)
            for packet in stream.encode(av.VideoFrame.from_ndarray(image, format="rgb24")):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)


def test_keyframes_are_the_still_moments_around_a_change(tmp_path):
    path = tmp_path / "demo.mp4"
    make_video(path)
    assert 3.5 < frames.duration(str(path)) < 4.5
    picked = frames.sample_keyframes(str(path), max_frames=4)
    assert [round(float(np.asarray(image).mean()), -2) for _, image in picked] == [100, 200]  # one before the change, one after
    assert picked[0][0] == 0 and picked[-1][0] > 3.5  # the first and last frames
    t, image = frames.frame_at(str(path), 3.0)
    assert 2.9 <= t <= 3.2 and np.asarray(image).mean() > 150
    assert len(frames.jpeg_b64(image)) > 100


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
    picked = frames.sample_keyframes(path, max_frames=4)
    assert {image.size for _, image in picked} == {(96, 160)}
    _, small = frames.frame_at(path, 0, edge=80)
    assert small.size == (48, 80)  # the longer side is capped, so portrait costs the same as landscape
