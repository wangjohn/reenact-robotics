import itertools
import math

import numpy as np
import pytest
from pydantic import ValidationError

from reenact import viewer
from reenact.runtime.executor import (
    NotApproved,
    check_goals,
    evaluate,
    goal_met,
    goal_why,
    run_skill,
    validate_skill,
)
from reenact.runtime.reference import EXAMPLES, example
from reenact.runtime.skill import Goal, Program, SkillInput
from reenact.sim.driver import Driver, DriverError
from reenact.sim.scene import SceneSpec, Thing
from reenact.sim.world import World

STACK, STACK_SCENE = example("stack-blocks")
SORT, SORT_SCENE = example("sort-blocks")


def score(result):
    return result.to_dict()["score"]


@pytest.mark.parametrize("name", EXAMPLES)
def test_every_example_meets_its_goals_and_survives_a_shuffle(name):
    skill, scene = example(name)
    assert validate_skill(skill, scene) == []
    for layout in (scene, scene.shuffled(11)):
        result = run_skill(skill, World(layout), verification=True)
        assert result.status == "completed"
        assert score(result)["met"] == score(result)["total"] == len(skill.goals)


def test_things_are_real_physics_bodies():
    world = World(STACK_SCENE)
    driver = Driver(world)
    driver.pick("block_a")
    driver.move_to([0.0, 0.45, 0.3])
    world.let_go()  # dropped from 30 cm, it falls to the table
    driver.wait(1.0)
    assert world.position("block_a")[2] == pytest.approx(0.02, abs=0.003)


def test_a_branch_sorts_by_what_the_thing_is():
    world = World(SORT_SCENE)
    run_skill(SORT, world, verification=True)
    assert world.is_on("block_1", "red_bin") and world.is_on("block_4", "blue_bin")  # red, and yellow
    assert not world.is_on("block_4", "red_bin")


def test_checks_catch_a_bad_placement_and_retry():
    result = run_skill(STACK, World(STACK_SCENE), verification=True, policy_noise=1.0, seed=1)
    assert any(e["type"] == "step_failed" for e in result.events)


def test_checks_beat_a_bare_policy_when_noise_is_high():
    met = {True: 0, False: 0}
    for seed in range(1, 7):
        for checks in (True, False):
            met[checks] += score(run_skill(STACK, World(STACK_SCENE), verification=True, policy_noise=1.0, seed=seed, checks_enabled=checks))["met"]
    assert met[True] > met[False]


def test_recover_is_called_only_after_retries_and_is_obeyed():
    calls = []

    def recover(request):
        calls.append(request)
        return {"recovery": "stop", "reason": "Call a person."}

    result = run_skill(STACK, World(STACK_SCENE), verification=True, policy_noise=5, recover=recover)
    assert result.status == "stopped"
    assert len(calls) == 1 and calls[0].step["op"] == "place"
    types = [(e["type"], e.get("attempt")) for e in result.events]
    assert types.index(("escalate", None)) > types.index(("step_failed", 3))


def test_a_recovery_off_the_list_is_ignored():
    result = run_skill(STACK, World(STACK_SCENE), verification=True, policy_noise=5, recover=lambda r: {"recovery": "throw_it", "reason": "?"})
    assert result.status == "stopped"


def test_a_failed_pick_skips_that_item_and_leaves_the_others_alone():
    """block_2 is out of reach. It is skipped; block_1, already in its bin, is not touched."""
    things = [t.model_copy(update={"pos": (0.5, 0.74)}) if t.name == "block_2" else t for t in SORT_SCENE.things]
    world = World(SceneSpec(things=things))
    result = run_skill(SORT, world, verification=True)
    assert result.status == "completed" and result.skipped == ["block_2"]
    assert score(result) == {"met": 5, "total": 6} and world.is_on("block_1", "red_bin")


def test_a_thing_too_wide_to_grasp_is_rejected():
    with pytest.raises(ValidationError, match="too wide"):
        SceneSpec(things=[Thing(name="slab", size=(0.2, 0.2, 0.05), pos=(0, 0.4))])


def test_an_unapproved_skill_only_runs_as_verification():
    with pytest.raises(NotApproved):
        run_skill(STACK, World(STACK_SCENE))
    assert run_skill(STACK, World(STACK_SCENE), approved=True).status == "completed"


def test_driver_rejects_motion_outside_its_limits():
    world = World(SORT_SCENE)
    driver = Driver(world)
    with pytest.raises(DriverError, match="outside the workspace"):
        driver.move_to([2, 0.4, 0.2])
    with pytest.raises(DriverError, match="exceeds the limit"):
        driver.move_to([0, 0.4, 0.2], speed=5)
    with pytest.raises(DriverError, match="collide"):
        driver.move_to([*world.point("red_bin", (0.035, 0)), 0.02])  # a finger comes down on the bin's wall
    with pytest.raises(DriverError, match="fixed"):
        driver.pick("red_bin")


