import {
  ResolveOfficialMatchesRequestSchema,
  ResolveOfficialMatchesResponseSchema,
} from "@vinylhound/contracts";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import { jsonResponse, parseJson, withRoute } from "@/server/http";
import { resolveUncheckedOfficialMatches } from "@/server/official-match";

export const runtime = "nodejs";

/**
 * Looks up the official album and cover for saved records that have not been
 * checked yet. Pages call this for the records they are showing; it is safe to
 * repeat, and a deployment without discovery answers 200 with
 * `discoveryAvailable: false` rather than an error, since the page works
 * without it.
 */
export const POST = withRoute(
  "library.official-matches.resolve",
  async (request, { requestId }) => {
    const { itemIds } = await parseJson(
      request,
      ResolveOfficialMatchesRequestSchema,
    );
    const context = getServerContext();
    const userId = await requireUserId(context);
    const result = await resolveUncheckedOfficialMatches(
      context,
      userId,
      itemIds,
    );

    const response = jsonResponse(
      ResolveOfficialMatchesResponseSchema.parse(result),
      200,
      requestId,
    );
    response.headers.set("cache-control", "no-store");
    return response;
  },
);
