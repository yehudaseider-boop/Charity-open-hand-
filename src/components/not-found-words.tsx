"use client";

import { useSyncExternalStore } from "react";
import { notFoundWords } from "@/lib/not-found-words";

const noChange = () => () => {};

/**
 * Page not found's words for the address in the browser (src/lib/not-found-words.ts), read here in the browser so the
 * page itself needs no request headers and the 404 stays a static page (review 05/12/2026: `await headers()` made every
 * 404, including bots trying made-up addresses, a server render). Before the page wakes up it shows the public words.
 */
export function NotFoundWords() {
  const path = useSyncExternalStore(noChange, () => window.location.pathname, () => null);
  return <>{notFoundWords(path)}</>;
}
