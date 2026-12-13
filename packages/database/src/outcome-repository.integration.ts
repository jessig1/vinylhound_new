import { randomUUID } from "node:crypto";

import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import type { CaptureMethod } from "@vinylhound/contracts";
import { classifyScanOutcome } from "@vinylhound/domain";

import { createScanDatabase } from "./database.ts";
import {
  countScanDispositions,
  listConfirmedScanSignals,
} from "./outcome-repository.ts";
import {
  completeImageUpload,
  createOrGetImageUpload,
  createOrGetScan,
  DatabaseCommandError,
  setScanSuggestionWrong,
} from "./scan-repository.ts";
import {
  scanAttempts,
  scanCandidates,
  scanConfirmations,
  scans,
} from "./schema.ts";

/**
 * ADR-0035: outcome labels are derived from existing rows, so these tests
 * build the scan/attempt/candidate/confirmation shapes directly and check
 * that the read model picks the right attempt, candidate, and front image.
 */
const scanConnectionString = process.env.SCAN_DATABASE_URL;
if (!scanConnectionString)
  throw new Error("SCAN_DATABASE_URL is required for integration tests.");

const scanDatabase = createScanDatabase({
  connectionString: scanConnectionString,
  maxConnections: 2,
});
const db = scanDatabase.db;

const createdUserIds = new Set<string>();

afterAll(async () => {
  // Scans cascade to images, attempts, candidates, and confirmations.
  if (createdUserIds.size)
    await db.delete(scans).where(inArray(scans.userId, [...createdUserIds]));
  await scanDatabase.close();
});

async function scanWithImage(
  userId: string,
  captureMethod: CaptureMethod | undefined,
  perceptualHash: string | null,
) {
  createdUserIds.add(userId);
  const scan = await createOrGetScan(db, {
    userId,
    source: "single_upload",
    idempotencyKey: `outcome-scan-${randomUUID()}`,
  });
  const upload = await createOrGetImageUpload(db, {
    userId,
    scanId: scan.record.id,
    idempotencyKey: `outcome-upload-${randomUUID()}`,
    filename: "cover.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 512,
    checksumSha256: "a".repeat(64),
    captureMethod,
    maxImages: 12,
  });
  await completeImageUpload(db, {
    userId,
    scanId: scan.record.id,
    imageId: upload.record.id,
    width: 800,
    height: 800,
    analysisSizeBytes: 400,
    analysisWidth: 800,
    analysisHeight: 800,
    thumbnailSizeBytes: 100,
    perceptualHash,
  });
  return { scanId: scan.record.id, upload };
}

async function attempt(
  scanId: string,
  attemptNumber: number,
  candidates: Array<[artist: string, title: string, confidence: number]>,
  model = "gpt-5.6-sol",
) {
  const [row] = await db
    .insert(scanAttempts)
    .values({
      scanId,
      attemptNumber,
      status: "succeeded",
      model,
      promptVersion: "integration-test.v1",
      providerResponseId: `response-${randomUUID()}`,
      durationMs: 1_000,
      completedAt: new Date(),
    })
    .returning();
  const inserted = candidates.length
    ? await db
        .insert(scanCandidates)
        .values(
          candidates.map(([artist, title, confidence], index) => ({
            scanAttemptId: row!.id,
            rank: index + 1,
            artist,
            title,
            confidence,
          })),
        )
        .returning()
    : [];
  await db
    .update(scans)
    .set({ status: "identified", completedAt: new Date() })
    .where(eq(scans.id, scanId));
  return inserted.sort((left, right) => left.rank - right.rank);
}

async function confirm(
  userId: string,
  scanId: string,
  selectedCandidateId: string | null,
  artist: string,
  title: string,
  confirmedAt: Date,
) {
  await db.insert(scanConfirmations).values({
    scanId,
    userId,
    selectedCandidateId,
    idempotencyKey: `outcome-confirm-${randomUUID()}`,
    requestFingerprint: "b".repeat(64),
    // A finished confirmation: pending rows would look stale to other
    // integration tests that sweep pending confirmations.
    status: "completed",
    releaseId: randomUUID(),
    completedAt: confirmedAt,
    reviewedRelease: {
      artist,
      title,
      releaseYear: null,
      label: null,
      catalogNumber: null,
      barcode: null,
      releaseDate: null,
      country: null,
      format: null,
      packaging: null,
      releaseStatus: null,
      catalogReference: null,
      list: "collection",
      notes: null,
    } as never,
    confirmedAt,
  });
}

