import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  ne,
} from "drizzle-orm";

import type {
  AlbumIdentification,
  AnalyzeScanJob,
  GetScanResponse,
  ImageMimeType,
  LibraryList,
  ProviderErrorCategory,
  ReviewOutcomeReason,
  ScanImageSummary,
} from "@vinylhound/contracts";
import { estimateTokenUsageCostUsd } from "@vinylhound/domain";

import type { CoreDatabase, ScanDatabase } from "./database.ts";
import { getScanConfirmationForUser } from "./confirmation-repository.ts";
import {
  DatabaseCommandError,
  deriveImageObjectKey,
} from "./scan-repository.ts";
import {
  imageAssets,
  libraryItems,
  releases,
  scanAttempts,
  scanCandidates,
  scanConfirmations,
  scans,
} from "./schema.ts";

export interface PrepareScanAnalysisInput {
  job: AnalyzeScanJob;
  deliveryAttempt: number;
  model: string;
  promptVersion: string;
}

export type PrepareScanAnalysisResult =
  | { status: "already_succeeded" }
  | { status: "canceled" }
  | {
      status: "ready";
      attemptId: string;
      images: Array<{
        id: string;
        objectKey: string;
        viewType:
          "front" | "back" | "spine" | "label" | "barcode" | "runout" | "other";
        mimeType: ImageMimeType;
        sizeBytes: number;
      }>;
    };

export async function prepareScanAnalysis(
  db: ScanDatabase,
  input: PrepareScanAnalysisInput,
): Promise<PrepareScanAnalysisResult> {
  return db.transaction(async (transaction) => {
    const [scan] = await transaction
      .select()
      .from(scans)
      .where(
        and(eq(scans.id, input.job.scanId), eq(scans.userId, input.job.userId)),
      )
      .for("update");

    if (!scan) {
      throw new DatabaseCommandError("not_found", "Scan not found.");
    }

    const succeeded = await transaction.query.scanAttempts.findFirst({
      where: and(
        eq(scanAttempts.scanId, scan.id),
        eq(scanAttempts.attemptNumber, input.job.attemptNumber),
        eq(scanAttempts.status, "succeeded"),
      ),
    });
    if (succeeded) {
      return { status: "already_succeeded" };
    }

    if (scan.status === "canceled") {
      return { status: "canceled" };
    }

    if (scan.status !== "queued" && scan.status !== "processing") {
      throw new DatabaseCommandError(
        "invalid_state",
        `A scan in ${scan.status} state cannot start analysis.`,
      );
    }

    const storedImages = await transaction
      .select({
        id: imageAssets.id,
        objectKey: imageAssets.objectKey,
        viewType: imageAssets.viewType,
        mimeType: imageAssets.mimeType,
        sizeBytes: imageAssets.sizeBytes,
        analysisSizeBytes: imageAssets.analysisSizeBytes,
        completedAt: imageAssets.completedAt,
      })
      .from(imageAssets)
      .where(eq(imageAssets.scanId, scan.id));
    const imagesById = new Map(storedImages.map((image) => [image.id, image]));
    const requestedImages = input.job.imageIds.map((imageId) =>
      imagesById.get(imageId),
    );

    if (
      storedImages.length !== input.job.imageIds.length ||
      storedImages.some((image) => !input.job.imageIds.includes(image.id)) ||
      requestedImages.some(
        (image) => image === undefined || image.completedAt === null,
      )
    ) {
      throw new DatabaseCommandError(
        "invalid_state",
        "The queued image set no longer matches the completed scan images.",
      );
    }

    const existing = await transaction.query.scanAttempts.findFirst({
      where: and(
        eq(scanAttempts.scanId, scan.id),
        eq(scanAttempts.attemptNumber, input.job.attemptNumber),
        eq(scanAttempts.deliveryAttempt, input.deliveryAttempt),
      ),
    });
    const startedAt = new Date();
    let attemptId: string;

    if (existing) {
      if (existing.status === "succeeded") {
        return { status: "already_succeeded" };
      }
      attemptId = existing.id;
      await transaction
        .update(scanAttempts)
        .set({
          status: "processing",
          correlationId: input.job.correlationId ?? null,
          model: input.model,
          promptVersion: input.promptVersion,
          providerResponseId: null,
          inputTokens: null,
          outputTokens: null,
          totalTokens: null,
          durationMs: null,
          errorCategory: null,
          errorMessage: null,
          observations: [],
          needsReviewReasons: [],
          outcomeReason: null,
          startedAt,
          completedAt: null,
        })
        .where(eq(scanAttempts.id, existing.id));
    } else {
      const [created] = await transaction
        .insert(scanAttempts)
        .values({
          scanId: scan.id,
          attemptNumber: input.job.attemptNumber,
          deliveryAttempt: input.deliveryAttempt,
          status: "processing",
          correlationId: input.job.correlationId ?? null,
          model: input.model,
          promptVersion: input.promptVersion,
          startedAt,
        })
        .returning({ id: scanAttempts.id });
      attemptId = created!.id;
    }

    await transaction
      .update(scans)
      .set({ status: "processing", updatedAt: startedAt, completedAt: null })
      .where(eq(scans.id, scan.id));

    return {
      status: "ready",
      attemptId,
      images: requestedImages.map((image) => ({
        id: image!.id,
        objectKey:
          image!.analysisSizeBytes === null
            ? image!.objectKey
            : deriveImageObjectKey(
                { userId: scan.userId, scanId: scan.id, imageId: image!.id },
                "analysis",
              ),
        viewType: image!.viewType,
        mimeType:
          image!.analysisSizeBytes === null ? image!.mimeType : "image/jpeg",
        sizeBytes: image!.analysisSizeBytes ?? image!.sizeBytes,
      })),
    };
  });
}

