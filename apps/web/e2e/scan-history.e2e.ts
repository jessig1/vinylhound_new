import { randomUUID } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

import { buildE2eEnv } from "./env";

/**
 * Reviewing scans from the scan history: add a match to the collection or
 * wishlist, or dismiss it, without opening each scan. Identified scans are
 * inserted directly so nothing here depends on the camera or an analysis.
 */

const DEVELOPMENT_USER_ID = "00000000-0000-4000-8000-000000000001";

/** Inserts identified scans, the first being the newest, and returns them. */
async function seedScans(count: number) {
  const client = new Client({ connectionString: buildE2eEnv().DATABASE_URL });
  await client.connect();
  try {
    const seeded: Array<{ id: string; title: string }> = [];
    for (let index = 0; index < count; index += 1) {
      const title = `History ${randomUUID().slice(0, 8)}`;
      const scan = await client.query<{ id: string }>(
        `insert into scan.scans
           (user_id, source, status, idempotency_key, created_at, completed_at)
         values ($1, 'camera', 'identified', $2,
                now() - make_interval(secs => $3), now())
         returning id`,
        [DEVELOPMENT_USER_ID, `history-${randomUUID()}`, index],
      );
      const id = scan.rows[0]!.id;
      const attempt = await client.query<{ id: string }>(
        `insert into scan.scan_attempts
           (scan_id, attempt_number, status, model, prompt_version,
            provider_response_id, duration_ms, completed_at)
         values ($1, 1, 'succeeded', 'e2e', 'e2e', 'e2e', 1, now())
         returning id`,
        [id],
      );
      await client.query(
        `insert into scan.scan_candidates
           (scan_attempt_id, rank, artist, title, confidence)
         values ($1, 1, 'Scan History Browser Test', $2, 0.95)`,
        [attempt.rows[0]!.id, title],
      );
      seeded.push({ id, title });
    }
    return seeded;
  } finally {
    await client.end();
  }
}

const rowFor = (page: Page, scanId: string) =>
  page.locator(`[data-scan-id="${scanId}"]`);

for (const list of ["collection", "wishlist"] as const) {
  test(`adds a scan to the ${list} from the history`, async ({ page }) => {
    const [scan] = await seedScans(1);
    await page.goto("/scans");
    const row = rowFor(page, scan!.id);

    await row.getByRole("button", { name: `Add to ${list}` }).click();
    await expect(row.getByText(`Added to your ${list}`)).toBeVisible();
    await expect(row.getByRole("button")).toHaveCount(0);

    await expect
      .poll(async () => {
        const listing = (await (
          await page.request.get(
            `/api/v1/library?list=${list}&q=${encodeURIComponent(scan!.title)}`,
          )
        ).json()) as { items: unknown[] };
        return listing.items.length;
      })
      .toBe(1);
  });
}

test("a dismissed scan holds its place until the history is reopened", async ({
  page,
}) => {
  const [first, second] = await seedScans(2);
  await page.goto("/scans");
  const next = rowFor(page, second!.id);
  await next.scrollIntoViewIfNeeded();

  const row = rowFor(page, first!.id);
  await row.getByRole("button", { name: "Dismiss" }).click();
  await expect(row.getByText("Dismissed", { exact: true })).toBeVisible();
  await expect(row.getByRole("button")).toHaveCount(0);
  // The refresh that follows drops it from the server's list, not from view.
  await page.waitForLoadState("networkidle");
  await expect(row).toBeVisible();
  await expect(next.getByRole("button", { name: "Dismiss" })).toBeVisible();

  await page.reload();
  await expect(next).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("a failed save keeps the scan's actions and says why", async ({
  page,
}) => {
  const [scan] = await seedScans(1);
  await page.route(`**/api/v1/scans/${scan!.id}/confirm`, (route) =>
    route.fulfill({
      status: 503,
      json: { error: { message: "Saving is unavailable right now." } },
    }),
  );
  await page.goto("/scans");
  const row = rowFor(page, scan!.id);
  await row.getByRole("button", { name: "Add to collection" }).click();
  await expect(row.getByRole("alert")).toHaveText(
    "Saving is unavailable right now.",
  );
  await expect(
    row.getByRole("button", { name: "Add to collection" }),
  ).toBeEnabled();
});

test("the actions share one line of full-size targets on a phone", async ({
  page,
}) => {
  const [scan] = await seedScans(1);
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto("/scans");
    const buttons = rowFor(page, scan!.id).getByRole("button");
    await expect(buttons).toHaveCount(3);
    const boxes = await Promise.all(
      (await buttons.all()).map((button) => button.boundingBox()),
    );
    expect(new Set(boxes.map((box) => Math.round(box!.y))).size).toBe(1);
    for (const box of boxes) expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  const results = await new AxeBuilder({ page }).include("main").analyze();
  expect(results.violations).toEqual([]);
});
