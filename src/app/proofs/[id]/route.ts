import { NextResponse, type NextRequest } from "next/server";
import { logAudit } from "@/lib/audit";
import { signedInWithPassword } from "@/lib/auth";
import { proofLink } from "@/lib/charity/gift-proof-store";
import { isUuid } from "@/lib/ids";
import { requestOrigin } from "@/lib/request-origin";
import { createClient } from "@/lib/supabase/server";

/**
 * Opens a proof document for a gift recorded by hand (02/12/2026) through a 60-second signed link. Row-level security
 * decides who may: the charity's team members who may record gifts (owner, admin, finance) and Givezy's admins. The
 * file itself is in a private bucket only the server reaches. Every opening is in the audit log.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/proofs/[id]">) {
  const { id } = await ctx.params;
  const origin = requestOrigin(request);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // An expired session, or one started with a password, gets the sign-in page (as the s18A receipt link does).
  if (!user || (await signedInWithPassword(supabase))) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(`/proofs/${id}`)}`, origin), { status: 303 });
  const gone = () =>
    new NextResponse("This proof document isn't available. It may have been removed, or your role doesn't include gifts recorded by hand. Go back and refresh the page.", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  // A real id only (review 05/12/2026: 36 of any hex digits and dashes passed).
  if (!isUuid(id)) return gone();

  // Read as the person: only someone allowed to see it gets a row.
  const { data: proof } = await supabase.from("gift_proofs").select("id, charity_id").eq("id", id).maybeSingle();
  if (!proof) return gone();
  const link = await proofLink(id);
  if (!link) return gone();
  await logAudit({ actorUserId: user.id, action: "gift_proof.viewed", entityType: "gift_proof", entityId: id, details: { charity_id: proof.charity_id } });
  return NextResponse.redirect(link.url);
}
