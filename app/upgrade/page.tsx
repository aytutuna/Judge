import type { Metadata } from "next";
import { UpgradeScreen } from "@/components/account/PlanViews";

export const metadata: Metadata = {
  title: "Upgrade",
  robots: { index: false, follow: false },
};

export default function UpgradePage() {
  return <UpgradeScreen />;
}
