import { z } from "zod";

import {
  ScanCandidateResultSchema,
  ScanStatusSchema,
  UsageCostSummarySchema,
} from "./scan.ts";

export const MAX_SCANS_PER_BATCH = 20;

export const CreateBatchRequestSchema = z.object({}).strict();

export const CreateBatchResponseSchema = z
  .object({
    batchId: z.string().uuid(),
    createdAt: z.string().datetime(),
  })
  .strict();

export const BatchScanSummarySchema = z
  .object({
    scanId: z.string().uuid(),
    status: ScanStatusSchema,
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    thumbnailImageId: z.string().uuid().nullable(),
    topCandidate: ScanCandidateResultSchema.nullable(),
    // ADR-0035: lets the batch page distinguish a suggestion from a saved
    // record, and a record the user marked wrong.
    confirmedList: z.enum(["collection", "wishlist"]).nullable().optional(),
    suggestionWrong: z.boolean().optional(),
  })
  .strict();

export const GetBatchResponseSchema = z
  .object({
    batchId: z.string().uuid(),
    createdAt: z.string().datetime(),
    scans: z.array(BatchScanSummarySchema).max(MAX_SCANS_PER_BATCH),
    cost: UsageCostSummarySchema,
  })
  .strict();

export type CreateBatchRequest = z.infer<typeof CreateBatchRequestSchema>;
export type CreateBatchResponse = z.infer<typeof CreateBatchResponseSchema>;
export type BatchScanSummary = z.infer<typeof BatchScanSummarySchema>;
export type GetBatchResponse = z.infer<typeof GetBatchResponseSchema>;
