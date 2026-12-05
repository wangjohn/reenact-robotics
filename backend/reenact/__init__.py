import os
import sys

# MuJoCo picks its OpenGL backend at import time. On Linux, EGL renders without a display.
# macOS has no EGL (MuJoCo refuses to import with it) and its default backend works.
if sys.platform == "linux":
    os.environ.setdefault("MUJOCO_GL", "egl")
