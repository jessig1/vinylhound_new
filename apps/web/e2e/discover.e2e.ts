import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

// Spotify-shaped identifiers: 22 base-62 characters, never UUIDs.
const milesId = "0kbYTNQb4Pb1rPbbaF0pT4";
const kindOfBlueId = "1weenld61qoidwYuZ1GESA";
const sketchesId = "4weenld61qoidwYuZ1GESA";
const soWhatId = "7q3kkfAVpmcZ8g6JUThi3o";

const artist = {
  id: milesId,
  name: "Miles Davis",
  imageUrl: null,
  genres: ["jazz", "bebop"],
  popularity: 74,
  externalUrl: `https://open.spotify.com/artist/${milesId}`,
};

const kindOfBlue = {
  id: kindOfBlueId,
  title: "Kind of Blue",
  artist: "Miles Davis",
  artistIds: [milesId],
  albumType: "album" as const,
  releaseDate: "1959-08-17",
  releaseYear: 1959,
  totalTracks: 5,
  coverUrl: null,
  externalUrl: `https://open.spotify.com/album/${kindOfBlueId}`,
};

const sketches = {
  ...kindOfBlue,
  id: sketchesId,
  title: "Sketches of Spain",
  releaseDate: "1960-07-18",
  releaseYear: 1960,
  externalUrl: `https://open.spotify.com/album/${sketchesId}`,
};

const soWhat = {
  id: soWhatId,
  title: "So What",
  artist: "Miles Davis",
  albumId: kindOfBlueId,
  albumTitle: "Kind of Blue",
  coverUrl: null,
  durationMs: 562_000,
  trackNumber: 1,
  discNumber: 1,
  externalUrl: `https://open.spotify.com/track/${soWhatId}`,
};

const albumDetail = {
  ...kindOfBlue,
  label: "Columbia",
  barcode: "888880668875",
  genres: ["jazz"],
  tracks: [soWhat],
};

/**
 * Never reaches the real Spotify API, matching `scan-flow.e2e.ts`'s existing
 * convention of stubbing every provider call in CI.
 */
async function stubDiscovery(
  page: Page,
  overrides: {
    search?: unknown;
    artist?: unknown;
    album?: unknown;
  } = {},
) {
  await page.route("**/api/v1/discovery/search?**", (route) =>
    route.fulfill({
      json: overrides.search ?? {
        query: "miles davis",
        type: "all",
        artists: [artist],
        albums: [kindOfBlue],
        tracks: [soWhat],
      },
    }),
  );
  await page.route(`**/api/v1/discovery/artists/${milesId}`, (route) =>
    route.fulfill({
      json: overrides.artist ?? {
        artist,
        albums: [sketches, kindOfBlue],
      },
    }),
  );
  await page.route(`**/api/v1/discovery/albums/${kindOfBlueId}`, (route) =>
    route.fulfill({ json: overrides.album ?? { album: albumDetail } }),
  );
}

/**
 * Types a query once React owns the box. The clear button is rendered from
 * React state alone, so its appearance proves the keystrokes were seen. On
 * mobile WebKit a fill straight after `goto` lands before hydration, and
 * React then adopts the DOM's value as its baseline, so re-filling the same
 * text is not a change it reports; each retry clears first so that, once
 * hydrated, the fill is a real change.
 */
