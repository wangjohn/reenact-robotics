import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { evaluate, runSkill, validateProgram, type Recover } from "@/runtime/executor";
import { referenceSkill } from "@/runtime/reference-skill";
import { scoreSort } from "@/runtime/score";
import { approve, exportSkill, programSchema, skillMarkdown, writeSkill } from "@/runtime/skill";
import { Driver, DriverError } from "@/sim/driver";
import { Scene, v } from "@/sim/scene";

const skill = () => approve(referenceSkill());

describe("reference skill", () => {
  it("matches the files in skills/sort-samples", () => {
    expect(skillMarkdown(referenceSkill())).toBe(readFileSync("skills/sort-samples/SKILL.md", "utf8"));
    expect(validateProgram(referenceSkill().program)).toEqual([]);
  });

  it("sorts every tube by its reading", async () => {
    const scene = new Scene({ tubes: 6, seed: 3 });
    const result = await runSkill(skill(), { scene });
    expect(result.status).toBe("completed");
    expect(result.placed).toHaveLength(6);
    expect(scoreSort(scene)).toEqual({ correct: 6, total: 6 });
  });

  it("still works after the bench is shuffled", async () => {
    for (const seed of [11, 12, 13, 14, 15]) {
      const scene = new Scene({ tubes: 6, seed });
      scene.shuffle(seed);
      const result = await runSkill(skill(), { scene });
      expect(result.status).toBe("completed");
      expect(scoreSort(scene)).toEqual({ correct: 6, total: 6 });
    }
  });
});

describe("failure and recovery", () => {
  it("catches a tilted tube and retries", async () => {
    const scene = new Scene({ tubes: 6, seed: 5 });
    const result = await runSkill(skill(), { scene, policyNoise: 0.6, seed: 2 });
    const failed = result.events.filter((e) => e.type === "step_failed");
    expect(failed.length).toBeGreaterThan(0);
    // Every tube is either sorted correctly or back in the input rack: none is misplaced.
    const { correct } = scoreSort(scene);
    expect(correct + scene.tubesIn("input_rack").length).toBe(6);
  });

  it("only calls recover after retries are spent, and obeys its choice", async () => {
    const scene = new Scene({ tubes: 2, seed: 5 });
    const calls: string[] = [];
    const recover: Recover = async (request) => {
      calls.push(request.reason);
      expect(request.step.op).toBe("learned_skill");
      return { recovery: "stop", reason: "Call a person." };
    };
    const events: string[] = [];
    const result = await runSkill(skill(), {
      scene,
      policyNoise: 5,
      recover,
      onEvent: (e) => events.push(e.type === "step_failed" ? `failed:${e.attempt}` : e.type),
    });
    expect(result.status).toBe("stopped");
    expect(calls).toHaveLength(1);
    expect(events.indexOf("escalate")).toBeGreaterThan(events.indexOf("failed:3"));
  });

  it("ignores a recovery that is not on the approved list", async () => {
    const scene = new Scene({ tubes: 1, seed: 5 });
    const recover = (async () => ({ recovery: "throw_the_tube", reason: "?" })) as unknown as Recover;
    const result = await runSkill(skill(), { scene, policyNoise: 5, recover });
    expect(result.status).toBe("stopped");
  });

  it("stops when the reader gives no reading", async () => {
    const scene = new Scene({ tubes: 2, seed: 5 });
    scene.state.faults.readerSilent = true;
    const result = await runSkill(skill(), { scene });
    expect(result.status).toBe("stopped");
    expect(result.reason).toMatch(/no reading/);
  });

  it("does worse without checks when the policy is noisy", async () => {
    let withChecks = 0;
    let without = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const a = new Scene({ tubes: 6, seed });
      await runSkill(skill(), { scene: a, policyNoise: 0.6, seed });
      withChecks += scoreSort(a).correct;
      const b = new Scene({ tubes: 6, seed });
      await runSkill(skill(), { scene: b, policyNoise: 0.6, seed, checksEnabled: false });
      without += scoreSort(b).correct;
    }
    expect(withChecks).toBeGreaterThan(without);
  });
});

describe("rules", () => {
  it("refuses to run an unapproved skill except as verification", async () => {
    const scene = new Scene();
    await expect(runSkill(referenceSkill(), { scene })).rejects.toThrow(/not approved/);
    const result = await runSkill(referenceSkill(), { scene, verification: true });
    expect(result.status).toBe("completed");
  });

  it("clears approval when a skill is edited", () => {
    const approved = skill();
    const edited = writeSkill({ ...approved, checks: undefined, intent: approved.intent + "\nMore." }, approved);
    expect(edited.approved).toBe(false);
    expect(edited.version).toBe(approved.version + 1);
  });

  it("rejects motion outside the driver's limits", async () => {
    const driver = new Driver(new Scene());
    await expect(driver.moveTo(v(2, 0.2, 0))).rejects.toBeInstanceOf(DriverError);
    await expect(driver.moveTo(v(0, 0.2, 0), 5)).rejects.toThrow(/exceeds the limit/);
  });

  it("rejects programs with unknown steps or fields", () => {
    expect(programSchema.safeParse({ steps: [{ op: "wave" }] }).success).toBe(false);
    expect(programSchema.safeParse({ steps: [{ op: "move_to", target: "home", xyz: [0, 0, 0] }] }).success).toBe(false);
    expect(validateProgram({ steps: [{ op: "branch", if: "reading >= 0.5", then: [] }] })).toHaveLength(1);
  });

  it("evaluates only simple comparisons", () => {
    expect(evaluate("reading >= 0.5", { reading: 0.5 })).toBe(true);
    expect(() => evaluate("process.exit()", {})).toThrow();
  });

  it("exports a skill as a folder", () => {
    expect(Object.keys(exportSkill(skill()))).toEqual([
      "sort-samples/SKILL.md",
      "sort-samples/program.json",
      "sort-samples/checks.json",
      "sort-samples/evidence/evidence.json",
    ]);
  });
});
