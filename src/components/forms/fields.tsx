"use client";

import { useId, useRef, useState } from "react";
import { useFieldError } from "./action-form";
import { shapeTypedDay, showDay, TYPED_DAY_PLACEHOLDER } from "@/lib/typed-date";
import { MAX_UPLOAD_BYTES, MAX_UPLOAD_MB } from "@/lib/charity/upload-limits";

/** A page-unique id, so two forms with the same field name never share a label. */
export function useFieldId(name: string) {
  return `${name}-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
}

// The style guide's field: an outline you can see (3:1), a blue border and ring when focused, red when it has a problem.
const inputClass =
  "w-full rounded-[0.875rem] border-2 border-outline bg-surface px-3.5 py-2.5 outline-none transition focus:border-brand focus:ring-4 focus:ring-brand-soft aria-invalid:border-danger";

type Base = {
  name: string;
  label: string;
  hint?: string;
  required?: boolean;
};

function Wrapper({
  id,
  name,
  label,
  hint,
  required,
  children,
  localError,
  firstError,
}: Base & { id: string; children: React.ReactNode; localError?: string | null; firstError?: string | null }) {
  const serverError = useFieldError(name);
  // One message at a time: firstError (a check made on the device, still true) wins over the server's answer, which
  // wins over localError.
  const error = firstError ?? serverError ?? localError ?? undefined;
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
        {required ? null : <span className="font-normal text-muted"> (optional)</span>}
      </label>
      {children}
      {hint && !error ? <p id={`${id}-hint`} className="text-xs text-muted">{hint}</p> : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="flex items-start gap-1.5 text-sm font-semibold text-danger">
          <ErrorMark />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  defaultValue,
  type = "text",
  autoDirection,
  inputMode,
  autoComplete,
  maxLength,
  placeholder,
  shape,
  check,
  ...base
}: Base & {
  /**
   * Checked when the person leaves the box with something typed (25/11/2026: a wrong SA ID number was only caught
   * after Give). Returns what is wrong, in the same words the server uses, or null. Cleared as soon as they type again.
   */
  check?: (value: string) => string | null;
  defaultValue?: string | null;
  type?: "text" | "email" | "tel" | "url";
  /** What the box shows while it is empty (the shape of what to type). */
  placeholder?: string;
  /** Tidies what is typed as it goes in (given the old and the new text). Only applied when the cursor is at the end. */
  shape?: (previous: string, next: string) => string;
  /** The box follows the direction of what is typed (left to right or right to left). */
  autoDirection?: boolean;
  inputMode?: "numeric" | "decimal" | "tel" | "email" | "url";
  autoComplete?: string;
  /** Stops typing past what the server accepts. */
  maxLength?: number;
}) {
  const [localError, setLocalError] = useState<string | null>(null);
  const error = useFieldError(base.name) ?? localError ?? undefined;
  const id = useFieldId(base.name);
  // A typed name (a free-text box) that reaches its limit says so, rather than stop taking letters with no word why
  // (22/11/2026). Not for boxes of a fixed size (a postal code is full at 4 digits).
  const [full, setFull] = useState(false);
  const before = useRef(defaultValue ?? "");
  const watchLimit = Boolean(autoDirection && maxLength);
  const hint = watchLimit && full ? `That's the most this box takes: ${maxLength} characters.` : base.hint;
  return (
    <Wrapper {...base} hint={hint} id={id} localError={localError}>
      <input
        id={id}
        name={base.name}
        type={type}
        {...(check
          ? {
              onBlur: (e: React.FocusEvent<HTMLInputElement>) => {
                const v = e.currentTarget.value.trim();
                setLocalError(v ? check(v) : null);
              },
              onChange: () => setLocalError(null),
            }
          : {})}
        defaultValue={defaultValue ?? ""}
        required={base.required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        inputMode={inputMode}
        autoComplete={autoComplete}
        maxLength={maxLength}
        placeholder={placeholder}
        {...(watchLimit || shape
          ? {
              onInput: (e: React.FormEvent<HTMLInputElement>) => {
                const el = e.currentTarget;
                if (shape && el.selectionStart === el.value.length) {
                  const shaped = shape(before.current, el.value);
                  if (shaped !== el.value) el.value = shaped;
                }
                before.current = el.value;
                if (watchLimit) setFull(el.value.length >= (maxLength ?? 0));
              },
            }
          : {})}
        {...(autoDirection ? { dir: "auto" } : {})}
        className={inputClass}
      />
    </Wrapper>
  );
}

/**
 * A date typed as dd/mm/yyyy. Not the browser's date picker: that shows mm/dd/yyyy on a phone or browser set
 * to US English, which turns 05/03 into 3 May. The server reads it with typedDay (src/lib/typed-date.ts).
 */
export function DateField({ defaultValue, hint, ...base }: Base & { defaultValue?: string | null }) {
  return (
    <TextField
      {...base}
      defaultValue={showDay(defaultValue)}
      autoComplete="off"
      maxLength={10}
      inputMode="numeric"
      placeholder={TYPED_DAY_PLACEHOLDER}
      shape={shapeTypedDay}
      hint={hint ? `${hint} Write it as dd/mm/yyyy.` : "Write it as dd/mm/yyyy, for example 31/12/2026."}
    />
  );
}

export function TextArea({
  defaultValue,
  rows = 5,
  minLength,
  maxLength,
  ...base
}: Base & { defaultValue?: string | null; rows?: number; minLength?: number; maxLength?: number }) {
  const error = useFieldError(base.name);
  const id = useFieldId(base.name);
  return (
    <Wrapper {...base} id={id}>
      <textarea
        id={id}
        name={base.name}
        rows={rows}
        minLength={minLength}
        maxLength={maxLength}
        defaultValue={defaultValue ?? ""}
        required={base.required}
        // Free text: follows the direction of what is typed (left to right or right to left).
        dir="auto"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : base.hint ? `${id}-hint` : undefined}
        className={inputClass}
      />
    </Wrapper>
  );
}