def test_programs_and_scenes_with_unknown_fields_are_rejected():
    with pytest.raises(ValidationError):
        Program.model_validate({"steps": [{"op": "wave"}]})
    with pytest.raises(ValidationError):
        Program.model_validate({"steps": [{"op": "place", "on": "mat", "xyz": [0, 0, 0]}]})
    with pytest.raises(ValidationError):
        SceneSpec(things=[Thing(name="a", size=(0.03, 0.03, 0.03), pos=(0, 0.4)), Thing(name="a", size=(0.03, 0.03, 0.03), pos=(0.1, 0.4))])
    wrong = STACK.model_copy(update={"program": Program.model_validate({"steps": [{"op": "pick", "object": "ghost"}, {"op": "place", "on": "mat.nowhere"}]})})
    assert len(validate_skill(wrong, STACK_SCENE)) == 2


def test_conditions_are_simple_comparisons_only():
    assert evaluate("item.color == red", SORT_SCENE, "block_1")
    assert evaluate("block_4.width >= 0.02", SORT_SCENE, None)
    with pytest.raises(ValueError):
        evaluate("__import__('os').system('true')", SORT_SCENE, None)


def test_a_world_can_be_saved_and_restored_mid_task():
    world = World(STACK_SCENE)
    driver = Driver(world)
    driver.pick("block_a")
    driver.move_to([0.0, 0.45, 0.2])
    again = World.restore(world.snapshot())
    assert again.held == "block_a"
    assert again.position("block_a") == pytest.approx(world.position("block_a"), abs=1e-4)
    Driver(again).wait(0.5)
    assert again.position("block_a")[2] > 0.15  # still held, not dropped


def test_a_run_is_reproducible_from_its_seed():
    a, b = World(STACK_SCENE), World(STACK_SCENE)
    ra = run_skill(STACK, a, verification=True, policy_noise=0.8, seed=7)
    rb = run_skill(STACK, b, verification=True, policy_noise=0.8, seed=7)
    assert [e["type"] for e in ra.events] == [e["type"] for e in rb.events]
    assert a.snapshot() == b.snapshot()


def test_a_retry_recovery_gets_one_more_try_and_then_the_run_stops():
    result = run_skill(STACK, World(STACK_SCENE), verification=True, policy_noise=5, recover=lambda r: {"recovery": "retry", "reason": "Again."})
    recoveries = [e for e in result.events if e["type"] == "recovery"]
    assert [r["recovery"] for r in recoveries] == ["retry"]  # it does not loop
    assert result.status == "stopped" and 'after recovery "retry"' in result.reason


def test_return_and_skip_puts_the_thing_back_where_it_was_picked_up():
    world = World(STACK_SCENE)
    start = world.position("block_a")[:2]
    result = run_skill(STACK, world, verification=True, policy_noise=5, recover=lambda r: {"recovery": "return_and_skip", "reason": "Back."})
    assert result.status == "stopped" and world.held is None  # outside a for_each there is no next item to move on to
    assert world.position("block_a")[:2] == pytest.approx(start, abs=0.01)


def test_a_forced_slip_spends_the_retries_and_the_chosen_recovery_finishes_the_tower():
    asked = []
    result = run_skill(STACK, World(STACK_SCENE), verification=True, policy_noise=0.5, slip="steps.7",
                       recover=lambda r: asked.append(r) or {"recovery": "retry", "reason": "It landed off center."})
    failed = [e for e in result.events if e["type"] == "step_failed"]
    assert [(e["path"], e["attempt"], e["forced"]) for e in failed] == [("steps.7", n, True) for n in (1, 2, 3)]
    assert len(asked) == 1 and asked[0].reason == "block_d did not end up on block_c"
    assert result.status == "completed" and score(result) == {"met": 4, "total": 4}  # the recovery's own try is not forced


def test_a_step_marked_stop_never_asks_for_a_recovery():
    skill = STACK.model_copy(deep=True)
    for step in skill.program.steps:
        step.on_fail = "stop"
    result = run_skill(skill, World(STACK_SCENE), verification=True, policy_noise=5, recover=lambda r: pytest.fail("asked"))
    assert result.status == "stopped" and not any(e["type"] == "escalate" for e in result.events)


PUT = {"op": "place", "on": "red_bin"}


