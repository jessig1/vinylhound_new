import {
  MAX_SAVED_ALBUM_LOOKUP,
  SavedSpotifyAlbumsQuerySchema,
  SavedSpotifyAlbumsResponseSchema,
} from "@vinylhound/contracts";
import { listSavedSpotifyAlbumsForUser } from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { HttpError, jsonResponse, withRoute } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Which of the Spotify albums on screen the caller has already saved, and in
 * which list. Search results and an album's page use it to offer "remove"
 * instead of "add" for an album that is already in the library. It reads only
 * the caller's own rows and never calls Spotify.
 */
export const GET = withRoute(
  "library.spotify-albums.list",
  async (request, { requestId }) => {
    const parsed = SavedSpotifyAlbumsQuerySchema.safeParse({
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
    const saved = await listSavedSpotifyAlbumsForUser(context.database.core, {
      userId,
      spotifyAlbumIds: parsed.data.ids,
    });

    const response = jsonResponse(
      SavedSpotifyAlbumsResponseSchema.parse({ saved }),
      200,
      requestId,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  },
);
