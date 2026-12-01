import type { Metadata } from "next";
import { BlockedView } from "@/components/social/BlockedView";

export const metadata: Metadata = {
  title: "Blocked",
  robots: { index: false, follow: false },
};

export default function BlockedPage() {
  return <BlockedView />;
}