export interface CompleteScanAnalysisInput {
  scanId: string;
  attemptId: string;
  identification: AlbumIdentification;
  outcome: {
    status: "identified" | "needs_review" | "unresolved";
    reason: ReviewOutcomeReason;
  };
  metadata: {
    model: string;
    promptVersion: string;
    providerResponseId: string;
    usage: {
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    } | null;
  };
  durationMs: number;
}

export async function completeScanAnalysis(
  db: ScanDatabase,
  input: CompleteScanAnalysisInput,
) {
  return db.transaction(async (transaction) => {
    const [attempt] = await transaction
      .select()
      .from(scanAttempts)
      .where(
        and(
          eq(scanAttempts.id, input.attemptId),
          eq(scanAttempts.scanId, input.scanId),
        ),
      )
      .for("update");
    if (!attempt) {
      throw new DatabaseCommandError("not_found", "Scan attempt not found.");
    }
    if (attempt.status === "succeeded") {
      return;
    }
    if (attempt.status !== "processing") {
      throw new DatabaseCommandError(
        "invalid_state",
        "Only a processing scan attempt can succeed.",
      );
    }

    const rankedCandidates = [...input.identification.candidates].sort(
      (left, right) => right.confidence - left.confidence,
    );
    if (rankedCandidates.length > 0) {
      await transaction.insert(scanCandidates).values(
        rankedCandidates.map((candidate, index) => ({
          scanAttemptId: attempt.id,
          rank: index + 1,
          ...candidate,
        })),
      );
    }

    const completedAt = new Date();
    await transaction
      .update(scanAttempts)
      .set({
        status: "succeeded",
        model: input.metadata.model,
        promptVersion: input.metadata.promptVersion,
        providerResponseId: input.metadata.providerResponseId,
        inputTokens: input.metadata.usage?.inputTokens ?? null,
        outputTokens: input.metadata.usage?.outputTokens ?? null,
        totalTokens: input.metadata.usage?.totalTokens ?? null,
        durationMs: input.durationMs,
        observations: input.identification.observations,
        needsReviewReasons: input.identification.needsReviewReasons,
        outcomeReason: input.outcome.reason,
        completedAt,
      })
      .where(eq(scanAttempts.id, attempt.id));
    await transaction
      .update(scans)
      .set({
        status: input.outcome.status,
        updatedAt: completedAt,
        completedAt,
      })
      .where(eq(scans.id, input.scanId));
  });
}

export async function failScanAnalysis(
  db: ScanDatabase,
  input: {
    scanId: string;
    attemptId: string;
    category: ProviderErrorCategory;
    message: string;
    durationMs: number;
    terminal: boolean;
  },
) {
  return db.transaction(async (transaction) => {
    const [attempt] = await transaction
      .select()
      .from(scanAttempts)
      .where(
        and(
          eq(scanAttempts.id, input.attemptId),
          eq(scanAttempts.scanId, input.scanId),
        ),
      )
      .for("update");
    if (!attempt || attempt.status === "succeeded") {
      return;
    }

    const completedAt = new Date();
    await transaction
      .update(scanAttempts)
      .set({
        status: "failed",
        durationMs: input.durationMs,
        errorCategory: input.category,
        errorMessage: input.message,
        completedAt,
      })
      .where(eq(scanAttempts.id, attempt.id));
    await transaction
      .update(scans)
      .set({
        status: input.terminal ? "failed" : "queued",
        updatedAt: completedAt,
        completedAt: input.terminal ? completedAt : null,
      })
      .where(eq(scans.id, input.scanId));
  });
}

