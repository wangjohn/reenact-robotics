/** Runs the agent's tools in the browser, where the video and the simulator live. */
"use client";

import type Anthropic from "@anthropic-ai/sdk";
import { bench, session } from "@/lib/session";
import { runSkill, validateProgram } from "@/runtime/executor";
import { skillInputSchema, skillStore, writeSkill } from "@/runtime/skill";
import { REFERENCE } from "@/sim/driver";
import { frameAt, sampleKeyframes, videoDuration, type Frame } from "./frames";
import { renderTopDown } from "./render";
import type { AgentToolName } from "./tools";

type Content = Anthropic.Beta.Messages.BetaToolResultBlockParam["content"];
type ToolOutcome = { content: Content; isError?: boolean; summary: string; image?: string };

const text = (value: unknown) => ({
  type: "text" as const,
  text: typeof value === "string" ? value : JSON.stringify(value, null, 2),
});

const image = (dataUrl: string) => ({
  type: "image" as const,
  source: { type: "base64" as const, media_type: "image/jpeg" as const, data: dataUrl.split(",")[1] },
});

const fail = (message: string): ToolOutcome => ({ content: [text(message)], isError: true, summary: message });

const label = (frame: Frame) => `t = ${frame.t.toFixed(1)} s`;

export async function runTool(name: string, input: Record<string, unknown>): Promise<ToolOutcome> {
  const { videoUrl, protocol, skill } = session.get();

  switch (name as AgentToolName) {
    case "sample_frames": {
      if (!videoUrl) return fail("No video was provided. Work from the teacher's prompt and the bench.");
      const frames = await sampleKeyframes(videoUrl, Number(input.max_frames) || 10);
      session.set({ keyframes: frames });
      return {
        content: frames.flatMap((f) => [text(label(f)), image(f.dataUrl)]),
        summary: `${frames.length} keyframes`,
      };
    }
    case "look_at_frame": {
      if (!videoUrl) return fail("No video was provided.");
      const frame = await frameAt(videoUrl, Number(input.time_s));
      return { content: [text(label(frame)), image(frame.dataUrl)], summary: label(frame), image: frame.dataUrl };
    }
    case "read_document":
      return protocol
        ? { content: [text(protocol)], summary: `${protocol.length} characters` }
        : fail("No written protocol was uploaded.");
    case "list_bench":
      return {
        content: [text({ bench: bench.describe(), driver: REFERENCE })],
        summary: "4 objects, driver limits",
      };
    case "ask_teacher": {
      const question = String(input.question);
      const suggestions = Array.isArray(input.suggested_answers) ? input.suggested_answers.map(String) : [];
      const answer = await new Promise<string>((resolve) => {
        session.set({ question: { question, suggestions, answer: resolve } });
      });
      session.set({ question: null });
      session.log({ kind: "question", text: question, detail: answer });
      return { content: [text(`The teacher answered: ${answer}`)], summary: answer };
    }
    case "write_skill": {
      const parsed = skillInputSchema.safeParse(input);
      if (!parsed.success) {
        return fail(`The skill is not valid:\n${parsed.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n")}`);
      }
      const problems = validateProgram(parsed.data.program);
      if (problems.length) return fail(`The program has problems:\n${problems.map((p) => `- ${p}`).join("\n")}`);
      const next = writeSkill(parsed.data, skill ?? undefined);
      next.evidence.keyframes = session.get().keyframes.map((f) => ({ t: f.t }));
      session.set({ skill: next });
      skillStore.save(next);
      return { content: [text(`Saved ${next.name}, version ${next.version}.`)], summary: `${next.name} v${next.version}` };
    }
    case "run_simulation": {
      if (!skill) return fail("There is no skill yet. Call write_skill first.");
      const scene = bench.clone();
      scene.reset({ tubes: scene.state.tubes.length, seed: 7 });
      const result = await runSkill(skill, { scene, verification: true });
      const render = renderTopDown(scene);
      session.set({ lastRender: render });
      const log = result.events
        .filter((e) => e.type !== "step_start")
        .map((e) => JSON.stringify(e, (key, value) => (key === "step" ? (value as { op: string }).op : value)));
      return {
        content: [
          text({ status: result.status, reason: result.reason, placed: result.placed, skipped: result.skipped }),
          text(`Event log:\n${log.join("\n")}`),
          image(render),
        ],
        summary: `${result.status}: ${result.placed.length} placed, ${result.skipped.length} skipped`,
        image: render,
      };
    }
    case "compare_with_video": {
      const { lastRender } = session.get();
      if (!lastRender) return fail("Run the simulation first.");
      if (!videoUrl) return fail("No video was provided, so there is no end state to compare with.");
      const last = await frameAt(videoUrl, await videoDuration(videoUrl));
      return {
        content: [text("Simulated bench after the run (top-down):"), image(lastRender), text("Last frame of the video:"), image(last.dataUrl)],
        summary: "simulation beside the video's last frame",
        image: last.dataUrl,
      };
    }
  }
  return fail(`Unknown tool "${name}"`);
}
