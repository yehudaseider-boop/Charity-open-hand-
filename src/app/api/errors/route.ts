import { NextResponse, type NextRequest } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { reportCrash } from "@/lib/ops/crash-report";
import { hitRateLimit, ipKeys } from "@/lib/rate-limit";

/**
 * Error reports from visitors' browsers and the phone app (our own crash reports, 10/12/2026). Anyone can send one, so
 * everything is treated as untrusted: small bodies only, 30 reports per address in 10 minutes, cleaned of personal
 * details and grouped before it is kept (src/lib/ops/crash-report.ts). The answer never says more than "received".
 */
const MAX_BYTES = 16_000;

export async function POST(request: NextRequest) {
  // Too big by its own say-so: refused before it is read.
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES) return new NextResponse(null, { status: 413 });
  const raw = await request.text().catch(() => "");
  if (!raw || new TextEncoder().encode(raw).length > MAX_BYTES) return new NextResponse(null, { status: 400 });
  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    body = null;
  }
  if (!body || (body.source !== "website" && body.source !== "app")) return new NextResponse(null, { status: 400 });
  try {
    if (await hitRateLimit("error-report", ipKeys(clientIp(request.headers)), 30, 10, { forgetRefused: true })) return new NextResponse(null, { status: 429 });
  } catch (e) {
    // The limits table can't be reached: the report is dropped, never kept unlimited.
    console.error("[errors] rate limit check failed", e instanceof Error ? e.message : e);
    return new NextResponse(null, { status: 503 });
  }
  await reportCrash({ source: body.source, name: body.name, message: body.message, stack: body.stack, where: body.where, release: body.release });
  return new NextResponse(null, { status: 204 });
}
