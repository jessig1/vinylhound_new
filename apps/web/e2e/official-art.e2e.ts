import { randomUUID } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

import {
  captureOnePhoto,
  installLiveCameraStub,
  submissions,
} from "./camera-stub";
import { buildE2eEnv } from "./env";

/**
 * Official artwork for saved records: grids and the dashboard show the
 * record's official cover, its profile keeps the user's own photos, and a
 * cover that is wrong or will not load never leaves a blank card.
 *
 * Provider lookups are not exercised here (they need Spotify and are covered
 * by unit tests with a fake provider). A match is written straight into the
 * e2e database, so every page below renders it exactly as it would a match the
 * server found itself.
 */

const COVER_HOST = "https://i.scdn.co";
const ALBUM_ID = "4sb0eMpDn3upAFfyi4q2rw";
const COVER_URL = `${COVER_HOST}/image/official-art-e2e`;
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function officialMatch() {
  return {
    provider: "spotify" as const,
    albumId: ALBUM_ID,
    coverUrl: COVER_URL,
    sourceUrl: `https://open.spotify.com/album/${ALBUM_ID}`,
    matchedAt: new Date().toISOString(),
  };
}

async function seedOfficialMatch(itemId: string) {
  const client = new Client({ connectionString: buildE2eEnv().DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      `update core.library_items
         set official_match = $2::jsonb, official_match_checked_at = now()
       where id = $1`,
      [itemId, JSON.stringify(officialMatch())],
    );
  } finally {
    await client.end();
  }
}

/** A record with no scan behind it, so it has no photo of its own. */
async function placeRecord(page: Page, title: string) {
  const response = await page.request.post("/api/v1/library", {
    data: {
      artist: "Official Art Browser Test",
      title,
      releaseYear: 2021,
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
      copy: null,
    },
  });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { libraryItem: { id: string } };
  return body.libraryItem.id;
}

async function serveCover(page: Page, status = 200) {
  await page.route(`${COVER_HOST}/**`, (route) =>
    status === 200
      ? route.fulfill({ status, contentType: "image/png", body: PNG })
      : route.fulfill({ status }),
  );
}

function uniqueTitle() {
  return `Official Art ${randomUUID().slice(0, 8)}`;
}

function gridCard(page: Page, title: string) {
  return page.getByRole("link", { name: new RegExp(title) });
}

test("shows the official cover in the grid, dashboard and profile, and lets the user drop it", async ({
  page,
}) => {
  await serveCover(page);
  const title = uniqueTitle();
  const itemId = await placeRecord(page, title);
  await seedOfficialMatch(itemId);

  await page.goto(`/collection?q=${encodeURIComponent(title)}`);
  await expect(
    gridCard(page, title).locator(`img[src="${COVER_URL}"]`),
  ).toBeVisible();

  await page.goto("/dashboard");
  await expect(
    page.locator(`a.album-card[href="/library/${itemId}"] img`),
  ).toHaveAttribute("src", COVER_URL);

  await page.goto(`/library/${itemId}`);
  const hero = page.locator(".library-item-cover img.album-art__photo");
  await expect(hero).toHaveAttribute("src", COVER_URL);
  await expect(page.getByText("Official cover from")).toBeVisible();
  await expect(page.getByRole("link", { name: "Spotify" })).toHaveAttribute(
    "href",
    `https://open.spotify.com/album/${ALBUM_ID}`,
  );
  // No scan behind this record, so there are no photos to list.
  await expect(page.getByRole("heading", { name: "Your photos" })).toHaveCount(
    0,
  );
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  await page
    .getByRole("button", { name: "Not this album? Remove the cover" })
    .click();
  await expect(page.getByText("No official cover found.")).toBeVisible();
  await expect(hero).toHaveCount(0);

  // Dropping it sticks: the grid no longer shows the official cover.
  await page.goto(`/collection?q=${encodeURIComponent(title)}`);
  await expect(gridCard(page, title)).toBeVisible();
  await expect(gridCard(page, title).locator("img")).toHaveCount(0);
});

