import {
  ScanFeedbackRequestSchema,
  ScanFeedbackResponseSchema,
} from "@vinylhound/contracts";
import { setScanSuggestionWrong } from "@vinylhound/database";

import { requireUserId } from "@/server/auth";
import { getServerContext } from "@/server/context";
import {
  jsonResponse,
  parseJson,
  parseUuid,
  requireIdempotencyKey,
  withRoute,
} from "@/server/http";

export const runtime = "nodejs";

export const PUT = withRoute(
  "scans.feedback",
  async (
    request,
    { requestId },
    route: { params: Promise<{ scanId: string }> },
  ) => {
    const { scanId: rawScanId } = await route.params;
    const scanId = parseUuid(rawScanId, "scanId");
    requireIdempotencyKey(request);
    const input = await parseJson(request, ScanFeedbackRequestSchema);
    const context = getServerContext();
    const userId = await requireUserId(context);

    const result = await setScanSuggestionWrong(context.database.scan, {
      userId,
      scanId,
      suggestionWrong: input.suggestionWrong,
    });
    return jsonResponse(
      ScanFeedbackResponseSchema.parse(result),
      200,
      requestId,
    );
  },
);
