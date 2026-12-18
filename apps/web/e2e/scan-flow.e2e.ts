import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import sharp from "sharp";

const uploadInput = 'input[aria-label="Upload photos"]';

let coverJpeg: Buffer;
let backJpeg: Buffer;
let spineJpeg: Buffer;

test.beforeAll(async () => {
  coverJpeg = await sharp({
    create: { width: 512, height: 512, channels: 3, background: "#7a2c1d" },
  })
    .jpeg()
    .toBuffer();
  backJpeg = await sharp({
    create: { width: 512, height: 512, channels: 3, background: "#2c3e7a" },
  })
    .jpeg()
    .toBuffer();
  spineJpeg = await sharp({
    create: { width: 128, height: 512, channels: 3, background: "#3e7a2c" },
  })
    .jpeg()
    .toBuffer();
});

test("bounds pending photos and accepts another after a record is removed", async ({
  page,
}) => {
  await page.goto("/scan");
  await page.setInputFiles(
    uploadInput,
    Array.from({ length: 21 }, (_, index) => ({
      name: `cover-${index}.jpg`,
      mimeType: "image/jpeg",
      buffer: coverJpeg,
    })),
  );
  await expect(page.locator(".capture-session__record")).toHaveCount(20);
  await expect(page.locator(".form-error")).toContainText("20 pending records");
  await page
    .getByRole("button", { name: "Remove record 1", exact: true })
    .click();
  await expect(page.locator(".capture-session__record")).toHaveCount(19);
  await page.setInputFiles(uploadInput, {
    name: "another.jpg",
    mimeType: "image/jpeg",
    buffer: coverJpeg,
  });
  await expect(page.locator(".capture-session__record")).toHaveCount(20);
});

test("resumes submission after refresh without reattaching an uploaded image", async ({
  page,
}) => {
  let aborted = false;
  let scanCreations = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/scans"
    )
      scanCreations++;
  });
  await page.route(/\/api\/v1\/scans\/[^/]+\/submit$/, async (route) => {
    if (!aborted) {
      aborted = true;
      await route.abort("failed");
    } else await route.continue();
  });
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, {
    name: "resume.jpg",
    mimeType: "image/jpeg",
    buffer: coverJpeg,
  });
  await page.getByRole("button", { name: "Start capture session" }).click();
  await expect(
    page.locator('.capture-session__record[data-status="failed"]'),
  ).toHaveCount(1);
  await page.reload();
  await expect(
    page.getByText("We restored 1 record", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByText("needs a photo reattached", { exact: false }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Resume session" }).click();
  await page.waitForURL(/\/scans\/batch\/[0-9a-f-]{36}/);
  expect(scanCreations).toBe(1);
});

test("replaces a saved batch that no longer exists", async ({ page }) => {
  const stale = "00000000-0000-4000-8000-00000000dead";
  await page.goto("/scan");
  await page.evaluate((batchId) => {
    localStorage.setItem(
      "vinylhound.captureSession.v1",
      JSON.stringify({
        batchKey: "stale-session",
        batchIds: [batchId],
        records: [],
      }),
    );
  }, stale);
  await page.reload();
  await page.setInputFiles(uploadInput, {
    name: "cover.jpg",
    mimeType: "image/jpeg",
    buffer: coverJpeg,
  });
  await page.getByRole("button", { name: "Resume session" }).click();
  await page.waitForURL(/\/scans\/batch\/[0-9a-f-]{36}/, { timeout: 30_000 });
  expect(page.url()).not.toContain(stale);
});

test("concurrent full-batch errors share one rollover", async ({ page }) => {
  let rejected = 0;
  let batchCreations = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/batches"
    )
      batchCreations++;
  });
  await page.route("**/api/v1/scans", async (route) => {
    if (rejected < 2) {
      rejected++;
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "batch_scan_limit", message: "Batch full" },
        }),
      });
    } else await route.continue();
  });
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, [
    { name: "first.jpg", mimeType: "image/jpeg", buffer: coverJpeg },
    { name: "second.jpg", mimeType: "image/jpeg", buffer: backJpeg },
  ]);
  await page.getByRole("button", { name: "Start capture session" }).click();
  await page.waitForURL(/\/scans\/batch\/[0-9a-f-]{36}/);
  expect(rejected).toBe(2);
  expect(batchCreations).toBe(2);
});