async function search(page: Page, query: string) {
  const input = page.getByLabel("Search artists, albums, and tracks");
  await expect(async () => {
    await input.fill("");
    await input.fill(query);
    await expect(
      page.getByRole("button", { name: "Clear search" }),
    ).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

test("dashboard suggests artists and albums as you type and hands off to Discover", async ({
  page,
}) => {
  await stubDiscovery(page);

  await page.goto("/dashboard");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("link", { name: "Scan an album" }),
  ).toHaveAttribute("href", "/scan");
  await expect(
    page.getByRole("navigation").getByRole("link", { name: "Discover" }),
  ).toBeVisible();

  const input = main.getByLabel("Search artists or albums");
  await expect(async () => {
    await input.fill("");
    await input.fill("miles davis");
    await expect(
      page.getByRole("button", { name: "Clear search" }),
    ).toBeVisible({ timeout: 1_000 });
  }).toPass();

  // An artist suggestion opens its discography; an album can be saved from
  // the panel itself or opened for detail.
  const suggestions = page.getByLabel("Suggestions");
  await expect(
    suggestions.locator(`a[href^="/discover/artists/${milesId}"]`),
  ).toBeVisible();
  await expect(
    suggestions.locator(`a[href^="/discover/albums/${kindOfBlueId}"]`),
  ).toBeVisible();
  await expect(
    suggestions.getByRole("button", { name: "Add Kind of Blue to wishlist" }),
  ).toBeVisible();
  await expect(
    suggestions.getByRole("button", {
      name: "Add Kind of Blue to collection",
    }),
  ).toBeVisible();

  await suggestions
    .getByRole("link", { name: "See all results for “miles davis”" })
    .click();
  await expect(page).toHaveURL(/\/discover\?q=miles(%20|\+)davis/);

  await expect(page.getByRole("heading", { name: "Artists" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tracks" })).toBeVisible();
  await expect(page.getByText("3 results for “miles davis”.")).toBeVisible();
  await expect(page.getByText("9:22")).toBeVisible();

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});

test("keeps the query in the URL so a search can be shared and reopened", async ({
  page,
}) => {
  await stubDiscovery(page);

  await page.goto("/discover");
  await search(page, "miles davis");
  await expect(page).toHaveURL(/\/discover\?q=miles%20davis/);

  // Reopening that URL restores the search rather than an empty page.
  await page.goto("/discover?q=miles%20davis");
  await expect(
    page.getByLabel("Search artists, albums, and tracks"),
  ).toHaveValue("miles davis");
  await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();
});

test("walks search to artist discography to album tracklist", async ({
  page,
}) => {
  await stubDiscovery(page);

  await page.goto("/discover?q=miles%20davis");
  await page
    .getByRole("link", { name: /Miles Davis/ })
    .first()
    .click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Miles Davis" }),
  ).toBeVisible();
  // Newest first, grouped by release type rather than one flat list.
  await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();
  await expect(page.getByText("2 releases")).toBeVisible();

  await page.getByRole("link", { name: /Kind of Blue/ }).click();

  await expect(
    page.getByRole("heading", { level: 1, name: "Kind of Blue" }),
  ).toBeVisible();
  await expect(page.getByText("So What")).toBeVisible();
  // The label reaches the page from the album lookup, shown as its own fact.
  await expect(
    page.getByRole("definition").filter({ hasText: "Columbia" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Open on Spotify" }),
  ).toHaveAttribute("href", albumDetail.externalUrl);

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});

test("saves a discovered album to the library and says what it cannot prove", async ({
  page,
}) => {
  await stubDiscovery(page);

  let placed: Record<string, unknown> | null = null;
  await page.route("**/api/v1/library", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    placed = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({
      status: 201,
      json: {
        release: {
          id: "11111111-1111-4111-8111-111111111111",
          artist: "Miles Davis",
          title: "Kind of Blue",
          releaseYear: 1959,
          label: "Columbia",
          catalogNumber: null,
          barcode: "888880668875",
          releaseDate: "1959-08-17",
          country: null,
          format: null,
          packaging: null,
          releaseStatus: null,
          catalogReference: {
            provider: "spotify",
            releaseGroupId: kindOfBlueId,
            releaseId: null,
            sourceUrl: albumDetail.externalUrl,
            fetchedAt: "2026-09-11T12:00:00.000Z",
          },
        },
        libraryItem: {
          id: "22222222-2222-4222-8222-222222222222",
          list: "collection",
          notes: null,
          copy: null,
        },
        placedAt: "2026-09-11T12:00:00.000Z",
      },
    });
  });

  await page.goto(`/discover/albums/${kindOfBlueId}`);

  // The page states plainly that a streaming match is not pressing evidence.
  await expect(
    page.getByText(/Spotify identifies the album, never the pressing/),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add to collection" }).click();
  await expect(page.getByText(/Saved to your collection/)).toBeVisible();

  // The saved record must not invent pressing fields Spotify cannot answer,
  // and its reference must not claim a pressing.
  expect(placed).toMatchObject({
    artist: "Miles Davis",
    title: "Kind of Blue",
    label: "Columbia",
    barcode: "888880668875",
    catalogNumber: null,
    country: null,
    format: null,
    packaging: null,
    releaseStatus: null,
    list: "collection",
    catalogReference: { provider: "spotify", releaseId: null },
  });
});

const savedItemId = "22222222-2222-4222-8222-222222222222";

type SavedRow = {
  spotifyAlbumId: string;
  itemId: string;
  list: "collection" | "wishlist";
  copyCount: number;
};

/**
 * A stand-in for the signed-in user's library: `GET /library/spotify-albums`
 * answers from `saved`, a save adds to it and a delete takes from it, so a page
 * sees the consequences of its own clicks the way it would against the server.
 */
async function stubLibrary(page: Page, saved: SavedRow[]) {
  const calls = { placed: [] as unknown[], deleted: [] as string[] };

  await page.route("**/api/v1/library", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const body = route.request().postDataJSON() as {
      list: "collection" | "wishlist";
      catalogReference: { releaseGroupId: string };
    };
    calls.placed.push(body);
    const spotifyAlbumId = body.catalogReference.releaseGroupId;
    const existing = saved.find((row) => row.spotifyAlbumId === spotifyAlbumId);
    if (existing) {
      // Owning outranks wanting: a collection save promotes a wishlist record.
      if (body.list === "collection") existing.list = "collection";
    } else {
      saved.push({
        spotifyAlbumId,
        itemId: savedItemId,
        list: body.list,
        copyCount: 0,
      });
    }
    const row = saved.find((item) => item.spotifyAlbumId === spotifyAlbumId)!;
    return route.fulfill({
      status: 201,
      json: {
        release: {
          id: "11111111-1111-4111-8111-111111111111",
          artist: "Miles Davis",
          title: "Kind of Blue",
          releaseYear: 1959,
          label: "Columbia",
          catalogNumber: null,
          barcode: "888880668875",
          releaseDate: "1959-08-17",
          country: null,
          format: null,
          packaging: null,
          releaseStatus: null,
          catalogReference: {
            provider: "spotify",
            releaseGroupId: spotifyAlbumId,
            releaseId: null,
            sourceUrl: albumDetail.externalUrl,
            fetchedAt: "2026-09-11T12:00:00.000Z",
          },
        },
        libraryItem: {
          id: row.itemId,
          list: row.list,
          notes: null,
          copy: null,
        },
        placedAt: "2026-09-11T12:00:00.000Z",
      },
    });
  });

  await page.route("**/api/v1/library/**", async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (
      request.method() === "GET" &&
      pathname === "/api/v1/library/spotify-albums"
    ) {
      const ids = (searchParams.get("ids") ?? "").split(",");
      return route.fulfill({
        json: {
          saved: saved.filter((row) => ids.includes(row.spotifyAlbumId)),
        },
      });
    }
    if (request.method() === "DELETE") {
      const itemId = pathname.split("/").pop()!;
      calls.deleted.push(itemId);
      const index = saved.findIndex((row) => row.itemId === itemId);
      if (index >= 0) saved.splice(index, 1);
      return route.fulfill({ json: { id: itemId } });
    }
    return route.continue();
  });

  return calls;
}

test("removes a saved album from the results page and keeps the others addable", async ({
  page,
}) => {
  await stubDiscovery(page, {
    search: {
      query: "miles",
      type: "all",
      artists: [],
      albums: [kindOfBlue, sketches],
      tracks: [],
    },
  });
  const calls = await stubLibrary(page, [
    {
      spotifyAlbumId: kindOfBlueId,
      itemId: savedItemId,
      list: "collection",
      copyCount: 1,
    },
  ]);

  await page.goto("/discover?q=miles");

  // What is saved offers removal; what is not still offers both lists.
  const remove = page.getByRole("button", {
    name: "Remove Kind of Blue from collection",
  });
  await expect(remove).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add Kind of Blue to collection" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add Sketches of Spain to wishlist" }),
  ).toBeVisible();

  // Removal asks first, and says what goes with the record.
  await remove.click();
  await expect(
    page.getByText("Remove from your collection along with its copy?"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Keep it" }).click();
  expect(calls.deleted).toEqual([]);

  await remove.click();
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await expect(
    page.getByRole("button", { name: "Add Kind of Blue to collection" }),
  ).toBeVisible();
  expect(calls.deleted).toEqual([savedItemId]);

  // The card still opens the album.
  await expect(
    page.locator(`a[href^="/discover/albums/${kindOfBlueId}"]`).first(),
  ).toBeVisible();
});

test("adds to the wishlist, then moves the album to the collection or removes it", async ({
  page,
}) => {
  await stubDiscovery(page);
  const calls = await stubLibrary(page, []);

  await page.goto(`/discover/albums/${kindOfBlueId}`);
  await page.getByRole("button", { name: "Add to wishlist" }).click();
  await expect(page.getByText(/Saved to your wishlist/)).toBeVisible();
  expect(calls.placed).toMatchObject([{ list: "wishlist" }]);

  // A wishlist album can become owned, or go; it cannot be added twice.
  await expect(
    page.getByRole("button", { name: "Add to wishlist" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Move to collection" }).click();
  await expect(
    page.getByRole("button", { name: "Remove from collection" }),
  ).toBeVisible();
  expect(calls.placed).toMatchObject([
    { list: "wishlist" },
    { list: "collection" },
  ]);

  // Back on the page later, the album is still recognised as saved.
  await page.reload();
  await page.getByRole("button", { name: "Remove from collection" }).click();
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await expect(
    page.getByRole("button", { name: "Add to collection" }),
  ).toBeVisible();
  expect(calls.deleted).toEqual([savedItemId]);
});

test("adds and removes from the dashboard suggestions without leaving the page", async ({
  page,
}) => {
  await stubDiscovery(page);
  const calls = await stubLibrary(page, []);

  await page.goto("/dashboard");
  const input = page.getByRole("main").getByLabel("Search artists or albums");
  await expect(async () => {
    await input.fill("");
    await input.fill("miles davis");
    await expect(
      page.getByRole("button", { name: "Clear search" }),
    ).toBeVisible({ timeout: 1_000 });
  }).toPass();

  const suggestions = page.getByLabel("Suggestions");
  await suggestions
    .getByRole("button", { name: "Add Kind of Blue to collection" })
    .click();
  await expect(suggestions.getByText("In your collection")).toBeVisible();
  expect(calls.placed).toMatchObject([{ list: "collection" }]);

  await suggestions
    .getByRole("button", { name: "Remove Kind of Blue from collection" })
    .click();
  await suggestions.getByRole("button", { name: "Yes, remove" }).click();
  await expect(
    suggestions.getByRole("button", { name: "Add Kind of Blue to wishlist" }),
  ).toBeVisible();
  expect(calls.deleted).toEqual([savedItemId]);
  await expect(page).toHaveURL(/\/dashboard/);
});

test("offers a retry when Spotify fails once, instead of leaving a dead end", async ({
  page,
}) => {
  await stubDiscovery(page);
  await stubLibrary(page, []);

  // The album page's first lookup fails the way a flaky upstream does.
  let attempts = 0;
  await page.route(`**/api/v1/discovery/albums/${kindOfBlueId}`, (route) => {
    attempts += 1;
    if (attempts === 1) {
      return route.fulfill({
        status: 502,
        json: {
          error: {
            code: "discovery_provider_unavailable",
            message: "Spotify could not be reached.",
            requestId: "00000000-0000-4000-8000-000000000000",
          },
        },
      });
    }
    return route.fulfill({ json: { album: albumDetail } });
  });

  await page.goto(`/discover/albums/${kindOfBlueId}`);
  await expect(page.getByText("Spotify could not be reached.")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Kind of Blue" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add to collection" }),
  ).toBeVisible();
});

test("keeps the buttons usable after a failed save so it can be tried again", async ({
  page,
}) => {
  await stubDiscovery(page, {
    search: {
      query: "miles",
      type: "all",
      artists: [],
      albums: [kindOfBlue],
      tracks: [],
    },
  });
  const calls = await stubLibrary(page, []);

  // The detail read that a save needs fails once, then recovers.
  let attempts = 0;
  await page.route(`**/api/v1/discovery/albums/${kindOfBlueId}`, (route) => {
    attempts += 1;
    return attempts === 1
      ? route.fulfill({
          status: 502,
          json: {
            error: {
              code: "discovery_provider_unavailable",
              message: "Spotify could not be reached.",
              requestId: "00000000-0000-4000-8000-000000000000",
            },
          },
        })
      : route.fulfill({ json: { album: albumDetail } });
  });

  await page.goto("/discover?q=miles");
  const add = page.getByRole("button", {
    name: "Add Kind of Blue to collection",
  });
  await add.click();
  await expect(page.getByText("Spotify could not be reached.")).toBeVisible();
  expect(calls.placed).toEqual([]);

  await add.click();
  await expect(
    page.getByRole("button", { name: "Remove Kind of Blue from collection" }),
  ).toBeVisible();
  await expect(page.getByText("Spotify could not be reached.")).toHaveCount(0);
  expect(calls.placed).toHaveLength(1);
});

test("quick-adds and removes albums from an artist's discography", async ({
  page,
}) => {
  await stubDiscovery(page);
  const calls = await stubLibrary(page, [
    {
      spotifyAlbumId: kindOfBlueId,
      itemId: savedItemId,
      list: "collection",
      copyCount: 0,
    },
  ]);

  // Saving reads the album's own page first, so the second release needs one.
  await page.route(`**/api/v1/discovery/albums/${sketchesId}`, (route) =>
    route.fulfill({
      json: {
        album: {
          ...albumDetail,
          id: sketchesId,
          title: "Sketches of Spain",
          releaseDate: "1960-07-18",
          releaseYear: 1960,
          externalUrl: sketches.externalUrl,
          tracks: [],
        },
      },
    }),
  );

  await page.goto(`/discover/artists/${milesId}`);

  // Every release shows where it stands: saved ones offer removal.
  await expect(
    page.getByRole("button", { name: "Remove Kind of Blue from collection" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Add Sketches of Spain to collection" }),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Add Sketches of Spain to wishlist" })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Remove Sketches of Spain from wishlist",
    }),
  ).toBeVisible();
  expect(calls.placed).toMatchObject([
    { list: "wishlist", title: "Sketches of Spain" },
  ]);

  await page
    .getByRole("button", { name: "Remove Kind of Blue from collection" })
    .click();
  await page.getByRole("button", { name: "Yes, remove" }).click();
  await expect(
    page.getByRole("button", { name: "Add Kind of Blue to collection" }),
  ).toBeVisible();
  expect(calls.deleted).toEqual([savedItemId]);

  // Adding never navigates away from the discography.
  await expect(page).toHaveURL(new RegExp(`/discover/artists/${milesId}$`));
});

test("an album's back link returns to wherever it was opened from", async ({
  page,
}) => {
  await stubDiscovery(page);
  await stubLibrary(page, []);

  // Search results → album → back to the same search.
  await page.goto("/discover?q=miles%20davis");
  await page
    .locator(`a[href*="/discover/albums/${kindOfBlueId}"]`)
    .first()
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Kind of Blue" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to search results" }).click();
  await expect(page).toHaveURL(/\/discover\?q=miles(%20|\+)davis$/);
  await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();

  // Search → artist → album: each page backs out one step.
  await page.locator(`a[href*="/discover/artists/${milesId}"]`).first().click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Miles Davis" }),
  ).toBeVisible();
  await page
    .locator(`a[href*="/discover/albums/${kindOfBlueId}"]`)
    .first()
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Kind of Blue" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to discography" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Miles Davis" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Back to search results" }).click();
  await expect(page).toHaveURL(/\/discover\?q=miles(%20|\+)davis$/);

  // Reload keeps the way back, because it lives in the address.
  await page
    .locator(`a[href*="/discover/albums/${kindOfBlueId}"]`)
    .first()
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Kind of Blue" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Back to search results" }),
  ).toBeVisible();
});

