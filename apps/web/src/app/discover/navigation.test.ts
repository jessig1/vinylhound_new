import { describe, expect, it } from "vitest";

import { backLink, safeFrom, withFrom } from "./navigation.ts";

const artistId = "0kbYTNQb4Pb1rPbbaF0pT4";
const albumId = "1weenld61qoidwYuZ1GESA";

describe("safeFrom", () => {
  it("accepts the in-app pages that link into Discover", () => {
    for (const path of [
      "/discover",
      "/discover?q=miles%20davis",
      `/discover/artists/${artistId}`,
      `/discover/albums/${albumId}`,
      "/dashboard",
      "/albums/3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e09",
    ]) {
      expect(safeFrom(path), path).toBe(path);
    }
  });

  it("refuses anything that could send the reader elsewhere", () => {
    for (const hostile of [
      "https://evil.example/discover",
      "//evil.example/discover",
      "/\\evil.example",
      "javascript:alert(1)",
      "discover",
      "/discover/../account",
      "/account",
      "/library/3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e09",
      `/discover/artists/${artistId}/extra`,
      "/discover/artists/not-a-spotify-id",
      "",
    ]) {
      expect(safeFrom(hostile), hostile).toBeNull();
    }
    expect(safeFrom(null)).toBeNull();
    expect(safeFrom(undefined)).toBeNull();
    expect(safeFrom(`/discover?q=${"a".repeat(2_000)}`)).toBeNull();
  });
});

describe("backLink", () => {
  it("names the page the reader came from", () => {
    expect(backLink("/discover?q=elder")).toEqual({
      href: "/discover?q=elder",
      label: "Back to search results",
    });
    expect(backLink(`/discover/artists/${artistId}`)).toEqual({
      href: `/discover/artists/${artistId}`,
      label: "Back to discography",
    });
    expect(backLink("/dashboard")).toEqual({
      href: "/dashboard",
      label: "Back to dashboard",
    });
    expect(backLink("/albums/3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e09").label).toBe(
      "Back to album",
    );
  });

  it("falls back to a fresh search when there is no usable origin", () => {
    const fallback = { href: "/discover", label: "Back to search" };
    expect(backLink(null)).toEqual(fallback);
    expect(backLink("https://evil.example")).toEqual(fallback);
    expect(backLink("/discover")).toEqual(fallback);
  });
});

describe("withFrom", () => {
  it("leaves an address alone when there is nothing to go back to", () => {
    expect(withFrom("/discover/albums/x", null)).toBe("/discover/albums/x");
    expect(withFrom("/discover/albums/x", "https://evil.example")).toBe(
      "/discover/albums/x",
    );
  });

  it("round-trips through the address so back lands exactly where it began", () => {
    const href = withFrom(`/discover/albums/${albumId}`, "/discover?q=a&b=1");
    const from = new URL(href, "http://x.test").searchParams.get("from");
    expect(from).toBe("/discover?q=a&b=1");
    expect(backLink(from).href).toBe("/discover?q=a&b=1");
  });

  it("chains: album → artist → search backs out one step at a time", () => {
    const artistPage = withFrom(
      `/discover/artists/${artistId}`,
      "/discover?q=elder",
    );
    const albumPage = withFrom(`/discover/albums/${albumId}`, artistPage);

    const first = backLink(
      new URL(albumPage, "http://x.test").searchParams.get("from"),
    );
    expect(first).toEqual({ href: artistPage, label: "Back to discography" });

    const second = backLink(
      new URL(first.href, "http://x.test").searchParams.get("from"),
    );
    expect(second).toEqual({
      href: "/discover?q=elder",
      label: "Back to search results",
    });
  });

  it("stops a long chain growing without bound", () => {
    let page = "/discover?q=elder";
    for (let step = 0; step < 40; step += 1) {
      page = withFrom(
        step % 2
          ? `/discover/albums/${albumId}`
          : `/discover/artists/${artistId}`,
        page,
      );
    }
    expect(page.length).toBeLessThan(2_700);
    // Whatever was dropped, the page just before this one is still reachable.
    const from = new URL(page, "http://x.test").searchParams.get("from");
    expect(safeFrom(from)).not.toBeNull();
  });
});
