import av
import numpy as np

from reenact.agent import frames


def make_video(path, seconds=4, fps=10):
    """A grey clip with one sudden change at half time."""
    with av.open(str(path), "w") as container:
        stream = container.add_stream("mpeg4", rate=fps)
        stream.width, stream.height, stream.pix_fmt = 160, 96, "yuv420p"
        for i in range(seconds * fps):
            image = np.full((96, 160, 3), 60 if i < seconds * fps // 2 else 200, np.uint8)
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
