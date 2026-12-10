/** The gate in front of every page and backend call. */
import { NextRequest } from "next/server";
import { beforeEach, expect, test, vi } from "vitest";

const getToken = vi.fn();
vi.mock("@/lib/auth", () => ({ auth: { api: { getToken } } }));
const { proxy } = await import("@/proxy");

const cookie = "better-auth.session_token=abc.def";
const visit = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`https://reenactrobotics.com${path}`, { headers: { host: "reenactrobotics.com", ...headers } }));
/** What the backend will receive: Next.js records each header the proxy passes on as x-middleware-request-<name>. */
const passedOn = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`);

beforeEach(() => {
  getToken.mockReset().mockResolvedValue({ token: "signed.org.token" });
});

test("a visitor who is not signed in is sent to sign in, and brought back afterwards", async () => {
  expect((await visit("/skills/3")).headers.get("location")).toBe("https://reenactrobotics.com/sign-in?next=%2Fskills%2F3");
  expect((await visit("/welcome")).headers.get("location")).toBe("https://reenactrobotics.com/sign-in?next=%2Fwelcome"); // only "/" shows the homepage
  for (const open of ["/sign-in", "/privacy", "/terms", "/accept-invitation/inv_1"]) expect((await visit(open)).headers.get("location")).toBeNull();
  expect((await visit("/skills/3", { cookie })).headers.get("location")).toBeNull();
});

test("links from before skills and sessions had their own addresses still work", async () => {
  const to = async (path: string) => (await visit(path, { cookie })).headers.get("location");
  expect(await to("/review?skill=8")).toBe("https://reenactrobotics.com/skills/8");
  expect(await to("/working?session=6&play=1")).toBe("https://reenactrobotics.com/sessions/6?play=1");
  expect(await to("/review")).toBe("https://reenactrobotics.com/skills");
  expect(await to("/review?skill=../settings")).toBe("https://reenactrobotics.com/skills"); // only a number is put in the address
  expect((await visit("/working?session=6")).headers.get("location")).toBe("https://reenactrobotics.com/sessions/6"); // signed out too: the new address then asks for sign-in
});

test("the front page is the public homepage for a visitor and the app's Home once signed in", async () => {
  expect((await visit("/")).headers.get("x-middleware-rewrite")).toBe("https://reenactrobotics.com/welcome");
  const home = await visit("/", { cookie });
  expect(home.headers.get("x-middleware-rewrite")).toBeNull();
  expect(home.headers.get("location")).toBeNull();
});

test("a signed-in backend call carries a token made here, and neither the cookie nor a token the browser sent", async () => {
  const response = await visit("/api/skills", { cookie, "sec-fetch-site": "same-origin", authorization: "Bearer forged" });
  expect(passedOn(response, "authorization")).toBe("Bearer signed.org.token");
  expect(passedOn(response, "cookie")).toBeNull();
  expect(response.headers.get("x-middleware-override-headers")).not.toContain("cookie");
});

test("a backend call without a session gets no token, whatever the browser sent", async () => {
  const response = await visit("/api/skills", { authorization: "Bearer forged" });
  expect(passedOn(response, "authorization")).toBeNull();
  expect(getToken).not.toHaveBeenCalled();
});

test.each([
  [{ "sec-fetch-site": "same-origin" }, true],
  [{ "sec-fetch-site": "none" }, true], // typed into the address bar
  [{ "sec-fetch-site": "cross-site" }, false],
  [{ "sec-fetch-site": "same-site" }, false], // another subdomain is still another site
  [{ "sec-fetch-site": "cross-site", origin: "https://reenactrobotics.com" }, false],
  [{}, true], // an older browser making a plain same-origin GET
  [{ origin: "https://reenactrobotics.com" }, true],
  [{ origin: "https://evil.example" }, false],
  [{ origin: "https://reenactrobotics.com.evil.example" }, false],
])("a page on another site cannot act as the signed-in visitor: %o", async (headers, allowed) => {
  const response = await visit("/api/skills/1/approve", { cookie, authorization: "Bearer forged", ...headers });
  expect(passedOn(response, "authorization")).toBe(allowed ? "Bearer signed.org.token" : null);
});

test("when no token can be made the call goes on without one, for the backend to refuse", async () => {
  getToken.mockRejectedValue(new Error("session expired"));
  expect(passedOn(await visit("/api/skills", { cookie, "sec-fetch-site": "same-origin" }), "authorization")).toBeNull();
});
