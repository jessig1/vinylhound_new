import { randomUUID } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

import { buildE2eEnv } from "./env";

/**
 * Discover before a search (ADR-0039): recommendations, and the user's ratings
 * and the community's favorites as rows that open for detail. The development
 * user is the only real account in this database, so other raters are inserted
 * directly and removed after each test. Album IDs are made up and nothing here
 * depends on Spotify naming them: they show as "Album details unavailable", and
 * the recommendations only have to settle into one of their states.
 */

const COMMUNITY_MIN_RATERS = 5;
const DEVELOPMENT_USER_ID = "00000000-0000-4000-8000-000000000001";
const RATER_PREFIX = "e2e-ratings-page-";

const COMMUNITY_FIGURES = /Community \d\.\d from \d+ ratings/;

// Spotify-shaped identifiers: 22 base-62 characters, never UUIDs.
const newSpotifyId = () => randomUUID().replaceAll("-", "").slice(0, 22);

async function withDatabase<T>(run: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: buildE2eEnv().DATABASE_URL });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Removes the development user's ratings and every rater this spec made. */
async function resetRatings() {
  await withDatabase(async (client) => {
    await client.query("delete from core.album_ratings where user_id = $1", [
      DEVELOPMENT_USER_ID,
    ]);
    await client.query("delete from core.users where clerk_user_id like $1", [
      `${RATER_PREFIX}%`,
    ]);
  });
}

/** Adds `ratings.length` other people, each rating the album as given. */
async function addRaters(spotifyAlbumId: string, ratings: number[]) {
  const ids: string[] = [];
  await withDatabase(async (client) => {
    for (const rating of ratings) {
      const user = await client.query<{ id: string }>(
        "insert into core.users (clerk_user_id) values ($1) returning id",
        [`${RATER_PREFIX}${randomUUID()}`],
      );
      const id = user.rows[0]!.id;
      ids.push(id);
      await client.query(
        `insert into core.album_ratings (user_id, spotify_album_id, rating)
         values ($1, $2, $3)`,
        [id, spotifyAlbumId, rating],
      );
    }
  });
  return ids;
}

async function rate(page: Page, spotifyAlbumId: string, rating: number) {
  const response = await page.request.put(
    `/api/v1/ratings/spotify-albums/${spotifyAlbumId}`,
    { data: { rating } },
  );
  expect(response.ok()).toBe(true);
}

/** One of the rows that open: its heading, and the detail inside it. */
function row(page: Page, title: string) {
  const panel = page.locator("details.insight-panel", {
    has: page.getByRole("heading", { name: title }),
  });
  return {
    panel,
    summary: panel.locator("> summary"),
    body: panel.locator(".insight-panel__body"),
  };
}

/** Waits for the recommendations, which stream in after the rest of the page. */
async function recommendationsSettled(page: Page) {
  const section = page.getByRole("region", { name: "Recommended for you" });
  await expect(section).toBeVisible();
  await expect(section.getByText(/Finding albums you might like/)).toHaveCount(
    0,
  );
  return section;
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).include("main").analyze();
  expect(results.violations).toEqual([]);
}