export async function getScanForUser(
  db: ScanDatabase,
  coreDb: CoreDatabase,
  input: { userId: string; scanId: string },
): Promise<GetScanResponse> {
  const scan = await db.query.scans.findFirst({
    where: and(eq(scans.id, input.scanId), eq(scans.userId, input.userId)),
  });
  if (!scan) {
    throw new DatabaseCommandError("not_found", "Scan not found.");
  }

  const [attempt] = await db
    .select()
    .from(scanAttempts)
    .where(eq(scanAttempts.scanId, scan.id))
    .orderBy(
      desc(scanAttempts.attemptNumber),
      desc(scanAttempts.deliveryAttempt),
    )
    .limit(1);
  const candidates = attempt
    ? await db
        .select()
        .from(scanCandidates)
        .where(eq(scanCandidates.scanAttemptId, attempt.id))
        .orderBy(asc(scanCandidates.rank))
    : [];
  const images = await db
    .select({
      id: imageAssets.id,
      filename: imageAssets.filename,
      viewType: imageAssets.viewType,
      mimeType: imageAssets.mimeType,
    })
    .from(imageAssets)
    .where(eq(imageAssets.scanId, scan.id))
    .orderBy(asc(imageAssets.createdAt), asc(imageAssets.id));
  const confirmation = await getScanConfirmationForUser(db, coreDb, input);

  return {
    scanId: scan.id,
    batchId: scan.batchId,
    source: scan.source,
    status: scan.status,
    createdAt: scan.createdAt.toISOString(),
    submittedAt: scan.submittedAt?.toISOString() ?? null,
    completedAt: scan.completedAt?.toISOString() ?? null,
    images,
    attempt: attempt
      ? {
          attemptNumber: attempt.attemptNumber,
          deliveryAttempt: attempt.deliveryAttempt,
          status: attempt.status,
          model: attempt.model,
          promptVersion: attempt.promptVersion,
          startedAt: attempt.startedAt.toISOString(),
          completedAt: attempt.completedAt?.toISOString() ?? null,
          durationMs: attempt.durationMs,
          usage:
            attempt.inputTokens !== null &&
            attempt.outputTokens !== null &&
            attempt.totalTokens !== null
              ? {
                  inputTokens: attempt.inputTokens,
                  outputTokens: attempt.outputTokens,
                  totalTokens: attempt.totalTokens,
                }
              : null,
          error:
            attempt.errorCategory && attempt.errorMessage
              ? {
                  category: attempt.errorCategory,
                  message: attempt.errorMessage,
                }
              : null,
          observations: attempt.observations,
          needsReviewReasons: attempt.needsReviewReasons,
          outcomeReason: attempt.outcomeReason as ReviewOutcomeReason | null,
        }
      : null,
    candidates: candidates.map(toCandidateResult),
    confirmation,
    suggestionWrong: scan.markedWrongAt !== null,
  };
}

/**
 * Just the image rows for a scan a user owns -- used by the library item page
 * to show every submitted photo as a thumbnail, without `getScanForUser`'s
 * extra attempt/candidate/confirmation lookups (not needed there).
 */
export async function listScanImagesForUser(
  db: ScanDatabase,
  input: { userId: string; scanId: string },
): Promise<ScanImageSummary[]> {
  const scan = await db.query.scans.findFirst({
    where: and(eq(scans.id, input.scanId), eq(scans.userId, input.userId)),
    columns: { id: true },
  });
  if (!scan) {
    throw new DatabaseCommandError("not_found", "Scan not found.");
  }
  return db
    .select({
      id: imageAssets.id,
      filename: imageAssets.filename,
      viewType: imageAssets.viewType,
      mimeType: imageAssets.mimeType,
    })
    .from(imageAssets)
    .where(eq(imageAssets.scanId, scan.id))
    .orderBy(asc(imageAssets.createdAt), asc(imageAssets.id));
}

function toCandidateResult(candidate: typeof scanCandidates.$inferSelect) {
  return {
    id: candidate.id,
    rank: candidate.rank,
    artist: candidate.artist,
    title: candidate.title,
    releaseYear: candidate.releaseYear,
    label: candidate.label,
    catalogNumber: candidate.catalogNumber,
    barcode: candidate.barcode,
    confidence: candidate.confidence,
    evidence: candidate.evidence,
    warnings: candidate.warnings,
  };
}

