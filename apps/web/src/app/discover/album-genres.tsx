/**
 * An album's leading genres, for a card. They are its artist's, since Spotify
 * lists none for albums. Nothing is shown when they are unknown.
 */
export function AlbumGenres({ genres }: { genres: string[] | undefined }) {
  if (!genres?.length) return null;
  return (
    <small className="discovery-card__genres">
      {genres.slice(0, 2).join(", ")}
    </small>
  );
}
