import { defineConfig } from "@playwright/test";

const database = process.env.MINHAAI_BROWSER_DATABASE ?? `test_minha_browser_${process.pid}`;
const environment = {
  ...process.env,
  DJANGO_SETTINGS_MODULE: "browser_settings",
  PYTHONPATH: "apps/api:tests/browser",
  POSTGRES_DB: database,
  MINHAAI_BROWSER_DATABASE: database,
  MINHAAI_INGRESS_SECRET: "public-synthetic-browser-ingress-proof-key",
  API_INTERNAL_ORIGIN: "http://127.0.0.1:8007",
};
// Fixture commands and both servers share the same disposable database identity.
Object.assign(process.env, environment);

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "*.spec.mjs",
  workers: 1,
  timeout: 90_000,
  use: { baseURL: "http://127.0.0.1:3007", trace: "retain-on-failure" },
  webServer: [
    { command: ".venv/bin/python tests/browser/backend.py serve", url: "http://127.0.0.1:8007/api/v1/health", env: environment, timeout: 120_000 },
    { command: "npm run start --workspace @minhaai/web -- --port 3007", url: "http://127.0.0.1:3007/en/account", env: environment, timeout: 120_000 },
  ],
});
