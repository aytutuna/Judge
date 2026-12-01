import type { Metadata } from "next";
import { FriendsView } from "@/components/social/FriendsView";

export const metadata: Metadata = {
  title: "Friends",
  robots: { index: false, follow: false },
};

export default function FriendsPage() {
  return <FriendsView />;
}
