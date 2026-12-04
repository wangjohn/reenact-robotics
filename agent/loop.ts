/**
 * The authoring loop, driven from the browser because the simulator lives
 * there. Each turn posts the transcript to /api/agent, which calls Claude and
 * returns the next tool calls. The transcript is append-only.
 */
"use client";

import type Anthropic from "@anthropic-ai/sdk";
import { session } from "@/lib/session";
import { skillMarkdown } from "@/runtime/skill";
import { runTool } from "./run-tool";

type Message = Anthropic.Beta.Messages.BetaMessageParam;
type Reply = Pick<Anthropic.Beta.Messages.BetaMessage, "content" | "stop_reason">;

const MAX_TURNS = 40;

const TOOL_LABELS: Record<string, string> = {
  sample_frames: "Picking keyframes from the video",
  look_at_frame: "Looking closely at a frame",
  read_document: "Reading the protocol",
  list_bench: "Looking at the bench",
  ask_teacher: "Asking you a question",
  write_skill: "Writing the skill",
  run_simulation: "Running it in simulation",
  compare_with_video: "Comparing with the video",
};

function kickoff(correction?: string): string {
  const { prompt, videoName, protocol, skill } = session.get();
  const parts = [
    videoName ? `The teacher gave a video: ${videoName}.` : "The teacher gave no video.",
    protocol ? "They also uploaded a written protocol." : "",
    prompt ? `What they asked for:\n${prompt}` : "",
  ];
  if (skill && correction) {
    parts.push(
      `A skill already exists. Its SKILL.md:\n${skillMarkdown(skill)}`,
      `Its program.json:\n${JSON.stringify(skill.program, null, 2)}`,
      `The teacher reviewed it and wants this changed:\n${correction}`,
    );
  }
  return parts.filter(Boolean).join("\n\n");
}

export async function runAgentLoop(options: { correction?: string } = {}): Promise<void> {
  session.set({ phase: "working", question: null });
  const messages: Message[] = [{ role: "user", content: kickoff(options.correction) }];

  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: { "content-type": "application/json", "x-passcode": session.get().passcode },
        body: JSON.stringify({ messages }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `Request failed (${response.status})`);
      const reply = (await response.json()) as Reply;
      messages.push({ role: "assistant", content: reply.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });

      for (const block of reply.content) {
        if (block.type === "thinking" && block.thinking) session.log({ kind: "thinking", text: block.thinking });
        if (block.type === "text" && block.text.trim()) session.log({ kind: "note", text: block.text });
      }

      if (reply.stop_reason === "refusal") throw new Error("Claude declined this request.");
      if (reply.stop_reason === "max_tokens") throw new Error("Claude's reply was cut off. Try again.");

      const calls = reply.content.filter((b) => b.type === "tool_use");
      if (calls.length === 0) {
        const { skill } = session.get();
        const lastNote = [...session.get().entries].reverse().find((e) => e.kind === "note")?.text;
        if (skill && lastNote) session.set({ skill: { ...skill, evidence: { ...skill.evidence, verdict: lastNote } } });
        session.log({ kind: "done", text: skill ? "Ready for you to review" : "Finished without a skill" });
        session.set({ phase: skill ? "ready" : "error" });
        return;
      }

      const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
      for (const call of calls) {
        const id = session.log({ kind: "tool", text: TOOL_LABELS[call.name] ?? call.name, detail: call.name, status: "running" });
        let outcome;
        try {
          outcome = await runTool(call.name, call.input as Record<string, unknown>);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          outcome = { content: [{ type: "text" as const, text: message }], isError: true, summary: message, image: undefined };
        }
        session.update(id, { status: outcome.isError ? "failed" : "ok", detail: outcome.summary, image: outcome.image });
        results.push({ type: "tool_result", tool_use_id: call.id, content: outcome.content, is_error: outcome.isError });
      }
      messages.push({ role: "user", content: results });
    }
    throw new Error(`Stopped after ${MAX_TURNS} turns without finishing.`);
  } catch (error) {
    session.log({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    session.set({ phase: "error", question: null });
  }
}
