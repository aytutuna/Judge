import type { Metadata } from "next";
import { FriendsView } from "@/components/social/FriendsView";

export const metadata: Metadata = {
  title: "Cases from friends",
  robots: { index: false, follow: false },
};

export default function FriendCasesPage() {
  return <FriendsView focus="cases" />;
}