@pytest.mark.parametrize(("program", "goals", "problem"), [
    ({"for_each": "every block", "steps": [PUT]}, [], 'Unsupported for_each "every block"'),
    ({"for_each": "item in tubes", "steps": [PUT]}, [], 'no thing in the scene has group "tubes"'),
    ({"steps": [{"op": "pick", "object": "item"}]}, [], 'pick "item" needs a for_each'),
    ({"steps": [{"op": "pick", "object": "red_bin"}]}, [], '"red_bin" is not a movable thing'),
    ({"steps": [{"op": "branch", "if": "item.weight > 1", "then": []}]}, [], 'Unsupported condition "item.weight > 1"'),
    ({"steps": [{"op": "branch", "if": "ghost.color == red", "then": []}]}, [], "names a thing that is not in the scene"),
    ({"steps": [PUT]}, [{"object": "block_1", "on": "moon"}], 'goal: "block_1" on "moon"'),
    ({"steps": [{"op": "push", "object": "item"}]}, [], 'push "item" needs a for_each or an each'),
    ({"steps": [{"op": "each", "in": "tubes", "steps": [PUT]}]}, [], 'each: no thing in the scene has group "tubes"'),
    ({"steps": [{"op": "place", "on": "table"}]}, [], '"table" needs an offset'),
    ({"steps": [{"op": "draw", "on": "red_bin", "strokes": [[[0, 0], [0.01, 0]]]}]}, [], 'draw: "red_bin" is not a sheet'),
    ({"steps": [PUT]}, [{"object": "red_bin", "ink": [[[0, 0], [0.01, 0]]]}], 'ink goes on a sheet'),
])
def test_a_skill_that_does_not_fit_its_scene_is_caught_before_it_runs(program, goals, problem):
    skill = SORT.model_copy(update={"program": Program.model_validate(program), "goals": [type(SORT.goals[0]).model_validate(g) for g in goals]})
    problems = validate_skill(skill, SORT_SCENE)
    assert len(problems) == 1 and problem in problems[0]


def test_scenes_and_skills_saved_with_the_old_spelling_still_work():
    old = Thing.model_validate({"name": "a", "size": [0.03, 0.03, 0.03], "pos": [0, 0.4], "colour": "grey"})
    assert old.color == "gray"
    assert evaluate("item.colour == red", SORT_SCENE, "block_1")


def test_a_goal_with_after_fails_a_run_that_meets_it_too_soon():
    """Both things end in the right place either way, but the dice must go on the tray only once the cube is on the plate."""
    scene = SceneSpec(things=[Thing(name="cube", size=(0.03, 0.03, 0.03), pos=(0.1, 0.4)), Thing(name="dice", size=(0.03, 0.03, 0.03), pos=(0.2, 0.4)),
                              Thing(name="plate", shape="cylinder", size=(0.12, 0.12, 0.006), pos=(-0.15, 0.45), fixed=True),
                              Thing(name="tray", size=(0.12, 0.12, 0.006), pos=(0.0, 0.6), fixed=True)])
    cube, dice = [{"op": "pick", "object": "cube"}, {"op": "place", "on": "plate"}], [{"op": "pick", "object": "dice"}, {"op": "place", "on": "tray"}]

    def skill(*steps, after=("cube",)):
        return SkillInput(name="ordered", description="Cube, then dice.", intent="## Goal\nCube first.", program={"steps": [s for part in steps for s in part]},
                          goals=[{"object": "cube", "on": "plate"}, {"object": "dice", "on": "tray", "after": list(after)}])

    right = run_skill(skill(cube, dice), World(scene), verification=True)
    assert score(right) == {"met": 2, "total": 2}
    wrong = run_skill(skill(dice, cube), World(scene), verification=True)
    assert score(wrong) == {"met": 1, "total": 2}
    assert wrong.goals[1] == {"object": "dice", "on": "tray", "after": ["cube"], "met": False, "out_of_order": ["cube"]}
    assert validate_skill(skill(cube, dice, after=["lid"]), scene) == ['goal: "dice" is after "lid", which is not the object of another goal']
    twice = skill(cube, dice).model_copy(update={"goals": [*skill(cube, dice).goals, skill(cube, dice).goals[0].model_copy(update={"on": "tray"})]})
    assert validate_skill(twice, scene) == ['goal: "dice" is after "cube", which is the object of more than one goal, so it is unclear which']


