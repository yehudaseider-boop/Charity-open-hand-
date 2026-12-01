import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard-shell";
import { assistantDonorDataOn, assistantOn } from "@/config/assistant";
import { getViewer, requireViewer } from "@/lib/auth";
import { PAGES_AFTER_APPROVAL, can, hiddenPages, menuWaitsForApproval } from "@/lib/charity/permissions";
import { loadCharityForManager } from "@/lib/charity/queries";
import { viewerRole } from "@/lib/charity/team";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function CharityLayout({ children, params }: LayoutProps<"/charity-admin/[id]">) {
  const { id } = await params;
  // The access checks start at once, alongside the sign-in check, instead of after it (01/12/2026, Yehuda: every
  // dashboard page under 2.5 s). The answer is kept for this page open (React's cache), so the page itself, which
  // renders side by side with this layout, reuses it instead of waiting again. Nothing from it is used until the
  // sign-in is confirmed below; signed out, the sign-in redirect still wins, so a stranger never sees "not found".
  const managing = loadCharityForManager(id);
  managing.catch(() => {});
  // Signed out: the sign-in page, never "not found" (the layout and the page render side by side).
  await requireViewer(`/charity-admin/${id}`);
  const { charity } = await managing;
  // Givezy looking at a charity it isn't part of: say so on every page, since what it saves is real.
  const viewer = await getViewer();
  const asGivezy = Boolean(viewer?.isPlatformAdmin && !viewer.managedCharityIds.includes(id));
  const role = await viewerRole(id);
  const hiddenTabs = [...hiddenPages(role), ...(menuWaitsForApproval(charity.status) ? PAGES_AFTER_APPROVAL : [])];
  return (
    <DashboardShell id={id} charity={charity} asGivezy={asGivezy} hiddenTabs={hiddenTabs} help={assistantOn() ? { who: viewer?.userId, names: assistantDonorDataOn(), drafts: can(role, "message") } : null}>
      {children}
    </DashboardShell>
  );
}
