import { describe, expect, it } from "vitest";

import {
  classifyScanOutcome,
  normalizeReleaseName,
  summarizeScanOutcomes,
  type ConfirmedScanSignal,
} from "./scan-outcome.ts";

function signal(
  overrides: Partial<ConfirmedScanSignal> = {},
): ConfirmedScanSignal {
  return {
    selectedRank: 1,
    selectedArtist: "Blind Melon",
    selectedTitle: "Blind Melon",
    candidateCount: 3,
    topArtist: "Blind Melon",
    topTitle: "Blind Melon",
    topConfidence: 0.99,
    savedArtist: "Blind Melon",
    savedTitle: "Blind Melon",
    markedWrong: false,
    captureMethod: "camera_shutter",
    model: "gpt-5.6-sol",
    promptVersion: "album-identification.v3",
    ...overrides,
  };
}

describe("release name normalization", () => {
  it("ignores case, punctuation, diacritics, ampersands, and a leading article", () => {
    expect(normalizeReleaseName("The Black Crowes")).toBe(
      normalizeReleaseName("black crowes"),
    );
    expect(normalizeReleaseName("MF DOOM")).toBe(
      normalizeReleaseName("MF Doom"),
    );
    expect(normalizeReleaseName("Mm..Food")).toBe(
      normalizeReleaseName("MM Food"),
    );
    expect(normalizeReleaseName("Beyoncé")).toBe(
      normalizeReleaseName("Beyonce"),
    );
    expect(normalizeReleaseName("Simon & Garfunkel")).toBe(
      normalizeReleaseName("Simon and Garfunkel"),
    );
  });

  it("keeps substantive differences", () => {
    expect(normalizeReleaseName("The Book of Mormon")).not.toBe(
      normalizeReleaseName(
        "The Book of Mormon (Original Broadway Cast Recording)",
      ),
    );
  });
});

describe("scan outcome classification", () => {
  it("labels an unedited rank-1 confirmation as matched, even after cosmetic edits", () => {
    expect(classifyScanOutcome(signal())).toBe("matched");
    expect(classifyScanOutcome(signal({ savedArtist: "BLIND MELON" }))).toBe(
      "matched",
    );
  });

  it("labels an unedited rank-2 or rank-3 choice as a near miss", () => {
    expect(classifyScanOutcome(signal({ selectedRank: 2 }))).toBe("near_miss");
  });

  it("labels a selected candidate whose artist or title was changed as corrected", () => {
    expect(classifyScanOutcome(signal({ savedTitle: "Soup" }))).toBe(
      "corrected",
    );
    expect(
      classifyScanOutcome(
        signal({ selectedRank: 2, savedArtist: "Pearl Jam" }),
      ),
    ).toBe("corrected");
  });

  it("separates manual entry from an identification with no candidates", () => {
    expect(
      classifyScanOutcome(
        signal({
          selectedRank: null,
          selectedArtist: null,
          selectedTitle: null,
        }),
      ),
    ).toBe("missed");
    expect(
      classifyScanOutcome(
        signal({
          selectedRank: null,
          selectedArtist: null,
          selectedTitle: null,
          candidateCount: 0,
        }),
      ),
    ).toBe("no_candidates");
  });
});

describe("explicit wrong-album mark", () => {
  it("counts an unconfirmed marked scan as wrong without a known answer", () => {
    expect(
      classifyScanOutcome(
        signal({ markedWrong: true, savedArtist: null, savedTitle: null }),
      ),
    ).toBe("marked_wrong");
  });

  it("overrides a match saved by mistake but keeps a saved correction", () => {
    expect(classifyScanOutcome(signal({ markedWrong: true }))).toBe(
      "marked_wrong",
    );
    expect(
      classifyScanOutcome(signal({ markedWrong: true, savedTitle: "Soup" })),
    ).toBe("corrected");
  });
});

describe("scan outcome summary", () => {
  it("reports rates, breakdowns, and confidence by outcome", () => {
    const summary = summarizeScanOutcomes([
      signal(),
      signal({ topConfidence: 0.97 }),
      signal({
        selectedRank: 2,
        topConfidence: 0.6,
        captureMethod: "file_upload",
      }),
      signal({ savedTitle: "Soup", topConfidence: 0.5, model: null }),
    ]);
    expect(summary.overall).toMatchObject({
      matched: 2,
      near_miss: 1,
      corrected: 1,
      total: 4,
    });
    expect(summary.topOneRate).toBe(0.5);
    expect(summary.topThreeRate).toBe(0.75);
    expect(summary.byCaptureMethod[0]).toMatchObject({
      key: "camera_shutter",
      counts: { total: 3, matched: 2 },
    });
    expect(summary.byModel.map((row) => row.key)).toEqual([
      "gpt-5.6-sol · album-identification.v3",
      "unknown",
    ]);
    expect(summary.averageConfidence.matched).toBeCloseTo(0.98);
    expect(summary.averageConfidence.notMatched).toBeCloseTo(0.55);
  });

  it("returns null rates when nothing has been confirmed", () => {
    const summary = summarizeScanOutcomes([]);
    expect(summary.topOneRate).toBeNull();
    expect(summary.averageConfidence.matched).toBeNull();
  });
});
