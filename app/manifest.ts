import type { MetadataRoute } from "next";

// Installable PWA + Web Share Target. share_target posts to /api/share, which saves the
// shared file / text into the vault. `as any` on share_target: Next's Manifest type doesn't
// model it yet, but browsers read it from the served manifest.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pocket Docs",
    short_name: "Pocket",
    description: "Your private pocket vault — bills, files, and numbers, found in seconds.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icon-rounded-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-rounded-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    share_target: {
      action: "/api/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [{ name: "file", accept: ["image/*", "application/pdf", "text/*"] }],
      },
    },
  } as unknown as MetadataRoute.Manifest;
}