test("an official cover that fails to load leaves the placeholder, not a broken image", async ({
  page,
}) => {
  await serveCover(page, 404);
  const title = uniqueTitle();
  const itemId = await placeRecord(page, title);
  await seedOfficialMatch(itemId);

  await page.goto(`/collection?q=${encodeURIComponent(title)}`);
  const card = gridCard(page, title);
  await expect(card).toBeVisible();
  await expect(card.locator("img")).toHaveCount(0);
  await expect(card.getByRole("img", { name: /cover artwork/ })).toBeVisible();
});

test("asks about records nobody has checked and swaps the cover in", async ({
  page,
}) => {
  await serveCover(page);
  const title = uniqueTitle();
  const itemId = await placeRecord(page, title);
  const listing = (await (
    await page.request.get(
      `/api/v1/library?list=collection&q=${encodeURIComponent(title)}`,
    )
  ).json()) as { items: Array<Record<string, unknown> & { id: string }> };
  const item = listing.items.find((candidate) => candidate.id === itemId)!;
  expect(item.officialMatchCheckedAt).toBeNull();

  // The lookup itself needs Spotify, so answer the page's request here.
  let asked: string[] = [];
  await page.route("**/api/v1/library/official-matches", async (route) => {
    asked = (route.request().postDataJSON() as { itemIds: string[] }).itemIds;
    await route.fulfill({
      json: {
        items: [
          {
            ...item,
            officialMatch: officialMatch(),
            officialMatchCheckedAt: new Date().toISOString(),
          },
        ],
        discoveryAvailable: true,
      },
    });
  });

  await page.goto(`/collection?q=${encodeURIComponent(title)}`);
  await expect(
    gridCard(page, title).locator(`img[src="${COVER_URL}"]`),
  ).toBeVisible();
  expect(asked).toEqual([itemId]);
});

test("a scanned record shows the official cover and keeps the user's photo on its profile", async ({
  page,
}) => {
  await serveCover(page);
  await installLiveCameraStub(page, true);
  await page.goto("/scan");
  await captureOnePhoto(page);
  await expect.poll(() => submissions(page)).toBe(1);

  const result = page.locator(".batch-scan-card").first();
  const scanId = await result.getAttribute("data-scan-id");
  await result.getByRole("button", { name: "Add to collection" }).click();
  await expect(result.getByText("Added to your collection")).toBeVisible();

  // Saving finishes in the background; wait for the record to exist.
  let itemId: string | undefined;
  await expect
    .poll(async () => {
      const listing = (await (
        await page.request.get("/api/v1/library?list=collection&limit=100")
      ).json()) as {
        items: Array<{ id: string; confirmedFromScanId: string | null }>;
      };
      itemId = listing.items.find(
        (item) => item.confirmedFromScanId === scanId,
      )?.id;
      return itemId;
    })
    .toBeTruthy();
  await seedOfficialMatch(itemId!);

  await page.goto(`/library/${itemId}`);
  const hero = page.locator(".library-item-cover img.album-art__photo");
  await expect(hero).toHaveAttribute("src", COVER_URL);

  // The photo the user took is part of the profile, not replaced by the cover.
  await expect(
    page.getByRole("heading", { name: "Your photos" }),
  ).toBeVisible();
  const photos = page.locator(".library-item-photos img.album-art__photo");
  await photos.first().scrollIntoViewIfNeeded();
  await expect(photos).toHaveCount(1);
  await expect(photos.first()).not.toHaveAttribute("src", COVER_URL);

  // Dropping the official cover falls back to that same photo.
  await page
    .getByRole("button", { name: "Not this album? Use my photo" })
    .click();
  await expect(hero).toHaveAttribute("src", /^(?!https:\/\/i\.scdn\.co)/);
  await expect(
    page.getByText("No official cover found; your photo"),
  ).toBeVisible();
});