def test_a_thing_can_start_on_another_and_stays_with_it_when_shuffled():
    things = [t.model_dump() for t in SORT_SCENE.things]
    things[1] |= {"pos": things[0]["pos"], "on": things[0]["name"]}
    stacked = SceneSpec(things=things)
    world = World(stacked)
    assert world.position(things[1]["name"])[2] > world.position(things[0]["name"])[2] + 0.025
    shuffled = stacked.shuffled(3)
    assert shuffled.thing(things[1]["name"]).pos == shuffled.thing(things[0]["name"]).pos

    for change, words in (({"on": "nothing"}, "must name another thing"), ({"on": things[2]["name"]}, "must be over"),
                          ({"on": things[1]["name"]}, "must name another thing")):
        with pytest.raises(ValidationError, match=words):
            SceneSpec(things=[things[0], {**things[1], **change}, *things[2:]])
    with pytest.raises(ValidationError, match="in a loop"):
        SceneSpec(things=[{**things[0], "on": things[1]["name"]}, *things[1:]])
    with pytest.raises(ValidationError, match="fixed thing stands on the table"):
        SceneSpec(things=[*things[:-1], {**things[-1], "on": things[0]["name"]}])


TOWER, TOWER_SCENE = example("block-tower")
DOMINOES, DOMINOES_SCENE = example("dominoes")
SMILEY, SMILEY_SCENE = example("smiley-face")
PINK_BLUE, PINK_BLUE_SCENE = example("pink-then-blue")


def test_blocks_stand_on_end_and_a_block_laid_across_two_rests_on_both():
    world = World(TOWER_SCENE)
    run_skill(TOWER, world, verification=True)
    assert world.standing("block_7") and world.standing("block_8")
    assert world.position("block_8")[2] > 0.25  # the top of the tower: three blocks on end and two laid across
    assert world.tilt("block_3") == pytest.approx(90, abs=2)  # laid flat across the first two


@pytest.mark.parametrize("skill, scene", [(TOWER, TOWER_SCENE), (SMILEY, SMILEY_SCENE)])
def test_a_held_thing_never_turns_or_slides_in_the_fingers(skill, scene, monkeypatch):
    """Standing a block on end or tipping a pencil to write is the wrist's work: the grip itself stays as it closed."""
    advance, grip, moved = World.advance, {}, [0.0, 0.0]

    def in_hand(world):
        hand, thing = world.data.xmat[world._gripper].reshape(3, 3), world.model.body(world.held).id
        return hand.T @ world.data.xmat[thing].reshape(3, 3), hand.T @ (world.data.xpos[thing] - world.data.xpos[world._gripper])

    def watched(world, *args):
        advance(world, *args)
        if world.held != grip.get("thing"):  # a new hold (or none): the grip as it closed
            grip.update(thing=world.held, at=in_hand(world) if world.held else None)
        elif world.held:
            (turn, place), (turn0, place0) = in_hand(world), grip["at"]
            moved[0] = max(moved[0], np.degrees(np.arccos(np.clip((np.trace(turn0.T @ turn) - 1) / 2, -1, 1))))
            moved[1] = max(moved[1], np.linalg.norm(place - place0))

    monkeypatch.setattr(World, "advance", watched)
    assert run_skill(skill, World(scene), verification=True).status == "completed"
    assert moved[0] < 1 and moved[1] < 0.002  # degrees and meters: the give of the simulated grip, not a turn


def test_dominoes_too_far_apart_do_not_all_fall_and_the_goal_says_so():
    skill = DOMINOES.model_copy(deep=True)
    for step in skill.program.steps:
        if step.op == "place":
            step.offset = (step.offset[0] * 2.3, step.offset[1])  # 9.2 cm apart: farther than a block is tall, even sliding as it falls
    result = run_skill(skill, World(DOMINOES_SCENE), verification=True)
    goals = result.to_dict()["goals"]
    assert result.status == "completed" and goals[0]["met"] and not all(g["met"] for g in goals)


def test_a_drawing_is_checked_against_where_its_strokes_should_be():
    world = World(SMILEY_SCENE)
    run_skill(SMILEY, world, verification=True)
    assert len(world.ink) > 20 and all(goal_met(g, world) for g in SMILEY.goals)
    upside_down = Goal(object="paper", ink=[[(x, -y) for x, y in stroke] for stroke in SMILEY.goals[0].ink])
    assert not goal_met(upside_down, world)
    assert "have no ink within 4 mm (strokes " in goal_why(upside_down, world)  # a failed check says where, so the repair is not a guess
    dot = World(SMILEY_SCENE)  # a stroke as short as the dot of an "!" still leaves a mark, from its very start
    driver = Driver(dot)
    driver.pick("pencil")
    driver.draw("paper", [[dot.point("paper", p) for p in stroke] for stroke in ([(0.03, 0.0), (0.03, 0.002)], [(-0.05, 0.03), (0.0, 0.03)])])
    assert len(dot.ink) > 15 and goal_met(Goal(object="paper", ink=[[(0.03, 0.0), (0.03, 0.002)], [(-0.05, 0.03), (0.0, 0.03)]]), dot)
    again = World.restore(world.snapshot())  # ink is kept with the rest of the world
    assert again.ink == world.ink and goal_met(SMILEY.goals[0], again)
    # A drawing is a few pixels high from across the table, so the paper gets a picture of its own, kept under the front view.
    views, blank = viewer.pictures(world), viewer.pictures(World(SMILEY_SCENE))
    assert len(views) == 3 and len(blank) == 2 and viewer.keepsake(blank) is blank[0] and viewer.keepsake([]) is None
    close = np.asarray(views[2]).astype(int)
    inked = np.argwhere(close.max(axis=2) < 110)  # a pencil's dark gray on white paper
    assert np.ptp(inked[:, 0]) > 200 and np.ptp(inked[:, 1]) > 200  # the face fills a good part of the picture
    assert viewer.keepsake(views).size == (views[0].width, views[0].height + views[2].height)


