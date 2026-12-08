"use client";

import type { Program, Step } from "@/lib/api";
import { describeStep, opLabel, stepKind } from "@/lib/describe";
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

/** The program as numbered rows in plain language. The running step opens to show its code. */
export function StepRows({ program, runningPath }: { program: Program; runningPath?: string | null }) {
  return (
    <div className="flex flex-col gap-1">
      {program.for_each && <p className="pb-1 text-xs text-muted">For each {program.for_each.replace(/_/g, " ").replace(/^item in /, "of the ")}:</p>}
      {flatten(program.steps).map((row, i) =>
        row.kind === "label" ? (
          <p key={i} className="py-1 text-xs text-muted" style={{ marginLeft: row.depth * 16 + 28 }}>
            {row.text}
          </p>
        ) : (
          <div key={i} style={{ marginLeft: row.depth * 16 }}>
            <div
              className={`flex items-center gap-3 rounded-control border px-3 py-2 text-sm ${
                row.path === runningPath ? "border-second bg-second-soft" : "border-transparent"
              }`}
            >
              <span className="w-4 text-right font-mono text-xs text-muted">{row.n}</span>
              <span className="flex-1">{describeStep(row.step)}</span>
              <Tag kind={stepKind(row.step)}>{opLabel[row.step.op]}</Tag>
            </div>
            {row.path === runningPath && row.step.op !== "branch" && row.step.op !== "each" && (
              <div className="mt-1 mb-2">
                <CodeBlock>{JSON.stringify(row.step, null, 2)}</CodeBlock>
              </div>
            )}
          </div>
        ),
      )}
    </div>
  );
}
