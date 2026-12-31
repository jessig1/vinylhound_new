import { randomUUID } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/**
 * Star ratings (ADR-0038): an album is rated 1 to 5 from a record's page, the
 * collection and wishlist grids, the shared album page, and Discover, where it
 * need not be saved first. The rating is the user's alone. Records are placed
 * through the API with a unique title and Discover albums get a unique Spotify
 * ID, so each test owns its data; nothing here depends on Spotify answering.
 */

async function placeRecord(page: Page, list: "collection" | "wishlist") {
  const title = `Rating ${randomUUID().slice(0, 8)}`;
  const response = await page.request.post("/api/v1/library", {
    data: {
      artist: "Rating Browser Test",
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
      list,
      notes: null,
      copy: null,
    },
  });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { libraryItem: { id: string } };
  return { itemId: body.libraryItem.id, title };
}

/**
 * The rating the server holds for a record in either list: a number, `null`
 * when unrated, or `undefined` when the record is in neither list.
 */
async function storedRating(page: Page, itemId: string, title: string) {
  for (const list of ["collection", "wishlist"]) {
    const listing = (await (
      await page.request.get(
        `/api/v1/library?list=${list}&q=${encodeURIComponent(title)}`,
      )
    ).json()) as { items: Array<{ id: string; rating?: number | null }> };
    const found = listing.items.find((item) => item.id === itemId);
    if (found) return found.rating;
  }
  return undefined;
}

/** The rating control on a record's card in a grid. */
function cardRating(page: Page, itemId: string) {
  return page
    .locator(".library-card")
    .filter({ has: page.locator(`a[href="/library/${itemId}"]`) })
    .getByRole("group", { name: /^Your rating of/ });
}

/** Clicks a star on a card and waits for the save that follows it. */
async function rateOnCard(page: Page, itemId: string, stars: number) {
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/library/${itemId}`) &&
      response.request().method() === "PATCH",
  );
  await cardRating(page, itemId)
    .locator("label", { hasText: `${stars} ${stars === 1 ? "star" : "stars"}` })
    .click();
  expect((await saved).ok()).toBe(true);
}

// Spotify-shaped identifiers: 22 base-62 characters, never UUIDs.
const artistId = "0kbYTNQb4Pb1rPbbaF0pT4";
const newSpotifyId = () => randomUUID().replaceAll("-", "").slice(0, 22);

function discoveryAlbum(id: string, title: string) {
  return {
    id,
    title,
    artist: "Rating Browser Test",
    artistIds: [artistId],
    albumType: "album" as const,
    releaseDate: "2001-01-01",
    releaseYear: 2001,
    totalTracks: 1,
    coverUrl: null,
    externalUrl: `https://open.spotify.com/album/${id}`,
  };
}

/** Spotify never answers in e2e: the pages that read it are given one album. */
async function stubDiscoveryAlbum(page: Page, id: string, title: string) {
  const album = discoveryAlbum(id, title);
  await page.route("**/api/v1/discovery/search?**", (route) =>
    route.fulfill({
      json: {
        query: "rating",
        type: "all",
        artists: [],
        albums: [album],
        tracks: [],
      },
    }),
  );
  await page.route(`**/api/v1/discovery/artists/${artistId}`, (route) =>
    route.fulfill({
      json: {
        artist: {
          id: artistId,
          name: "Rating Browser Test",
          imageUrl: null,
          genres: [],
          popularity: 10,
          externalUrl: `https://open.spotify.com/artist/${artistId}`,
        },
        albums: [album],
      },
    }),
  );
  await page.route(`**/api/v1/discovery/albums/${id}`, (route) =>
    route.fulfill({
      json: {
        album: {
          ...album,
          label: "Rating Records",
          barcode: null,
          genres: [],
          tracks: [
            {
              id: newSpotifyId(),
              title: "Track one",
              artist: "Rating Browser Test",
              albumId: id,
              albumTitle: title,
              coverUrl: null,
              durationMs: 180_000,
              trackNumber: 1,
              discNumber: 1,
              externalUrl: `https://open.spotify.com/track/${id}`,
            },
          ],
        },
      },
    }),
  );
}

async function storedAlbumRating(page: Page, spotifyAlbumId: string) {
  const body = (await (
    await page.request.get(
      `/api/v1/ratings/spotify-albums?ids=${spotifyAlbumId}`,
    )
  ).json()) as { ratings: Array<{ spotifyAlbumId: string; rating: number }> };
  return (
    body.ratings.find((row) => row.spotifyAlbumId === spotifyAlbumId)?.rating ??
    null
  );
}

