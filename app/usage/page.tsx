import type { Metadata } from "next";
import { UsageScreen } from "@/components/account/PlanViews";

export const metadata: Metadata = {
  title: "Usage",
  robots: { index: false, follow: false },
};

export default function UsagePage() {
  return <UsageScreen />;
}
