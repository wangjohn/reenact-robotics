/**
 * The only call to Claude at run time. The executor calls it after a step's
 * retries are spent, and it returns one recovery from a fixed list. Claude
 * cannot emit motion here.
 */
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { AGENT_MODEL, RECOVER_SYSTEM } from "@/agent/prompt";
import { anthropic, apiError, checkPasscode } from "@/lib/server";
import { RECOVERIES, RECOVERY_LABELS } from "@/runtime/skill";

const requestSchema = z.object({
  skillMd: z.string().max(20_000),
  step: z.record(z.string(), z.unknown()),
  reason: z.string().max(2_000),
  item: z.string().optional(),
  state: z.record(z.string(), z.unknown()),
});

const decisionSchema = z.object({
  recovery: z.enum(RECOVERIES),
  reason: z.string(),
});

export async function POST(request: Request) {
  const denied = checkPasscode(request);
  if (denied) return denied;

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Malformed recovery request." }, { status: 400 });
  const { skillMd, step, reason, item, state } = parsed.data;

  try {
    const message = await anthropic.messages.parse({
      model: AGENT_MODEL,
      max_tokens: 4000,
      system: RECOVER_SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(decisionSchema) },
      messages: [
        {
          role: "user",
          content: [
            `SKILL.md:\n${skillMd}`,
            `Failed step:\n${JSON.stringify(step)}`,
            `Why it failed: ${reason}`,
            item ? `Current tube: ${item}` : "",
            `Sensor state:\n${JSON.stringify(state)}`,
            `Allowed recoveries:\n${RECOVERIES.map((r) => `- ${r}: ${RECOVERY_LABELS[r]}`).join("\n")}`,
          ]
            .filter(Boolean)
            .join("\n\n"),
        },
      ],
    });
    if (message.stop_reason === "refusal" || !message.parsed_output) {
      return Response.json({ error: "Claude gave no usable recovery." }, { status: 502 });
    }
    return Response.json(message.parsed_output);
  } catch (error) {
    return apiError(error);
  }
}