async function savedInLibrary(page: Page, spotifyAlbumId: string) {
  const body = (await (
    await page.request.get(
      `/api/v1/library/spotify-albums?ids=${spotifyAlbumId}`,
    )
  ).json()) as { saved: unknown[] };
  return body.saved.length;
}

/** Clicks a star on a Discover control and waits for its save. */
async function rateAlbum(
  page: Page,
  spotifyAlbumId: string,
  group: { name: string | RegExp },
  label: string,
) {
  const saved = page.waitForResponse(
    (response) =>
      response
        .url()
        .includes(`/api/v1/ratings/spotify-albums/${spotifyAlbumId}`) &&
      response.request().method() === "PUT",
  );
  await page
    .getByRole("group", group)
    .locator("label", { hasText: label })
    .click();
  expect((await saved).ok()).toBe(true);
}

/** Clicks a star and waits for the save that follows it. */
async function rateStars(page: Page, itemId: string, stars: number) {
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/library/${itemId}`) &&
      response.request().method() === "PATCH",
  );
  await page
    .getByRole("group", { name: "Your rating" })
    .locator("label", { hasText: `${stars} ${stars === 1 ? "star" : "stars"}` })
    .click();
  expect((await saved).ok()).toBe(true);
}

test("a record starts unrated and is rated, re-read and shown on the grid", async ({
  page,
}) => {
  const { itemId, title } = await placeRecord(page, "collection");

  await page.goto(`/library/${itemId}`);
  const group = page.getByRole("group", { name: "Your rating" });
  await expect(group.getByRole("radio")).toHaveCount(5);
  await expect(group.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(group.getByText("Not rated yet")).toBeVisible();

  await rateStars(page, itemId, 4);
  await expect(group.getByRole("radio", { name: "4 stars" })).toBeChecked();
  expect(await storedRating(page, itemId, title)).toBe(4);

  // The server remembers it: a fresh load shows the same stars.
  await page.reload();
  await expect(
    page
      .getByRole("group", { name: "Your rating" })
      .getByRole("radio", { name: "4 stars" }),
  ).toBeChecked();

  // The control has no accessibility violations once a rating is set.
  const results = await new AxeBuilder({ page })
    .include(".rating-control")
    .analyze();
  expect(results.violations).toEqual([]);

  // The collection grid shows it on the record's card.
  await page.goto(`/collection?q=${encodeURIComponent(title)}`);
  await expect(
    cardRating(page, itemId).getByRole("radio", { name: "4 stars" }),
  ).toBeChecked();
});

test("a rating is changed with the keyboard and then cleared", async ({
  page,
}) => {
  const { itemId, title } = await placeRecord(page, "wishlist");

  await page.goto(`/library/${itemId}`);
  const group = page.getByRole("group", { name: "Your rating" });
  await rateStars(page, itemId, 2);

  // Arrow keys move through the stars from the checked one.
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/library/${itemId}`) &&
      response.request().method() === "PATCH",
  );
  await group.getByRole("radio", { name: "2 stars" }).focus();
  await page.keyboard.press("ArrowRight");
  await saved;
  await expect(group.getByRole("radio", { name: "3 stars" })).toBeChecked();
  await expect.poll(() => storedRating(page, itemId, title)).toBe(3);

  await group.getByRole("button", { name: "Clear rating" }).click();
  await expect(group.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(group.getByText("Not rated yet")).toBeVisible();
  await expect.poll(() => storedRating(page, itemId, title)).toBeNull();
});

test("the shared album page rates the user's own record", async ({ page }) => {
  const { itemId, title } = await placeRecord(page, "collection");
  const listing = (await (
    await page.request.get(
      `/api/v1/library?list=collection&q=${encodeURIComponent(title)}`,
    )
  ).json()) as { items: Array<{ id: string; albumId?: string }> };
  const albumId = listing.items.find((item) => item.id === itemId)?.albumId;
  expect(albumId).toBeTruthy();

  await page.goto(`/albums/${albumId}`);
  await rateStars(page, itemId, 5);
  expect(await storedRating(page, itemId, title)).toBe(5);

  // The record's own page agrees, since there is one rating per saved record.
  await page.goto(`/library/${itemId}`);
  await expect(
    page
      .getByRole("group", { name: "Your rating" })
      .getByRole("radio", { name: "5 stars" }),
  ).toBeChecked();
});

