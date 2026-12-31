import type { MetadataRoute } from "next";

// Imported rather than put in public/, which the production image does not copy.
import icon192 from "./app-icons/icon-192.png";
import icon512 from "./app-icons/icon-512.png";
import iconMaskable from "./app-icons/icon-maskable-512.png";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VinylHound",
    short_name: "VinylHound",
    description: "Identify and organize vinyl records from your phone.",
    start_url: "/",
    display: "standalone",
    background_color: "#11100f",
    theme_color: "#11100f",
    icons: [
      { src: icon192.src, sizes: "192x192", type: "image/png" },
      { src: icon512.src, sizes: "512x512", type: "image/png" },
      {
        src: iconMaskable.src,
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
