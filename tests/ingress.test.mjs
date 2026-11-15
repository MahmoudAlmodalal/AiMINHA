import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { resolveClientAddress, stampIngress, trustedNetworks } from "../apps/web/server/ingress.mjs";

test("browser forwarding headers cannot replace its connecting address", () => {
  assert.equal(resolveClientAddress("::ffff:127.0.0.2", "198.51.100.20", trustedNetworks()), "127.0.0.2");
});

test("trusted forwarding chains stop at the nearest untrusted address", () => {
  const trusted = trustedNetworks("127.0.0.1/32,10.0.0.1/32");
  assert.equal(resolveClientAddress("127.0.0.1", "192.0.2.8, 198.51.100.9, 10.0.0.1", trusted), "198.51.100.9");
  assert.throws(() => trustedNetworks("0.0.0.0/0"));
  assert.throws(() => resolveClientAddress("127.0.0.1", "invalid", trusted));
});

test("ingress overwrites forged assertions and authenticates the actual peer", () => {
  const secret = "public-synthetic-ingress-test-value";
  const request = { socket: { remoteAddress: "127.0.0.3" }, headers: {
    "x-forwarded-for": "192.0.2.1", "x-minhaai-client-ip": "192.0.2.2", "x-minhaai-ingress-proof": "forged",
  } };
  stampIngress(request, secret, trustedNetworks(), 1_000_000);
  assert.equal(request.headers["x-minhaai-client-ip"], "127.0.0.3");
  assert.equal(request.headers["x-forwarded-for"], "127.0.0.3");
  assert.equal(request.headers["x-minhaai-ingress-proof"], createHmac("sha256", secret).update("1000:127.0.0.3").digest("hex"));
});