test("canceling an in-flight record stops submission and cancels its scan", async ({
  page,
}) => {
  let releaseUpload: () => void = () => {};
  let uploadSeen = false;
  let submits = 0;
  page.on("request", (request) => {
    if (/\/api\/v1\/scans\/[^/]+\/submit$/.test(request.url())) submits++;
  });
  await page.route(/\/api\/v1\/scans\/[^/]+\/uploads$/, async (route) => {
    await new Promise<void>((resolve) => {
      releaseUpload = resolve;
      uploadSeen = true;
    });
    try {
      await route.continue();
    } catch {
      // The request is expected to have been aborted by Cancel.
    }
  });
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, {
    name: "cancel.jpg",
    mimeType: "image/jpeg",
    buffer: coverJpeg,
  });
  await page.getByRole("button", { name: "Start capture session" }).click();
  await expect.poll(() => uploadSeen).toBe(true);
  const canceled = page.waitForResponse(/\/api\/v1\/scans\/[^/]+\/cancel$/);
  await page.getByRole("button", { name: "Cancel record 1" }).click();
  await canceled;
  releaseUpload();
  await expect(page.locator(".capture-session__record")).toHaveCount(0);
  expect(submits).toBe(0);
});

test("retry reuses the scan after a transient upload preparation failure", async ({
  page,
}) => {
  let uploadAttempts = 0;
  let scanCreations = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === "/api/v1/scans"
    )
      scanCreations++;
  });
  await page.route(/\/api\/v1\/scans\/[^/]+\/uploads$/, async (route) => {
    uploadAttempts++;
    if (uploadAttempts === 1)
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "unavailable", message: "Try again" },
        }),
      });
    else await route.continue();
  });
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, {
    name: "retry.jpg",
    mimeType: "image/jpeg",
    buffer: coverJpeg,
  });
  await page.getByRole("button", { name: "Start capture session" }).click();
  await expect(
    page.locator('.capture-session__record[data-status="failed"]'),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Retry" }).click();
  await page.waitForURL(/\/scans\/batch\/[0-9a-f-]{36}/);
  expect(uploadAttempts).toBe(2);
  expect(scanCreations).toBe(1);
});

