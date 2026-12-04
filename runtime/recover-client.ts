/** The browser side of the recover route, with the fixed policy as the fallback. */
import { policyRecover, type Recover } from "./executor";
import { skillMarkdown } from "./skill";

export function claudeRecover(passcode: string): Recover {
  return async (request) => {
    try {
      const response = await fetch("/api/recover", {
        method: "POST",
        headers: { "content-type": "application/json", "x-passcode": passcode },
        body: JSON.stringify({
          skillMd: skillMarkdown(request.skill),
          step: request.step,
          reason: request.reason,
          item: request.item,
          state: request.state,
        }),
      });
      if (!response.ok) throw new Error(`Recover route failed (${response.status})`);
      return { ...(await response.json()), source: "claude" as const };
    } catch {
      const fallback = await policyRecover(request);
      return { ...fallback, reason: `${fallback.reason} (Claude could not be reached; used the fixed policy.)` };
    }
  };
}
