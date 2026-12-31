"use client";

import type { DiscoveryAlbumDetail } from "@vinylhound/contracts";

import { Icon } from "../ui";
import { AlbumSaveControls, useSavedAlbums } from "./saved-albums";

/**
 * The album page's own add and remove panel. It knows whether the album is
 * already in the library, so an album you have offers removal rather than a
 * second "add".
 */
export function SaveToLibrary({ album }: { album: DiscoveryAlbumDetail }) {
  const saves = useSavedAlbums([album.id]);

  return (
    <div className="discover-save">
      <AlbumSaveControls
        albumId={album.id}
        saves={saves}
        title={album.title}
        variant="full"
      />

      <p className="pressing-note">
        <Icon name="info" size={16} /> Spotify identifies the album, never the
        pressing. This saves the record with no catalog number, country, or
        format — scan the sleeve, or edit the copy afterwards, to pin down the
        edition you actually own.
      </p>
    </div>
  );
}