async function getTopCandidateForScan(db: ScanDatabase, scanId: string) {
  const [attempt] = await db
    .select({ id: scanAttempts.id })
    .from(scanAttempts)
    .where(
      and(
        eq(scanAttempts.scanId, scanId),
        eq(scanAttempts.status, "succeeded"),
      ),
    )
    .orderBy(
      desc(scanAttempts.attemptNumber),
      desc(scanAttempts.deliveryAttempt),
    )
    .limit(1);
  if (!attempt) {
    return null;
  }

  const [candidate] = await db
    .select()
    .from(scanCandidates)
    .where(eq(scanCandidates.scanAttemptId, attempt.id))
    .orderBy(asc(scanCandidates.rank))
    .limit(1);
  return candidate ? toCandidateResult(candidate) : null;
}

export async function listScanSummariesForUser(
  db: ScanDatabase,
  coreDb: CoreDatabase,
  input: { userId: string; scanIds: readonly string[] },
) {
  // P4.2 Task 7 (ADR-0030): was one innerJoin of scan.scan_confirmations
  // against core.library_items; scan and core are separate connections now,
  // so this composes the same result from two queries instead.
  const confirmedItemByScanId = new Map<
    string,
    { id: string; list: LibraryList }
  >();
  if (input.scanIds.length) {
    const confirmedRows = await db
      .select({
        scanId: scanConfirmations.scanId,
        libraryItemId: scanConfirmations.libraryItemId,
      })
      .from(scanConfirmations)
      .where(
        and(
          eq(scanConfirmations.userId, input.userId),
          inArray(scanConfirmations.scanId, [...input.scanIds]),
        ),
      );
    const libraryItemIds = confirmedRows
      .map((row) => row.libraryItemId)
      .filter((id): id is string => id !== null);
    const itemsById = new Map<string, { id: string; list: LibraryList }>();
    if (libraryItemIds.length) {
      const items = await coreDb
        .select({ id: libraryItems.id, list: libraryItems.list })
        .from(libraryItems)
        .where(
          and(
            eq(libraryItems.userId, input.userId),
            inArray(libraryItems.id, libraryItemIds),
          ),
        );
      for (const item of items) {
        itemsById.set(item.id, item);
      }
    }
    for (const row of confirmedRows) {
      const item = row.libraryItemId
        ? itemsById.get(row.libraryItemId)
        : undefined;
      // A dangling libraryItemId (the saved record was removed, ADR-0018,
      // and the best-effort null-back hasn't landed yet) reads as
      // unconfirmed here, same as `getScanConfirmationForUser`'s own
      // liveness check.
      if (item) {
        confirmedItemByScanId.set(row.scanId, item);
      }
    }
  }

  const summaries = await Promise.all(
    input.scanIds.map(async (scanId) => {
      const scan = await db.query.scans.findFirst({
        where: and(eq(scans.id, scanId), eq(scans.userId, input.userId)),
      });
      if (!scan) {
        throw new DatabaseCommandError("not_found", "Scan not found.");
      }
      const thumbnail = await db.query.imageAssets.findFirst({
        where: and(
          eq(imageAssets.scanId, scan.id),
          isNotNull(imageAssets.completedAt),
        ),
        orderBy: [asc(imageAssets.createdAt), asc(imageAssets.id)],
      });
      const confirmedItem = confirmedItemByScanId.get(scan.id);
      return {
        scanId: scan.id,
        batchId: scan.batchId,
        status: scan.status,
        createdAt: scan.createdAt.toISOString(),
        completedAt: scan.completedAt?.toISOString() ?? null,
        thumbnailImageId: thumbnail?.id ?? null,
        topCandidate: await getTopCandidateForScan(db, scan.id),
        confirmedList: confirmedItem?.list ?? null,
        confirmedLibraryItemId: confirmedItem?.id ?? null,
        suggestionWrong: scan.markedWrongAt !== null,
      };
    }),
  );
  return summaries;
}

export async function listScansForUser(
  db: ScanDatabase,
  coreDb: CoreDatabase,
  input: {
    userId: string;
    limit: number;
    before?: Date;
    excludeCanceled?: boolean;
  },
) {
  const conditions = [eq(scans.userId, input.userId)];
  if (input.before) {
    conditions.push(lt(scans.createdAt, input.before));
  }
  if (input.excludeCanceled) {
    conditions.push(ne(scans.status, "canceled"));
  }

  const rows = await db
    .select({ id: scans.id, createdAt: scans.createdAt })
    .from(scans)
    .where(and(...conditions))
    .orderBy(desc(scans.createdAt), desc(scans.id))
    .limit(input.limit);

  const summaries = await listScanSummariesForUser(db, coreDb, {
    userId: input.userId,
    scanIds: rows.map((row) => row.id),
  });
  const last = rows.at(-1);
  return {
    summaries,
    nextCursor: rows.length === input.limit && last ? last.createdAt : null,
  };
}