def test_a_drawing_skill_needs_something_that_writes():
    scene = SceneSpec(things=[t.model_copy(update={"marks": False}) for t in SMILEY_SCENE.things])
    assert '"marks": true' in validate_skill(SMILEY, scene)[0]  # caught when the skill is saved, with the fix
    result = run_skill(SMILEY, World(scene), verification=True)
    assert result.status == "stopped" and 'pencil does not write: draw needs a held thing that has "marks": true' in result.reason
    with pytest.raises(DriverError, match="The gripper is empty"):
        Driver(World(scene)).draw("paper", [])
    eraser = SMILEY_SCENE.model_copy(update={"things": [*SMILEY_SCENE.things, Thing(name="eraser", size=(0.04, 0.02, 0.02), pos=(-0.3, 0.3))]})
    wrong = _with_program(SMILEY, {"steps": [{"op": "pick", "object": "eraser"}, SMILEY.program.steps[1].model_dump(by_alias=True)]})
    assert '"eraser" does not write' in validate_skill(wrong, eraser)[0]  # the scene has a pencil, but that is not what is held


def test_a_pen_that_runs_out_of_ink_stops_the_run_and_says_so():
    world = World(SMILEY_SCENE)
    driver = Driver(world)
    driver.pick("pencil")
    lines = [[world.point("paper", (x, i * 0.012 - 0.09)) for x in (-0.08, 0.08)] for i in range(8)]  # 1.3 m of line, and the pen holds 0.6 m
    with pytest.raises(DriverError, match="ran out of ink: it holds about 0.6 m"):
        driver.draw("paper", lines)


DESK = SceneSpec(things=[
    Thing(name="paper", shape="sheet", size=(0.28, 0.2, 0.0005), pos=(0.0, 0.5), color="white", fixed=True),
    Thing(name="pencil", shape="rod", size=(0.12, 0.008, 0.008), pos=(0.21, 0.46), yaw=90, color="wood", marks=True),
    Thing(name="pen", shape="rod", size=(0.12, 0.008, 0.008), pos=(0.27, 0.46), yaw=90, color="blue", marks=True),
])


def test_writing_and_circles_are_strokes_and_each_pen_leaves_its_own_ink():
    square = [[-0.04, -0.07], [0.04, -0.07], [0.04, 0.01], [-0.04, 0.01], [-0.04, -0.07]]
    circle, word = {"arc": [0, -0.03, 0.03]}, {"text": "Hi!", "at": [0, 0.06], "height": 0.03}
    skill = SkillInput(name="t", description="d", intent="i", program={"steps": [
        {"op": "pick", "object": "pencil"}, {"op": "draw", "on": "paper", "strokes": [word, square]},
        {"op": "place", "on": "table", "offset": [0.21, 0.46], "yaw": 90},
        {"op": "pick", "object": "pen"}, {"op": "draw", "on": "paper", "strokes": [circle]}]},
        goals=[{"object": "paper", "ink": [word, square], "by": "pencil"}, {"object": "paper", "ink": [circle], "by": "pen"}])
    assert validate_skill(skill, DESK) == []
    world = World(DESK)
    assert run_skill(skill, world, verification=True).status == "completed"
    assert all(goal_met(g, world) for g in skill.goals)  # the dot of the "!" and the round circle included
    assert set(world.ink_by) == {"pencil", "pen"} and len(set(world.ink_colors)) == 2  # dark gray and blue
    swapped = Goal(object="paper", ink=[circle], by="pencil")  # the circle is there, but the pencil did not draw it
    assert not goal_met(swapped, world) and "no ink from pencil" in goal_why(swapped, world)
    again = World.restore(world.snapshot())
    assert again.ink_by == world.ink_by and goal_met(skill.goals[1], again)
    assert World.restore({**world.snapshot(), "ink_by": None}).ink_by == [None] * len(world.ink)  # a world saved before pens were told apart


