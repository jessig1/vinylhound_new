import Link from "next/link";

export default function PrivacyPage() {
  return (
    <main className="content-page library-page">
      <header className="page-heading">
        <div>
          <p className="section-kicker">VinylHound</p>
          <h1>Privacy notice</h1>
          <p>Last updated December 30, 2026.</p>
        </div>
      </header>
      <section className="privacy-notice">
        <h2>What we keep</h2>
        <p>
          We keep your account details, scans, image metadata, identification
          attempts, confirmations, collection, wishlist, and copy details so
          VinylHound can identify and organize your records. Original uploads
          may retain camera metadata; normalized analysis and thumbnail images
          strip EXIF metadata.
        </p>
        <p>
          Automatic camera capture keeps the full accepted photo privately,
          including its background, and a linked cover crop. The crop is used
          for identification and the cover preview. Manual captures and file
          uploads use the full photo for identification.
        </p>
        <p>
          With each scan we also record how the photo was captured (shutter,
          automatic capture, or file upload) and a 64-bit fingerprint of the
          image used for identification. The fingerprint lets us tell repeat
          photos apart and link results to images without keeping extra copies;
          it cannot be turned back into a picture.
        </p>
        <h2>How we use and share it</h2>
        <p>
          A scan sends the image needed for identification to OpenAI through the
          server-side API. We use MusicBrainz only when you choose a catalog
          search; that search sends the artist and title you request, not your
          image. We do not sell collection or scan data.
        </p>
        <p>
          When you confirm a scan or mark it wrong, we compare the suggested
          album with what you saved to measure identification accuracy. You can
          see your own results under Account &gt; Scan accuracy. To improve
          capture and identification, the people who operate VinylHound can see
          accuracy counts combined across all users; those counts never include
          your album titles, photos, or image fingerprints.
        </p>
        <p>
          Your star ratings of albums are private: no one can see which albums
          you rated or what you gave them. They also count, without your name or
          any other identifier, toward community averages. An album&rsquo;s
          community average is shown to everyone only once at least 5 people
          have rated it, and shows only the average and how many people rated
          it. To recommend albums and artists to you, we use your own ratings,
          the albums you have saved, and those community averages. To do that we
          send Spotify the identifiers and names of the albums, artists, and
          genres involved, never your account details.
        </p>
        <h2>Retention and your choices</h2>
        <p>
          Your data is retained while your account exists. From your account
          page, you can export your stored data or permanently delete your
          account. Deletion removes user-owned database records and attempts to
          remove associated image objects; shared catalog records remain because
          they may be used by other people. Deleting your account also removes
          your ratings, so they stop counting toward community averages.
        </p>
        <h2>Security</h2>
        <p>
          Uploads use short-lived signed URLs. Credentials and unrestricted
          storage access stay on trusted server and worker processes. We do not
          log raw image bytes, API keys, or complete signed URLs.
        </p>
        <p>
          <Link href="/account">Manage your data</Link>
        </p>
      </section>
    </main>
  );
}
