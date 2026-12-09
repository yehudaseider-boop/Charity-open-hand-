import { NextResponse, type NextRequest } from "next/server";
import { logAudit } from "@/lib/audit";
import { signedInWithPassword } from "@/lib/auth";
import { can } from "@/lib/charity/permissions";
import { viewerRole } from "@/lib/charity/team";
import { createClient } from "@/lib/supabase/server";

/**
 * Opens a charity document through a 60-second signed link. Row-level
 * security decides who may see it: that charity's team and platform admins. A team viewer may not (Yehuda,
 * 07/12/2026): checked here too, so it holds before migration 20261207000021 closes the rows and files to viewers.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<"/documents/[id]">) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse("Not found", { status: 404 });
  // Sessions started with a password are refused everywhere (see getViewer).
  if (await signedInWithPassword(supabase)) return new NextResponse("Not found", { status: 404 });

  const { data: doc } = await supabase
    .from("charity_documents")
    .select("id, charity_id, storage_path")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return new NextResponse("Not found", { status: 404 });
  let mayView: boolean;
  try {
    mayView = can(await viewerRole(doc.charity_id as string), "details");
  } catch (e) {
    // The role couldn't be read (a short database hiccup): a plain message, never a bare error page.
    console.error("[documents] role not read", e instanceof Error ? e.message : e);
    return new NextResponse("We couldn't open this document just now. Nothing was changed. Please go back and try again in a minute.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  if (!mayView) return new NextResponse("Not found", { status: 404 });

  const { data, error } = await supabase.storage.from("charity-documents").createSignedUrl(doc.storage_path, 60);
  if (error || !data) return new NextResponse("Not found", { status: 404 });

  // Every view is recorded. If the record can't be written, the document isn't handed out, with a plain message
  // instead of a bare error page (crash check 08/12/2026).
  try {
    await logAudit({
      actorUserId: user.id,
      action: "charity.document_viewed",
      entityType: "charity_document",
      entityId: doc.id,
      details: { charity_id: doc.charity_id },
    });
  } catch (e) {
    console.error("[documents] view not recorded, so not handed out", e instanceof Error ? e.message : e);
    return new NextResponse("We couldn't open this document just now. Nothing was changed. Please go back and try again in a minute.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return NextResponse.redirect(data.signedUrl);
}
