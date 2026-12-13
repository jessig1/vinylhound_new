/**
 * Focus score used to choose among a short burst of frames of the same scene
 * (ADR-0034): variance of a 4-neighbour Laplacian over luminance. Higher is
 * sharper. Scores are only compared within one burst, so the amount of detail
 * in a particular cover's artwork does not matter.
 */
export function sharpness(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 3 ||
    height < 3 ||
    pixels.length !== width * height * 4
  ) {
    throw new Error("Invalid sharpness frame");
  }
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++)
    gray[i] =
      pixels[i * 4] * 0.299 +
      pixels[i * 4 + 1] * 0.587 +
      pixels[i * 4 + 2] * 0.114;
  let sum = 0,
    sumOfSquares = 0,
    count = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const laplacian =
        4 * gray[i] -
        gray[i - 1] -
        gray[i + 1] -
        gray[i - width] -
        gray[i + width];
      sum += laplacian;
      sumOfSquares += laplacian * laplacian;
      count++;
    }
  const mean = sum / count;
  return Math.max(0, sumOfSquares / count - mean * mean);
}
