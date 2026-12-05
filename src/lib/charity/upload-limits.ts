/**
 * The upload limits, with no dependencies, so the browser can check a file before sending it without pulling the
 * server's form rules (and zod) into the page (review 05/12/2026). `validation.ts` re-exports them for the server.
 *
 * 4 MB: the hosting (Vercel) refuses any request over 4.5 MB before our code sees it, so the limit sits below that.
 * The one limit: the file picker (src/components/forms/fields.tsx) checks the same number before uploading.
 */
export const MAX_UPLOAD_MB = 4;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const DOCUMENT_MIME = ["application/pdf", "image/jpeg", "image/png"] as const;
export const IMAGE_MIME = ["image/jpeg", "image/png", "image/webp"] as const;
