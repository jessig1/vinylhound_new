import { describe, expect, it } from "vitest";

import { sharpness } from "./frame-sharpness";

function frame(
  width: number,
  height: number,
  value: (x: number, y: number) => number,
) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = value(x, y);
      pixels[i + 3] = 255;
    }
  return pixels;
}

const checker = (x: number, y: number) =>
  (Math.floor(x / 6) + Math.floor(y / 6)) % 2 ? 220 : 30;

function boxBlur(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  horizontalOnly = false,
) {
  const lum = (x: number, y: number) =>
    pixels[
      (Math.min(height - 1, Math.max(0, y)) * width +
        Math.min(width - 1, Math.max(0, x))) *
        4
    ];
  return frame(width, height, (x, y) => {
    let total = 0,
      count = 0;
    for (
      let dy = horizontalOnly ? 0 : -radius;
      dy <= (horizontalOnly ? 0 : radius);
      dy++
    )
      for (let dx = -radius; dx <= radius; dx++) {
        total += lum(x + dx, y + dy);
        count++;
      }
    return total / count;
  });
}

describe("burst frame sharpness", () => {
  it("ranks a focused frame above defocused and motion-blurred copies", () => {
    const sharp = frame(96, 72, checker);
    const defocused = boxBlur(sharp, 96, 72, 2);
    const shaken = boxBlur(sharp, 96, 72, 3, true);
    expect(sharpness(sharp, 96, 72)).toBeGreaterThan(
      sharpness(defocused, 96, 72),
    );
    expect(sharpness(sharp, 96, 72)).toBeGreaterThan(sharpness(shaken, 96, 72));
  });

  it("scores a uniform frame as zero and ignores a constant brightness shift", () => {
    expect(
      sharpness(
        frame(10, 10, () => 128),
        10,
        10,
      ),
    ).toBe(0);
    const base = sharpness(frame(40, 40, checker), 40, 40);
    const brighter = sharpness(
      frame(40, 40, (x, y) => checker(x, y) + 20),
      40,
      40,
    );
    expect(Math.abs(brighter - base) / base).toBeLessThan(1e-6);
  });

  it("rejects malformed frames before allocating buffers", () => {
    expect(() => sharpness(new Uint8ClampedArray(16), 2, 2)).toThrow(
      "Invalid sharpness frame",
    );
    expect(() => sharpness(new Uint8ClampedArray(40), 3, 3)).toThrow(
      "Invalid sharpness frame",
    );
  });
});
