import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { differenceHash, hashDistance } from "./perceptual-hash.ts";

async function cover(
  width: number,
  height: number,
  pattern: (x: number, y: number) => number,
) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const value = pattern(x / width, y / height);
      pixels.set([value, (value * 0.6) | 0, 255 - value], (y * width + x) * 3);
    }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

const sunburst = (u: number, v: number) =>
  Math.round(127 + 120 * Math.sin(10 * Math.atan2(v - 0.5, u - 0.5)));
const stripes = (u: number, v: number) =>
  Math.round(127 + 120 * Math.sin(18 * (u + v * 0.3)));

describe("perceptual image hash", () => {
  it("is stable across re-encoding and resizing of the same image", async () => {
    const original = await cover(512, 512, sunburst);
    const smaller = await sharp(original)
      .resize(200, 200)
      .jpeg({ quality: 60 })
      .toBuffer();
    const [a, b] = await Promise.all([
      differenceHash(original),
      differenceHash(smaller),
    ]);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(hashDistance(a, b)).toBeLessThanOrEqual(6);
  });

  it("separates different artwork", async () => {
    const [a, b] = await Promise.all([
      cover(512, 512, sunburst).then(differenceHash),
      cover(512, 512, stripes).then(differenceHash),
    ]);
    expect(hashDistance(a, b)).toBeGreaterThan(16);
  });

  it("counts differing bits and rejects malformed hashes", () => {
    expect(hashDistance("0000000000000000", "000000000000000f")).toBe(4);
    expect(hashDistance("ffffffffffffffff", "0000000000000000")).toBe(64);
    expect(() => hashDistance("xyz", "0000000000000000")).toThrow(
      "Invalid perceptual hash",
    );
  });
});
