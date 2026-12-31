# Session handoff

Updated 2026-12-31. Follow [AGENTS.md](../AGENTS.md#multi-agent-handoff).

## Scan history actions handoff

- **Uncommitted on `main`, no task ID.** Every row on `/scans` can now be added
  to the collection or wishlist, or dismissed, in place; before, only the
  dashboard's rows could. Both use
  [`scan-activity-row.tsx`](../apps/web/src/app/dashboard/scan-activity-row.tsx);
  phones get one line of bordered 44px buttons. See
  [product behavior](PRODUCT.md#confirm-and-organize). No API or schema change.
- The row now remembers a save until the worker links the record (ADR-0028);
  before, a refresh in that gap brought the add buttons back.
- Run: typecheck, ESLint, Prettier, 732 unit tests, and on a production build
  (mobile and desktop Chromium) the new
  [`scan-history`](../apps/web/e2e/scan-history.e2e.ts), scan-flow and
  accessibility specs: 56 of 58, failing only on the dashboard `aria-expanded`
  issue below. Not run: Firefox, WebKit, a physical phone, CI.
- Not built: undoing a dismissal (the API cannot reverse it), and Dismiss on the
  batch review page, which still offers "Wrong album" only.

## Star ratings handoff

- **Committed on `main` in `05d5e01`, no task ID**, together with the
  add/remove work below. Rate an album 1 to 5 stars, and clear it, from a card on
  the collection and wishlist grids, a record's page, the shared album page and
  Discover (result cards, an artist's albums, an album's page), **without
  saving the album first**. A rating is one per album per user, so every
  pressing and page shows the same stars. Design:
  [ADR-0038](decisions/0038-album-star-ratings.md), accepted for the data model
  (the maintainer chose "rate without saving"); its details are unreviewed. See
  [product behavior](PRODUCT.md#confirm-and-organize) and
  [API](API.md#library-endpoints).
- Migration 029 adds `library_items.rating` (kept for custom entries and
  records whose official album is hidden); migration 030 adds
  `core.album_ratings` and moves existing record ratings on linked albums up to
  it. The local development database is migrated through 030, which moved the
  maintainer's own 4-star Omens rating to album level; any other one needs
  `npm run db:migrate` or the library pages error. A `db:migrate` from a shell
  that has not exported throwaway-database URLs migrates `.env`'s database:
  that is how 030 reached the dev database a step early.
- Run this session: typecheck, Prettier and ESLint on every changed file, all
  697 unit tests, `check:contracts` (passes; it reports the two
  `UpdateLibraryItemSchema` rating fixtures as rejected by `08b0a25`, which
  matters only during a rolling deploy), `check:docs`, all 120 database
  integration tests (11 new; isolated database, dropped after), migration 030's
  backfill and Down checked on seeded rows (latest pressing wins, hidden-link and
  custom records keep theirs), the new
  [`rating.e2e.ts`](../apps/web/e2e/rating.e2e.ts) 20 of 20 on desktop and
  mobile Chromium, and screenshots of the grid, Discover cards and album page.
  The CSV header in `library-pagination.e2e.ts` now includes `rating` (the
  earlier phase had missed it).
- Not run: `npm run build`, the full e2e matrix, CI. The e2e harness's own
  `next build` died twice with `Fatal process out of memory: Zone` during its
  type-check while the machine had about 4 GB of commit headroom; web `tsc` alone
  passes, so I believe it is memory pressure, but I did not prove that against a
  clean HEAD. The specs ran against a temporary dev server on :3100 and the e2e
  database. In that run the neighbouring specs failed only on the three
  failures listed under the next section, and on `discover.e2e.ts` "offers a
  retry when Spotify fails once": the dev server's React strict mode runs the
  page's fetch effect twice, so the stub's single failure is spent on the
  aborted first request. I did not run it against a production build.
- Known edge: a record saved from Discover reads its album's rating only once
  the album's Spotify link is verified (normally on its first listing). Rating
  that record in the meantime stores the number on the record, and the album's
  own rating hides it after the link exists.
- Not built: rating from the dashboard's search suggestions (rows too small for
  24px targets), sorting or filtering by rating.

## Discover recommendations handoff

- **Committed on `main` in `05d5e01`, no task ID**.
  Without a search, **Discover** shows six recommended albums, each with a "Why
  this?", a "Show more", and "Your ratings" and "Community favorites" as rows that
  open on click. The short-lived Ratings page is gone: `/ratings` redirects and
  its sidebar item is removed. Album cards and pages show genres.
  [ADR-0039](decisions/0039-community-album-ratings.md) is _proposed_ and holds
  the design. Migration 031 is applied to the dev and e2e databases.
- **Needs maintainer review**: the scoring weights and the reserved community
  place (judgment, not measured), and the
  [privacy notice](../apps/web/src/app/privacy/page.tsx). Ratings count
  anonymously toward averages and recommendations, and **no opt-out exists**.
- Community figures need five raters per album, so they change nothing visible
  until then. Spotify returns no genres for albums; these are the artist's.
- The former `discover/page.tsx` client page is now
  [`discover-search.tsx`](../apps/web/src/app/discover/discover-search.tsx),
  including the other agent's edits; `page.tsx` is a server
  component. Also shared: `globals.css`, `spotify-discovery.ts`,
  `library-repository.ts`, `schema.integration.ts`.
- Run: typecheck (root and web), ESLint, Prettier, 732 unit tests,
  `check:contracts`, `check:docs`, 126 database integration tests (throwaway
  database, dropped). On a dev server, desktop and mobile Chromium: the
  [`discover-insights`](../apps/web/e2e/discover-insights.e2e.ts), discover and
  rating specs, 58 passed and 2 failed (the strict-mode retry spec described
  above); accessibility failed only on the dashboard `aria-expanded` issue
  below, run just before the reserved community place was added. Screenshots
  with seeded community ratings looked right.
- Not run: CI, the full e2e matrix. A production build passed on 2026-12-31.
- C: was cleaned up with the maintainer's approval on 2026-12-30. The
  `.terraform` folders under `infra/terraform` were deleted, so run
  `terraform init` in a root before using it.

## App icons handoff

- **Committed on `main` in `42cb9cd` and `04b8e74`, no task ID**: favicon and iPhone icon in
  `apps/web/src/app`, Android icons in `app-icons/`, listed by `manifest.ts`.
  They are imported because `Dockerfile.web` does not copy `public/`.
- `proxy.ts` now lets `/manifest.webmanifest` through signed out: browsers fetch
  it without cookies, so production redirected it to sign-in.
- Run: typecheck, ESLint, and a local production build of the whole tree
  (passes). Served in production auth mode with placeholder keys, the manifest
  and all icons return 200 signed out and `/discover` still redirects. Not
  tried: installing on a phone, the container image.

## Add and remove from search handoff

- **Committed on `main` in `05d5e01`, no task ID.** Add or remove an album from
  dashboard suggestions, **Discover** cards, every release on an artist's
  discography page, and an album's page; clicking an album still opens its
  details. An album's back link returns to where it was opened from (search
  results, discography, dashboard) via `?from=`, see
  [`navigation.ts`](../apps/web/src/app/discover/navigation.ts). It has not been
  reviewed. See
  [product behavior](PRODUCT.md#confirm-and-organize).
- A Spotify `502` on an album click is now retried inside the provider
  ([`spotify-discovery.ts`](../packages/catalog/src/spotify-discovery.ts))
  and the album page offers **Try again**. The `502` itself did not reproduce
  here: the album endpoint returned `200` for every Elder album with a fresh
  cache, so the cause is inferred (a transient Spotify failure), not observed.
  If it recurs, read the dev server's console for the `discovery_*` code.
- New read `GET /library/spotify-albums` tells the UI what is already saved
  ([API](API.md#library-endpoints),
  [route](../apps/web/src/app/api/v1/library/spotify-albums/route.ts)). The
  shared hook and controls are in
  [`saved-albums.tsx`](../apps/web/src/app/discover/saved-albums.tsx). Removal
  asks first; several pressings of one album link to the records instead.
- Run this session: typecheck, Prettier, ESLint on touched files, all 662
  unit tests, `check:contracts`, all 106 database integration tests (isolated
  database, dropped after, run before the back-link work, which has no
  database change), and `discover.e2e.ts` on desktop and mobile Chromium
  (15 and 15 passed). Not run: `npm run build`, the full e2e matrix, or CI.
- **Pre-existing e2e failures, not from this work** (HEAD `08b0a25` already
  has the cause; none of these pages or specs is in my diff beyond link
  hrefs):
  - `accessibility.e2e.ts` "dashboard", mobile: `aria-expanded` on the search
    `type="search"` input is not allowed (axe `aria-allowed-attr`), in
    [`dashboard-search.tsx`](../apps/web/src/app/dashboard/dashboard-search.tsx)
    since `p-0.0.57`. Fix is dropping the attribute or a proper combobox.
  - `album-page.e2e.ts` "a linked album shows Spotify's details": the page
    now renders two "Open on Spotify" links (header and facts block), so the
    spec's single-link locator is ambiguous.
  - `saved-music.e2e.ts` favorites and playlists: wait for "Add to favorites"
    and a "Playlist" picker that the library page redesign removed.
- PR #68 (dashboard scan links) merged as `096dcf7`; its record is in the
  [December archive](handoff/archive/2026-12.md).

## Project state and next steps

- Phase 4 is complete. Phase 5 follows the
  [roadmap](roadmap/phase-5-capture-ai-discovery.md) and
  [detection iterations](roadmap/p5.1-album-detection-iterations.md).
  Continue the physical-device trial in
  [#51](https://github.com/jessig1/vinylhound_new/issues/51), then collect
  the consented, labeled corpus via [the baseline guide](CAPTURE_BASELINE_D02.md).
- Shared official albums and migration 028 are committed on main in
  `90f02ef`. See [ADR-0037](decisions/0037-shared-official-albums.md) for
  the design. Follow [local setup](guides/local-development.md) to migrate a
  development database that predates those changes.
- Existing manual gates remain tracked in
  [#12](https://github.com/jessig1/vinylhound_new/issues/12),
  [#13](https://github.com/jessig1/vinylhound_new/issues/13),
  [#14](https://github.com/jessig1/vinylhound_new/issues/14),
  [#15](https://github.com/jessig1/vinylhound_new/issues/15), and
  [#20](https://github.com/jessig1/vinylhound_new/issues/20). AWS tagging is
  tracked in [#11](https://github.com/jessig1/vinylhound_new/issues/11).
- See the [December archive](handoff/archive/2026-12.md) and
  [archive index](handoff/archive/README.md) for previously reported checks.
