import type { Metadata } from "next";
import { FriendsView } from "@/components/social/FriendsView";

export const metadata: Metadata = {
  title: "Friend requests",
  robots: { index: false, follow: false },
};

export default function FriendRequestsPage() {
  return <FriendsView focus="requests" />;
}