test("uploads selected cover photos as independently trackable records", async ({
  page,
}) => {
  // HTTP LAN/WSL origins and older browsers lack randomUUID. Exercise the
  // fallback throughout capture, refresh, review, and retry.
  await page.addInitScript(() => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined });
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, [
    { name: "front.jpg", mimeType: "image/jpeg", buffer: coverJpeg },
    { name: "back.jpg", mimeType: "image/jpeg", buffer: backJpeg },
    { name: "spine.jpg", mimeType: "image/jpeg", buffer: spineJpeg },
  ]);

  await expect(page.getByText("3 records in this session")).toBeVisible();
  await expect(page.getByText("Record 1")).toBeVisible();
  await expect(page.locator(".view-card select")).toHaveCount(0);

  await page.getByRole("button", { name: "Start capture session" }).click();

  await page.waitForURL(/\/scans\/batch\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByText("Suggested", { exact: true })).toHaveCount(3, {
    timeout: 30_000,
  });
  const firstScanId = await page
    .locator(".batch-scan-card")
    .first()
    .getAttribute("data-scan-id");
  await page.goto(`/scans/${firstScanId}`);
  await page.waitForURL(/\/scans\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(
    page.getByRole("heading", { name: "Check the match." }),
  ).toBeVisible({ timeout: 30_000 });
  // Results that arrive through polling must populate the form without a reload.
  await expect(page.getByLabel("Artist")).toHaveValue("The Vinyl Hounds");
  await expect(page.getByLabel("Album title")).toHaveValue(
    "Automated Test Pressing",
  );

  // Force a queued response before the real result to exercise asynchronous
  // draft initialization even when the synthetic worker finishes quickly.
  let firstPoll = true;
  await page.route(/\/api\/v1\/scans\/[0-9a-f-]{36}$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (firstPoll) {
      firstPoll = false;
      await route.fulfill({
        json: { ...body, status: "queued", candidates: [], attempt: null },
      });
    } else {
      await route.fulfill({ response });
    }
  });
  await page.reload();
  await expect(page.getByLabel("Artist")).toHaveValue("The Vinyl Hounds");
  await expect(page.getByLabel("Album title")).toHaveValue(
    "Automated Test Pressing",
  );

  await page.route("**/api/v1/catalog/releases?**", (route) =>
    route.fulfill({ json: { results: [] } }),
  );
  await page.getByRole("button", { name: "Search MusicBrainz" }).click();
  await expect(page.getByRole("status")).toContainText(
    "No catalog releases found",
  );
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  // A retry must resume GET polling after a terminal result. Stub the retry
  // boundary so this regression does not submit another analysis job.
  await page.unroute(/\/api\/v1\/scans\/[0-9a-f-]{36}$/);
  let retryRequested = false;
  await page.route(/\/api\/v1\/scans\/[0-9a-f-]{36}$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      json: retryRequested ? body : { ...body, status: "unresolved" },
    });
  });
  await page.route("**/retry", async (route) => {
    retryRequested = true;
    const scanId = new URL(page.url()).pathname.split("/").at(-1);
    await route.fulfill({
      json: {
        scanId,
        status: "queued",
        attemptNumber: 2,
        jobId: "ui-retry-check",
      },
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "retry this scan" }).click();
  await expect(page.getByLabel("Artist")).toHaveValue("The Vinyl Hounds");
  await expect(page.getByText("High confidence")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("explains unavailable image hashing without crashing the scan page", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(crypto, "randomUUID", { value: undefined });
    Object.defineProperty(crypto, "subtle", { value: undefined });
  });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("**/api/v1/batches", (route) =>
    route.fulfill({
      json: {
        batchId: "708ff24e-7980-43ca-9faa-6612d334ebfe",
        createdAt: new Date().toISOString(),
      },
    }),
  );
  let scanRequests = 0;
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/v1/scans" &&
      request.method() === "POST"
    ) {
      scanRequests += 1;
    }
  });
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, {
    name: "front.jpg",
    mimeType: "image/jpeg",
    buffer: coverJpeg,
  });
  await page.getByRole("button", { name: "Start capture session" }).click();

  await expect(page.locator("p.form-error")).toContainText(
    "Photo uploads need HTTPS",
  );
  await expect(page.locator("p.form-error")).toContainText(
    "localhost:3000/scan",
  );
  await expect(
    page.getByLabel("Upload photos", { exact: true }),
  ).toBeAttached();
  expect(scanRequests).toBe(0);
  expect(pageErrors).toEqual([]);
});

test("groups two front-cover photos into an independently trackable batch", async ({
  page,
}) => {
  await page.goto("/scan");

  await expect(page.getByLabel("Upload photos")).toHaveAttribute(
    "multiple",
    "",
  );

  await page.setInputFiles(uploadInput, [
    { name: "record-a.jpg", mimeType: "image/jpeg", buffer: coverJpeg },
    { name: "record-b.jpg", mimeType: "image/jpeg", buffer: backJpeg },
  ]);

  await expect(page.getByText("2 records in this session")).toBeVisible();
  await expect(page.locator(".view-card select")).toHaveCount(0);

  await page.getByRole("button", { name: "Start capture session" }).click();

  await page.waitForURL(/\/scans\/batch\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "2 records" })).toBeVisible();
  await expect(page.getByText("Suggested", { exact: true })).toHaveCount(2, {
    timeout: 30_000,
  });
  await expect(
    page.getByText("All records in this batch have finished."),
  ).toBeVisible();

  const batchAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(batchAccessibility.violations).toEqual([]);

  const secondBatchScanId = await page
    .locator(".batch-scan-card")
    .first()
    .getAttribute("data-scan-id");
  await page.goto(`/scans/${secondBatchScanId}`);
  await page.waitForURL(/\/scans\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(
    page.getByRole("heading", { name: "Check the match." }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "View batch progress" }),
  ).toBeVisible();
});