export function SelectField({
  options,
  defaultValue,
  ...base
}: Base & { options: readonly { value: string; label: string }[]; defaultValue?: string | null }) {
  const error = useFieldError(base.name);
  const id = useFieldId(base.name);
  return (
    <Wrapper {...base} id={id}>
      <select
        id={id}
        name={base.name}
        defaultValue={defaultValue ?? ""}
        required={base.required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : base.hint ? `${id}-hint` : undefined}
        className={inputClass}
      >
        <option value="" disabled>
          Choose…
        </option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Wrapper>
  );
}

export function FileField({ accept, ...base }: Base & { accept: string }) {
  const serverError = useFieldError(base.name);
  const id = useFieldId(base.name);
  // Checked as soon as a file is chosen: a too-big file never leaves the device, and nothing typed is lost. While it
  // stands it is the only message (03/12/2026: sending the form after it also showed the server's "Choose a file").
  const [tooBig, setTooBig] = useState<string | null>(null);
  const error = tooBig ?? serverError;
  return (
    <Wrapper {...base} id={id} firstError={tooBig}>
      <input
        id={id}
        name={base.name}
        type="file"
        accept={accept}
        required={base.required}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          // Over the server's own limit (one number for both): refused on the phone or laptop, before uploading.
          if (f && f.size > MAX_UPLOAD_BYTES) {
            setTooBig(`This file is ${(f.size / 1024 / 1024).toFixed(1)} MB. Files must be ${MAX_UPLOAD_MB} MB or smaller. Choose a smaller one.`);
            e.currentTarget.value = "";
          } else setTooBig(null);
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : base.hint ? `${id}-hint` : undefined}
        className="block w-full text-sm file:mr-3 file:rounded-control file:border-0 file:bg-brand-soft file:px-3 file:py-2 file:text-indigo"
      />
    </Wrapper>
  );
}

export function CheckboxGroup({
  name,
  label,
  options,
  defaultValues,
}: {
  name: string;
  label: string;
  options: { value: string; label: string; labelHe?: string | null }[];
  defaultValues: string[];
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex items-center gap-2 rounded-full border border-outline px-3 py-1.5 text-sm has-checked:border-brand has-checked:bg-brand-soft"
          >
            <input type="checkbox" name={name} value={o.value} defaultChecked={defaultValues.includes(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The small warning mark beside a field's error, so an error is not shown by colour alone. */
export function ErrorMark() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 shrink-0 stroke-current">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.5M12 16.5h.01" />
    </svg>
  );
}