test("a failed save returns the stars to the stored rating and says why", async ({
  page,
}) => {
  const { itemId, title } = await placeRecord(page, "collection");
  await page.goto(`/library/${itemId}`);
  await rateStars(page, itemId, 3);

  await page.route(`**/api/v1/library/${itemId}`, (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "internal",
              message: "The rating could not be saved.",
            },
          }),
        })
      : route.continue(),
  );
  await page
    .getByRole("group", { name: "Your rating" })
    .locator("label", { hasText: "1 star" })
    .click();

  // Scoped to the control: Next's route announcer is also an alert.
  await expect(
    page.getByRole("group", { name: "Your rating" }).getByRole("alert"),
  ).toContainText("The rating could not be saved.");
  await expect(
    page
      .getByRole("group", { name: "Your rating" })
      .getByRole("radio", { name: "3 stars" }),
  ).toBeChecked();
  expect(await storedRating(page, itemId, title)).toBe(3);
});

test("the API refuses a rating outside 1 to 5 and an unknown record", async ({
  page,
}) => {
  const { itemId, title } = await placeRecord(page, "collection");

  for (const rating of [0, 6, 2.5, "4"]) {
    const response = await page.request.patch(`/api/v1/library/${itemId}`, {
      data: { rating },
    });
    expect(response.status(), `rating ${JSON.stringify(rating)}`).toBe(400);
  }
  // An unknown record is not found rather than silently created.
  const missing = await page.request.patch(
    "/api/v1/library/00000000-0000-4000-8000-000000000000",
    { data: { rating: 3 } },
  );
  expect(missing.status()).toBe(404);
  // Nothing was stored by the refused requests.
  expect(await storedRating(page, itemId, title)).toBeNull();
});

test("rates a record straight from the collection and wishlist grids, and the chosen star clears it", async ({
  page,
}) => {
  const owned = await placeRecord(page, "collection");
  const wanted = await placeRecord(page, "wishlist");

  await page.goto(`/collection?q=${encodeURIComponent(owned.title)}`);
  await expect(
    cardRating(page, owned.itemId).getByRole("radio", { checked: true }),
  ).toHaveCount(0);
  await rateOnCard(page, owned.itemId, 3);
  await expect(
    cardRating(page, owned.itemId).getByRole("radio", { name: "3 stars" }),
  ).toBeChecked();
  expect(await storedRating(page, owned.itemId, owned.title)).toBe(3);

  // Clicking a card's stars rates the record without opening it.
  await expect(page).toHaveURL(/\/collection/);

  // The control has no accessibility violations on a grid card.
  const results = await new AxeBuilder({ page })
    .include(".library-card")
    .analyze();
  expect(results.violations).toEqual([]);

  // It is remembered across a reload, and the chosen star takes it back.
  await page.reload();
  await expect(
    cardRating(page, owned.itemId).getByRole("radio", { name: "3 stars" }),
  ).toBeChecked();
  await rateOnCard(page, owned.itemId, 3);
  await expect(
    cardRating(page, owned.itemId).getByRole("radio", { checked: true }),
  ).toHaveCount(0);
  await expect
    .poll(() => storedRating(page, owned.itemId, owned.title))
    .toBeNull();

  // The wishlist grid rates the same way.
  await page.goto(`/wishlist?q=${encodeURIComponent(wanted.title)}`);
  await rateOnCard(page, wanted.itemId, 5);
  await expect(
    cardRating(page, wanted.itemId).getByRole("radio", { name: "5 stars" }),
  ).toBeChecked();
  expect(await storedRating(page, wanted.itemId, wanted.title)).toBe(5);

  // And the record's own page shows what the card saved.
  await page.goto(`/library/${wanted.itemId}`);
  await expect(
    page
      .getByRole("group", { name: "Your rating" })
      .getByRole("radio", { name: "5 stars" }),
  ).toBeChecked();
});

