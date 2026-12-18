import Link from "next/link";

import { Icon, type IconName } from "./ui";

export type SavedMusicView = "collection" | "wishlist";

const views: {
  view: SavedMusicView;
  href: string;
  label: string;
  icon: IconName;
}[] = [
  {
    view: "collection",
    href: "/collection",
    label: "Collection",
    icon: "collection",
  },
  { view: "wishlist", href: "/wishlist", label: "Wishlist", icon: "heart" },
];

/**
 * The two views of saved music, as a strip on each of their pages. Favorites
 * and playlists are reachable at their own URLs but intentionally unlinked
 * from navigation for now.
 */
export function SavedMusicNav({ current }: { current: SavedMusicView }) {
  return (
    <nav aria-label="Saved music" className="saved-music-nav">
      {views.map((entry) => (
        <Link
          aria-current={entry.view === current ? "page" : undefined}
          className={entry.view === current ? "is-active" : ""}
          href={entry.href}
          key={entry.view}
        >
          <Icon name={entry.icon} size={15} />
          {entry.label}
        </Link>
      ))}
    </nav>
  );
}
