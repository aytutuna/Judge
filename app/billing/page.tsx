import type { Metadata } from "next";
import { BillingScreen } from "@/components/account/PlanViews";

export const metadata: Metadata = {
  title: "Billing",
  robots: { index: false, follow: false },
};

export default function BillingPage() {
  return <BillingScreen />;
}