test("rates an album from Discover without saving it, and the rating follows it across pages", async ({
  page,
}) => {
  const spotifyId = newSpotifyId();
  const title = `Discover Rating ${spotifyId.slice(0, 6)}`;
  await stubDiscoveryAlbum(page, spotifyId, title);

  await page.goto("/discover?q=rating");
  const group = { name: `Your rating of ${title}` };
  const card = page.getByRole("group", group);
  await expect(card.getByRole("radio")).toHaveCount(5);
  await expect(card.getByRole("radio", { checked: true })).toHaveCount(0);

  await rateAlbum(page, spotifyId, group, "4 stars");
  await expect(card.getByRole("radio", { name: "4 stars" })).toBeChecked();
  expect(await storedAlbumRating(page, spotifyId)).toBe(4);
  // Rating is not saving: the album is still in neither list.
  expect(await savedInLibrary(page, spotifyId)).toBe(0);

  // The stars are the same after a reload, from the server's answer.
  await page.reload();
  await expect(
    page.getByRole("group", group).getByRole("radio", { name: "4 stars" }),
  ).toBeChecked();

  const results = await new AxeBuilder({ page })
    .include(".discovery-album")
    .analyze();
  expect(results.violations).toEqual([]);

  // The album's own page shows it, and changes it.
  await page.goto(`/discover/albums/${spotifyId}`);
  const full = page.getByRole("group", { name: "Your rating" });
  await expect(full.getByRole("radio", { name: "4 stars" })).toBeChecked();
  await rateAlbum(page, spotifyId, { name: "Your rating" }, "2 stars");
  await expect(full.getByRole("radio", { name: "2 stars" })).toBeChecked();
  expect(await storedAlbumRating(page, spotifyId)).toBe(2);

  // Clearing takes it back to unrated, still unsaved.
  const cleared = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/v1/ratings/spotify-albums/${spotifyId}`) &&
      response.request().method() === "PUT",
  );
  await full.getByRole("button", { name: "Clear rating" }).click();
  expect((await cleared).ok()).toBe(true);
  await expect(full.getByRole("radio", { checked: true })).toHaveCount(0);
  expect(await storedAlbumRating(page, spotifyId)).toBeNull();
  expect(await savedInLibrary(page, spotifyId)).toBe(0);
});

test("rates an album from an artist's discography, and the chosen star clears it", async ({
  page,
}) => {
  const spotifyId = newSpotifyId();
  const title = `Discography Rating ${spotifyId.slice(0, 6)}`;
  await stubDiscoveryAlbum(page, spotifyId, title);

  await page.goto(`/discover/artists/${artistId}`);
  const group = { name: `Your rating of ${title}` };
  await rateAlbum(page, spotifyId, group, "5 stars");
  await expect(
    page.getByRole("group", group).getByRole("radio", { name: "5 stars" }),
  ).toBeChecked();
  expect(await storedAlbumRating(page, spotifyId)).toBe(5);

  await rateAlbum(page, spotifyId, group, "5 stars");
  await expect(
    page.getByRole("group", group).getByRole("radio", { checked: true }),
  ).toHaveCount(0);
  expect(await storedAlbumRating(page, spotifyId)).toBeNull();
});

test("a failed Discover save returns the stars to the stored rating and says why", async ({
  page,
}) => {
  const spotifyId = newSpotifyId();
  const title = `Failing Rating ${spotifyId.slice(0, 6)}`;
  await stubDiscoveryAlbum(page, spotifyId, title);

  await page.goto(`/discover/albums/${spotifyId}`);
  const full = page.getByRole("group", { name: "Your rating" });
  await rateAlbum(page, spotifyId, { name: "Your rating" }, "3 stars");

  await page.route(`**/api/v1/ratings/spotify-albums/${spotifyId}`, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "internal", message: "The rating could not be saved." },
      }),
    }),
  );
  await full.locator("label", { hasText: "1 star" }).click();
  await expect(full.getByRole("alert")).toContainText(
    "The rating could not be saved.",
  );
  await expect(full.getByRole("radio", { name: "3 stars" })).toBeChecked();
  expect(await storedAlbumRating(page, spotifyId)).toBe(3);
});

test("the album rating API stores one rating per album, idempotently, and refuses bad input", async ({
  page,
}) => {
  const spotifyId = newSpotifyId();
  const put = (rating: unknown, id = spotifyId) =>
    page.request.put(`/api/v1/ratings/spotify-albums/${id}`, {
      data: { rating },
    });

  expect(await storedAlbumRating(page, spotifyId)).toBeNull();
  for (const rating of [4, 4, 2]) {
    const response = await put(rating);
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({
      spotifyAlbumId: spotifyId,
      rating,
    });
  }
  expect(await storedAlbumRating(page, spotifyId)).toBe(2);
  // Clearing, and clearing again.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await put(null);
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({
      spotifyAlbumId: spotifyId,
      rating: null,
    });
  }
  expect(await storedAlbumRating(page, spotifyId)).toBeNull();

  for (const rating of [0, 6, 2.5, "4", undefined]) {
    expect((await put(rating)).status(), JSON.stringify(rating)).toBe(400);
  }
  const wrongId = await put(3, "not-a-spotify-id");
  expect(wrongId.status()).toBe(400);
  expect((await wrongId.json()).error.code).toBe("invalid_identifier");

  const noIds = await page.request.get("/api/v1/ratings/spotify-albums");
  expect(noIds.status()).toBe(400);
  expect((await noIds.json()).error.code).toBe("invalid_query");
});