test.describe("Discover ratings and recommendations", () => {
  test.beforeEach(resetRatings);
  test.afterEach(resetRatings);

  test("says how to start when nothing is rated", async ({ page }) => {
    await page.goto("/discover");
    await recommendationsSettled(page);

    const yours = row(page, "Your ratings");
    await expect(yours.summary).toContainText("Nothing rated yet");
    await expect(yours.body).toBeHidden();
    await yours.summary.click();
    await expect(
      yours.body.getByRole("link", { name: "collection" }),
    ).toBeVisible();

    const community = row(page, "Community favorites");
    await expect(community.summary).toContainText("Not enough ratings yet");
    await community.summary.click();
    await expect(community.body).toContainText(
      `at least ${COMMUNITY_MIN_RATERS} people`,
    );
  });

  test("sums up the user's ratings in a line and opens for the detail", async ({
    page,
  }) => {
    await rate(page, newSpotifyId(), 5);
    await rate(page, newSpotifyId(), 4);
    await rate(page, newSpotifyId(), 2);

    await page.goto("/discover");
    const yours = row(page, "Your ratings");
    await expect(yours.summary).toContainText("3 albums · 3.7 average");
    await expect(yours.body).toBeHidden();

    // It opens from the keyboard as well as with a click.
    await yours.summary.focus();
    await page.keyboard.press("Enter");
    const spread = yours.body.getByRole("list", {
      name: "Albums by your rating",
    });
    await expect(spread).toBeVisible();
    const rows = await spread
      .locator("li")
      .evaluateAll((items) =>
        items.map((item) => [
          item.querySelector("span")?.textContent?.trim(),
          item
            .querySelector(".ratings-distribution__count")
            ?.textContent?.trim(),
        ]),
      );
    expect(rows).toEqual([
      ["5 stars", "1"],
      ["4 stars", "1"],
      ["3 stars", "0"],
      ["2 stars", "1"],
      ["1 star", "0"],
    ]);
    await expect(
      yours.body
        .getByRole("list", { name: "Your highest rated" })
        .getByRole("listitem"),
    ).toHaveCount(3);

    await yours.summary.click();
    await expect(yours.body).toBeHidden();
  });

  test("shows a community average only from five raters, and never who", async ({
    page,
  }) => {
    const albumId = newSpotifyId();
    const others = await addRaters(albumId, [4, 4, 4]);
    await rate(page, albumId, 5);

    // Three others and the user are four people: below the line, nothing shows.
    await page.goto("/discover");
    const community = row(page, "Community favorites");
    await expect(community.summary).toContainText("Not enough ratings yet");
    await recommendationsSettled(page);
    expect(await page.content()).not.toMatch(COMMUNITY_FIGURES);

    // The fifth rating brings the album over the line: 5 people, averaging 4.2.
    others.push(...(await addRaters(albumId, [4])));
    await page.reload();
    await expect(community.summary).toContainText("1 album");
    await community.summary.click();
    const tile = community.body.getByRole("listitem").filter({
      has: page.locator(`a[href="/discover/albums/${albumId}"]`),
    });
    await expect(tile).toContainText("Community 4.2 from 5 ratings");
    await expect(tile).toContainText("Your rating");

    // The average is all anyone learns: no other rater's ID is in the page.
    await recommendationsSettled(page);
    const html = await page.content();
    for (const id of others) expect(html).not.toContain(id);
    expect(html).not.toContain(RATER_PREFIX);
    await row(page, "Your ratings").summary.click();
    await expectAccessible(page);

    // Clearing the user's rating leaves four raters: the figures disappear.
    const cleared = await page.request.put(
      `/api/v1/ratings/spotify-albums/${albumId}`,
      { data: { rating: null } },
    );
    expect(cleared.ok()).toBe(true);
    await page.reload();
    await expect(community.summary).toContainText("Not enough ratings yet");
  });

  test("gives way to a search, whose albums show their genres, and comes back", async ({
    page,
  }) => {
    const albumId = newSpotifyId();
    await page.route("**/api/v1/discovery/search?**", (route) =>
      route.fulfill({
        json: {
          query: "genre test",
          type: "all",
          artists: [],
          albums: [
            {
              id: albumId,
              title: "Genre Album",
              artist: "Genre Artist",
              artistIds: [],
              albumType: "album",
              releaseDate: "2001-01-01",
              releaseYear: 2001,
              totalTracks: 8,
              coverUrl: null,
              externalUrl: `https://open.spotify.com/album/${albumId}`,
              genres: ["stoner rock", "doom metal", "space rock"],
            },
          ],
          tracks: [],
        },
      }),
    );

    await page.goto("/discover");
    const heading = page.getByRole("heading", { name: "Your ratings" });
    await expect(heading).toBeVisible();

    const input = page.getByLabel("Search artists, albums, and tracks");
    const clear = page.getByRole("button", { name: "Clear search" });
    await expect(async () => {
      await input.fill("");
      await input.fill("genre test");
      await expect(clear).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await expect(page.getByText("stoner rock, doom metal")).toBeVisible();
    await expect(heading).toHaveCount(0);
    await expect(page).toHaveURL(/q=genre/);

    await clear.click();
    await expect(heading).toBeVisible();
    await expect(page.getByText("Genre Album")).toHaveCount(0);
  });

  test("replaces the old Ratings page, inside the app's navigation", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/ratings");
    await expect(page).toHaveURL(/\/discover$/);
    await expect(
      page.getByRole("navigation", {
        name: isMobile ? "Mobile navigation" : "Main navigation",
      }),
    ).toBeVisible();
    await recommendationsSettled(page);
    await expectAccessible(page);
  });
});
