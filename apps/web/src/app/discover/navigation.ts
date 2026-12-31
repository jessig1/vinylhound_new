/**
 * Where the reader came from, so an album or artist page can lead back to it.
 *
 * The origin travels in the address (`?from=<path>`) rather than in memory or
 * the browser's history, so "back" still works after a reload, in a new tab or
 * from a shared link, and it chains: search → artist → album backs out one step
 * at a time, because each page's `from` is the full address of the page before
 * it, `from` included.
 *
 * `from` is read from a URL anyone can write, so it is only ever followed when
 * it names one of the in-app pages that link into Discover. Anything else — an
 * absolute URL, `//host`, a script scheme — is ignored and the default is used.
 */

const ORIGIN = "http://vinylhound.invalid";
const MAX_FROM_LENGTH = 1_500;
/** A chain longer than this drops its older steps rather than growing forever. */
const MAX_CHAIN_LENGTH = 800;

const ALLOWED_PATHS = [
  /^\/discover$/,
  /^\/discover\/artists\/[A-Za-z0-9]{22}$/,
  /^\/discover\/albums\/[A-Za-z0-9]{22}$/,
  /^\/dashboard$/,
  /^\/albums\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
];

export interface BackLink {
  href: string;
  label: string;
}

/** The page a reader arrived from, or null when it is absent or not one of ours. */
export function safeFrom(raw: string | null | undefined): string | null {
  if (!raw || raw.length > MAX_FROM_LENGTH) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw, ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== ORIGIN) return null;
  if (!ALLOWED_PATHS.some((pattern) => pattern.test(url.pathname))) return null;
  return `${url.pathname}${url.search}`;
}

function withoutFrom(path: string) {
  const url = new URL(path, ORIGIN);
  url.searchParams.delete("from");
  return `${url.pathname}${url.search}`;
}

/** `href` with the page it was linked from attached, when there is one. */
export function withFrom(href: string, from: string | null | undefined) {
  const origin = safeFrom(from);
  if (!origin) return href;
  // Past a reasonable depth, forget how the earlier pages were reached; the
  // nearest one is still a correct place to go back to.
  const kept = origin.length > MAX_CHAIN_LENGTH ? withoutFrom(origin) : origin;
  return `${href}${href.includes("?") ? "&" : "?"}from=${encodeURIComponent(kept)}`;
}

/** Where "back" goes, and what to call it, given the page that linked here. */
export function backLink(
  from: string | null | undefined,
  fallback: BackLink = { href: "/discover", label: "Back to search" },
): BackLink {
  const origin = safeFrom(from);
  if (!origin) return fallback;
  const { pathname, searchParams } = new URL(origin, ORIGIN);

  if (pathname.startsWith("/discover/artists/")) {
    return { href: origin, label: "Back to discography" };
  }
  if (
    pathname.startsWith("/discover/albums/") ||
    pathname.startsWith("/albums/")
  ) {
    return { href: origin, label: "Back to album" };
  }
  if (pathname === "/dashboard") {
    return { href: origin, label: "Back to dashboard" };
  }
  return {
    href: origin,
    label: searchParams.get("q") ? "Back to search results" : "Back to search",
  };
}
