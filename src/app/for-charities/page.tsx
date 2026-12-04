import type { Metadata } from "next";
import { ForCharities } from "./view";

export const metadata: Metadata = {
  title: "For charities",
  description: "List your South African charity on Givezy. Donations go straight to your own bank account, s18A receipts are made for you, and your dashboard helps you keep your donors.",
};

// Rebuilt every hour: the sample overview shows the demo's figures for today, which change day by day (04/12/2026).
export const revalidate = 3600;

export default function ForCharitiesPage() {
  return <ForCharities />;
}
