"use client";

import type { Program, Step } from "@/lib/api";
import { describeStep, stepDetail, title, words } from "@/lib/describe";
import { CodeBlock, Row as Line } from "./ui";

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
    <div className="flex flex-col">
      {program.for_each && <p className="py-1.5 text-sm text-muted">For each {program.for_each.replace(/_/g, " ").replace(/^item in /, "of the ")}:</p>}
      <Rows rows={flatten(program.steps)} runningPath={runningPath} within={within} />
      {Object.entries(program.routines ?? {}).map(([name, routine]) => (
        <div key={name} className="mt-4 flex flex-col">
          <p className="py-1.5 text-sm text-muted">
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
          <p key={i} className="py-1.5 text-sm text-muted" style={{ marginLeft: row.depth * 16 + 32 }}>
            {row.text}
          </p>
        ) : (
          <div key={i} style={{ marginLeft: row.depth * 16 }}>
            {/* The frame of the running step reaches past the text, so the text itself stays in line with the rest. */}
            <Line
              lead={row.n}
              detail={stepDetail(row.step)}
              className={`-mx-2 rounded-control border px-2 ${row.path === runningPath ? "border-second bg-second-soft" : within.includes(row.path) ? "border-second" : "border-transparent"}`}
            >
              {describeStep(row.step)}
            </Line>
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
