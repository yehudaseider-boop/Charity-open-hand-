"use client";

import { agreeCardCharge, stopCardCharge, undoCardCharge } from "./monthly/charge-actions";
import { PendingButton } from "@/components/forms/pending-button";
import { SafeForm } from "@/components/forms/safe-form";

const blue = "pressable min-h-11 rounded-full bg-brand px-4 py-1.5 text-sm font-semibold text-brand-contrast";
const plain = "min-h-11 rounded-full border-2 border-border bg-surface px-4 py-1.5 text-sm font-semibold text-brand transition hover:border-brand";

/**
 * Agree to the new monthly amount, or stop covering the card charge (asked first). `seen` is the amount each shows, in
 * cents: the server checks it again, so a rate change in between changes nothing (07/12/2026).
 */
export function CardChargeChoice({ id, agreeLabel, agreeSeen, stopLabel, stopSeen, stopConfirm }: { id: string; agreeLabel: string; agreeSeen: number; stopLabel: string; stopSeen: number; stopConfirm: string }) {
  return (
    <div className="mt-3 flex flex-wrap gap-3">
      <SafeForm nothingTyped action={agreeCardCharge}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="seen" value={agreeSeen} />
        <PendingButton pendingLabel="Saving…" className={blue}>{agreeLabel}</PendingButton>
      </SafeForm>
      <SafeForm nothingTyped action={stopCardCharge} confirmText={stopConfirm}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="seen" value={stopSeen} />
        <PendingButton pendingLabel="Saving…" className={plain}>{stopLabel}</PendingButton>
      </SafeForm>
    </div>
  );
}

/** Undo an agreement just made: the amount goes back to the one agreed before. */
export function CardChargeUndo({ id }: { id: string }) {
  return (
    <SafeForm nothingTyped action={undoCardCharge}>
      <input type="hidden" name="id" value={id} />
      <PendingButton pendingLabel="Saving…" className={plain}>Undo</PendingButton>
    </SafeForm>
  );
}
