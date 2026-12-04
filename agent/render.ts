/** A top-down picture of the bench, for Claude to compare with the video's last frame. */
import { RACK_IDS, SLOT_PITCH, type Scene } from "@/sim/scene";

const SIZE = { width: 720, height: 420 };
const COLOURS = { input_rack: "#52525B", keep_rack: "#0E7C5A", discard_rack: "#FF7A1A" } as const;

export function renderTopDown(scene: Scene): string {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE.width;
  canvas.height = SIZE.height;
  const ctx = canvas.getContext("2d")!;
  const px = (x: number) => SIZE.width / 2 + x * 560;
  const pz = (z: number) => SIZE.height / 2 + z * 560;

  ctx.fillStyle = "#F4F6F3";
  ctx.fillRect(0, 0, SIZE.width, SIZE.height);
  ctx.font = "13px sans-serif";

  for (const id of RACK_IDS) {
    const rack = scene.state.racks[id];
    const w = rack.slots * SLOT_PITCH * 560 + 12;
    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = COLOURS[id];
    ctx.lineWidth = 2;
    ctx.fillRect(px(rack.position.x) - w / 2, pz(rack.position.z) - 18, w, 36);
    ctx.strokeRect(px(rack.position.x) - w / 2, pz(rack.position.z) - 18, w, 36);
    ctx.fillStyle = "#111113";
    ctx.fillText(id.replace("_", " "), px(rack.position.x) - w / 2, pz(rack.position.z) - 24);
  }

  const reader = scene.state.reader.position;
  ctx.fillStyle = "#2B6CB0";
  ctx.fillRect(px(reader.x) - 34, pz(reader.z) - 34, 68, 68);
  ctx.fillStyle = "#111113";
  ctx.fillText("reader", px(reader.x) - 34, pz(reader.z) - 40);

  for (const tube of scene.state.tubes) {
    const p = scene.tubePosition(tube);
    ctx.beginPath();
    ctx.arc(px(p.x), pz(p.z), 9, 0, Math.PI * 2);
    ctx.fillStyle = tube.location.at === "reader" && tube.location.state === "tilted" ? "#B91C1C" : "#111113";
    ctx.fill();
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}
