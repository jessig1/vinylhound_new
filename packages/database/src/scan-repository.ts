import { randomUUID } from "node:crypto";

import { and, asc, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";

import {
  ANALYZE_SCAN_JOB,
  ANALYZE_SCAN_JOB_CONTRACT,
  AnalyzeScanJobSchema,
  RETRYABLE_SCAN_STATUSES,
  MAX_SCANS_PER_BATCH,
  type ImageMimeType,
  type CaptureMethod,
  type CropProvenance,
  type ImageViewType,
  type IngestionSource,
  type QuotaHeadroomReason,
} from "@vinylhound/contracts";
import { estimateTokenUsageCostUsd } from "@vinylhound/domain";

import type { CoreDatabase, ScanDatabase } from "./database.ts";
import {
  accountDeletions,
  batches,
  imageAssets,
  libraryItems,
  outboxMessages,
  scanAttempts,
  scanConfirmations,
  scans,
} from "./schema.ts";

export type DatabaseCommandErrorCode =
  | "account_deleting"
  | "album_rating_limit"
  | "batch_scan_limit"
  | "conflict"
  | "invalid_cursor"
  | "invalid_state"
  | "library_copy_limit"
  | "not_found"
  | "playlist_entry_limit"
  | "playlist_limit"
  | "quota_exceeded"
  | "scan_image_limit";

export class DatabaseCommandError extends Error {
  constructor(
    readonly code: DatabaseCommandErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DatabaseCommandError";
  }
}

export type ImageObjectVariant = "original" | "crop" | "analysis" | "thumbnail";

export function deriveImageObjectKey(
  input: { userId: string; scanId: string; imageId: string },
  variant: ImageObjectVariant,
): string {
  return `${input.userId}/${input.scanId}/${input.imageId}/${variant}`;
}

export async function createOrGetScan(
  db: ScanDatabase,
  input: {
    userId: string;
    source: IngestionSource;
    idempotencyKey: string;
    batchId?: string;
    // Advisory only: an early, unlocked headroom check so a scan that has
    // no realistic chance of being admitted fails before the client spends
    // time uploading and normalizing an image, rather than only at submit.
    // The transactional check inside submitScan/retryScan remains the sole
    // authority; this can both false-pass and false-block under concurrency.
    quotaLimits?: ScanQuotaLimits;
  },
) {
  return db.transaction(async (transaction) => {
    // P4.2 Task 7 (ADR-0030): before the FK from scans.user_id into
    // core.users existed, dropping it (migration 022) also removed an
    // incidental protection -- a new scan row for a user mid-deletion used
    // to need a FOR KEY SHARE lock on that user's row to satisfy the FK,
    // which blocked behind deleteAccount's own FOR UPDATE lock and then
    // failed once the row was gone. That is gone now that user_id is a
    // plain attribute, so this checks the same scan-local tombstone
    // confirmScan already checks (confirmation-repository.ts), refusing a
    // brand new scan for an account whose deletion has been requested.
    const deletionFlag = await transaction.query.accountDeletions.findFirst({
      where: eq(accountDeletions.userId, input.userId),
    });
    if (deletionFlag) {
      throw new DatabaseCommandError(
        "account_deleting",
        "This account is being deleted and can no longer create scans.",
      );
    }

    if (input.batchId) {
      const [batch] = await transaction
        .select({ id: batches.id })
        .from(batches)
        .where(
          and(eq(batches.id, input.batchId), eq(batches.userId, input.userId)),
        )
        .for("update");
      if (!batch) {
        throw new DatabaseCommandError("not_found", "Batch not found.");
      }

      const existing = await transaction.query.scans.findFirst({
        where: and(
          eq(scans.userId, input.userId),
          eq(scans.idempotencyKey, input.idempotencyKey),
        ),
      });
      if (existing) {
        if (
          existing.source !== input.source ||
          existing.batchId !== input.batchId
        ) {
          throw new DatabaseCommandError(
            "conflict",
            "That idempotency key was already used with different scan data.",
          );
        }
        return { record: existing, created: false } as const;
      }

      const [{ value: batchScanCount }] = await transaction
        .select({ value: count() })
        .from(scans)
        .where(eq(scans.batchId, input.batchId));
      if (batchScanCount >= MAX_SCANS_PER_BATCH) {
        throw new DatabaseCommandError(
          "batch_scan_limit",
          `A batch cannot contain more than ${MAX_SCANS_PER_BATCH} scans.`,
        );
      }
    }

    if (input.quotaLimits) {
      const headroom = await computeQuotaHeadroom(transaction, {
        userId: input.userId,
        limits: input.quotaLimits,
        now: new Date(),
      });
      if (!headroom.admissible) {
        throw new DatabaseCommandError(
          "quota_exceeded",
          quotaHeadroomBlockedMessage(headroom.blockedBy),
        );
      }
    }

    const [created] = await transaction
      .insert(scans)
      .values({
        userId: input.userId,
        source: input.source,
        idempotencyKey: input.idempotencyKey,
        batchId: input.batchId ?? null,
      })
      .onConflictDoNothing({
        target: [scans.userId, scans.idempotencyKey],
      })
      .returning();

    if (created) {
      return { record: created, created: true } as const;
    }

    const existing = await transaction.query.scans.findFirst({
      where: and(
        eq(scans.userId, input.userId),
        eq(scans.idempotencyKey, input.idempotencyKey),
      ),
    });

    if (!existing) {
      throw new DatabaseCommandError(
        "conflict",
        "The scan idempotency key could not be resolved.",
      );
    }
    if (
      existing.source !== input.source ||
      existing.batchId !== (input.batchId ?? null)
    ) {
      throw new DatabaseCommandError(
        "conflict",
        "That idempotency key was already used with different scan data.",
      );
    }

    return { record: existing, created: false } as const;
  });
}

export interface CreateImageUploadInput {
  userId: string;
  scanId: string;
  idempotencyKey: string;
  filename: string;
  viewType?: ImageViewType;
  mimeType: ImageMimeType;
  sizeBytes: number;
  checksumSha256: string;
  crop?: CropProvenance;
  captureMethod?: CaptureMethod;
  maxImages: number;
}

export async function createOrGetImageUpload(
  db: ScanDatabase,
  input: CreateImageUploadInput,
) {
  return db.transaction(async (transaction) => {
    const viewType = input.viewType ?? "front";
    const [scan] = await transaction
      .select({ id: scans.id, status: scans.status })
      .from(scans)
      .where(and(eq(scans.id, input.scanId), eq(scans.userId, input.userId)))
      .for("update");

    if (!scan) {
      throw new DatabaseCommandError("not_found", "Scan not found.");
    }
    if (scan.status !== "awaiting_upload") {
      throw new DatabaseCommandError(
        "invalid_state",
        "Images can only be added while a scan is awaiting upload.",
      );
    }

    const existing = await transaction.query.imageAssets.findFirst({
      where: and(
        eq(imageAssets.scanId, input.scanId),
        eq(imageAssets.idempotencyKey, input.idempotencyKey),
      ),
    });

    if (existing) {
      if (
        existing.filename !== input.filename ||
        existing.viewType !== viewType ||
        existing.mimeType !== input.mimeType ||
        existing.sizeBytes !== input.sizeBytes ||
        existing.checksumSha256 !== input.checksumSha256 ||
        existing.captureMethod !== (input.captureMethod ?? null) ||
        !sameCropProvenance(existing.cropProvenance, input.crop ?? null)
      ) {
        throw new DatabaseCommandError(
          "conflict",
          "That idempotency key was already used with different image data.",
        );
      }
      return { record: existing, created: false } as const;
    }

    const [{ value: imageCount }] = await transaction
      .select({ value: count() })
      .from(imageAssets)
      .where(eq(imageAssets.scanId, input.scanId));

    if (imageCount >= input.maxImages) {
      throw new DatabaseCommandError(
        "scan_image_limit",
        `A scan cannot contain more than ${input.maxImages} images.`,
      );
    }

    const imageId = randomUUID();
    const [record] = await transaction
      .insert(imageAssets)
      .values({
        id: imageId,
        scanId: input.scanId,
        idempotencyKey: input.idempotencyKey,
        objectKey: deriveImageObjectKey(
          { userId: input.userId, scanId: input.scanId, imageId },
          "original",
        ),
        filename: input.filename,
        viewType,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        checksumSha256: input.checksumSha256,
        cropProvenance: input.crop ?? null,
        captureMethod: input.captureMethod ?? null,
      })
      .returning();

    return { record: record!, created: true } as const;
  });
}

function sameCropProvenance(
  left: CropProvenance | null,
  right: CropProvenance | null,
) {
  if (!left || !right) return left === right;
  return (
    left.mimeType === right.mimeType &&
    left.sizeBytes === right.sizeBytes &&
    left.checksumSha256 === right.checksumSha256 &&
    left.width === right.width &&
    left.height === right.height &&
    left.sourceWidth === right.sourceWidth &&
    left.sourceHeight === right.sourceHeight &&
    left.transformVersion === right.transformVersion &&
    left.capturedAt === right.capturedAt &&
    left.corners.every(
      (point, index) =>
        point.x === right.corners[index]!.x &&
        point.y === right.corners[index]!.y,
    )
  );
}

export async function getImageUploadForUser(
  db: ScanDatabase,
  input: { userId: string; scanId: string; imageId: string },
) {
  const [result] = await db
    .select({ image: imageAssets })
    .from(imageAssets)
    .innerJoin(scans, eq(scans.id, imageAssets.scanId))
    .where(
      and(
        eq(imageAssets.id, input.imageId),
        eq(imageAssets.scanId, input.scanId),
        eq(scans.userId, input.userId),
      ),
    );

  if (!result) {
    throw new DatabaseCommandError("not_found", "Image upload not found.");
  }
  return result.image;
}

export async function completeImageUpload(
  db: ScanDatabase,
  input: {
    userId: string;
    scanId: string;
    imageId: string;
    width: number;
    height: number;
    analysisSizeBytes: number;
    analysisWidth: number;
    analysisHeight: number;
    thumbnailSizeBytes: number;
    /** ADR-0035: dHash of the analysis image; null when it could not be computed. */
    perceptualHash?: string | null;
  },
) {
  const existing = await getImageUploadForUser(db, input);
  if (existing.completedAt) {
    return existing;
  }

  const [completed] = await db
    .update(imageAssets)
    .set({
      completedAt: new Date(),
      width: input.width,
      height: input.height,
      analysisSizeBytes: input.analysisSizeBytes,
      analysisWidth: input.analysisWidth,
      analysisHeight: input.analysisHeight,
      thumbnailSizeBytes: input.thumbnailSizeBytes,
      perceptualHash: input.perceptualHash ?? null,
    })
    .where(
      and(
        eq(imageAssets.id, input.imageId),
        eq(imageAssets.scanId, input.scanId),
      ),
    )
    .returning();

  return completed!;
}

const INITIAL_SCAN_ATTEMPT = 1;

/** This service's sole outbox aggregate type today (P4.2 Task 2). */
const SCAN_AGGREGATE_TYPE = "scan";

export interface ScanQuotaLimits {
  dailyAnalysisLimit: number;
  activeScanLimit: number;
  monthlySpendLimitUsd: number;
  scanCostReservationUsd: number;
}

const DEFAULT_SCAN_QUOTA_LIMITS: ScanQuotaLimits = {
  dailyAnalysisLimit: 100,
  activeScanLimit: 20,
  monthlySpendLimitUsd: 20,
  scanCostReservationUsd: 0.25,
};

export interface QuotaDimensionSnapshot {
  used: number;
  limit: number;
  remaining: number;
}

export interface QuotaHeadroomSnapshot {
  checkedAt: Date;
  limits: ScanQuotaLimits;
  dailyAnalysis: QuotaDimensionSnapshot;
  activeScans: QuotaDimensionSnapshot;
  monthlySpend: QuotaDimensionSnapshot & { reservedUsd: number };
  admissible: boolean;
  blockedBy: QuotaHeadroomReason | null;
}

type Queryable =
  ScanDatabase | Parameters<Parameters<ScanDatabase["transaction"]>[0]>[0];

/**
 * Reads the same three usage signals `enforceScanQuota` enforces, without
 * taking the per-user advisory lock. Used both by the polling headroom
 * endpoint and by `createOrGetScan`'s early admission check, where blocking
 * on a lock for a cheap, best-effort read would serialize unrelated tabs
 * for no correctness benefit — the authoritative check still happens once,
 * locked, at submit/retry.
 */
async function computeQuotaHeadroom(
  queryable: Queryable,
  input: { userId: string; limits: ScanQuotaLimits; now: Date },
): Promise<QuotaHeadroomSnapshot> {
  const dayStart = new Date(input.now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const monthStart = new Date(input.now);
  monthStart.setUTCDate(monthStart.getUTCDate() - 30);

  const [{ value: dailyAnalysisCount }] = await queryable
    .select({ value: count() })
    .from(outboxMessages)
    .innerJoin(scans, eq(scans.id, outboxMessages.aggregateId))
    .where(
      and(
        eq(outboxMessages.topic, ANALYZE_SCAN_JOB),
        eq(scans.userId, input.userId),
        gte(outboxMessages.createdAt, dayStart),
      ),
    );

  const [{ value: activeScanCount }] = await queryable
    .select({ value: count() })
    .from(scans)
    .where(
      and(
        eq(scans.userId, input.userId),
        inArray(scans.status, ["queued", "processing"]),
      ),
    );

  const attempts = await queryable
    .select({
      model: scanAttempts.model,
      inputTokens: scanAttempts.inputTokens,
      outputTokens: scanAttempts.outputTokens,
    })
    .from(scanAttempts)
    .innerJoin(scans, eq(scans.id, scanAttempts.scanId))
    .where(
      and(
        eq(scans.userId, input.userId),
        gte(scanAttempts.startedAt, monthStart),
      ),
    );
  const actualSpendUsd = attempts.reduce((total, attempt) => {
    return (
      total +
      (estimateTokenUsageCostUsd(attempt.model, {
        inputTokens: attempt.inputTokens ?? 0,
        outputTokens: attempt.outputTokens ?? 0,
      }) ?? 0)
    );
  }, 0);
  // Reserves for the scan a caller is about to admit, in addition to every
  // scan already active, so a burst of concurrent submissions cannot spend
  // past the monthly limit while real token usage is still unknown.
  const reservedSpendUsd =
    (activeScanCount + 1) * input.limits.scanCostReservationUsd;

  const dailyOk = dailyAnalysisCount < input.limits.dailyAnalysisLimit;
  const activeOk = activeScanCount < input.limits.activeScanLimit;
  const spendOk =
    actualSpendUsd + reservedSpendUsd <= input.limits.monthlySpendLimitUsd;
  const blockedBy: QuotaHeadroomReason | null = !dailyOk
    ? "daily_analysis_limit"
    : !activeOk
      ? "active_scan_limit"
      : !spendOk
        ? "monthly_spend_limit"
        : null;

  return {
    checkedAt: input.now,
    limits: input.limits,
    dailyAnalysis: {
      used: dailyAnalysisCount,
      limit: input.limits.dailyAnalysisLimit,
      remaining: Math.max(
        0,
        input.limits.dailyAnalysisLimit - dailyAnalysisCount,
      ),
    },
    activeScans: {
      used: activeScanCount,
      limit: input.limits.activeScanLimit,
      remaining: Math.max(0, input.limits.activeScanLimit - activeScanCount),
    },
    monthlySpend: {
      used: actualSpendUsd,
      limit: input.limits.monthlySpendLimitUsd,
      remaining: Math.max(
        0,
        input.limits.monthlySpendLimitUsd - actualSpendUsd,
      ),
      reservedUsd: reservedSpendUsd,
    },
    admissible: blockedBy === null,
    blockedBy,
  };
}

function quotaHeadroomBlockedMessage(reason: QuotaHeadroomReason | null) {
  switch (reason) {
    case "daily_analysis_limit":
      return "Your daily scan limit has been reached. Please try again tomorrow.";
    case "active_scan_limit":
      return "You already have the maximum number of scans in progress. Please wait for one to finish.";
    case "monthly_spend_limit":
      return "This scan would exceed your monthly analysis budget. Please try again after the budget period resets.";
    default:
      return "This scan cannot be admitted right now.";
  }
}

/**
 * Advisory headroom for the polling endpoint the client checks before
 * starting or resuming a capture session. Unlocked, so it can be stale
 * under concurrency; never treat `admissible: true` as a submit guarantee.
 */
export async function getScanQuotaHeadroomForUser(
  db: ScanDatabase,
  input: { userId: string; limits?: ScanQuotaLimits; now?: Date },
): Promise<QuotaHeadroomSnapshot> {
  return computeQuotaHeadroom(db, {
    userId: input.userId,
    limits: input.limits ?? DEFAULT_SCAN_QUOTA_LIMITS,
    now: input.now ?? new Date(),
  });
}

async function enforceScanQuota(
  transaction: Parameters<Parameters<ScanDatabase["transaction"]>[0]>[0],
  input: { userId: string; limits: ScanQuotaLimits; now: Date },
) {
  // Serializing quota checks per user makes concurrent browser tabs/batch
  // submissions see the same reservation balance before either can enqueue.
  // This is the sole authoritative enforcement point; every other quota
  // read in this module (createOrGetScan's early check, the headroom
  // polling endpoint) is deliberately unlocked and advisory.
  await transaction.execute(
    sql`select pg_advisory_xact_lock(hashtext(${input.userId}))`,
  );
  const headroom = await computeQuotaHeadroom(transaction, input);
  if (!headroom.admissible) {
    throw new DatabaseCommandError(
      "quota_exceeded",
      quotaHeadroomBlockedMessage(headroom.blockedBy),
    );
  }
}

function analyzeScanJobId(scanId: string, attemptNumber: number) {
  return `scan-${scanId}-attempt-${attemptNumber}`;
}

export async function submitScan(
  db: ScanDatabase,
  input: {
    userId: string;
    scanId: string;
    idempotencyKey: string;
    quotaLimits?: ScanQuotaLimits;
    correlationId?: string;
  },
) {
  return db.transaction(async (transaction) => {
    const [scan] = await transaction
      .select()
      .from(scans)
      .where(and(eq(scans.id, input.scanId), eq(scans.userId, input.userId)))
      .for("update");

    if (!scan) {
      throw new DatabaseCommandError("not_found", "Scan not found.");
    }

    if (scan.submitIdempotencyKey !== null) {
      if (scan.submitIdempotencyKey !== input.idempotencyKey) {
        throw new DatabaseCommandError(
          "conflict",
          "That scan was already submitted with a different idempotency key.",
        );
      }

      const existing = await transaction.query.outboxMessages.findFirst({
        where: and(
          eq(outboxMessages.aggregateId, scan.id),
          eq(outboxMessages.topic, ANALYZE_SCAN_JOB),
          eq(outboxMessages.attemptNumber, INITIAL_SCAN_ATTEMPT),
        ),
      });
      if (!existing) {
        throw new DatabaseCommandError(
          "invalid_state",
          "The submitted scan is missing its durable queue message.",
        );
      }

      return {
        record: scan,
        job: ANALYZE_SCAN_JOB_CONTRACT.consumerSchema.parse(existing.payload),
        jobId: existing.idempotencyKey,
        created: false,
      } as const;
    }

    if (scan.status !== "awaiting_upload") {
      throw new DatabaseCommandError(
        "invalid_state",
        "Only a scan awaiting upload can be submitted.",
      );
    }

    const images = await transaction
      .select({ id: imageAssets.id, completedAt: imageAssets.completedAt })
      .from(imageAssets)
      .where(eq(imageAssets.scanId, scan.id))
      .orderBy(asc(imageAssets.createdAt), asc(imageAssets.id));

    if (images.length === 0) {
      throw new DatabaseCommandError(
        "invalid_state",
        "Upload and complete at least one image before submitting the scan.",
      );
    }
    if (images.some((image) => image.completedAt === null)) {
      throw new DatabaseCommandError(
        "invalid_state",
        "All registered images must finish uploading before submission.",
      );
    }

    await enforceScanQuota(transaction, {
      userId: input.userId,
      limits: input.quotaLimits ?? DEFAULT_SCAN_QUOTA_LIMITS,
      now: new Date(),
    });

    const submittedAt = new Date();
    const job = AnalyzeScanJobSchema.parse({
      jobVersion: 1,
      scanId: scan.id,
      userId: scan.userId,
      attemptNumber: INITIAL_SCAN_ATTEMPT,
      imageIds: images.map((image) => image.id),
      requestedAt: submittedAt.toISOString(),
      correlationId: input.correlationId,
    });
    const jobId = analyzeScanJobId(scan.id, INITIAL_SCAN_ATTEMPT);

    await transaction.insert(outboxMessages).values({
      topic: ANALYZE_SCAN_JOB,
      aggregateType: SCAN_AGGREGATE_TYPE,
      aggregateId: scan.id,
      attemptNumber: INITIAL_SCAN_ATTEMPT,
      idempotencyKey: jobId,
      payload: job,
      correlationId: job.correlationId ?? null,
    });

    const [updated] = await transaction
      .update(scans)
      .set({
        status: "queued",
        submitIdempotencyKey: input.idempotencyKey,
        submittedAt,
        updatedAt: submittedAt,
      })
      .where(eq(scans.id, scan.id))
      .returning();

    return { record: updated!, job, jobId, created: true } as const;
  });
}

export async function retryScan(
  db: ScanDatabase,
  input: {
    userId: string;
    scanId: string;
    quotaLimits?: ScanQuotaLimits;
    correlationId?: string;
  },
) {
  return db.transaction(async (transaction) => {
    const [scan] = await transaction
      .select()
      .from(scans)
      .where(and(eq(scans.id, input.scanId), eq(scans.userId, input.userId)))
      .for("update");

    if (!scan) {
      throw new DatabaseCommandError("not_found", "Scan not found.");
    }

    const retryableStatuses: readonly string[] = RETRYABLE_SCAN_STATUSES;
    if (!retryableStatuses.includes(scan.status)) {
      if (scan.status === "queued" || scan.status === "processing") {
        const [latestOutboxMessage] = await transaction
          .select()
          .from(outboxMessages)
          .where(
            and(
              eq(outboxMessages.aggregateId, scan.id),
              eq(outboxMessages.topic, ANALYZE_SCAN_JOB),
            ),
          )
          .orderBy(desc(outboxMessages.attemptNumber))
          .limit(1);
        if (latestOutboxMessage) {
          return {
            record: scan,
            job: ANALYZE_SCAN_JOB_CONTRACT.consumerSchema.parse(
              latestOutboxMessage.payload,
            ),
            jobId: latestOutboxMessage.idempotencyKey,
            created: false,
          } as const;
        }
      }
      throw new DatabaseCommandError(
        "invalid_state",
        `A scan in ${scan.status} state cannot be retried.`,
      );
    }

    const [latestAttempt] = await transaction
      .select({ attemptNumber: scanAttempts.attemptNumber })
      .from(scanAttempts)
      .where(eq(scanAttempts.scanId, scan.id))
      .orderBy(desc(scanAttempts.attemptNumber))
      .limit(1);
    const nextAttemptNumber = (latestAttempt?.attemptNumber ?? 0) + 1;

    const images = await transaction
      .select({ id: imageAssets.id, completedAt: imageAssets.completedAt })
      .from(imageAssets)
      .where(eq(imageAssets.scanId, scan.id))
      .orderBy(asc(imageAssets.createdAt), asc(imageAssets.id));
    if (images.length === 0 || images.some((image) => !image.completedAt)) {
      throw new DatabaseCommandError(
        "invalid_state",
        "The scan is missing completed images to retry.",
      );
    }

    await enforceScanQuota(transaction, {
      userId: input.userId,
      limits: input.quotaLimits ?? DEFAULT_SCAN_QUOTA_LIMITS,
      now: new Date(),
    });

    const requestedAt = new Date();
    const job = AnalyzeScanJobSchema.parse({
      jobVersion: 1,
      scanId: scan.id,
      userId: scan.userId,
      attemptNumber: nextAttemptNumber,
      imageIds: images.map((image) => image.id),
      requestedAt: requestedAt.toISOString(),
      correlationId: input.correlationId,
    });
    const jobId = analyzeScanJobId(scan.id, nextAttemptNumber);

    await transaction.insert(outboxMessages).values({
      topic: ANALYZE_SCAN_JOB,
      aggregateType: SCAN_AGGREGATE_TYPE,
      aggregateId: scan.id,
      attemptNumber: nextAttemptNumber,
      idempotencyKey: jobId,
      payload: job,
      correlationId: job.correlationId ?? null,
    });

    const [updated] = await transaction
      .update(scans)
      .set({
        status: "queued",
        updatedAt: requestedAt,
        completedAt: null,
      })
      .where(eq(scans.id, scan.id))
      .returning();

    return { record: updated!, job, jobId, created: true } as const;
  });
}

const DISMISSIBLE_RESULT_STATUSES = new Set([
  "identified",
  "needs_review",
  "unresolved",
  "failed",
]);

export async function cancelScan(
  db: ScanDatabase,
  coreDb: CoreDatabase,
  input: { userId: string; scanId: string },
) {
  return db.transaction(async (transaction) => {
    const [scan] = await transaction
      .select()
      .from(scans)
      .where(and(eq(scans.id, input.scanId), eq(scans.userId, input.userId)))
      .for("update");

    if (!scan) {
      throw new DatabaseCommandError("not_found", "Scan not found.");
    }
    if (scan.status === "canceled") {
      return { record: scan, created: false } as const;
    }
    const isActive =
      scan.status === "awaiting_upload" ||
      scan.status === "queued" ||
      scan.status === "processing";
    const isDismissibleResult = DISMISSIBLE_RESULT_STATUSES.has(scan.status);
    if (!isActive && !isDismissibleResult) {
      throw new DatabaseCommandError(
        "invalid_state",
        `A scan in ${scan.status} state cannot be canceled.`,
      );
    }
    if (isDismissibleResult) {
      const confirmation = await transaction.query.scanConfirmations.findFirst({
        where: eq(scanConfirmations.scanId, scan.id),
      });
      // ADR-0018: a confirmation whose library item was since deleted reads
      // as unconfirmed, same as `listScanSummariesForUser`/
      // `getScanConfirmationForUser` -- only a still-pending confirmation (it
      // may yet write a library item) or one still backed by a live item
      // blocks dismissal.
      const blocksDismissal =
        confirmation &&
        (confirmation.status === "pending" ||
          (confirmation.libraryItemId !== null &&
            (await coreDb.query.libraryItems.findFirst({
              where: eq(libraryItems.id, confirmation.libraryItemId),
            })) !== undefined));
      if (blocksDismissal) {
        throw new DatabaseCommandError(
          "invalid_state",
          "A confirmed scan cannot be dismissed.",
        );
      }
    }

    const canceledAt = new Date();
    const [updated] = await transaction
      .update(scans)
      .set({
        status: "canceled",
        updatedAt: canceledAt,
        completedAt: canceledAt,
      })
      .where(eq(scans.id, scan.id))
      .returning();

    return { record: updated!, created: true } as const;
  });
}

/**
 * Sets or clears the user's "Wrong album" mark (ADR-0035). Naturally
 * idempotent: repeating a value keeps the original mark time. Only a scan that
 * reached a result has a suggestion to disagree with.
 */
export async function setScanSuggestionWrong(
  db: ScanDatabase,
  input: { userId: string; scanId: string; suggestionWrong: boolean },
) {
  return db.transaction(async (transaction) => {
    const [scan] = await transaction
      .select()
      .from(scans)
      .where(and(eq(scans.id, input.scanId), eq(scans.userId, input.userId)))
      .for("update");
    if (!scan) {
      throw new DatabaseCommandError("not_found", "Scan not found.");
    }
    if (!["identified", "needs_review", "unresolved"].includes(scan.status)) {
      throw new DatabaseCommandError(
        "invalid_state",
        `A scan in ${scan.status} state has no suggestion to mark.`,
      );
    }
    const markedWrongAt = input.suggestionWrong
      ? (scan.markedWrongAt ?? new Date())
      : null;
    await transaction
      .update(scans)
      .set({ markedWrongAt, updatedAt: new Date() })
      .where(eq(scans.id, scan.id));
    return { scanId: scan.id, suggestionWrong: markedWrongAt !== null };
  });
}

export interface AbandonedScanCleanupResult {
  scanId: string;
  userId: string;
  imageObjectKeys: string[];
}

/**
 * A scan left `awaiting_upload` (no submit, ever) does not count against
 * daily/active/spend quota, but it does hold a batch's `MAX_SCANS_PER_BATCH`
 * slot and can leave uploaded-but-never-completed image objects in storage
 * indefinitely. "Abandoned" means no activity — neither the scan itself nor
 * any of its images was created after `olderThan` — while still
 * `awaiting_upload`; a scan a user is still actively adding photos to is
 * left alone even if it was originally created long ago. Cancellation
 * mirrors `cancelScan`; callers are expected to best-effort delete the
 * returned object keys from storage afterward (the three normalized
 * variants per image, mirroring `deleteAccount`'s cleanup).
 */
export async function cleanupAbandonedScans(
  db: ScanDatabase,
  input: { olderThan: Date; limit: number },
): Promise<AbandonedScanCleanupResult[]> {
  const candidates = await db
    .select({ scanId: scans.id })
    .from(scans)
    .leftJoin(imageAssets, eq(imageAssets.scanId, scans.id))
    .where(eq(scans.status, "awaiting_upload"))
    .groupBy(scans.id)
    .having(
      sql`greatest(${scans.createdAt}, coalesce(max(${imageAssets.createdAt}), ${scans.createdAt})) < ${input.olderThan}`,
    )
    .orderBy(asc(scans.createdAt))
    .limit(input.limit);

  if (candidates.length === 0) {
    return [];
  }
  const candidateIds = candidates.map((candidate) => candidate.scanId);

  return db.transaction(async (transaction) => {
    // A plain "FOR UPDATE" lock can't be combined with the aggregate query
    // above, so lock the candidate rows by ID here and re-verify status
    // under the lock before canceling, in case one was submitted or
    // canceled between the two queries.
    const locked = await transaction
      .select({ id: scans.id, userId: scans.userId, status: scans.status })
      .from(scans)
      .where(inArray(scans.id, candidateIds))
      .for("update", { skipLocked: true });

    const canceledAt = new Date();
    const results: AbandonedScanCleanupResult[] = [];
    for (const scan of locked) {
      if (scan.status !== "awaiting_upload") continue;

      const images = await transaction
        .select({
          id: imageAssets.id,
          cropProvenance: imageAssets.cropProvenance,
        })
        .from(imageAssets)
        .where(eq(imageAssets.scanId, scan.id));

      await transaction
        .update(scans)
        .set({
          status: "canceled",
          updatedAt: canceledAt,
          completedAt: canceledAt,
        })
        .where(eq(scans.id, scan.id));

      results.push({
        scanId: scan.id,
        userId: scan.userId,
        imageObjectKeys: images.flatMap((image) => {
          const lookup = {
            userId: scan.userId,
            scanId: scan.id,
            imageId: image.id,
          };
          const variants: ImageObjectVariant[] = [
            "original",
            "analysis",
            "thumbnail",
          ];
          if (image.cropProvenance) variants.push("crop");
          return variants.map((variant) =>
            deriveImageObjectKey(lookup, variant),
          );
        }),
      });
    }
    return results;
  });
}

export interface StaleActiveScanReapResult {
  scanId: string;
  userId: string;
}

/**
 * A scan that reached `queued`/`processing` holds an active-scan quota slot
 * (`computeQuotaHeadroom`) until it reaches a terminal status, but nothing
 * else guarantees that happens: the outbox message can go undispatched, the
 * queue job can never be delivered, or the worker can die mid-handler
 * without throwing (no retry, no `failScanAnalysis`). Unlike
 * `cleanupAbandonedScans` (which only ever sees `awaiting_upload` rows),
 * these scans already have a job in flight somewhere, so there is no safe
 * "nothing happened yet" signal to check -- staleness here is purely
 * `updatedAt` age. Marking a reaped scan `failed` (not `canceled`) matters:
 * `failed` is in `RETRYABLE_SCAN_STATUSES`, so the user can retry it from
 * the batch view instead of it looking like something they chose to cancel.
 */
export async function reapStaleActiveScans(
  db: ScanDatabase,
  input: { olderThan: Date; limit: number },
): Promise<StaleActiveScanReapResult[]> {
  const candidates = await db
    .select({ scanId: scans.id })
    .from(scans)
    .where(
      and(
        inArray(scans.status, ["queued", "processing"]),
        lt(scans.updatedAt, input.olderThan),
      ),
    )
    .orderBy(asc(scans.updatedAt))
    .limit(input.limit);

  if (candidates.length === 0) {
    return [];
  }
  const candidateIds = candidates.map((candidate) => candidate.scanId);

  return db.transaction(async (transaction) => {
    const locked = await transaction
      .select({ id: scans.id, userId: scans.userId, status: scans.status })
      .from(scans)
      .where(inArray(scans.id, candidateIds))
      .for("update", { skipLocked: true });

    const completedAt = new Date();
    const results: StaleActiveScanReapResult[] = [];
    for (const scan of locked) {
      if (scan.status !== "queued" && scan.status !== "processing") continue;

      await transaction
        .update(scans)
        .set({ status: "failed", updatedAt: completedAt, completedAt })
        .where(eq(scans.id, scan.id));

      // Best-effort: close out any attempt row still `processing` so cost
      // accounting and the batch view's attempt history don't show an
      // attempt running forever after its scan already reached `failed`.
      await transaction
        .update(scanAttempts)
        .set({
          status: "failed",
          errorCategory: "timeout",
          errorMessage: "The scan stopped making progress and timed out.",
          completedAt,
        })
        .where(
          and(
            eq(scanAttempts.scanId, scan.id),
            eq(scanAttempts.status, "processing"),
          ),
        );

      results.push({ scanId: scan.id, userId: scan.userId });
    }
    return results;
  });
}

export async function createOrGetBatch(
  db: ScanDatabase,
  input: { userId: string; idempotencyKey: string },
) {
  const [created] = await db
    .insert(batches)
    .values(input)
    .onConflictDoNothing({
      target: [batches.userId, batches.idempotencyKey],
    })
    .returning();

  if (created) {
    return { record: created, created: true } as const;
  }

  const existing = await db.query.batches.findFirst({
    where: and(
      eq(batches.userId, input.userId),
      eq(batches.idempotencyKey, input.idempotencyKey),
    ),
  });
  if (!existing) {
    throw new DatabaseCommandError(
      "conflict",
      "The batch idempotency key could not be resolved.",
    );
  }

  return { record: existing, created: false } as const;
}

export async function getBatchForUser(
  db: ScanDatabase,
  input: { userId: string; batchId: string },
) {
  const batch = await db.query.batches.findFirst({
    where: and(eq(batches.id, input.batchId), eq(batches.userId, input.userId)),
  });
  if (!batch) {
    throw new DatabaseCommandError("not_found", "Batch not found.");
  }

  const batchScans = await db
    .select({ id: scans.id })
    .from(scans)
    .where(eq(scans.batchId, batch.id))
    .orderBy(asc(scans.createdAt), asc(scans.id));

  return { batch, scanIds: batchScans.map((scan) => scan.id) };
}
