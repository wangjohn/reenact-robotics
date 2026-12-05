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


def test_keyframes_include_the_change_and_the_end(tmp_path):
    path = tmp_path / "demo.mp4"
    make_video(path)
    assert 3.5 < frames.duration(str(path)) < 4.5
    picked = frames.sample_keyframes(str(path), max_frames=4)
    times = [t for t, _ in picked]
    assert times == sorted(times) and 2 <= len(times) <= 4
    assert times[0] == 0 and times[-1] > 3.5  # first and last frames
    assert any(1.8 <= t <= 2.2 for t in times)  # the moment the picture changed
    t, image = frames.frame_at(str(path), 3.0)
    assert 2.9 <= t <= 3.2 and np.asarray(image).mean() > 150
    assert len(frames.jpeg_b64(image)) > 100
