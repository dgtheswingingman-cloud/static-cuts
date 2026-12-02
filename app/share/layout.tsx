import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta("/share", "Find a song",
  "Paste a Spotify, YouTube, SoundCloud, Apple Music or Deezer link to find that song on Static-Cuts//.", { noindex: true });

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