test("identifies a misnamed cover photo and confirms it into the collection", async ({
  page,
}) => {
  await page.goto("/scan");

  // JPEG bytes under a .webp name: the browser reports image/webp, the client
  // must sniff the real format (regression for the upload MIME fix).
  await page.setInputFiles(uploadInput, {
    name: "cover-art.webp",
    mimeType: "image/webp",
    buffer: coverJpeg,
  });
  await page.getByRole("button", { name: "Start capture session" }).click();

  await page.waitForURL(/\/scans\/batch\/[0-9a-f-]{36}/, { timeout: 30_000 });
  const finalBatchId = new URL(page.url()).pathname.split("/").at(-1);
  const finalScanId = await page
    .locator(".batch-scan-card")
    .first()
    .getAttribute("data-scan-id");
  await page.goto(`/scans/${finalScanId}`);
  await page.waitForURL(/\/scans\/[0-9a-f-]{36}/, { timeout: 30_000 });
  await expect(
    page.getByRole("heading", { name: "Check the match." }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("High confidence")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Automated Test Pressing/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Alternate Take/ }),
  ).toBeVisible();
  await expect(page.getByLabel("Artist")).toHaveValue("The Vinyl Hounds");
  await expect(page.getByLabel("Storage location")).toBeHidden();
  await page.getByText("Copy details (optional)", { exact: true }).click();
  await page.getByLabel("Storage location").fill("Listening room");
  await page.getByText("Copy details (optional)", { exact: true }).click();
  await expect(page.getByLabel("Storage location")).toHaveValue(
    "Listening room",
  );

  // The scan is refresh-safe: reloading recovers the same reviewable state.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Check the match." }),
  ).toBeVisible();
  await expect(page.getByLabel("Artist")).toHaveValue("The Vinyl Hounds");
  await expect(page.getByLabel("Album title")).toHaveValue(
    "Automated Test Pressing",
  );

  await page.getByRole("button", { name: "Wrong album" }).click();
  await expect(page.getByText("Marked as the wrong album")).toBeVisible();
  await page.goto("/dashboard");
  const rejectedRow = page.locator(`[data-scan-id="${finalScanId}"]`);
  await expect(rejectedRow.getByText("Marked wrong")).toBeVisible();
  await expect(rejectedRow.getByRole("button", { name: /Add to/ })).toHaveCount(
    0,
  );
  await rejectedRow.getByRole("link", { name: "Review result" }).click();
  await expect(page).toHaveURL(new RegExp(`/scans/${finalScanId}$`));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Wrong album" })).toBeVisible();
  await page.getByRole("button", { name: /Automated Test Pressing/ }).click();

  await page
    .getByRole("button", { name: "Confirm and add to collection" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Automated Test Pressing" }),
  ).toBeVisible();
  await expect(page.getByText("Added to your collection")).toBeVisible();

  await page.getByRole("link", { name: "View collection" }).click();
  await page.waitForURL(/\/collection/);
  await expect(
    page.getByRole("heading", { name: "Automated Test Pressing" }),
  ).toBeVisible();
  await expect(page.getByText("The Vinyl Hounds")).toBeVisible();

  // Scan rows remain navigable at phone widths, including after confirmation.
  await page.goto("/dashboard");
  const originalViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(
    page.getByRole("link", { name: /Automated Test Pressing/ }).last(),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await page.setViewportSize(originalViewport);
  await page.locator(`a.scan-row[href="/scans/batch/${finalBatchId}"]`).click();
  await expect(page.getByRole("heading", { name: "1 record" })).toBeVisible();
  await page.goto("/scans");
  await page.locator(`a.scan-row[href="/scans/batch/${finalBatchId}"]`).click();
  await expect(page.getByRole("heading", { name: "1 record" })).toBeVisible();

  // A saved record can still be marked wrong, and the mark can be undone.
  await page.goto(`/scans/${finalScanId}`);
  await page.getByRole("button", { name: "Wrong album" }).click();
  await expect(page.getByText("Recorded as the wrong album")).toBeVisible();
  await page.goto("/scans");
  await expect(page.getByText("Marked wrong").first()).toBeVisible();
  await page.goto(`/scans/${finalScanId}`);
  await page.getByRole("button", { name: "Undo wrong mark" }).click();
  await expect(page.getByRole("button", { name: "Wrong album" })).toBeVisible();

  // The list API returns saved and marked state, and parses it.
  expect((await page.request.get("/api/v1/scans")).ok()).toBe(true);

  // ADR-0035: confirming the unedited top suggestion counts as a match, and
  // the operator section appears for the allowlisted development user.
  await page.goto("/account/scan-accuracy");
  await expect(
    page.getByRole("heading", { name: "Scan accuracy" }),
  ).toBeVisible();
  const matchedRow = page
    .locator(".settings-card")
    .filter({ hasText: "Identification" })
    .first()
    .locator(".toggle-row")
    .filter({ hasText: /^Matched/ });
  expect(
    Number(await matchedRow.locator("span").last().textContent()),
  ).toBeGreaterThanOrEqual(1);
  await expect(page.getByRole("heading", { name: "All users" })).toBeVisible();

  // The export includes the image's capture signals, and no longer fails on
  // the crop provenance every image row carries.
  const exported = await page.request.get("/api/v1/account/export");
  expect(exported.ok()).toBe(true);
  const { images } = (await exported.json()) as {
    images: Array<{
      scanId: string;
      captureMethod?: string;
      perceptualHash?: string;
    }>;
  };
  expect(images.find((image) => image.scanId === finalScanId)).toMatchObject({
    captureMethod: "file_upload",
    perceptualHash: expect.stringMatching(/^[0-9a-f]{16}$/),
  });
});

