import type { Metadata } from "next";
import type { ReactNode } from "react";

// An invite's link is a secret: its page isn't indexed, and the pages it leads to aren't told where the visitor came from.
export const metadata: Metadata = {
  title: "Team invitation · Void",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function JoinLayout({ children }: { children: ReactNode }) {
  return children;
}
