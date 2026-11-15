import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import http from "node:http";

function fixture(...args) {
  return execFileSync(".venv/bin/python", ["tests/browser/backend.py", ...args], { encoding: "utf8" });
}
async function signIn(page, locale, scenario) {
  const data = JSON.parse(fixture("seed", locale, scenario));
  await page.goto(`/${locale}/account`);
  await page.locator("#id-email").fill(data.email);
  await page.locator("#id-password").fill(data.password);
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("#id-cur-pass")).toBeVisible();
  return data;
}

for (const locale of ["en", "ar"]) {
  const ar = locale === "ar";
  test(`${locale}: deletion refresh requires renewed confirmation after expiry and policy changes`, async ({ page }) => {
    const data = await signIn(page, locale, "deletion");
    const confirmation = page.getByRole("checkbox", { name: ar ? "أفهم أثر الحذف وأؤكد الطلب" : "I understand the impact and confirm deletion" });
    const remove = page.getByRole("button", { name: ar ? "تأكيد حذف الحساب نهائيًا" : "Confirm account deletion", exact: true });
    await expect(page.getByText(ar ? "المهلة الحالية بالأيام الكاملة:" : "Current period in full elapsed days:", { exact: false })).toContainText("30");
    fixture("expire", data.email);
    await confirmation.check();
    await page.locator("#id-cur-pass").fill(data.password);
    await remove.click();
    await expect(confirmation).not.toBeChecked();
    await expect(remove).toBeDisabled();
    await page.getByRole("button", { name: ar ? "تحديث مراجعة أثر الحذف" : "Refresh deletion impact" }).click();
    await expect(confirmation).not.toBeChecked();
    fixture("policy");
    await confirmation.check();
    await page.locator("#id-cur-pass").fill(data.password);
    await remove.click();
    await expect(page.getByText(ar ? "المهلة الحالية بالأيام الكاملة:" : "Current period in full elapsed days:", { exact: false })).toContainText("21");
    await expect(confirmation).not.toBeChecked();
    await expect(remove).toBeDisabled();
    await confirmation.check();
    await page.locator("#id-cur-pass").fill(data.password);
    await remove.click();
    await expect(page.getByText(ar ? "توقف الوصول. آخر موعد للاستعادة UTC:" : "Access stopped. Recovery deadline UTC:", { exact: false })).toBeVisible();
  });

  test(`${locale}: libraries traverse and document intents preserve copies and uncertain retries`, async ({ page }) => {
    const data = await signIn(page, locale, "documents");
    await page.goto(`/${locale}/documents`);
    await expect(page.getByText(data.last_document, { exact: true })).toBeVisible();
    await expect(page.getByText(ar ? "مقبول" : "Accepted", { exact: true })).toBeVisible();
    const save = page.getByRole("button", { name: ar ? "حفظ كنسخة جديدة" : "Save as new version" });
    const fresh = page.getByRole("button", { name: ar ? "مستند يدوي جديد" : "New manual document" });
    const title = ar ? "نسخة مقصودة" : "Intentional copy";
    const content = ar ? "مسودة الطالب الأصلية" : "The student's original draft";
    const keys = [];
    let loseResponse = true;
    await page.route("**/api/v1/documents", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"]);
      const response = await route.fetch();
      if (loseResponse) { loseResponse = false; return route.abort("connectionreset"); }
      return route.fulfill({ response });
    });
    // A saved identity must survive unavailable detail/history reads after creation.
    await page.route(/\/api\/v1\/documents\/[^/?]+(?:\/versions)?$/, async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
      return route.continue();
    });
    await page.locator("#doc-title").fill(title);
    await page.locator("#doc-content").fill(content);
    await save.click();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByRole("heading", { name: ar ? "تحرير نسخة جديدة" : "Edit a new version" })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    await page.locator("#doc-content").fill(ar ? "نص معدل لاحقاً" : "Later edits on the original");
    await save.click();
    await fresh.click();
    await page.locator("#doc-title").fill(title);
    await page.locator("#doc-content").fill(content);
    await save.click();
    await expect(page.getByRole("heading", { name: ar ? "تحرير نسخة جديدة" : "Edit a new version" })).toBeVisible();
    expect(keys).toHaveLength(3);
    expect(keys[2]).not.toBe(keys[0]);
    await expect(page.locator("#doc-content")).toHaveValue(content);
    const response = await page.request.get("/api/v1/documents?page_size=100");
    let body = await response.json();
    const documents = [...body.items];
    while (body.next_cursor) {
      body = await (await page.request.get(`/api/v1/documents?cursor=${body.next_cursor}`)).json();
      documents.push(...body.items);
    }
    expect(documents.filter((row) => row.current.title === title)).toHaveLength(2);
  });

  test(`${locale}: support pagination reaches older open and closed cases and exposes objections`, async ({ page }) => {
    const data = await signIn(page, locale, "support");
    await page.goto(`/${locale}/support`);
    const pages = page.getByRole("navigation", { name: ar ? "صفحات التذاكر" : "Ticket pages" });
    await pages.getByRole("button", { name: ar ? "التالي" : "Next" }).click();
    await expect(page.getByRole("heading", { name: "Archive case 01" })).toBeVisible();
    await page.getByRole("heading", { name: "Archive case 00", exact: true }).click();
    await expect(page.locator(`select option[value="${data.accepted_file}"]`)).toHaveCount(1);
    await page.getByRole("button", { name: ar ? "أكّد حل المشكلة" : "Confirm resolved", exact: true }).click();
    await expect(page.getByText(ar ? "تم تأكيد الحل. تبقى التذكرة محلولة خلال فترة الاعتراض." : "Resolution confirmed. The ticket remains resolved during the objection period.", { exact: true })).toBeVisible();
    const object = page.getByRole("button", { name: ar ? "الاعتراض على الحل" : "Object to resolution" });
    await expect(object).toBeVisible();
    await object.click();
    await expect(object).toHaveCount(0);
    await expect(page.getByText(ar ? "أُعيد فتح التذكرة." : "The ticket was reopened.", { exact: true })).toBeVisible();
  });
}