describe("scan outcome signals (ADR-0035)", () => {
  it("derives matched, near-miss, and missed labels with capture signals", async () => {
    const userId = randomUUID();
    const otherUserId = randomUUID();

    const matched = await scanWithImage(
      userId,
      "file_upload",
      "0123456789abcdef",
    );
    const [melon] = await attempt(matched.scanId, 1, [
      ["Blind Melon", "Blind Melon", 0.99],
      ["Pearl Jam", "Ten", 0.2],
    ]);
    await confirm(
      userId,
      matched.scanId,
      melon!.id,
      "BLIND MELON",
      "Blind Melon",
      new Date("2026-12-01T00:00:00Z"),
    );

    // The selected candidate comes from the second attempt, not the first.
    const nearMiss = await scanWithImage(userId, "camera_shutter", null);
    await attempt(
      nearMiss.scanId,
      1,
      [["Wrong", "First Attempt", 0.4]],
      "old-model",
    );
    const [, alternate] = await attempt(nearMiss.scanId, 2, [
      ["Black Crowes", "Amorica", 0.7],
      ["The Black Crowes", "Shake Your Money Maker", 0.6],
    ]);
    await confirm(
      userId,
      nearMiss.scanId,
      alternate!.id,
      "Black Crowes",
      "Shake Your Money Maker",
      new Date("2026-12-02T00:00:00Z"),
    );

    const missed = await scanWithImage(userId, undefined, null);
    await attempt(missed.scanId, 1, [
      ["Elton John", "Tumbleweed Connection", 0.55],
    ]);
    await confirm(
      userId,
      missed.scanId,
      null,
      "Elton John",
      "Madman Across the Water",
      new Date("2026-12-03T00:00:00Z"),
    );

    // Unlabeled dispositions: one awaiting review, one discarded before analysis.
    const awaiting = await scanWithImage(userId, "camera_auto", null);
    await attempt(awaiting.scanId, 1, [["Dawes", "Passwords", 0.8]]);
    const discarded = await scanWithImage(userId, "camera_shutter", null);
    await db
      .update(scans)
      .set({ status: "canceled", completedAt: new Date() })
      .where(eq(scans.id, discarded.scanId));

    const otherScan = await scanWithImage(otherUserId, "file_upload", null);
    const [other] = await attempt(otherScan.scanId, 1, [
      ["MF DOOM", "MM..FOOD", 0.9],
    ]);
    await confirm(
      otherUserId,
      otherScan.scanId,
      other!.id,
      "MF Doom",
      "Mm..Food",
      new Date("2026-12-04T00:00:00Z"),
    );

    const own = await listConfirmedScanSignals(db, { userId });
    expect(own.map((row) => row.scanId)).toEqual([
      missed.scanId,
      nearMiss.scanId,
      matched.scanId,
    ]);
    expect(own.map(classifyScanOutcome)).toEqual([
      "missed",
      "near_miss",
      "matched",
    ]);
    expect(own[0]).toMatchObject({
      selectedRank: null,
      candidateCount: 1,
      topTitle: "Tumbleweed Connection",
      savedTitle: "Madman Across the Water",
      captureMethod: "unknown",
    });
    expect(own[1]).toMatchObject({
      selectedRank: 2,
      model: "gpt-5.6-sol",
      topArtist: "Black Crowes",
      captureMethod: "camera_shutter",
    });
    expect(own[2]).toMatchObject({
      topConfidence: expect.closeTo(0.99, 5),
      perceptualHash: "0123456789abcdef",
      captureMethod: "file_upload",
    });

    expect(await countScanDispositions(db, { userId })).toEqual({
      awaitingReview: 1,
      dismissed: 0,
      discardedBeforeAnalysis: 1,
      failed: 0,
      inProgress: 0,
      users: 1,
    });

    // The operator read spans users; its caller shows only aggregates.
    const all = await listConfirmedScanSignals(db, {});
    const ours = all.filter((row) =>
      [matched, nearMiss, missed, otherScan].some(
        (scan) => scan.scanId === row.scanId,
      ),
    );
    expect(ours).toHaveLength(4);
    expect(
      classifyScanOutcome(ours.find((row) => row.userId === otherUserId)!),
    ).toBe("matched");
    expect((await countScanDispositions(db, {})).users).toBeGreaterThanOrEqual(
      2,
    );
  });

  it("counts an explicit wrong mark without a confirmation, and undoes it", async () => {
    const userId = randomUUID();
    const { scanId } = await scanWithImage(userId, "camera_shutter", null);
    await attempt(scanId, 1, [["Five Finger Death Punch", "AfterLife", 0.96]]);
    const mark = (suggestionWrong: boolean) =>
      setScanSuggestionWrong(db, { userId, scanId, suggestionWrong });

    await expect(mark(true)).resolves.toEqual({
      scanId,
      suggestionWrong: true,
    });
    const [row] = await listConfirmedScanSignals(db, { userId });
    expect(classifyScanOutcome(row!)).toBe("marked_wrong");
    expect(row!.savedArtist).toBeNull();
    expect((await countScanDispositions(db, { userId })).awaitingReview).toBe(
      0,
    );

    await mark(false);
    expect(await listConfirmedScanSignals(db, { userId })).toEqual([]);
    expect((await countScanDispositions(db, { userId })).awaitingReview).toBe(
      1,
    );

    await expect(
      setScanSuggestionWrong(db, {
        userId: randomUUID(),
        scanId,
        suggestionWrong: true,
      }),
    ).rejects.toBeInstanceOf(DatabaseCommandError);
  });

  it("treats a replayed upload with a different capture method as a conflict", async () => {
    const userId = randomUUID();
    const { upload, scanId } = await scanWithImage(
      userId,
      "camera_shutter",
      null,
    );
    await expect(
      createOrGetImageUpload(db, {
        userId,
        scanId,
        idempotencyKey: upload.record.idempotencyKey,
        filename: "cover.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 512,
        checksumSha256: "a".repeat(64),
        captureMethod: "file_upload",
        maxImages: 12,
      }),
    ).rejects.toBeInstanceOf(DatabaseCommandError);
  });
});
