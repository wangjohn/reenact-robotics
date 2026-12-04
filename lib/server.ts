import Anthropic from "@anthropic-ai/sdk";

/** Reads credentials from the environment (ANTHROPIC_API_KEY, or an `ant auth login` profile). */
export const anthropic = new Anthropic();

/** When APP_PASSCODE is set, every model route requires it. */
export function checkPasscode(request: Request): Response | null {
  const expected = process.env.APP_PASSCODE;
  if (!expected || request.headers.get("x-passcode") === expected) return null;
  return Response.json({ error: "Wrong or missing passcode." }, { status: 401 });
}

export function apiError(error: unknown): Response {
  if (error instanceof Anthropic.AuthenticationError) {
    return Response.json({ error: "The server has no valid Anthropic credentials." }, { status: 500 });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return Response.json({ error: "Rate limited. Wait a moment and try again." }, { status: 429 });
  }
  if (error instanceof Anthropic.APIError) {
    return Response.json({ error: `Claude API error: ${error.message}` }, { status: 502 });
  }
  if (error instanceof Error && /apiKey|authToken|credentials/i.test(error.message)) {
    return Response.json({ error: "The server has no Anthropic credentials. Set ANTHROPIC_API_KEY." }, { status: 500 });
  }
  throw error;
}