test("back from an album opened on the dashboard returns to the dashboard", async ({
  page,
}) => {
  await stubDiscovery(page);
  await stubLibrary(page, []);

  await page.goto("/dashboard");
  const input = page.getByRole("main").getByLabel("Search artists or albums");
  await expect(async () => {
    await input.fill("");
    await input.fill("miles davis");
    await expect(
      page.getByRole("button", { name: "Clear search" }),
    ).toBeVisible({ timeout: 1_000 });
  }).toPass();

  await page
    .getByLabel("Suggestions")
    .locator(`a[href*="/discover/albums/${kindOfBlueId}"]`)
    .click();
  await page.getByRole("link", { name: "Back to dashboard" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("opening an album directly, or with a link that is not ours, backs out to search", async ({
  page,
}) => {
  await stubDiscovery(page);
  await stubLibrary(page, []);

  await page.goto(`/discover/albums/${kindOfBlueId}`);
  await expect(
    page.getByRole("link", { name: "Back to search" }),
  ).toHaveAttribute("href", "/discover");

  // A crafted address must never turn the back link into a way off the site.
  for (const hostile of [
    "https://evil.example/phish",
    "//evil.example",
    "javascript:alert(1)",
    "/account",
  ]) {
    await page.goto(
      `/discover/albums/${kindOfBlueId}?from=${encodeURIComponent(hostile)}`,
    );
    await expect(
      page.getByRole("link", { name: "Back to search" }),
      hostile,
    ).toHaveAttribute("href", "/discover");
  }
});

test("explains an unconfigured deployment instead of showing an error", async ({
  page,
}) => {
  await page.route("**/api/v1/discovery/search?**", (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: {
          code: "discovery_not_configured",
          message: "Discovery is not configured for this deployment.",
          requestId: "00000000-0000-4000-8000-000000000000",
        },
      },
    }),
  );

  await page.goto("/discover");
  await search(page, "miles");

  // The server's own explanation is shown, not fixed copy: "no credentials
  // configured" and "Spotify refused these credentials" need different fixes.
  await expect(
    page.getByText(/Discovery is not configured for this deployment/),
  ).toBeVisible();
});

test("reports an empty result set without treating it as a failure", async ({
  page,
}) => {
  await stubDiscovery(page, {
    search: {
      query: "nothing at all",
      type: "all",
      artists: [],
      albums: [],
      tracks: [],
    },
  });

  await page.goto("/discover");
  await search(page, "nothing at all");

  await expect(page.getByText(/Nothing found for/)).toBeVisible();
});
