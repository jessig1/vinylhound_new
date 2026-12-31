import {
  MAX_SAVED_ALBUM_LOOKUP,
  SpotifyAlbumRatingsQuerySchema,
  SpotifyAlbumRatingsResponseSchema,
} from "@vinylhound/contracts";
import { listSpotifyAlbumRatingsForUser } from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { HttpError, jsonResponse, withRoute } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The caller's own star ratings among the Spotify albums on screen (ADR-0038),
 * so a page of search results or an artist's albums shows every card's stars
 * from one read. Only rated albums are listed. It reads only the caller's own
 * rows and never calls Spotify.
 */
export const GET = withRoute(
  "ratings.spotify-albums.list",
  async (request, { requestId }) => {
    const parsed = SpotifyAlbumRatingsQuerySchema.safeParse({
      ids: (new URL(request.url).searchParams.get("ids") ?? "")
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    });
    if (!parsed.success) {
      throw new HttpError(
        400,
        "invalid_query",
        `ids must be 1 to ${MAX_SAVED_ALBUM_LOOKUP} comma-separated Spotify album IDs.`,
      );
    }

    const context = getServerContext();
    const userId = await requireUserId(context);
    const ratings = await listSpotifyAlbumRatingsForUser(
      context.database.core,
      { userId, spotifyAlbumIds: parsed.data.ids },
    );

    const response = jsonResponse(
      SpotifyAlbumRatingsResponseSchema.parse({ ratings }),
      200,
      requestId,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  },
);
