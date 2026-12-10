import { policyVersionLabel } from "@/lib/policy";
import type { Metadata } from "next";
import Link from "next/link";
import { Card } from "@/components/card";
import { legalConfig, show } from "@/config/legal";
import { requireViewer } from "@/lib/auth";
import { formatDate } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { SupportContact } from "@/components/legal";
import { RequestForm } from "./request-form";

export const metadata: Metadata = { title: "Your information", robots: { index: false, follow: false } };

const kindLabel = { correct: "Correct", delete: "Delete", object: "Stop using" } as const;
const statusLabel = { open: "Open", done: "Done", declined: "Declined" } as const;

/** POPIA rights for the signed-in person: see, download, correct, delete, object. */
export default async function YourInformationPage({ searchParams }: PageProps<"/account/data">) {
  const viewer = await requireViewer("/account/data");
  // Back from "Download my information" when it couldn't be made (10/12/2026): say so here, with a way to a person.
  const { export: exportResult } = await searchParams;
  const supabase = await createClient();
  const [{ data: consents }, { data: requests }] = await Promise.all([
    supabase.from("consents").select("kind, policy_version, accepted_at").eq("user_id", viewer.userId).order("accepted_at", { ascending: false }).limit(20),
    supabase.from("data_requests").select("id, kind, status, response, created_at").eq("user_id", viewer.userId).order("created_at", { ascending: false }),
  ]);

  return (
    <div className="space-y-4">
      <Link href="/account" className="text-sm font-semibold text-muted hover:text-brand">← Your account</Link>
      <h1 className="font-display text-2xl text-indigo">Your information</h1>
      <p className="text-sm text-muted">
        What we keep and why is set out in our <Link href="/privacy" className="text-brand underline">Privacy policy</Link>.
      </p>

      <Card title="Download everything we hold about you">
        <p className="text-sm text-muted">Your account, donations, receipts, giving records and agreements, in one file.</p>
        {exportResult === "failed" ? (
          <p role="alert" className="mt-3 rounded-control bg-danger-soft p-3 text-sm text-danger">
            We couldn&apos;t put your information together just now. Nothing was downloaded. Please try again in a few minutes. If it keeps happening: <SupportContact />.
          </p>
        ) : exportResult === "limit" ? (
          <p role="alert" className="mt-3 rounded-control bg-danger-soft p-3 text-sm text-danger">
            Too many downloads in a short time. Nothing was downloaded. Please wait an hour and try again.
          </p>
        ) : null}
        <a href="/account/data/export" className="mt-3 inline-block rounded-control bg-brand px-4 py-2.5 text-sm font-medium text-brand-contrast">
          Download my information
        </a>
      </Card>

      <Card title="Ask us to correct, delete or stop using your information">
        <p className="mb-3 text-sm text-muted">
          If you ask us to delete your account, we delete your sign-in and personal details. Records of past donations and
          receipts that tax law requires us to keep are kept for that period, no longer, and not used for anything else.
        </p>
        <p className="mb-3 text-sm text-muted">
          Just want to delete your account? <Link href="/account/data/delete" className="text-brand underline">Delete my account</Link>
        </p>
        <RequestForm />
        {requests && requests.length > 0 ? (
          <ul className="mt-4 space-y-2 border-t border-border pt-3 text-sm">
            {requests.map((r) => (
              <li key={r.id}>
                {kindLabel[r.kind as keyof typeof kindLabel]} · {formatDate(r.created_at)} · {statusLabel[r.status as keyof typeof statusLabel]}
                {r.response ? <p className="text-muted">{r.response}</p> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </Card>

      <Card title="What you agreed to">
        {consents && consents.length > 0 ? (
          <ul className="space-y-1 text-sm">
            {consents.map((c, i) => (
              <li key={i}>
                Terms and Privacy policy, version of {policyVersionLabel(c.policy_version)}, on {formatDate(c.accepted_at)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Nothing recorded yet.</p>
        )}
      </Card>

      <p className="text-xs text-muted">
        Questions or complaints: {show(legalConfig.privacyEmail)}. You may also complain to the Information Regulator
        (inforegulator.org.za).
      </p>
    </div>
  );
}
