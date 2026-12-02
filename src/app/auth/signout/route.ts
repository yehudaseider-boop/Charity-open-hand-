import { NextResponse, type NextRequest } from "next/server";
import { requestOrigin } from "@/lib/request-origin";
import { fromThisSite } from "@/lib/same-site";
import { forgetTypedEmail } from "@/lib/sign-in-email";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  // Only from our own pages: another site can't sign someone out (security review 18/11/2026).
  if (!fromThisSite(request.headers)) return NextResponse.redirect(`${requestOrigin(request)}/`, { status: 303 });
  const supabase = await createClient();
  // This browser only (Yehuda 30/11/2026): the phone app and other browsers stay signed in. Supabase's default
  // ("global") signed the person out everywhere. This browser's session is still ended on Supabase's side too.
  await supabase.auth.signOut({ scope: "local" });
  // The address typed on Sign in goes too: the next person on a shared device must not see it (code review 02/12/2026).
  await forgetTypedEmail();
  return NextResponse.redirect(`${requestOrigin(request)}/`, { status: 303 });
}