function networkRequest(source, path, method = "GET", headers = {}, body = undefined) {
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: "127.0.0.1", port: 3007, path, method, localAddress: source, headers }, (response) => {
      let value = "";
      response.on("data", (chunk) => { value += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: JSON.parse(value) }));
    });
    request.on("error", reject);
    request.end(body);
  });
}
test("actual ingress distinguishes socket clients and overwrites forged forwarding assertions", async () => {
  for (let index = 0; index < 5; index++) {
    expect((await networkRequest("127.0.0.2", "/api/v1/scholarships", "GET", { "X-Forwarded-For": `198.51.100.${index}` })).status).toBe(200);
  }
  expect((await networkRequest("127.0.0.2", "/api/v1/scholarships", "GET", { "X-Minhaai-Client-IP": "198.51.100.200", "X-Minhaai-Ingress-Proof": "forged" })).status).toBe(429);
  expect((await networkRequest("127.0.0.3", "/api/v1/scholarships")).status).toBe(200);
  const source = "127.0.0.4";
  const csrf = await networkRequest(source, "/api/v1/session/csrf");
  const cookie = csrf.headers["set-cookie"].map((row) => row.split(";")[0]).join("; ");
  for (let index = 0; index < 50; index++) {
    const response = await networkRequest(source, "/api/v1/session/login", "POST", {
      "Content-Type": "application/json", Cookie: cookie, "X-CSRFToken": csrf.body.csrf_token,
      "Idempotency-Key": crypto.randomUUID(), "X-Forwarded-For": `198.51.100.${index}`,
    }, JSON.stringify({ email: `missing-${index}@example.invalid`, password: "IncorrectSynthetic" }));
    expect(response.status).toBe(401);
  }
  const blocked = await networkRequest(source, "/api/v1/session/login", "POST", {
    "Content-Type": "application/json", Cookie: cookie, "X-CSRFToken": csrf.body.csrf_token,
    "Idempotency-Key": crypto.randomUUID(),
  }, JSON.stringify({ email: "blocked@example.invalid", password: "IncorrectSynthetic" }));
  expect(blocked.status).toBe(429);
  const other = "127.0.0.5";
  const otherCsrf = await networkRequest(other, "/api/v1/session/csrf");
  const allowed = await networkRequest(other, "/api/v1/session/login", "POST", {
    "Content-Type": "application/json", Cookie: otherCsrf.headers["set-cookie"][0].split(";")[0],
    "X-CSRFToken": otherCsrf.body.csrf_token, "Idempotency-Key": crypto.randomUUID(),
  }, JSON.stringify({ email: "independent@example.invalid", password: "IncorrectSynthetic" }));
  expect(allowed.status).toBe(401);
});
