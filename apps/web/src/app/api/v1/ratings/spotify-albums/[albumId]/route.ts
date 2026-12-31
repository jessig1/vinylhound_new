import {
  DiscoveryIdSchema,
  SetSpotifyAlbumRatingSchema,
  SpotifyAlbumRatingResponseSchema,
} from "@vinylhound/contracts";
import { setSpotifyAlbumRating } from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { HttpError, jsonResponse, parseJson, withRoute } from "@/server/http";

export const runtime = "nodejs";

/**
 * Rates a Spotify album 1 to 5, or clears the rating with `null`, whether or
 * not the caller has saved it (ADR-0038). The result is the same whatever the
 * previous state, so a retry is safe. It stores only the caller's own number
 * against the album ID and never calls Spotify, so an ID Spotify does not know
 * is simply a rating nothing displays.
 */
export const PUT = withRoute(
  "ratings.spotify-album.set",
  async (
    request,
    { requestId },
    route: { params: Promise<{ albumId: string }> },
  ) => {
    const { albumId: rawAlbumId } = await route.params;
    const albumId = DiscoveryIdSchema.safeParse(rawAlbumId);
    if (!albumId.success) {
      throw new HttpError(
        400,
        "invalid_identifier",
        "albumId must be a Spotify album ID.",
      );
    }
    const { rating } = await parseJson(request, SetSpotifyAlbumRatingSchema);

    const context = getServerContext();
    const userId = await requireUserId(context);
    const result = await setSpotifyAlbumRating(context.database.core, {
      userId,
      spotifyAlbumId: albumId.data,
      rating,
    });

    const response = jsonResponse(
      SpotifyAlbumRatingResponseSchema.parse(result),
      200,
      requestId,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  },
);
