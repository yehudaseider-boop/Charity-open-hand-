import type { Metadata } from "next";
import { ForCharities } from "./view";

export const metadata: Metadata = {
  title: "For charities",
  description: "List your South African charity on Givezy. Donations go straight to your own bank account, s18A receipts are made for you, and your dashboard helps you keep your donors.",
};

export default function ForCharitiesPage() {
  return <ForCharities />;
}
