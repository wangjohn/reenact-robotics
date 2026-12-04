/**
 * The tools Claude has while authoring a skill. Definitions only: this file is
 * shared by the server route (which sends them to Claude) and the browser
 * (which runs them, in agent/run-tool.ts).
 */
import type Anthropic from "@anthropic-ai/sdk";
import { CHECK_NAMES } from "@/runtime/skill";

type Tool = Anthropic.Beta.Messages.BetaTool;

const noInput = { type: "object" as const, properties: {}, additionalProperties: false };

export const AGENT_TOOLS: Tool[] = [
  {
    name: "sample_frames",
    description:
      "Returns labelled keyframes from the teacher's video, chosen where the picture changes most (not at a fixed interval). Call this first when a video was provided.",
    input_schema: {
      type: "object",
      properties: { max_frames: { type: "integer", minimum: 4, maximum: 12 } },
      additionalProperties: false,
    },
  },
  {
    name: "look_at_frame",
    description: "Returns one frame of the video at a given time in seconds, at full size.",
    input_schema: {
      type: "object",
      properties: { time_s: { type: "number", minimum: 0 } },
      required: ["time_s"],
      additionalProperties: false,
    },
  },
  {
    name: "read_document",
    description: "Returns the text of the written protocol the teacher uploaded, if there is one.",
    input_schema: noInput,
  },
  {
    name: "list_bench",
    description:
      "Returns the objects on the bench by role, the parts of each that a program can name, and the driver's capabilities and enforced limits.",
    input_schema: noInput,
  },
  {
    name: "ask_teacher",
    description:
      "Pauses and asks the teacher one question. Use it when the demonstration leaves something open that changes the program, such as what decides a choice or what to do in the case the video does not show. Offer two to four suggested answers.",
    input_schema: {
      type: "object",
      properties: {
        question: { type: "string" },
        suggested_answers: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 4 },
      },
      required: ["question", "suggested_answers"],
      additionalProperties: false,
    },
  },
  {
    name: "write_skill",
    description:
      "Saves the skill, replacing any earlier version. Returns validation problems if the program is not valid. `intent` is the body of SKILL.md with these sections: Goal, Taught by, Clarifications, Preconditions, If something goes wrong.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Lower-case letters, digits and hyphens." },
        description: { type: "string", description: "One sentence." },
        intent: { type: "string" },
        program: {
          type: "object",
          description:
            'program.json. Shape: {"for_each"?: "tube in <rack>", "steps": Step[]}. See the system prompt for step types.',
        },
        checks: {
          type: "array",
          items: {
            type: "object",
            properties: { name: { type: "string", enum: [...CHECK_NAMES] }, description: { type: "string" } },
            required: ["name", "description"],
            additionalProperties: false,
          },
        },
      },
      required: ["name", "description", "intent", "program"],
      additionalProperties: false,
    },
  },
  {
    name: "run_simulation",
    description:
      "Runs the saved skill in simulation on the current bench, without display. Returns the event log, where each tube ended up, and a top-down picture of the bench afterwards.",
    input_schema: noInput,
  },
  {
    name: "compare_with_video",
    description:
      "Returns the bench after the last simulation run beside the last frame of the teacher's video, so you can judge whether the end states agree. Record your verdict in your final message.",
    input_schema: noInput,
  },
];

export type AgentToolName =
  | "sample_frames"
  | "look_at_frame"
  | "read_document"
  | "list_bench"
  | "ask_teacher"
  | "write_skill"
  | "run_simulation"
  | "compare_with_video";
