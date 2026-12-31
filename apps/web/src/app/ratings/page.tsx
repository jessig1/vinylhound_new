import { redirect } from "next/navigation";

/** Ratings and recommendations are part of Discover (ADR-0039). */
export default function RatingsPage() {
  redirect("/discover");
}
