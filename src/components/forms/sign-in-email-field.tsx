"use client";

import { useState } from "react";
import { ErrorMark } from "./fields";

/**
 * The email box on Sign in, with the server's message about what was typed underneath. The message is about the
 * address that was sent, so it goes as soon as the address is changed, and comes back if it is typed again (review
 * 04/12/2026: a good address typed after "Please enter a valid email address" kept the old message, next to the
 * offline one).
 */
export function SignInEmailField({
  id,
  defaultValue,
  error,
  invalid,
  className,
  maxLength,
}: {
  id: string;
  defaultValue: string;
  error: string | null;
  /** The message is about the address itself (marks the box as wrong). */
  invalid: boolean;
  className?: string;
  maxLength?: number;
}) {
  const [value, setValue] = useState(defaultValue);
  // Only a message about the address itself goes when the address is changed. Any other ("too many sign-in emails",
  // "we couldn't send it") stays, whatever is typed, so nobody presses again into the same wall (code review 04/12/2026).
  const shown = error && (!invalid || value === defaultValue) ? error : null;
  return (
    <>
      <input
        id={id}
        name="email"
        type="email"
        required
        autoComplete="email"
        maxLength={maxLength}
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        aria-invalid={shown && invalid ? true : undefined}
        aria-describedby={shown ? `${id}-error` : undefined}
        className={className}
      />
      {shown ? <p id={`${id}-error`} role="alert" className="flex items-start gap-1.5 text-sm font-semibold text-danger"><ErrorMark /><span>{shown}</span></p> : null}
    </>
  );
}
