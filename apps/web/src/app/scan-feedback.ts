import {
  parseResponse,
  ScanFeedbackResponseSchema,
} from "@vinylhound/contracts";

import { createUuid } from "../browser/uuid";

/** Sets or clears the "Wrong album" mark on a scan's suggestion (ADR-0035). */
export async function setSuggestionWrong(
  scanId: string,
  suggestionWrong: boolean,
) {
  const response = await fetch(`/api/v1/scans/${scanId}/feedback`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      "idempotency-key": `feedback-${createUuid()}`,
    },
    body: JSON.stringify({ suggestionWrong }),
  });
  const body = (await response.json()) as { error?: { message?: string } };
  if (!response.ok) {
    throw new Error(body.error?.message ?? "That could not be saved.");
  }
  return parseResponse(ScanFeedbackResponseSchema, body).suggestionWrong;
}
