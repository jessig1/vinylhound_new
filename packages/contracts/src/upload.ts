import { z } from "zod";

export const ACCEPTED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

export const MAX_IMAGES_PER_SCAN = 12;
export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;
export const SIGNED_UPLOAD_TTL_SECONDS = 5 * 60;
export const SIGNED_IMAGE_READ_TTL_SECONDS = 60;

export const ImageMimeTypeSchema = z.enum(ACCEPTED_IMAGE_MIME_TYPES);

export const IMAGE_VIEW_TYPES = [
  "front",
  "back",
  "spine",
  "label",
  "barcode",
  "runout",
  "other",
] as const;
export const ImageViewTypeSchema = z.enum(IMAGE_VIEW_TYPES);

export const IMAGE_SNIFF_BYTE_LENGTH = 16;

export type DetectedImageType =
  | { kind: "supported"; mimeType: ImageMimeType }
  | { kind: "heif_like" }
  | { kind: "unknown" };

const HEIF_LIKE_BRANDS = [
  "heic",
  "heix",
  "hevc",
  "heim",
  "heis",
  "hevm",
  "hevs",
  "mif1",
  "msf1",
  "avif",
  "avis",
] as const;

/**
 * Detects the actual image format from leading magic bytes. Browsers derive
 * `File.type` from the filename extension, so the declared upload MIME type
 * must come from content, or a misnamed file fails server-side validation
 * after a full upload.
 */
export function detectImageMimeType(bytes: Uint8Array): DetectedImageType {
  if (matchesBytes(bytes, 0, [0xff, 0xd8, 0xff])) {
    return { kind: "supported", mimeType: "image/jpeg" };
  }
  if (
    matchesBytes(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) {
    return { kind: "supported", mimeType: "image/png" };
  }
  if (matchesAscii(bytes, 0, "GIF87a") || matchesAscii(bytes, 0, "GIF89a")) {
    return { kind: "supported", mimeType: "image/gif" };
  }
  if (matchesAscii(bytes, 0, "RIFF") && matchesAscii(bytes, 8, "WEBP")) {
    return { kind: "supported", mimeType: "image/webp" };
  }
  if (matchesAscii(bytes, 4, "ftyp")) {
    const brand = asciiAt(bytes, 8, 4);
    if (HEIF_LIKE_BRANDS.some((known) => known === brand)) {
      return { kind: "heif_like" };
    }
  }
  return { kind: "unknown" };
}

function matchesBytes(
  bytes: Uint8Array,
  offset: number,
  expected: readonly number[],
): boolean {
  if (bytes.byteLength < offset + expected.length) {
    return false;
  }
  return expected.every((value, index) => bytes[offset + index] === value);
}

function matchesAscii(
  bytes: Uint8Array,
  offset: number,
  expected: string,
): boolean {
  return asciiAt(bytes, offset, expected.length) === expected;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.byteLength < offset + length) {
    return "";
  }
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}
export const Sha256Schema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, "Expected a lowercase hexadecimal SHA-256 digest.");
export const IdempotencyKeySchema = z.string().trim().min(1).max(255);

export const CropProvenanceSchema = z
  .object({
    mimeType: z.literal("image/jpeg"),
    sizeBytes: z.number().int().positive().max(MAX_IMAGE_SIZE_BYTES),
    checksumSha256: Sha256Schema,
    width: z.number().int().min(64).max(4096),
    height: z.number().int().min(64).max(4096),
    sourceWidth: z.number().int().positive().max(25000),
    sourceHeight: z.number().int().positive().max(25000),
    // Top-left, top-right, bottom-right, bottom-left in source image space.
    corners: z.tuple([
      z
        .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
        .strict(),
      z
        .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
        .strict(),
      z
        .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
        .strict(),
      z
        .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
        .strict(),
    ]),
    transformVersion: z.literal("perspective-nearest-v1"),
    capturedAt: z.string().datetime({ offset: true }),
  })
  .strict();

/**
 * How a scan image was captured (ADR-0035). Declared by the browser so
 * accuracy can be compared across capture paths; absent for legacy and
 * multi-view uploads, which report as unknown.
 */
export const CaptureMethodSchema = z.enum([
  "camera_shutter",
  "camera_auto",
  "file_upload",
]);

export const CreateImageUploadRequestSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    viewType: ImageViewTypeSchema.default("front"),
    mimeType: ImageMimeTypeSchema,
    sizeBytes: z.number().int().positive().max(MAX_IMAGE_SIZE_BYTES),
    checksumSha256: Sha256Schema,
    crop: CropProvenanceSchema.optional(),
    captureMethod: CaptureMethodSchema.optional(),
  })
  .strict();

export const SignedUploadSchema = z
  .object({
    imageId: z.string().uuid(),
    method: z.literal("PUT"),
    url: z.url(),
    expiresAt: z.string().datetime(),
    requiredHeaders: z.record(z.string(), z.string()),
    cropUpload: z
      .object({
        method: z.literal("PUT"),
        url: z.url(),
        expiresAt: z.string().datetime(),
        requiredHeaders: z.record(z.string(), z.string()),
      })
      .strict()
      .optional(),
  })
  .strict();

export const CompleteImageUploadResponseSchema = z
  .object({
    imageId: z.string().uuid(),
    status: z.literal("completed"),
    viewType: ImageViewTypeSchema,
    mimeType: ImageMimeTypeSchema,
    sizeBytes: z.number().int().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    analysisSource: z.enum(["source", "crop"]).optional(),
  })
  .strict();

export const SignedImageReadSchema = z
  .object({
    url: z.url(),
    expiresAt: z.string().datetime(),
    isFallback: z.boolean(),
  })
  .strict();

export const ApiErrorSchema = z
  .object({
    error: z
      .object({
        code: z.string().min(1),
        message: z.string().min(1),
        requestId: z.string().uuid(),
      })
      .strict(),
  })
  .strict();

export type ImageMimeType = z.infer<typeof ImageMimeTypeSchema>;
export type CropProvenance = z.infer<typeof CropProvenanceSchema>;
export type CaptureMethod = z.infer<typeof CaptureMethodSchema>;
export type ImageViewType = z.infer<typeof ImageViewTypeSchema>;
export type CreateImageUploadRequest = z.infer<
  typeof CreateImageUploadRequestSchema
>;
export type SignedUpload = z.infer<typeof SignedUploadSchema>;
export type CompleteImageUploadResponse = z.infer<
  typeof CompleteImageUploadResponseSchema
>;
export type SignedImageRead = z.infer<typeof SignedImageReadSchema>;
export type ApiError = z.infer<typeof ApiErrorSchema>;
