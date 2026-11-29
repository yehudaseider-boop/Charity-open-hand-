import type { Metadata } from "next";
import { ChromeMark } from "@/components/chrome-mark";
import { platformConfig } from "@/config/platform";
import { Story } from "./story";

// A design playground for the home page's next look (Yehuda, 29/11/2026): a scroll story in the manner of the pre-launch
// pages he likes, in Givezy's own look and words. Not linked from anywhere, never listed by search engines, nothing
// live: figures and the dashboard are the demo's made-up sample data. Nothing on it is copied from another site.
export const metadata: Metadata = {
  title: { absolute: `${platformConfig.appName} playground` },
  robots: { index: false, follow: false },
};

export default function Playground() {
  return (
    <>
      <ChromeMark kind="landing" />
      <Story />
    </>
  );
}
