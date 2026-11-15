import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";
import next from "next";
import { stampIngress, trustedNetworks } from "./server/ingress.mjs";

const { values } = parseArgs({ options: { dev: { type: "boolean", default: false }, hostname: { type: "string", default: "127.0.0.1" }, port: { type: "string", default: process.env.PORT ?? "3000" } } });
// Read only the ingress settings; backend credentials never enter Next's environment.
const envFile = new URL("../../.env", import.meta.url);
const local = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const secret = process.env.MINHAAI_INGRESS_SECRET ?? local.MINHAAI_INGRESS_SECRET;
if (!secret || secret.length < 32 || secret.startsWith("replace-with-")) {
  throw new Error("Configure MINHAAI_INGRESS_SECRET for the web/API ingress; run make env locally.");
}
const trusted = trustedNetworks(process.env.MINHAAI_TRUSTED_UPSTREAM_CIDRS ?? local.MINHAAI_TRUSTED_UPSTREAM_CIDRS ?? "");
const app = next({ dev: values.dev, hostname: values.hostname, port: Number(values.port) });
await app.prepare();
const handle = app.getRequestHandler();
const server = createServer(async (request, response) => {
  try {
    stampIngress(request, secret, trusted);
  } catch {
    response.writeHead(400, { "Content-Type": "application/problem+json", "Cache-Control": "no-store" });
    response.end(JSON.stringify({ type: "about:blank", title: "Invalid request", status: 400, code: "INVALID_REQUEST", correlation_id: randomUUID() }));
    return;
  }
  await handle(request, response);
});
server.on("upgrade", app.getUpgradeHandler());
server.listen(Number(values.port), values.hostname);
