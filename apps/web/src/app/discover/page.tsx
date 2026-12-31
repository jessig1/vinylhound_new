import { Suspense } from "react";

import { DiscoverInsights } from "./discover-insights";
import { DiscoverSearch } from "./discover-search";

export const dynamic = "force-dynamic";

export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  // The address follows the search box, so this renders again as a search is
  // typed. Results are all a search shows, so nothing else is loaded for one.
  const searching = Boolean((await searchParams).q);
  return (
    <DiscoverSearch>
      {searching ? null : (
        <Suspense fallback={null}>
          <DiscoverInsights />
        </Suspense>
      )}
    </DiscoverSearch>
  );
}
