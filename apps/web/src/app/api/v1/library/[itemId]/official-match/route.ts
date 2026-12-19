import { UpdateLibraryItemResponseSchema } from "@vinylhound/contracts";
import {
  getLibraryItemForUser,
  setLibraryItemOfficialMatch,
} from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { requireDiscovery } from "@/server/discovery";
import { HttpError, jsonResponse, parseUuid, withRoute } from "@/server/http";
import {
  lookupOfficialMatch,
  OfficialMatchUnavailableError,
} from "@/server/official-match";

export const runtime = "nodejs";

type ItemRoute = { params: Promise<{ itemId: string }> };

/**
 * "Look again": runs the lookup now, whatever was decided before, and records
 * the result. Unlike the automatic lookup this one reports a provider failure
 * to the user, who asked for it and is waiting on the answer.
 */
export const POST = withRoute(
  "library.official-match.lookup",
  async (_request, { requestId }, route: ItemRoute) => {
    const itemId = parseUuid((await route.params).itemId, "itemId");
    const context = getServerContext();
    const userId = await requireUserId(context);
    const discovery = requireDiscovery(context);
    const item = await getLibraryItemForUser(
      context.database.core,
      context.database.scan,
      { userId, itemId },
    );

    let match;
    try {
      match = await lookupOfficialMatch(discovery, userId, item);
    } catch (error) {
      if (error instanceof OfficialMatchUnavailableError) {
        throw new HttpError(
          502,
          "official_match_unavailable",
          "The official cover could not be looked up right now. Try again in a moment.",
        );
      }
      throw error;
    }

    const result = await setLibraryItemOfficialMatch(
      context.database.core,
      context.database.scan,
      { userId, itemId, match, mode: "always" },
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

/**
 * Clears the match. The record is marked checked, so it keeps the user's own
 * photo instead of being matched again the next time it is shown.
 */
export const DELETE = withRoute(
  "library.official-match.clear",
  async (_request, { requestId }, route: ItemRoute) => {
    const itemId = parseUuid((await route.params).itemId, "itemId");
    const context = getServerContext();
    const userId = await requireUserId(context);
    const result = await setLibraryItemOfficialMatch(
      context.database.core,
      context.database.scan,
      { userId, itemId, match: null, mode: "always" },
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
