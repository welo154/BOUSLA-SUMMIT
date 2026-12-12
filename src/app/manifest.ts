import type { MetadataRoute } from "next";

/**
 * Installable-app metadata (Android/desktop "Install app", iOS "Add to Home
 * Screen"). Opens straight on the student's ticket; signed-out visitors are
 * sent to sign-in by the dashboard itself.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Bousla Summit",
    short_name: "Bousla",
    description: "Your free Bousla Summit ticket, programme and venue directions. Works offline at the entrance.",
    start_url: "/dashboard?source=app",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#fff3ff",
    theme_color: "#5b069f",
    categories: ["education", "events"],
    icons: [
      { src: "/icon.svg", type: "image/svg+xml", sizes: "any" },
      { src: "/brand/icon-192.png", type: "image/png", sizes: "192x192", purpose: "any" },
      { src: "/brand/icon-512.png", type: "image/png", sizes: "512x512", purpose: "any" },
      { src: "/brand/icon-maskable-192.png", type: "image/png", sizes: "192x192", purpose: "maskable" },
      { src: "/brand/icon-maskable-512.png", type: "image/png", sizes: "512x512", purpose: "maskable" },
    ],
    shortcuts: [
      {
        name: "My ticket",
        short_name: "Ticket",
        url: "/dashboard?source=app",
        icons: [{ src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "Programme",
        url: "/#programme",
        icons: [{ src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