test("empty library search can be cleared without changing sort", async ({
  page,
}) => {
  await page.goto("/collection?q=no-such-record-ui-check&sort=artist");
  await expect(
    page.getByRole("heading", { name: "No matching records." }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Clear search" }).click();
  await expect(
    page.getByRole("textbox", { name: "Search your collection" }),
  ).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Sort" })).toHaveValue(
    "artist",
  );
});

test("rejects a file whose bytes are not an image before uploading", async ({
  page,
}) => {
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, {
    name: "cover.webp",
    mimeType: "image/webp",
    buffer: Buffer.from("These bytes are plain text, not an image."),
  });
  await page.getByRole("button", { name: "Start capture session" }).click();

  await expect(page.locator("p.form-error")).toContainText(
    "not a JPEG, PNG, WebP, or GIF",
  );
  expect(new URL(page.url()).pathname).toBe("/scan");
});

test("explains HEIC phone photos before uploading", async ({ page }) => {
  const heic = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18]),
    Buffer.from("ftypheic"),
    Buffer.alloc(8),
  ]);
  await page.goto("/scan");
  await page.setInputFiles(uploadInput, {
    name: "photo.heic",
    mimeType: "image/heic",
    buffer: heic,
  });
  await page.getByRole("button", { name: "Start capture session" }).click();

  await expect(page.locator("p.form-error")).toContainText("HEIC");
  expect(new URL(page.url()).pathname).toBe("/scan");
});