def test_a_drawing_too_big_for_the_sheet_or_the_ink_is_caught_when_the_skill_is_saved():
    def problems(stroke):
        steps = [{"op": "pick", "object": "pencil"}, {"op": "draw", "on": "paper", "strokes": [stroke]}]
        return validate_skill(SkillInput(name="t", description="d", intent="i", program={"steps": steps}, goals=[{"object": "pencil", "on": "table", "offset": [0, 0.3]}]), DESK)

    assert "run off" in problems({"text": "A long line of writing", "at": [0, 0], "height": 0.03})[0]
    assert "holds about 0.6 m" in problems({"text": "The quick brown\nfox jumps over\nthe lazy dog", "at": [0, 0], "height": 0.018})[0]
    assert problems({"text": "The quick brown\nfox jumps", "at": [0, 0], "height": 0.012}) == []
    with pytest.raises(ValidationError, match="no letter shape for 'é'"):
        problems({"text": "café"})


def test_a_thing_that_must_stay_out_counts_against_the_run_when_it_goes_in():
    skill = PINK_BLUE.model_copy(deep=True)
    skill.program.steps[1].steps[0].if_ = "item.color != pink"  # the second pass takes every other color
    result = run_skill(skill, World(PINK_BLUE_SCENE), verification=True).to_dict()
    assert {g["object"] for g in result["goals"] if not g["met"]} == {"red", "orange", "wood"}


def test_each_does_every_thing_of_one_kind_before_the_next():
    result = run_skill(PINK_BLUE, World(PINK_BLUE_SCENE), verification=True)
    picked = [e["detail"] for e in result.events if e["type"] == "step_ok" and e["op"] == "pick"]
    assert picked == ["pink_1", "pink_2", "blue_1", "blue_2"]


def test_a_goal_says_one_thing():
    with pytest.raises(ValidationError):
        Goal(object="paper")
    with pytest.raises(ValidationError):
        Goal(object="domino_1", on="table", fallen=True)


def test_blue_before_pink_fails_the_order_goals():
    skill = PINK_BLUE.model_copy(deep=True)
    skill.program.steps.reverse()  # every blue block first
    goals = run_skill(skill, World(PINK_BLUE_SCENE), verification=True).to_dict()["goals"]
    assert {g["object"] for g in goals if g.get("out_of_order")} == {"blue_1", "blue_2"}


# --- low-level steps and routines ---------------------------------------------------


def _with_program(skill: SkillInput, program: dict) -> SkillInput:
    return SkillInput.model_validate({**skill.model_dump(by_alias=True, exclude_none=True), "program": program})


CARRY = {"params": ["thing", "into"], "steps": [
    {"op": "grip", "close": False, "width": 0.045},
    {"op": "move", "to": "thing", "height": 0.0, "yaw": 90},
    {"op": "grip", "close": True},
    {"op": "move", "to": "into", "height": 0.08},
    {"op": "grip", "close": False},
]}


def test_a_routine_of_low_level_steps_does_a_pick_and_place():
    skill = _with_program(PINK_BLUE, {"routines": {"carry": CARRY}, "steps": [
        {"op": "call", "routine": "carry", "with": {"thing": "pink_1", "into": "basket"}},
        {"op": "call", "routine": "carry", "with": {"thing": "pink_2", "into": "basket"}},
        {"op": "move", "by": [0, 0, -0.5], "until_touch": True},
        {"op": "wait", "seconds": 0.5},
    ]})
    assert validate_skill(skill, PINK_BLUE_SCENE) == []
    result = run_skill(skill, World(PINK_BLUE_SCENE), verification=True)
    assert result.status == "completed"
    assert all(g["met"] for g in result.to_dict()["goals"] if g["object"].startswith("pink"))
    inner = [e for e in result.events if e["type"] == "step_ok" and e["path"].startswith("routines.carry")]
    assert len(inner) == 10 and inner[0]["within"] == ["steps.0"] and inner[-1]["within"] == ["steps.1"]
    touched = next(e for e in result.events if e["type"] == "step_ok" and e["path"] == "steps.2")
    assert touched["detail"].startswith("touched after")  # it came down onto the basket's contents or the table


