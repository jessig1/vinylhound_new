/**
 * How a scan is described to its owner. "identified" only means the AI was
 * confident, so it reads "Suggested" until the user confirms it (ADR-0035).
 */
export function scanStatusLabel(
  status: string,
  review: { confirmed?: boolean; suggestionWrong?: boolean } = {},
) {
  if (review.suggestionWrong) return "Marked wrong";
  if (review.confirmed) return "Confirmed";
  switch (status) {
    case "awaiting_upload":
      return "Waiting for upload";
    case "queued":
      return "Queued";
    case "processing":
      return "Processing";
    case "identified":
      return "Suggested";
    case "needs_review":
      return "Needs review";
    case "unresolved":
      return "No match";
    case "failed":
      return "Failed";
    case "canceled":
      return "Dismissed";
    default:
      return status;
  }
}
