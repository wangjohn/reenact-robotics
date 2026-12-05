import os

# MuJoCo picks its OpenGL backend at import time. EGL renders without a display.
os.environ.setdefault("MUJOCO_GL", "egl")
