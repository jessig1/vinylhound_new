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
 * The link between a saved record and its Spotify album lives on the shared
 * album row (ADR-0037), so it is written straight into the e2e database here:
 * the search that would find it is covered by unit tests with a fake provider.
 * Rendering the cover is not: the server reads the linked album from the
 * discovery layer by ID, so the tests that do need real Spotify credentials in
 * .env and are skipped without them. Only the cover image itself is stubbed in
 * the browser.
 */

const COVER_HOST = "https://i.scdn.co";
// A stable, long-lived album. Its real cover URL is whatever Spotify answers,
// so assertions match the image host rather than one path.
const ALBUM_ID = "4sb0eMpDn3upAFfyi4q2rw";
const COVER_URL = `${COVER_HOST}/image/official-art-e2e`;
const SPOTIFY_COVER = new RegExp(`^${COVER_HOST}/`);
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function spotifyConfigured() {
  buildE2eEnv(); // loads .env into process.env, as the web server will see it
  return Boolean(
    process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET,
  );
}

const NEEDS_SPOTIFY =
  "Needs SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env: the server reads the linked album from Spotify.";

function officialMatch() {
  return {
    provider: "spotify" as const,
    albumId: ALBUM_ID,
    coverUrl: COVER_URL,
    sourceUrl: `https://open.spotify.com/album/${ALBUM_ID}`,
    matchedAt: new Date().toISOString(),
  };
}

/**
 * Links the record's shared album to the Spotify album, as a lookup would, and
 * returns the album's ID. The album row is shared by everyone, so a test that
 * links an album other specs also use must undo it with `unlinkAlbum`.
 */
async function seedOfficialAlbum(itemId: string) {
  const client = new Client({ connectionString: buildE2eEnv().DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query(
      `update core.albums
          set spotify_album_id = $2, official_checked_at = now()
        where id = (
          select release.album_id
            from core.library_items item
            join core.releases release on release.id = item.release_id
           where item.id = $1
        )`,
      [itemId, ALBUM_ID],
    );
    expect(result.rowCount).toBe(1);
  } finally {
    await client.end();
  }
}

/** Puts a shared album back to "never looked up", for specs that run after. */
async function unlinkAlbum(itemId: string) {
  const client = new Client({ connectionString: buildE2eEnv().DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      `update core.albums
          set spotify_album_id = null, official_checked_at = null
        where id = (
          select release.album_id
            from core.library_items item
            join core.releases release on release.id = item.release_id
           where item.id = $1
        )`,
      [itemId],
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

/** Answers every cover request itself, and counts how many were made. */
async function serveCover(page: Page, status = 200) {
  const requests = { count: 0 };
  await page.route(`${COVER_HOST}/**`, (route) => {
    requests.count += 1;
    return status === 200
      ? route.fulfill({ status, contentType: "image/png", body: PNG })
      : route.fulfill({ status });
  });
  return requests;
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
  test.skip(!spotifyConfigured(), NEEDS_SPOTIFY);
  await serveCover(page);
  const title = uniqueTitle();
  const itemId = await placeRecord(page, title);
  await seedOfficialAlbum(itemId);

  // The first page to ask fills the shared cache; the pages after it read it.
  await page.goto(`/collection?q=${encodeURIComponent(title)}`);
  await expect(gridCard(page, title).locator("img").first()).toHaveAttribute(
    "src",
    SPOTIFY_COVER,
  );

  await page.goto("/dashboard");
  await expect(
    page.locator(`a.album-card[href="/library/${itemId}"] img`),
  ).toHaveAttribute("src", SPOTIFY_COVER);

  await page.goto(`/library/${itemId}`);
  const hero = page.locator(".album-gallery__stage img.album-art__photo");
  await expect(hero).toHaveAttribute("src", SPOTIFY_COVER);
  // The match and the way out of it live in the record's Manage panel.
  await page.getByRole("button", { name: "Manage" }).click();
  await expect(page.getByText("Official cover from")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Spotify", exact: true }),
  ).toHaveAttribute("href", `https://open.spotify.com/album/${ALBUM_ID}`);
  // No scan behind this record, so the gallery holds only the official cover.
  await expect(page.locator(".album-gallery__thumb")).toHaveCount(0);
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
  test.skip(!spotifyConfigured(), NEEDS_SPOTIFY);
  const covers = await serveCover(page, 404);
  const title = uniqueTitle();
  const itemId = await placeRecord(page, title);
  await seedOfficialAlbum(itemId);

  await page.goto(`/collection?q=${encodeURIComponent(title)}`);
  const card = gridCard(page, title);
  await expect(card).toBeVisible();
  // The cover was tried (so the link did resolve) and gave way to the placeholder.
  await expect.poll(() => covers.count).toBeGreaterThan(0);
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
  test.skip(!spotifyConfigured(), NEEDS_SPOTIFY);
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
  await seedOfficialAlbum(itemId!);

  try {
    await page.goto(`/library/${itemId}`);
    const hero = page.locator(".album-gallery__stage img.album-art__photo");
    await expect(hero).toHaveAttribute("src", SPOTIFY_COVER);

    // The official cover leads the gallery; the photo the user took follows it.
    await expect(page.locator(".album-gallery__thumb")).toHaveCount(2);
    await page.getByRole("button", { name: "Your photo 1 of 1" }).click();
    await expect(hero).not.toHaveAttribute("src", SPOTIFY_COVER);
    await page
      .getByRole("button", { name: "Official cover · Spotify" })
      .click();
    await expect(hero).toHaveAttribute("src", SPOTIFY_COVER);

    // Dropping the official cover falls back to that same photo.
    await page.getByRole("button", { name: "Manage" }).click();
    await page
      .getByRole("button", { name: "Not this album? Use my photo" })
      .click();
    await expect(hero).toHaveAttribute("src", /^(?!https:\/\/i\.scdn\.co)/);
    await expect(
      page.getByText("No official cover found; your photo"),
    ).toBeVisible();
  } finally {
    // The scan fixture always identifies the same album, and the album row is
    // shared: leave neither the link nor the record behind for the specs that
    // run after this one (they look for that album's single card by title).
    await unlinkAlbum(itemId!);
    await page.request.delete(`/api/v1/library/${itemId}`);
  }
});
