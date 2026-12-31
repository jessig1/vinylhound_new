# ADR-0039: Community averages are anonymous and need five raters; recommendations combine taste, genre and community

- Status: proposed. The maintainer chose community averages and Spotify-based
  suggestions, then asked for ratings to live on Discover behind a click, for
  community ratings and other data to feed the recommendations, and for genres
  on albums (all 2026-12-30). The threshold, weights and details below were
  written with the implementation and are unreviewed. It reverses part of
  ADR-0038, so the privacy notice changed and needs the maintainer's review.
  Implemented on `main` in `05d5e01`.
- Date: 2026-12-30
- Amends: [ADR-0038](0038-album-star-ratings.md) decision 6 ("private and never
  aggregated")
- Builds on: [ADR-0037](0037-shared-official-albums.md)

## Context

The maintainer asked for a ratings page where users' ratings are aggregated and
where albums and artists are suggested from a user's preferences. ADR-0038 said
nothing averages across users and that doing so needs its own decision. This is
that decision.

Two things pull against each other. An average across collectors is useful only
if enough of them rate the same album. A table of per-album averages built from
a handful of people can identify what one person thought, and a rating is
personal data.

## Decision

1. **Anonymous aggregates, never identities.** The page shows, per album, the
   average of everyone's `core.album_ratings` and how many people rated it. No
   user ID, name or individual rating leaves the database layer: the queries
   return `{ spotifyAlbumId, average, count }` and nothing else.
2. **A threshold of five.** An album's community figures are returned only when
   `COMMUNITY_MIN_RATERS` (5, `@vinylhound/domain`) people have rated it, and are
   otherwise absent: no count either, because "3 ratings" with a visible average
   would be a smaller group than the rule allows. The threshold is enforced in
   SQL (`HAVING count(*) >= 5`) so a caller cannot see below it. The viewer's own
   rating counts toward the five. A viewer who rated an album alone still sees
   only their own stars.
3. **Only album ratings count.** `core.album_ratings` rows are aggregated. A
   rating kept on a record (`library_items.rating`: custom entries and albums the
   owner hid) belongs to no shared album, so it has nothing to be averaged
   against.
4. **Ranking is damped, display is not.** "Community favorites" orders by a
   Bayesian score, `(n * average + 5 * priorMean) / (n + 5)`, where `priorMean` is
   the average over every rating. One 5-star album from five raters no longer
   outranks a 4.7 from two hundred. The page shows the plain average and the
   count, as people expect. Ties go to the larger count, then the album ID, so the
   order is stable.
5. **An index for it.** Migration 031 adds
   `album_ratings (spotify_album_id, rating)`. The primary key leads with the
   user, which cannot serve a group by album; with the index both the per-album
   lookup and the whole-table summary scan the index alone.
6. **Recommendations score three signals together.** Taste is read from up to 40
   albums the viewer rated or saved: a 5 counts +2, a 4 +1, a 3 nothing, a 2 or 1
   against, and a saved but unrated album +0.5, for the album's artist and each of
   its genres. An album's score is 45% liking for its artist, 35% genre match and
   20% community rating. The community part is damped toward a neutral 3, so few
   votes move it little, and it can lower a score as well as raise it. An artist
   the viewer rated below 3 on balance is never recommended.
7. **Candidates come from three places**: well-known albums by liked artists,
   albums by new artists in liked genres, and the community's favorites (which is
   all a newcomer with no ratings has). Rated and saved albums are left out, and so
   are other editions of them ("Remastered", "Deluxe"). No artist takes more than
   three of the twelve places. Each album says why it is there.
   **One of the six places shown first is kept for the community**: with few
   raters, damping leaves that part of a score too small to outrank an album that
   matches a favorite genre. If none of the six is rated above 3 by the community,
   the best-scoring album that is, and that also fits a liked artist or genre,
   takes the sixth place. An album that fits neither never does.
8. **Only the averages feed recommendations.** They are the same anonymous figures
   anyone may see, under the same threshold. Who else liked what is not used.
9. **An album's genres are its artist's.** Spotify has a genre field on albums but
   leaves it empty (checked on well-known albums, 2026-12-30). The provider adds
   the artist's genres as an optional `genres` on a discovery album: one batched,
   cached lookup per page, and a failure leaves them off rather than failing the
   page. They are never stored in Postgres (ADR-0037).
10. **Shown on Discover, a little at a time.** Without a search, Discover shows six
    recommendations with a "Why this?" on each, a "Show more", and "Your ratings"
    and "Community favorites" as one-line rows that open. `/ratings` redirects
    there. The server renders it from the repositories and the provider, so there is
    no new public endpoint.
11. **Degrade, don't fail.** Recommendations stream in behind a 12-second timeout.
    With Spotify unconfigured, slow or failing, that section says so and the ratings
    still show. Album names have a 4-second budget.

## Alternatives considered

- **Only the viewer's own statistics.** Safest; delivers no aggregation. Not what
  was asked.
- **A lower or no threshold.** Two raters is one friend's opinion, and with an
  average and a count a person who knows one rating could infer the other.
- **A higher threshold (20+).** Safer, but a young product would show an empty
  page for a long time. The constant is one line to raise.
- **Collaborative filtering ("people who liked X liked Y").** Links one person's
  ratings to another's, which is a bigger privacy question than an average, and
  needs more users than there are. Adding it is a new decision.
- **Spotify's `genre:"…"` search filter.** Returned unrelated artists or none. A
  plain-text search, keeping only artists who carry the genre, works.
- **Spotify's related-artists endpoint.** Deprecated by Spotify; genres are what
  the API still gives.
- **An opt-out setting.** The right long-term answer, and not built (below).
- **Counting record-level ratings too.** Would average ratings of custom or hidden
  albums that are not the same album across users.

## Consequences

- **Every rating now contributes to a public figure with no way to withhold it.**
  There is no opt-out. The privacy notice says so and needs review, and a setting
  that excludes a user's ratings from the aggregate is the obvious follow-up.
- **Differencing is mitigated, not removed.** Someone who can watch an album cross
  from four raters to five, and knows who rated it, learns that fifth rating.
  Five makes that rare; it does not make it impossible.
- Deleting an account removes its ratings through the cascade, so averages and
  counts drop with it.
- The aggregate queries scan every rating of the requested albums, and the
  favorites list scans the whole table. That is fine at the current size; at
  large scale it becomes a periodically refreshed summary.
- Genres describe the artist, so an unusual album carries its artist's usual ones.
  Artists Spotify gives no genres contribute only through the artist signal.
- Finding a liked artist's albums by name can miss (a search for "Elder" returns
  only Elderbrook). Results are checked by artist ID, and the full discography is
  read when none match, at the cost of up to six requests.
- The weights are judgment, not measurement. There is no record yet of which
  recommendations people act on.