def test_low_level_steps_are_checked_before_a_run():
    bad = _with_program(PINK_BLUE, {"routines": {"loop": {"steps": [{"op": "call", "routine": "loop"}]}, "carry": CARRY}, "steps": [
        {"op": "call", "routine": "carry", "with": {"thing": "pink_1"}},
        {"op": "call", "routine": "nothing"},
        {"op": "move", "to": "nowhere"},
        {"op": "move", "to": "table"},
    ]})
    problems = validate_skill(bad, PINK_BLUE_SCENE)
    assert 'call carry: "into" is not set' in problems
    assert 'call: there is no routine "nothing"' in problems
    assert 'move: "nowhere" is not a thing or spot in the scene' in problems
    assert 'move: "table" needs an offset, the point on the table' in problems
    assert 'routine "loop" calls itself, directly or through another routine' in problems
    with pytest.raises(ValidationError):
        Program.model_validate({"steps": [{"op": "move", "to": "basket", "by": [0, 0, 0.1]}]})
    with pytest.raises(ValidationError):
        Program.model_validate({"steps": [{"op": "move", "to": "basket", "until_touch": True}]})


def test_the_fingers_bump_into_things_and_a_planned_move_goes_around_them():
    scene = SceneSpec(things=[Thing(name="block", shape="box", size=[0.04, 0.04, 0.04], pos=[0.1, 0.45], color="red")])
    world = World(scene)
    driver = Driver(world)
    driver.travel_to([0.1, 0.36, 0.03], 90)  # beside the block, low, fingers in line with the way it will go
    with pytest.raises(DriverError, match="collide with block"):
        driver.move_to([0.1, 0.54, 0.03])  # straight through it
    world = World(scene)
    driver = Driver(world)
    driver.travel_to([0.1, 0.36, 0.03], 90)
    driver.travel_to([0.1, 0.54, 0.03], 90)  # up, over and down
    assert abs(world.position("block")[1] - 0.45) < 0.002


def test_planned_moves_keep_to_the_published_limits():
    driver = Driver(World(STACK_SCENE))
    with pytest.raises(DriverError, match="outside the workspace"):
        driver.travel_to([0.1, 0.45, 0.7])  # above the workspace's ceiling
    with pytest.raises(DriverError, match="beyond the limit"):
        driver.travel_to([0.1, 0.45, 0.1], tilt=120)


def test_fingertips_must_reach_down_a_things_sides_to_hold_it():
    world = World(STACK_SCENE)
    driver = Driver(world)
    top = world.top("block_a")
    x, y = world.position("block_a")[:2]
    driver.travel_to([x, y, top + 0.006])  # the fingertips only just past its top edge
    assert world.between_fingers() is None
    driver.travel_to([x, y, top - 0.004])
    assert world.between_fingers() == "block_a"


def crowded(gap: float, length: float = 0.075, fixed: bool = False, shift: float = 0.0) -> SceneSpec:
    """A block lying between two others, `gap` meters from each, which between them cover its whole length. With
    `shift` each of the two sticks out past one of its ends."""
    block = {"shape": "box", "size": [length, 0.025, 0.015]}
    return SceneSpec(things=[Thing(name="middle", pos=[0.0, 0.4], **block), Thing(name="near", pos=[shift, 0.375 - gap], fixed=fixed, **block),
                             Thing(name="far", pos=[-shift, 0.425 + gap], fixed=fixed, **block)])


TAKE_MIDDLE = SkillInput(name="take-middle", description="d", intent="i", goals=[{"object": "middle", "on": "table", "offset": [0.2, 0.4]}],
                         program={"steps": [{"op": "move", "to": "table", "offset": [0.2, 0.4], "height": 0.1},
                                            {"op": "pick", "object": "middle", "retries": 2}, {"op": "place", "on": "table", "offset": [0.2, 0.4]}]})


def test_a_thing_with_little_room_beside_it_is_grasped_with_the_fingers_opened_less():
    world = World(crowded(0.016))  # too close for the usual opening
    assert Driver(world).pick("middle") == []
    assert world.held == "middle"
    assert world.position("near")[1] == pytest.approx(0.359, abs=0.001)  # its neighbors stay put


def test_a_thing_the_fingers_cannot_get_around_is_reached_by_moving_its_neighbor_out_of_the_way():
    world = World(crowded(0.008, shift=0.04))  # only the ends of its neighbors that stick out past it have room
    result = run_skill(TAKE_MIDDLE, world, verification=True)
    assert result.status == "completed" and score(result)["met"] == 1
    assert [e["detail"] for e in result.events if e["type"] == "step_ok" and e["op"] == "pick"] == ["middle, after moving far out of the way"]
    aside = world.position("far")[:2]  # clear of the others and of where the task puts things
    assert all(np.linalg.norm(aside - spot) > 0.07 for spot in ([0.2, 0.4], world.position("near")[:2], world.position("middle")[:2]))


