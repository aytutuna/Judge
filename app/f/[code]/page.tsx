import type { Metadata } from "next";
import { FriendLink } from "@/components/social/FriendLink";

/** A friend link. The code is the only key, so the page is never indexed and sends no Referer. */
export const metadata: Metadata = {
  title: "Add a friend",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function FriendLinkPage({ params }: PageProps<"/f/[code]">) {
  const { code } = await params;
  return <FriendLink code={code} />;
}