export interface UsageCostSummary {
  attemptCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number | null;
  averageDurationMs: number | null;
}

function summarizeAttemptUsage(
  attempts: readonly {
    model: string;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    durationMs: number | null;
  }[],
): UsageCostSummary {
  const priced = attempts.flatMap((attempt) => {
    const cost = estimateTokenUsageCostUsd(attempt.model, {
      inputTokens: attempt.inputTokens!,
      outputTokens: attempt.outputTokens!,
    });
    return cost === null ? [] : [cost];
  });
  const durations = attempts.flatMap((attempt) =>
    attempt.durationMs === null ? [] : [attempt.durationMs],
  );

  return {
    attemptCount: attempts.length,
    totalInputTokens: sumOrZero(attempts.map((a) => a.inputTokens)),
    totalOutputTokens: sumOrZero(attempts.map((a) => a.outputTokens)),
    totalTokens: sumOrZero(attempts.map((a) => a.totalTokens)),
    estimatedCostUsd: priced.length > 0 ? sumOrZero(priced) : null,
    averageDurationMs:
      durations.length > 0
        ? Math.round(sumOrZero(durations) / durations.length)
        : null,
  };
}

function sumOrZero(values: readonly (number | null)[]): number {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

export async function getBatchCostSummary(
  db: ScanDatabase,
  input: { batchId: string; scanIds: readonly string[] },
): Promise<UsageCostSummary> {
  if (input.scanIds.length === 0) {
    return summarizeAttemptUsage([]);
  }
  const attempts = await db
    .select({
      model: scanAttempts.model,
      inputTokens: scanAttempts.inputTokens,
      outputTokens: scanAttempts.outputTokens,
      totalTokens: scanAttempts.totalTokens,
      durationMs: scanAttempts.durationMs,
    })
    .from(scanAttempts)
    .innerJoin(scans, eq(scans.id, scanAttempts.scanId))
    .where(
      and(
        eq(scans.batchId, input.batchId),
        isNotNull(scanAttempts.inputTokens),
      ),
    );
  return summarizeAttemptUsage(attempts);
}

export interface UsageSummaryOutcomeCounts {
  identified: number;
  needsReview: number;
  unresolved: number;
  failed: number;
  canceled: number;
  inProgress: number;
}

export interface UsageSummary {
  scanCount: number;
  outcomes: UsageSummaryOutcomeCounts;
  cost: UsageCostSummary;
}

export async function getUsageSummaryForUser(
  db: ScanDatabase,
  input: { userId: string; since: Date },
): Promise<UsageSummary> {
  const scanRows = await db
    .select({ status: scans.status })
    .from(scans)
    .where(
      and(eq(scans.userId, input.userId), gte(scans.createdAt, input.since)),
    );

  const outcomes: UsageSummaryOutcomeCounts = {
    identified: 0,
    needsReview: 0,
    unresolved: 0,
    failed: 0,
    canceled: 0,
    inProgress: 0,
  };
  for (const scan of scanRows) {
    switch (scan.status) {
      case "identified":
        outcomes.identified += 1;
        break;
      case "needs_review":
        outcomes.needsReview += 1;
        break;
      case "unresolved":
        outcomes.unresolved += 1;
        break;
      case "failed":
        outcomes.failed += 1;
        break;
      case "canceled":
        outcomes.canceled += 1;
        break;
      default:
        outcomes.inProgress += 1;
        break;
    }
  }

  const attempts = await db
    .select({
      model: scanAttempts.model,
      inputTokens: scanAttempts.inputTokens,
      outputTokens: scanAttempts.outputTokens,
      totalTokens: scanAttempts.totalTokens,
      durationMs: scanAttempts.durationMs,
    })
    .from(scanAttempts)
    .innerJoin(scans, eq(scans.id, scanAttempts.scanId))
    .where(
      and(
        eq(scans.userId, input.userId),
        gte(scans.createdAt, input.since),
        isNotNull(scanAttempts.inputTokens),
      ),
    );

  return {
    scanCount: scanRows.length,
    outcomes,
    cost: summarizeAttemptUsage(attempts),
  };
}
