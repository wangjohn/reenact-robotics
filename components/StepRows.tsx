"use client";

import { describeStep, stepKind } from "@/runtime/describe";
import type { Program, Step } from "@/runtime/skill";
import { CodeBlock, Tag } from "./ui";

type Row = { kind: "step"; step: Step; depth: number; n: number } | { kind: "label"; text: string; depth: number };

function flatten(steps: Step[], depth = 0, rows: Row[] = []): Row[] {
  for (const step of steps) {
    rows.push({ kind: "step", step, depth, n: rows.filter((r) => r.kind === "step").length + 1 });
    if (step.op === "branch") {
      flatten(step.then, depth + 1, rows);
      if (step.else) {
        rows.push({ kind: "label", text: "Otherwise:", depth: depth + 1 });
        flatten(step.else, depth + 1, rows);
      }
    }
  }
  return rows;
}

/** The program as numbered rows in plain language. The running step opens to show its code. */
export function StepRows({ program, running }: { program: Program; running?: Step | null }) {
  return (
    <div className="flex flex-col gap-1">
      {program.for_each && <p className="pb-1 text-xs text-muted">For each {program.for_each.replace(/_/g, " ")}:</p>}
      {flatten(program.steps).map((row, i) =>
        row.kind === "label" ? (
          <p key={i} className="py-1 text-xs text-muted" style={{ marginLeft: row.depth * 16 + 28 }}>
            {row.text}
          </p>
        ) : (
          <div key={i} style={{ marginLeft: row.depth * 16 }}>
            <div
              className={`flex items-center gap-3 rounded-control border px-3 py-2 text-sm ${
                row.step === running ? "border-second bg-second-soft" : "border-transparent"
              }`}
            >
              <span className="w-4 text-right font-mono text-xs text-muted">{row.n}</span>
              <span className="flex-1">{describeStep(row.step)}</span>
              <Tag kind={stepKind(row.step)}>{row.step.op}</Tag>
            </div>
            {row.step === running && row.step.op !== "branch" && (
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
