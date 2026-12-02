import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// The page itself runs in the browser; this gives it its own title and main
// address (see lib/seo.ts).
export const metadata: Metadata = pageMeta("/year", "Static-Cuts Unwrapped",
  "Spotify's recap can't see your local files, so your leaks never count. Static-Cuts// counts them: your year by plays, leaks included.");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
