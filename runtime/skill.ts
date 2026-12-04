/**
 * The skill: a readable folder holding the intent (SKILL.md), a deterministic
 * program (program.json), named checks (checks.json) and evidence.
 */
import { z } from "zod";

// --- program.json --------------------------------------------------------------

export const RECOVERIES = ["retry", "regrasp_and_retry", "return_and_skip", "stop"] as const;
export type Recovery = (typeof RECOVERIES)[number];

export const RECOVERY_LABELS: Record<Recovery, string> = {
  retry: "Retry the step",
  regrasp_and_retry: "Re-grasp and retry",
  return_and_skip: "Return the tube and skip it",
  stop: "Stop and call a person",
};

export const CHECK_NAMES = ["tube_seated", "gripper_holding", "rack_slot_free", "reading_available"] as const;
export type CheckName = (typeof CHECK_NAMES)[number];

const failure = {
  /** Extra attempts after the first one fails. */
  retries: z.number().int().min(0).max(5).optional(),
  on_fail: z.enum(["escalate", "stop"]).optional(),
};

const pick = z.strictObject({ op: z.literal("pick"), object: z.literal("tube"), ...failure });
const moveTo = z.strictObject({ op: z.literal("move_to"), target: z.string(), ...failure });
const press = z.strictObject({ op: z.literal("press"), target: z.string(), ...failure });
const read = z.strictObject({ op: z.literal("read"), from: z.string(), into: z.string(), ...failure });
const place = z.strictObject({ op: z.literal("place"), target: z.string(), ...failure });
const learnedSkill = z.strictObject({
  op: z.literal("learned_skill"),
  instruction: z.string(),
  target: z.string(),
  timeout_s: z.number().positive().max(60),
  success: z.enum(CHECK_NAMES),
  ...failure,
});

export type Step =
  | z.infer<typeof pick>
  | z.infer<typeof moveTo>
  | z.infer<typeof press>
  | z.infer<typeof read>
  | z.infer<typeof place>
  | z.infer<typeof learnedSkill>
  | { op: "branch"; if: string; then: Step[]; else?: Step[] };

const step: z.ZodType<Step> = z.lazy(() =>
  z.union([
    pick,
    moveTo,
    press,
    read,
    place,
    learnedSkill,
    z.strictObject({
      op: z.literal("branch"),
      if: z.string(),
      then: z.array(step),
      else: z.array(step).optional(),
    }),
  ]),
);

export const programSchema = z.strictObject({
  /** For example "tube in input_rack". Omit to run the steps once. */
  for_each: z.string().optional(),
  steps: z.array(step).min(1),
});
export type Program = z.infer<typeof programSchema>;

// --- checks.json ---------------------------------------------------------------

export const checkSchema = z.strictObject({
  name: z.enum(CHECK_NAMES),
  description: z.string(),
});
export type CheckDef = z.infer<typeof checkSchema>;

export const DEFAULT_CHECKS: CheckDef[] = [
  { name: "tube_seated", description: "The reader's sample-present sensor is on." },
  { name: "gripper_holding", description: "The gripper is holding a tube." },
  { name: "rack_slot_free", description: "The target rack has a free slot." },
  { name: "reading_available", description: "The reader has a value to report." },
];

// --- the skill -----------------------------------------------------------------

export type RunRecord = {
  at: string;
  status: "completed" | "stopped";
  placed: number;
  skipped: number;
  note?: string;
};

export type Skill = {
  name: string;
  description: string;
  /** The body of SKILL.md, below the front matter. */
  intent: string;
  program: Program;
  checks: CheckDef[];
  evidence: {
    keyframes: { t: number; label?: string }[];
    verdict?: string;
    runs: RunRecord[];
  };
  approved: boolean;
  version: number;
  updatedAt: string;
};

export const skillInputSchema = z.strictObject({
  name: z.string().regex(/^[a-z0-9-]+$/, "Use lower-case letters, digits and hyphens"),
  description: z.string().min(1),
  intent: z.string().min(1),
  program: programSchema,
  checks: z.array(checkSchema).optional(),
});
export type SkillInput = z.infer<typeof skillInputSchema>;

/** Create a skill, or apply an edit to one. Any edit clears the approval. */
export function writeSkill(input: SkillInput, previous?: Skill): Skill {
  return {
    name: input.name,
    description: input.description,
    intent: input.intent,
    program: input.program,
    checks: input.checks ?? previous?.checks ?? DEFAULT_CHECKS,
    evidence: previous?.evidence ?? { keyframes: [], runs: [] },
    approved: false,
    version: (previous?.version ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
}

export function approve(skill: Skill): Skill {
  return { ...skill, approved: true };
}

export function skillMarkdown(skill: Skill): string {
  return `---\nname: ${skill.name}\ndescription: ${skill.description}\n---\n${skill.intent.trim()}\n`;
}

/** The skill as the files of its folder, keyed by path. */
export function exportSkill(skill: Skill): Record<string, string> {
  const dir = skill.name;
  return {
    [`${dir}/SKILL.md`]: skillMarkdown(skill),
    [`${dir}/program.json`]: JSON.stringify(skill.program, null, 2) + "\n",
    [`${dir}/checks.json`]: JSON.stringify(skill.checks, null, 2) + "\n",
    [`${dir}/evidence/evidence.json`]: JSON.stringify(skill.evidence, null, 2) + "\n",
  };
}

/** Read a skill back from the files of its folder. */
export function importSkill(files: { skillMd: string; program: unknown; checks?: unknown }): Skill {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(files.skillMd);
  if (!match) throw new Error("SKILL.md has no front matter");
  const field = (key: string) => new RegExp(`^${key}:\\s*(.+)$`, "m").exec(match[1])?.[1].trim() ?? "";
  return writeSkill(
    skillInputSchema.parse({
      name: field("name"),
      description: field("description"),
      intent: match[2].trim(),
      program: files.program,
      checks: files.checks,
    }),
  );
}

// --- store ---------------------------------------------------------------------

export const STORE_KEY = "reenact.skills.v1";

/** Skills are kept in the browser. Outside a browser the store is empty and writes are dropped. */
export const skillStore = {
  list(): Skill[] {
    if (typeof localStorage === "undefined") return [];
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as Skill[];
    } catch {
      return [];
    }
  },
  get(name: string): Skill | undefined {
    return this.list().find((s) => s.name === name);
  },
  save(skill: Skill): void {
    if (typeof localStorage === "undefined") return;
    const others = this.list().filter((s) => s.name !== skill.name);
    localStorage.setItem(STORE_KEY, JSON.stringify([...others, skill]));
  },
};
