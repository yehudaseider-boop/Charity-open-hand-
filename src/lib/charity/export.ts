import "server-only";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { logAudit } from "@/lib/audit";
import { brandColors } from "@/lib/brand-colors";
import { getViewer } from "@/lib/auth";
import { hasSecondStep } from "@/lib/mfa";
import { hitRateLimit } from "@/lib/rate-limit";
import { crossSiteRequest } from "@/lib/same-site";
import { createClient } from "@/lib/supabase/server";
import { can, refusedFor, type Permission } from "./permissions";
import { memberRole } from "./team";

/**
 * Checks that the signed-in person manages this charity (or is a platform admin)
 * and may export again (a few exports every few minutes). Returns the person,
 * or a response to send straight back.
 */
export async function authoriseExport(id: string, permission: Permission = "export"): Promise<{ userId: string } | NextResponse> {
  // A download started by another site (a hidden link or image) is refused first, before it can use up the
  // rate limit or add a line to the audit log. A click on the dashboard, a bookmark or an older browser still works.
  if (crossSiteRequest(await headers())) return refusal("This download only works from your Givezy dashboard. Nothing was downloaded.", 403, `/charity-admin`, "Back to your charities");
  const supabase = await createClient();
  // The viewer, not just any user: a session started with a password sees nothing (see auth.ts).
  // The sign-in service too busy to answer is "try again", never a bare server error (review 10/12/2026).
  const user = await getViewer().catch(() => "busy" as const);
  if (user === "busy") return refusal("We couldn't check your sign-in just now. Nothing was downloaded. Please try again in a moment.", 503, `/charity-admin`, "Back to your charities");
  if (!user || !/^[0-9a-f-]{36}$/i.test(id)) return refusal("This download isn't available. You may need to sign in again.", 404, "/login?next=/charity-admin", "Sign in");
  const [manageRead, adminRead] = await Promise.all([
    supabase.rpc("is_charity_admin", { target: id }),
    supabase.rpc("is_platform_admin"),
  ]);
  // A database too busy to answer is "try again", never "not available to you" (load test, 10/12/2026).
  if (manageRead.error || adminRead.error) return refusal("We couldn't check your access just now. Nothing was downloaded. Please try again in a moment.", 503, `/charity-admin/${id}`, "Back to your dashboard");
  if (!manageRead.data && !adminRead.data) return refusal("This download isn't available to you.", 404, "/charity-admin", "Back to your charities");
  if (!(await hasSecondStep())) return refusal("Please complete your second step first, then try the download again.", 403, `/mfa?next=${encodeURIComponent(`/charity-admin/${id}`)}`, "Complete the second step");
  // Downloads by role (team roles, 10/11/2026): owner, admin and finance; payouts, the owner and finance.
  if (!can(await memberRole(id, user.userId), permission)) return refusal(refusedFor(permission), 403, `/charity-admin/${id}`, "Back to your dashboard");
  if (await hitRateLimit("charity-export", [`user:${user.userId}`], 10, 10)) {
    return refusal("Too many downloads in a few minutes. Nothing was downloaded. Please wait a few minutes and try again.", 429, `/charity-admin/${id}`, "Back to your dashboard");
  }
  return { userId: user.userId };
}

/**
 * A download that can't go ahead opens a small page in the Givezy look with one way on (30/10/2026),
 * not a bare line of text with no way back. Plain HTML (these are file routes, not pages), coloured from brand-colors.ts.
 */
/** A plain page for a download that can't go ahead: what happened, and one way back. */
export function refusal(message: string, status: number, href: string, label: string) {
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Download not available · Givezy</title></head>
<body style="margin:0;background:${brandColors.surface};color:${brandColors.ink};font-family:system-ui,-apple-system,'Segoe UI',sans-serif">
<main style="max-width:32rem;margin:12vh auto;padding:0 16px">
<p style="margin:0 0 8px;font-weight:700;color:${brandColors.blue}">Givezy</p>
<h1 style="margin:0 0 12px;font-size:1.6rem">Download not available</h1>
<p style="margin:0 0 24px;line-height:1.5;color:${brandColors.muted}">${esc(message)}</p>
<a href="${esc(href)}" style="display:inline-block;padding:12px 20px;border-radius:18px;background:${brandColors.blue};color:${brandColors.surface};font-weight:600;text-decoration:none">${esc(label)}</a>
</main></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export function csvResponse(text: string, filename: string) {
  return new NextResponse(text, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** An Excel download (see src/lib/xlsx.ts). */
export function xlsxResponse(file: Buffer, filename: string) {
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export const audit = logAudit;
