import pytest
from pydantic import ValidationError

from reenact.runtime.executor import NotApproved, evaluate, run_skill, score_sort, validate_program
from reenact.runtime.reference import reference_skill
from reenact.runtime.skill import Program, export_files
from reenact.sim.bench import BenchSpec
from reenact.sim.driver import Driver, DriverError
from reenact.sim.world import World

SKILL = reference_skill()


def run(world, **kwargs):
    return run_skill(SKILL, world, approved=True, **kwargs)


def test_reference_skill_is_valid():
    assert validate_program(SKILL.program) == []
    assert list(export_files(SKILL, {})) == [
        "sort-samples/SKILL.md", "sort-samples/program.json", "sort-samples/checks.json", "sort-samples/evidence/evidence.json",
    ]


@pytest.mark.parametrize("dynamics", [False, True])
def test_sorts_every_tube_by_its_reading(dynamics):
    world = World(seed=3, dynamics=dynamics)
    result = run(world)
    assert result.status == "completed"
    assert len(result.placed) == 6
    assert score_sort(world) == {"correct": 6, "total": 6}


def test_still_works_after_the_bench_is_shuffled():
    for seed in range(11, 19):
        world = World(BenchSpec.shuffled(seed), seed=seed)
        assert run(world).status == "completed"
        assert score_sort(world) == {"correct": 6, "total": 6}


def test_catches_a_tilted_tube_and_retries():
    world = World(seed=5)
    result = run(world, policy_noise=0.6, seed=2)
    assert any(e["type"] == "step_failed" for e in result.events)
    # Every tube is either sorted correctly or back in the input rack: none is misplaced.
    assert score_sort(world)["correct"] + len(world.tubes_in("input_rack")) == 6


def test_recover_is_called_only_after_retries_and_is_obeyed():
    world = World(tubes=2, seed=5)
    calls = []

    def recover(request):
        calls.append(request)
        return {"recovery": "stop", "reason": "Call a person."}

    result = run(world, policy_noise=5, recover=recover)
    assert result.status == "stopped"
    assert len(calls) == 1 and calls[0].step["op"] == "learned_skill"
    types = [(e["type"], e.get("attempt")) for e in result.events]
    assert types.index(("escalate", None)) > types.index(("step_failed", 3))


def test_a_recovery_off_the_list_is_ignored():
    world = World(tubes=1, seed=5)
    result = run(world, policy_noise=5, recover=lambda r: {"recovery": "throw_the_tube", "reason": "?"})
    assert result.status == "stopped"


def test_stops_when_the_reader_gives_no_reading():
    world = World(tubes=2, seed=5)
    world.faults.reader_silent = True
    result = run(world)
    assert result.status == "stopped" and "no reading" in result.reason


def test_checks_beat_a_bare_policy_when_noise_is_high():
    with_checks = without = 0
    for seed in range(1, 9):
        a = World(seed=seed)
        run(a, policy_noise=0.6, seed=seed)
        with_checks += score_sort(a)["correct"]
        b = World(seed=seed)
        run(b, policy_noise=0.6, seed=seed, checks_enabled=False)
        without += score_sort(b)["correct"]
    assert with_checks > without


def test_an_unapproved_skill_only_runs_as_verification():
    with pytest.raises(NotApproved):
        run_skill(SKILL, World())
    assert run_skill(SKILL, World(), verification=True).status == "completed"


def test_driver_rejects_motion_outside_its_limits():
    driver = Driver(World())
    with pytest.raises(DriverError, match="outside the workspace"):
        driver.move_to([2, 0.4, 0.2])
    with pytest.raises(DriverError, match="exceeds the limit"):
        driver.move_to([0, 0.4, 0.2], speed=5)
    with pytest.raises(DriverError, match="collide"):
        driver.move_to([*World().bench.racks["input_rack"], 0.03])


def test_programs_with_unknown_steps_or_fields_are_rejected():
    with pytest.raises(ValidationError):
        Program.model_validate({"steps": [{"op": "wave"}]})
    with pytest.raises(ValidationError):
        Program.model_validate({"steps": [{"op": "move_to", "target": "home", "xyz": [0, 0, 0]}]})
    assert len(validate_program(Program.model_validate({"steps": [{"op": "branch", "if": "reading >= 0.5", "then": []}]}))) == 1


def test_conditions_are_simple_comparisons_only():
    assert evaluate("reading >= 0.5", {"reading": 0.5})
    with pytest.raises(ValueError):
        evaluate("__import__('os').system('true')", {})


def test_a_world_can_be_saved_and_restored_mid_task():
    world = World(seed=9, record=True)
    driver = Driver(world)
    driver.pick(world.tubes[0])
    again = World.restore(world.snapshot())
    assert again.held_tube().id == "tube-1"
    assert again.tcp == pytest.approx(world.tcp, abs=1e-6)
    result = run_skill(SKILL, World.restore(World(seed=9).snapshot()), approved=True)
    assert result.status == "completed"


def test_a_run_is_reproducible_from_its_seed():
    a, b = World(seed=4), World(seed=4)
    ra, rb = run(a, policy_noise=0.5, seed=7), run(b, policy_noise=0.5, seed=7)
    assert [e["type"] for e in ra.events] == [e["type"] for e in rb.events]
    assert a.snapshot() == b.snapshot()
