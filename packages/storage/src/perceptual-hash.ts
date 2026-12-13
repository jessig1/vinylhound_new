import sharp from "sharp";

/**
 * 64-bit difference hash (dHash) of an image, as 16 lowercase hex digits
 * (ADR-0035). The image is reduced to a 9x8 grayscale grid and each bit
 * records whether a cell is brighter than its right-hand neighbour, so the
 * hash survives re-encoding, resizing, and small exposure changes. It
 * correlates captures without retaining pixels and cannot reconstruct the
 * image; it is not an identity or catalog signal.
 */
export async function differenceHash(bytes: Uint8Array): Promise<string> {
  const { data } = await sharp(bytes)
    .rotate()
    .grayscale()
    .resize(9, 8, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  let hash = 0n;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      hash = (hash << 1n) | (data[y * 9 + x] > data[y * 9 + x + 1] ? 1n : 0n);
  return hash.toString(16).padStart(16, "0");
}

/** Number of differing bits between two 16-hex-digit hashes (0–64). */
export function hashDistance(left: string, right: string): number {
  if (!/^[0-9a-f]{16}$/.test(left) || !/^[0-9a-f]{16}$/.test(right))
    throw new Error("Invalid perceptual hash");
  let difference = BigInt(`0x${left}`) ^ BigInt(`0x${right}`);
  let bits = 0;
  while (difference) {
    bits += Number(difference & 1n);
    difference >>= 1n;
  }
  return bits;
}
