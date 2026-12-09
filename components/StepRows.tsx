"use client";

import type { Program, Step } from "@/lib/api";
import { describeStep, opLabel, stepKind, title, words } from "@/lib/describe";
import { CodeBlock, Tag } from "./ui";

type Row = { kind: "step"; step: Step; path: string; depth: number; n: number } | { kind: "label"; text: string; depth: number };

/** Rows in program order. Paths match the ones the executor reports, e.g. "steps.6.then.0". */
function flatten(steps: Step[], path = "steps", depth = 0, rows: Row[] = []): Row[] {
  steps.forEach((step, i) => {
    const here = `${path}.${i}`;
    rows.push({ kind: "step", step, path: here, depth, n: rows.filter((r) => r.kind === "step").length + 1 });
    if (step.op === "branch") {
      flatten(step.then ?? [], `${here}.then`, depth + 1, rows);
      if (step.else) {
        rows.push({ kind: "label", text: "Otherwise:", depth: depth + 1 });
        flatten(step.else, `${here}.else`, depth + 1, rows);
      }
    }
    if (step.op === "each") flatten(step.steps ?? [], `${here}.steps`, depth + 1, rows);
  });
  return rows;
}

/** The program as numbered rows in plain language, then each of its routines. The running step opens to show its
 * code; inside a routine, the call steps it runs within are marked too. */
export function StepRows({ program, runningPath, within = [] }: { program: Program; runningPath?: string | null; within?: string[] }) {
  return (
    <div className="flex flex-col gap-1">
      {program.for_each && <p className="pb-1 text-xs text-muted">For each {program.for_each.replace(/_/g, " ").replace(/^item in /, "of the ")}:</p>}
      <Rows rows={flatten(program.steps)} runningPath={runningPath} within={within} />
      {Object.entries(program.routines ?? {}).map(([name, routine]) => (
        <div key={name} className="mt-3 flex flex-col gap-1">
          <p className="pb-1 text-xs text-muted">
            Routine “{title(name)}”{routine.params?.length ? ` (${routine.params.map(words).join(", ")})` : ""}:
          </p>
          <Rows rows={flatten(routine.steps, `routines.${name}.steps`)} runningPath={runningPath} within={within} />
        </div>
      ))}
    </div>
  );
}

function Rows({ rows, runningPath, within }: { rows: Row[]; runningPath?: string | null; within: string[] }) {
  return (
    <>
      {rows.map((row, i) =>
        row.kind === "label" ? (
          <p key={i} className="py-1 text-xs text-muted" style={{ marginLeft: row.depth * 16 + 28 }}>
            {row.text}
          </p>
        ) : (
          <div key={i} style={{ marginLeft: row.depth * 16 }}>
            <div
              className={`flex items-center gap-3 rounded-control border px-3 py-2 text-sm ${
                row.path === runningPath ? "border-second bg-second-soft" : within.includes(row.path) ? "border-second" : "border-transparent"
              }`}
            >
              <span className="w-4 text-right font-mono text-xs text-muted">{row.n}</span>
              <span className="flex-1">{describeStep(row.step)}</span>
              <Tag kind={stepKind(row.step)}>{opLabel[row.step.op]}</Tag>
            </div>
            {row.path === runningPath && !["branch", "each", "call"].includes(row.step.op) && (
              <div className="mt-1 mb-2">
                <CodeBlock>{JSON.stringify(row.step, null, 2)}</CodeBlock>
              </div>
            )}
          </div>
        ),
      )}
    </>
  );
}
