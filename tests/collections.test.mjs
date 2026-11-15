import assert from "node:assert/strict";
import test from "node:test";
import { collectPages } from "../apps/web/lib/collections.ts";

test("private collections traverse every cursor and preserve abort signals", async () => {
  const controller = new AbortController();
  const calls = [];
  const values = await collectPages(async (path, init) => {
    calls.push(path);
    assert.equal(init.signal, controller.signal);
    return path === "/files" ? { items: [1, 2], next_cursor: "third" } : { items: [3], next_cursor: null };
  }, "/files", { signal: controller.signal });
  assert.deepEqual(values, [1, 2, 3]);
  assert.deepEqual(calls, ["/files", "/files?cursor=third"]);
});

test("a broken cursor cannot loop forever or silently truncate a library", async () => {
  await assert.rejects(collectPages(async () => ({ items: [], next_cursor: "same" }), "/documents"), /INVALID_RESPONSE/);
  await assert.rejects(collectPages(async () => ({ items: [] }), "/files"), /INVALID_RESPONSE/);
});

test("a collection permission failure is propagated", async () => {
  const denied = new Error("FORBIDDEN");
  await assert.rejects(collectPages(async () => { throw denied; }, "/files"), error => error === denied);
});
