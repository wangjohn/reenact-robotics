/** The browser's calls to the backend: where they go, and what the teacher is told when one fails. */
import { afterEach, expect, test, vi } from "vitest";
import { api } from "@/lib/api";

const fetchMock = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => void fetchMock.mockReset());

const reply = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(body instanceof ArrayBuffer ? new Response(body, { status }) : Response.json(body, { status }));

test.each([
  [{ detail: "This skill can't run on this scene: nothing in the scene can write. Teach it again to fix it." }, 422, "This skill can't run on this scene: nothing in the scene can write. Teach it again to fix it."],
  [{ detail: [{ msg: "Field required" }, "text is too short"] }, 422, "Field required; text is too short"],
  [{ detail: "Sign in to do this." }, 401, "Sign in to do this."],
  [{}, 404, "Request failed (404)"],
  [{}, 502, "The backend is not reachable. Is it running?"],
])("a failed call says why: %o (%i)", async (body, status, message) => {
  reply(body, status);
  await expect(api.skills()).rejects.toThrow(message);
});

test("a failure with no readable body still gives a message", async () => {
  fetchMock.mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 502 }));
  await expect(api.skill(1)).rejects.toThrow("The backend is not reachable. Is it running?");
});

test("calls go to the backend's routes with the right method and body", async () => {
  const calls: [string, () => Promise<unknown>, string, unknown?][] = [
    ["GET /api/scenes", () => api.scenes(), "GET"],
    ["POST /api/scenes/4/shuffle", () => api.shuffleScene(4), "POST"],
    ["POST /api/scenes/4/move", () => api.moveThing(4, "pen", [0.1, 0.5]), "POST", { thing: "pen", pos: [0.1, 0.5] }],
    ["GET /api/sessions", () => api.sessions(), "GET"],
    ["GET /api/skills/7", () => api.skill(7), "GET"],
    ["POST /api/skills/7/approve", () => api.approve(7), "POST"],
    ["POST /api/simulations", () => api.startSimulation({ skill_id: 7, scene_id: 4 }), "POST", { skill_id: 7, scene_id: 4 }],
    ["GET /api/simulations/9?after_event=12", () => api.simulation(9, 12), "GET"],
    ["GET /api/simulations?skill_id=7", () => api.simulations(7), "GET"],
    ["POST /api/simulations/9/stop", () => api.stop(9), "POST"],
    ["POST /api/simulations/9/rerun", () => api.rerun(9), "POST"],
    ["POST /api/stress", () => api.stress({ skill_id: 7, policy_noise: 1 }), "POST", { skill_id: 7, policy_noise: 1 }],
    ["GET /api/sessions/3?after=5", () => api.session(3, 5), "GET"],
    ["POST /api/sessions/3/answer", () => api.answer(3, "Red"), "POST", { text: "Red" }],
    ["POST /api/sessions/3/note", () => api.note(3, "Slower"), "POST", { text: "Slower" }],
    ["POST /api/sessions/3/stop", () => api.stopSession(3), "POST"],
    ["GET /api/spend", api.spend, "GET"],
    ["GET /api/examples", api.examples, "GET"],
  ];
  for (const [route, call, , body] of calls) {
    reply({ ok: true });
    expect(await call()).toEqual({ ok: true });
    const [path, init] = fetchMock.mock.lastCall!;
    expect(`${init?.method ?? "GET"} ${path}`).toBe(route);
    expect(init?.body).toBe(body === undefined ? undefined : JSON.stringify(body));
  }
  expect(api.sessionImage(3, "image-1.jpg")).toBe("/api/sessions/3/images/image-1.jpg");
  expect(api.sessionVideo(3)).toBe("/api/sessions/3/video");
  expect(api.exampleVideo("stack-blocks")).toBe("/api/examples/videos/stack-blocks");
});

test("a skill is fetched as a file in the format asked for", async () => {
  for (const [format, path] of [["folder", "/api/skills/7/download"], ["urscript", "/api/skills/7/urscript?scene_id=4"]] as const) {
    reply(new ArrayBuffer(24));
    expect((await api.skillFile(7, format, 4)).size).toBe(24);
    expect(fetchMock.mock.lastCall![0]).toBe(path);
  }
});

test("a new session is sent as a form, so the video goes with it", async () => {
  const form = new FormData();
  form.set("prompt", "Stack them.");
  reply({ id: 3 });
  await api.createSession(form);
  const [path, init] = fetchMock.mock.lastCall!;
  expect(path).toBe("/api/sessions");
  expect(init).toEqual({ method: "POST", body: form }); // no content-type: the browser adds the form's own
});

test("trying a skill again reopens it with why the last try did not pass", async () => {
  reply({ id: 4 });
  await api.retrySkill(23, "The last test run failed: the pencil does not write.");
  const body = fetchMock.mock.lastCall![1]!.body as FormData;
  expect([body.get("skill_id"), body.get("correction")]).toEqual(["23", "Try again from the video. The last test run failed: the pencil does not write."]);
});

test("poses and meshes arrive as raw numbers", async () => {
  reply(new Float32Array([0, 0.4, 0.02, 1, 0, 0, 0]).buffer);
  expect(Array.from(await api.frames(9, 30))).toEqual([0, 0.4, 0.02, 1, 0, 0, 0].map(Math.fround));
  expect(fetchMock.mock.lastCall![0]).toBe("/api/simulations/9/frames?start=30");
  reply(new Float32Array(14).buffer);
  expect(await api.scenePose(4)).toHaveLength(14);
  reply(new ArrayBuffer(24));
  expect((await api.meshFile("3fa9")).byteLength).toBe(24);
  expect(fetchMock.mock.lastCall![0]).toBe("/api/meshes/3fa9");
  reply(new ArrayBuffer(24));
  expect((await api.meshes(4)).byteLength).toBe(24);
  reply({ n_bodies: 2 });
  expect(await api.geometry(4)).toEqual({ n_bodies: 2 });
});
