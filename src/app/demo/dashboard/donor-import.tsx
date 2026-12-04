"use client";

import Link from "next/link";
import { Card } from "@/components/card";
import { ActionLink, PageHeader } from "@/components/dash";
import { ImportContactsForm, RemoveContactsForm } from "@/app/charity-admin/[id]/donors/contact-forms";
import type { ContactPreview } from "@/app/charity-admin/[id]/donors/contact-actions";
import { checkContactFile, rowProblems } from "@/lib/charity/contacts";
import type { FormState } from "@/lib/form";
import { DEMO_BASE as base } from "./sample";
import { demoId, demoNow, pause, useDemo } from "./store";

/**
 * Import donors in the public demo (review 04/12/2026: the demo's Donors page had no import): the real page's words and
 * form, with the real file check, run in the visitor's browser. What is imported stays in this browser only.
 */

type Imported = { id: string; fileName: string; contacts: number; at: string };
const fingerprint = (s: string) => `${s.length}:${[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)}`;

export function DemoDonorImport() {
  const [imports, setImports] = useDemo<Imported[]>("donor-imports", []);
  const check = async (_: ContactPreview, f: FormData): Promise<ContactPreview> => {
    const text = String(f.get("text") ?? "");
    if (!text.trim()) return { state: "refused", message: "Choose a CSV file first." };
    const file = checkContactFile(text);
    if (!file.ok) return { state: "refused", message: file.message };
    await pause(500);
    const warnings: string[] = [];
    if (file.looksLikeGifts) warnings.push("This file has Amount or Date columns, which this import doesn't use. If these are gifts, use Import gifts on your Donations page instead.");
    if (file.identityColumns.length) warnings.push("ID and tax number columns aren't imported or kept. Givezy only needs one for an s18A receipt, and the donor gives it with their gift.");
    return {
      state: "checked",
      fingerprint: fingerprint(text),
      good: file.good,
      bad: file.bad,
      withPhone: file.withPhone,
      withAddress: file.withAddress,
      problems: rowProblems(file.rows).slice(0, 100),
      warnings,
      unknownColumns: file.unknownColumns,
      newTags: file.tagNames.slice(0, 20),
      canImport: file.bad === 0 && file.good > 0,
    };
  };
  const importAction = async (_: FormState, f: FormData): Promise<FormState> => {
    const text = String(f.get("text") ?? "");
    if (fingerprint(text) !== String(f.get("fingerprint") ?? "")) return { ok: false, message: "The file changed since it was checked. Nothing was imported. Check it again first." };
    if (f.get("confirm") !== "on") return { ok: false, fieldErrors: { confirm: "Please confirm, so we know these people gave you their details" } };
    const file = checkContactFile(text);
    if (!file.ok || file.bad) return { ok: false, message: file.ok ? "Some rows have problems, so nothing was imported. Check the file again." : file.message };
    await pause(800);
    setImports([{ id: demoId(), fileName: String(f.get("file_name") ?? "") || "your file", contacts: file.good, at: demoNow() }, ...imports]);
    return { ok: true, message: `Imported ${file.good} ${file.good === 1 ? "donor" : "donors"}. Kept in this browser only.` };
  };
  const remove = (im: Imported) => async (): Promise<FormState> => {
    await pause(400);
    setImports(imports.filter((x) => x.id !== im.id));
    return { ok: true, message: "Removed." };
  };
  return (
    <div className="space-y-5">
      <PageHeader
        back={<Link href={`${base}/donors`} className="text-muted hover:text-brand">← Donors</Link>}
        title="Import donors from a file"
        intro={
          <>
            For the donor list you already keep, before those people give through Givezy. Save your spreadsheet as CSV with one person per row.
            We check every row first and show you what would be imported. Nothing is saved until you press Import, and if any row has a problem, nothing is imported.
          </>
        }
      />
      <p className="rounded-card border-2 border-border bg-brand-soft p-3 text-sm font-medium text-navy">Givezy never emails the people you import: they aren&apos;t sent appeals, thank-yous or anything else from Givezy.</p>
      <Card title="What the file needs">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>A <span className="font-medium">First name</span> and <span className="font-medium">Surname</span>, or an <span className="font-medium">Organisation</span>, on every row.</li>
          <li>Optional: an <span className="font-medium">Email</span>, a South African <span className="font-medium">Phone</span> number, a postal address, a <span className="font-medium">Note</span> and <span className="font-medium">Tags</span> separated by semicolons.</li>
          <li>Up to 1 000 people and 1 MB per file.</li>
        </ul>
        <div className="mt-4">
          <ActionLink href={`${base}/donors/import/template`} download>Download the template (CSV)</ActionLink>
        </div>
      </Card>
      <Card title="Check and import">
        <ImportContactsForm check={check} importAction={importAction} />
      </Card>
      {imports.length ? (
        <Card title="Earlier imports">
          <ul className="divide-y divide-border text-sm">
            {imports.map((im) => (
              <li key={im.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="font-semibold text-indigo [overflow-wrap:anywhere]" dir="auto">{im.fileName}</p>
                  <p className="text-muted">{im.at.slice(0, 10)}: {im.contacts} {im.contacts === 1 ? "donor" : "donors"}</p>
                </div>
                <RemoveContactsForm action={remove(im)} contacts={im.contacts} />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
