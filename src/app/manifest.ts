import type { MetadataRoute } from "next";

/** Installable-app / home-screen metadata with the compass icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Bousla Summit",
    short_name: "Bousla",
    start_url: "/",
    display: "standalone",
    background_color: "#fff3ff",
    theme_color: "#5b069f",
    icons: [
      { src: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { src: "/brand/icon-192.png", type: "image/png", sizes: "192x192" },
      { src: "/brand/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
  };
}
