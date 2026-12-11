import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { storeBuildMissing } = require("../apps/mobile/build-guard.js") as { storeBuildMissing: (env: Record<string, string | undefined>) => string[] };
const config = require("../apps/mobile/app.config.js") as (a: { config: Record<string, unknown> }) => Record<string, unknown>;

const ready = {
  EAS_BUILD_PROFILE: "production",
  EXPO_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x",
  EXPO_PUBLIC_SITE_URL: "https://givezy.co.za",
  EXPO_PUBLIC_IN_APP_GIVING: "no",
};

describe("a store build refuses to build without its settings", () => {
  it("a production build with everything set may build", () => {
    expect(storeBuildMissing(ready)).toEqual([]);
  });

  it("names each missing setting", () => {
    expect(storeBuildMissing({ ...ready, EXPO_PUBLIC_SUPABASE_URL: "", EXPO_PUBLIC_SITE_URL: undefined })).toEqual([
      "EXPO_PUBLIC_SUPABASE_URL is not set",
      "EXPO_PUBLIC_SITE_URL is not set",
    ]);
  });

  it("the website address must be https, and giving in the app must be off", () => {
    const m = storeBuildMissing({ ...ready, EXPO_PUBLIC_SITE_URL: "http://givezy.co.za", EXPO_PUBLIC_IN_APP_GIVING: "yes" });
    expect(m).toHaveLength(2);
    expect(m[0]).toContain("https://");
    expect(m[1]).toContain("EXPO_PUBLIC_IN_APP_GIVING");
  });

  it("preview builds, Expo Go and the web preview are not checked", () => {
    expect(storeBuildMissing({ EAS_BUILD_PROFILE: "preview" })).toEqual([]);
    expect(storeBuildMissing({})).toEqual([]);
  });

  it("app.config.js stops a production build that is missing a setting, and passes the config through otherwise", () => {
    const saved = { ...process.env };
    try {
      Object.assign(process.env, { ...ready, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "" });
      expect(() => config({ config: { name: "Givezy" } })).toThrow(/EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not set/);
      Object.assign(process.env, ready);
      delete process.env.EXPO_WEB_BASE_URL;
      expect(config({ config: { name: "Givezy" } })).toEqual({ name: "Givezy" });
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });
});
