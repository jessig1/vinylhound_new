import { UpdateLibraryItemResponseSchema } from "@vinylhound/contracts";
import { setLibraryItemOfficialUnlinked } from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { requireDiscovery } from "@/server/discovery";
import { HttpError, jsonResponse, parseUuid, withRoute } from "@/server/http";
import {
  lookAgainForOfficialAlbum,
  OfficialMatchUnavailableError,
} from "@/server/official-match";

export const runtime = "nodejs";

type ItemRoute = { params: Promise<{ itemId: string }> };

/**
 * "Look again": shows the official album the user hid, and where the shared
 * album has no link yet looks it up now, whatever was decided before. Unlike
 * the automatic lookup this one reports a provider failure to the user, who
 * asked for it and is waiting on the answer.
 */
export const POST = withRoute(
  "library.official-match.lookup",
  async (_request, { requestId }, route: ItemRoute) => {
    const itemId = parseUuid((await route.params).itemId, "itemId");
    const context = getServerContext();
    const userId = await requireUserId(context);
    const discovery = requireDiscovery(context);

    let result;
    try {
      result = await lookAgainForOfficialAlbum(
        context,
        discovery,
        userId,
        itemId,
      );
    } catch (error) {
      if (error instanceof OfficialMatchUnavailableError) {
        throw new HttpError(
          502,
          "official_match_unavailable",
          "The official album could not be looked up right now. Try again in a moment.",
        );
      }
      throw error;
    }

    const response = jsonResponse(
      UpdateLibraryItemResponseSchema.parse(result),
      200,
      requestId,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  },
);

/**
 * Hides the official album for this record only. The album's link is shared, so
 * this never changes what any other user sees; the record reads as a custom
 * entry with the user's own photo, and is not matched again unless they ask.
 */
export const DELETE = withRoute(
  "library.official-match.clear",
  async (_request, { requestId }, route: ItemRoute) => {
    const itemId = parseUuid((await route.params).itemId, "itemId");
    const context = getServerContext();
    const userId = await requireUserId(context);
    const result = await setLibraryItemOfficialUnlinked(
      context.database.core,
      context.database.scan,
      { userId, itemId, unlinked: true },
    );
    const response = jsonResponse(
      UpdateLibraryItemResponseSchema.parse(result),
      200,
      requestId,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  },
);
