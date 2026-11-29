import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CharityPageBody } from "@/app/c/[slug]/charity-page";
import { charityIsListed } from "@/lib/charity/public-cache";
import { sourceTag } from "@/lib/donations/source";

export const metadata: Metadata = {
  title: "Charity page: redesign (preview)",
  robots: { index: false, follow: false },
};

/**
 * A charity's page in its flatter look (preview, 29/11/2026). The same content as /c/<charity>, loaded the same way;
 * only the look differs. An unlisted charity is not found here either, as in the real page's layout.
 */
export default async function CharityRedesignPreview({ params, searchParams }: PageProps<"/preview/charity/[slug]">) {
  const { slug } = await params;
  if (!(await charityIsListed(slug))) notFound();
  return <CharityPageBody slug={slug} src={sourceTag((await searchParams).src)} look="flat" />;
}
