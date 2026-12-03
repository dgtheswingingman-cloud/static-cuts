import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta("/mobile", "Static-Cuts on your phone",
  "The Static-Cuts Android app (scrobbling with local files, instant notifications, widget) and Static-Cuts on iPhone's Home Screen.");

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
