/**
 * One turn of the authoring loop. The browser holds the transcript and runs
 * the tools; this route owns the model, the system prompt and the tool list.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { AGENT_MODEL, AGENT_SYSTEM } from "@/agent/prompt";
import { AGENT_TOOLS } from "@/agent/tools";
import { anthropic, apiError, checkPasscode } from "@/lib/server";

const MAX_MESSAGES = 120;

export async function POST(request: Request) {
  const denied = checkPasscode(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as { messages?: unknown } | null;
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > MAX_MESSAGES) {
    return Response.json({ error: "Expected a non-empty list of messages." }, { status: 400 });
  }

  try {
    const message = await anthropic.beta.messages.create({
      model: AGENT_MODEL,
      max_tokens: 16000,
      system: AGENT_SYSTEM,
      tools: AGENT_TOOLS,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "high" },
      // If a safety classifier declines the request, the API re-runs it on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      cache_control: { type: "ephemeral" },
      messages: body.messages as Anthropic.Beta.Messages.BetaMessageParam[],
    });
    return Response.json({ content: message.content, stop_reason: message.stop_reason });
  } catch (error) {
    return apiError(error);
  }
}
