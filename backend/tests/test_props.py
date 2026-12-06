"""The things on the table are drawn from meshes; a mesh wound the wrong way would be invisible in the browser."""

import numpy as np
import pytest

from reenact.sim import props


@pytest.mark.parametrize("thing", [props.laptop, props.mug, props.notebook, props.pen, props.mount, props.gripper, props.finger, lambda: props.table(0.65, 0.5, 0.02, 0.75), lambda: props.wiring(-0.15, -0.75)])
def test_every_part_of_a_thing_faces_outward_and_is_of_everyday_size(thing):
    for verts, faces in thing().values():
        a, b, c = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
        assert np.einsum("ij,ij->i", a, np.cross(b, c)).sum() > 0  # the enclosed volume, which is negative when faces point inward
        assert np.abs(verts).max() < 0.8
