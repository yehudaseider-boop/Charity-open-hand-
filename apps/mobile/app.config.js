const { storeBuildMissing } = require("./build-guard");

// Adds a web address prefix only when building the browser preview (scripts/build-app-preview.sh), so the preview can
// live at /app-preview on the website. Unset, the app's settings are exactly app.json's; phone builds never set it.
// A store (production) build stops here if a setting it needs is missing (build-guard.js).
module.exports = ({ config }) => {
  const missing = storeBuildMissing(process.env);
  if (missing.length) throw new Error(`This store build was stopped before it started, because:\n- ${missing.join("\n- ")}\nSet them for the production build (EAS environment variables) and build again.`);
  return process.env.EXPO_WEB_BASE_URL ? { ...config, experiments: { ...config.experiments, baseUrl: process.env.EXPO_WEB_BASE_URL } } : config;
};
