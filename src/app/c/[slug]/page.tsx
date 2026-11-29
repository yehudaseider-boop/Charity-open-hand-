import type { Metadata } from "next";
import { sourceTag } from "@/lib/donations/source";
import { CharityPageBody, loadCharity } from "./charity-page";

export async function generateMetadata({ params }: PageProps<"/c/[slug]">): Promise<Metadata> {
  const charity = await loadCharity((await params).slug);
  if (!charity) return {};
  // What WhatsApp and other apps show when someone shares the page: name and a line about the work. The picture is
  // this page's opengraph-image (the charity's cover in the Givezy share picture).
  const description = charity.description_en?.slice(0, 200) ?? `Give to ${charity.name_en} on Givezy.`;
  return {
    title: charity.name_en,
    description,
    openGraph: { title: `Give to ${charity.name_en}`, description, siteName: "Givezy", locale: "en_ZA", type: "website" },
  };
}

export default async function CharityPage({ params, searchParams }: PageProps<"/c/[slug]">) {
  // A shared link or the QR poster tags the page (?src=); the Give links pass it on to the gift.
  return <CharityPageBody slug={(await params).slug} src={sourceTag((await searchParams).src)} />;
}
