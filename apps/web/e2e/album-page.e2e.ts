import { randomUUID } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

import { buildE2eEnv } from "./env";

/**
 * The shared album page (ADR-0037): every saved record opens an album page that
 * is the same for everyone, with the signed-in user's own copy on top of it.
 *
 * Links are written straight into the e2e database. A linked album's official
 * details come from Spotify, so the one test that shows them needs real
 * credentials in .env and is skipped without them; the rest never depend on
 * the provider answering.
 */

const ALBUM_ID = "4sb0eMpDn3upAFfyi4q2rw";

async function withDatabase<T>(run: (client: Client) => Promise<T>) {
  const client = new Client({ connectionString: buildE2eEnv().DATABASE_URL });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function placeRecord(page: Page, artist: string, title: string) {
  const response = await page.request.post("/api/v1/library", {
    data: {
      artist,
      title,
      releaseYear: 2021,
      label: "Album Page Records",
      catalogNumber: "AP-001",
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
  const itemId = body.libraryItem.id;
  const listing = (await (
    await page.request.get(
      `/api/v1/library?list=collection&q=${encodeURIComponent(title)}`,
    )
  ).json()) as { items: Array<{ id: string; albumId?: string }> };
  const albumId = listing.items.find((item) => item.id === itemId)?.albumId;
  expect(albumId).toBeTruthy();
  return { itemId, albumId: albumId! };
}

function uniqueTitle() {
  return `Album Page ${randomUUID().slice(0, 8)}`;
}

test("a custom entry has a shared page with the user's own copy on it", async ({
  page,
}) => {
  const title = uniqueTitle();
  const { itemId, albumId } = await placeRecord(
    page,
    "Album Page Browser Test",
    title,
  );

  await page.goto(`/library/${itemId}`);
  await page.getByRole("link", { name: "Album page (custom entry)" }).click();
  await expect(page).toHaveURL(new RegExp(`/albums/${albumId}$`));

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(page.getByText("Custom entry", { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Your copy" })
      .getByText("In your collection"),
  ).toBeVisible();
  // The pressing recorded under the album is listed for everyone.
  await expect(
    page.getByRole("region", { name: "Pressings" }).getByText("AP-001"),
  ).toBeVisible();

  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  await page.getByRole("link", { name: "Open your record" }).click();
  await expect(page).toHaveURL(new RegExp(`/library/${itemId}$`));
});

test("a name variant of a linked album opens the oldest row's page", async ({
  page,
}) => {
  const older = await placeRecord(
    page,
    "Album Variant Browser Test",
    uniqueTitle(),
  );
  const newer = await placeRecord(
    page,
    "Album Variant Browser Test (Remastered)",
    uniqueTitle(),
  );
  // A made-up Spotify ID, unique to this run: only the link matters here.
  const spotifyId = randomUUID().replaceAll("-", "").slice(0, 22);
  await withDatabase(async (client) => {
    await client.query(
      `update core.albums
          set spotify_album_id = $2, official_checked_at = now(),
              created_at = case when id = $1 then now() - interval '1 day'
                                else created_at end
        where id = any($3::uuid[])`,
      [older.albumId, spotifyId, [older.albumId, newer.albumId]],
    );
  });

  await page.goto(`/albums/${newer.albumId}`);
  await expect(page).toHaveURL(new RegExp(`/albums/${older.albumId}$`));
  // Both of the user's records sit on the one page.
  await expect(
    page
      .getByRole("region", { name: "Your copy" })
      .getByRole("link", { name: "Open your record" }),
  ).toHaveCount(2);
});

test("a linked album shows Spotify's details with a link back to Spotify", async ({
  page,
}) => {
  buildE2eEnv(); // loads .env, so the check sees what the web server sees
  test.skip(
    !process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET,
    "Needs SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env: the page reads the linked album from Spotify.",
  );
  const { albumId } = await placeRecord(
    page,
    "Album Linked Browser Test",
    uniqueTitle(),
  );
  await withDatabase((client) =>
    client.query(
      `update core.albums
          set spotify_album_id = $2, official_checked_at = now()
        where id = $1`,
      [albumId, ALBUM_ID],
    ),
  );

  await page.goto(`/albums/${albumId}`);
  // The page may have redirected to an older row that carries the same ID.
  await expect(page).toHaveURL(/\/albums\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole("link", { name: "Open on Spotify" }),
  ).toHaveAttribute("href", `https://open.spotify.com/album/${ALBUM_ID}`);
  await expect(page.getByRole("region", { name: "Tracklist" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Your copy" })).toBeVisible();
});