def test_a_thing_between_fixed_things_stops_the_run_without_trying_again():
    result = run_skill(TAKE_MIDDLE, World(crowded(0.008, length=0.04, fixed=True)), verification=True)
    assert result.status == "stopped" and result.reason.startswith("The fingers cannot get around middle: the arm would touch")
    assert [e["attempt"] for e in result.events if e["type"] == "step_failed"] == [1]


def test_building_a_scene_tells_the_model_which_things_the_fingers_cannot_get_around():
    from reenact.agent.loop import no_room

    assert no_room(crowded(0.03)) == ""
    assert "middle (the arm would touch" in no_room(crowded(0.008))


def test_a_loop_takes_things_in_a_stated_order_and_lays_them_in_a_row():
    """A rule, not a list of names: rainbow order, a color the rule does not name last, each one 6 cm further along."""
    colors = ["wood", "blue", "red", "yellow", "red"]
    scene = SceneSpec(things=[Thing(name=f"b{i}", shape="box", size=(0.08, 0.03, 0.025), pos=(0.1 + 0.07 * (i % 3), 0.34 + 0.1 * (i // 3)),
                                                   color=c, group="blocks") for i, c in enumerate(colors)])
    row = {"op": "each", "in": "blocks", "ordered_by": "color", "order": ["red", "orange", "yellow", "green", "blue", "purple"],
           "steps": [{"op": "pick", "object": "item"}, {"op": "place", "on": "table", "offset": [-0.25, 0.32], "step": [0, 0.06]}]}
    goals = [Goal(object=name, on="table", offset=(-0.25, 0.32 + 0.06 * i)) for i, name in enumerate(["b2", "b4", "b3", "b1", "b0"])]
    skill = SkillInput(name="rainbow-row", description="Rainbow row.", intent="Rainbow row.", program=Program(steps=[row]), goals=goals)
    assert validate_skill(skill, scene) == []
    result = run_skill(skill, World(scene), verification=True)
    assert result.status == "completed" and score(result)["met"] == 5
    moved = skill.model_copy(update={"goals": [Goal(object="b2", on="table", offset=(-0.25, 0.37))]})
    assert check_goals(moved, World(scene))[0]["why"].endswith("cm from that place; 1 cm is allowed")
    bad = skill.model_copy(update={"program": Program(steps=[{**row, "ordered_by": "weight"}])})
    assert any('cannot order by "weight"' in problem for problem in validate_skill(bad, scene))


def test_a_pen_can_be_put_down_after_a_long_drawing_and_is_not_on_the_table_while_held():
    world = World(DESK)
    driver = Driver(world)
    driver.pick("pen")
    star = [(0, 0.05), (0.03, -0.04), (-0.048, 0.015), (0.048, 0.015), (-0.03, -0.04), (0, 0.05)]
    driver.draw("paper", [[world.point("paper", p) for p in star]])
    gaps = [math.dist(a, b) for a, b in itertools.pairwise(world.ink)]
    assert max(gaps) < 0.0035  # marks are evenly spaced however fast the pen moves, so a line has no holes
    assert math.dist(world.ink[0], world.ink[-1]) < 0.003  # and it runs to where the pen lifts, so the star closes
    home = Goal(object="pen", on="table", offset=(0.27, 0.46))
    assert not goal_met(home, world)  # still in the gripper
    driver.place([0.27, 0.46], yaw=90)  # the drawing left the elbow low, in the way of its own put-down: the arm swings clear
    assert goal_met(home, world)


@pytest.mark.parametrize("yaw", [90, 270])
def test_a_pen_writes_with_its_tip_whichever_way_it_lies(yaw):
    pen = Thing(name="pen", shape="rod", size=(0.14, 0.008, 0.008), pos=(0.22, 0.46), yaw=yaw, color="blue", marks=True)
    world = World(SceneSpec(things=[DESK.things[0], pen]))
    assert world.model.geom("pen/tip2").rgba[2] > 0.6  # the point of a blue pen is blue, and can be seen
    driver = Driver(world)
    driver.pick("pen")
    tip_down = []
    step = driver._step
    driver._step = lambda: (step(), tip_down.append(driver._pen_at is None or world.tip("pen")[2] < world.position("pen")[2] - 0.05))
    line = [world.point("paper", p) for p in ((-0.03, 0.0), (0.03, 0.0))]
    driver.draw("paper", [line])
    assert all(tip_down)  # the hand came at it from the blunt end, so the tip is what touched the paper
    on_line = [abs(y - line[0][1]) < 0.003 and line[0][0] - 0.003 < x < line[1][0] + 0.003 for x, y in world.ink]
    assert len(world.ink) > 20 and all(on_line)  # and it left the line asked for, with no trail on the way there or back
