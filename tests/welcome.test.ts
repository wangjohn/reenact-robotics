import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import sketch from "../app/welcome/sketch.json";

// The homepage's stand-in (app/welcome/page.tsx) puts each still where the live view draws the same thing.
// That only works while the stills and app/welcome/sketch.json come from the same bake (backend/scripts/bake_welcome_still.py).
const size = (file: string) => {
  const webp = readFileSync(`public/welcome/${file}`);
  const chunk = webp.toString("ascii", 12, 16); // a lossy picture keeps its size in VP8, a lossless one in VP8L
  if (chunk === "VP8 ") return [webp.readUInt16LE(26) & 0x3fff, webp.readUInt16LE(28) & 0x3fff];
  if (chunk === "VP8L") {
    const bits = webp.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
  }
  return [webp.readUIntLE(24, 3) + 1, webp.readUIntLE(27, 3) + 1]; // VP8X
};

test.each([
  ["wide", sketch.wide, "still-wide.webp"],
  ["tall", sketch.tall, "still-tall.webp"],
])("the %s still, its sketch and its place agree", (name, baked, file) => {
  const [fw, fh] = baked.frame;
  const [x, y, w, h] = baked.box;
  expect(name === "wide" ? fw > fh : fw <= fh).toBe(true); // taken on a screen of the orientation that shows it
  expect(x >= 0 && y >= 0 && x + w <= fw && y + h <= fh).toBe(true);
  const [pw, ph] = size(file);
  expect(Math.abs(pw / ph - w / h)).toBeLessThan(0.01); // the still is the sketch's box
  expect(baked.paths.length).toBeGreaterThan(20);
});
