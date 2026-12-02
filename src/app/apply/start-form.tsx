"use client";

import { ActionForm } from "@/components/forms/action-form";
import { TextField } from "@/components/forms/fields";
import { START_NAME_MAX } from "@/lib/charity/start-schema";
import { startApplication } from "./actions";

export function StartForm({ defaultName, invite }: { defaultName?: string; invite?: string }) {
  return (
    <ActionForm action={startApplication} submitLabel="Start application">
      <TextField name="name_en" label="Organisation name" required autoDirection autoComplete="organization" maxLength={START_NAME_MAX} defaultValue={defaultName} />
      {invite ? <input type="hidden" name="invite" value={invite} /> : null}
    </ActionForm>
  );
}
