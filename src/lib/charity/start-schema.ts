import { z } from "zod";

/** The longest organisation name the /apply start form takes (the same as the Organisation step's name). */
export const START_NAME_MAX = 120;

/**
 * The /apply start form. Each problem has its own words (02/12/2026: a too-long name was told "Enter your
 * organisation's name").
 */
export const startSchema = z.object({
  name_en: z
    .string({ error: "Enter your organisation's name" })
    .min(2, "Enter your organisation's name")
    .max(START_NAME_MAX, `Please keep the name to ${START_NAME_MAX} characters or fewer`),
});
