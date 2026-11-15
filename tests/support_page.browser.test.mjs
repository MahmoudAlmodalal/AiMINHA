import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import test, { after, before } from "node:test";
import { chromium } from "playwright";

let serverProcess = null;
let browser = null;
let baseUrl = "";

async function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const port = s.address().port;
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(url, timeoutMs = 180000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/en/support`);
      if (res.ok) return;
    } catch {
      // server still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timeout waiting for Next.js server at ${url}`);
}

before(async () => {
  if (!fs.existsSync("apps/web/.next")) {
    const build = spawn("npx", ["next", "build", "--webpack", "apps/web"], {
      stdio: "inherit",
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    });
    await new Promise((resolve, reject) => {
      build.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Build exited with code ${code}`))));
    });
  }

  const port = await getAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn("npx", ["next", "start", "apps/web", "-p", String(port)], {
    stdio: "ignore",
    env: { ...process.env, PORT: String(port), NEXT_TELEMETRY_DISABLED: "1" },
  });

  await waitForServer(baseUrl);
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  if (browser) {
    await browser.close().catch(() => {});
  }
  if (serverProcess) {
    serverProcess.kill();
  }
});

function createMockHandler({
  ticketSubject = "Test Ticket",
  ownedFiles = [],
  initialAttachments = [],
  initialRating = null,
  initialRatingAvailable = true,
  onAttach = () => {},
  onRating = () => {},
  attachRejectStatus = null,
} = {}) {
  let attachments = [...initialAttachments];
  let rating = initialRating;
  let ratingAvailable = initialRatingAvailable;

  return async (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    const method = req.method();

    if (pathname === "/api/v1/session") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          actor_id: "00000000-0000-4000-8000-000000000001",
          verified_email: true,
          adult_eligible: true,
          roles: ["STUDENT"],
          expires_at: "2030-01-01T00:00:00Z",
        }),
      });
    }

    if (pathname === "/api/v1/session/csrf") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ csrf_token: "synthetic-csrf-token" }),
      });
    }

    const ticketDetail = {
      id: "11111111-1111-4111-8111-111111111111",
      state: "RESOLVED",
      category: "DOCUMENTS",
      subject: ticketSubject,
      priority: "NORMAL",
      head_sequence: 1,
      row_version: 1,
      created_at: "2026-10-21T10:00:00Z",
      updated_at: "2026-10-21T11:00:00Z",
      assigned: true,
      suggested_category: "DOCUMENTS",
      suggested_priority: "NORMAL",
      triage_confidence: 90,
      triage_reason: "automatic triage",
      resolved_at: "2026-10-21T11:00:00Z",
      closed_at: null,
      reopen_until: "2026-11-04T11:00:00Z",
      rating_window_until: "2026-10-28T11:00:00Z",
      rating,
      rating_available: ratingAvailable,
      rating_editable: rating !== null,
      sla: {
        cycle_no: 1,
        human_requested_at: "2026-10-21T10:00:00Z",
        computed_due_at: "2026-10-22T10:00:00Z",
        calendar_policy_id: null,
        target_business_minutes: 1440,
        first_human_response_at: "2026-10-21T10:30:00Z",
        elapsed_business_minutes: 30,
        warning: false,
        breached: false,
        met: true,
      },
    };

    if (pathname === "/api/v1/tickets" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [ticketDetail] }),
      });
    }

    if (pathname === "/api/v1/tickets/11111111-1111-4111-8111-111111111111" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(ticketDetail),
      });
    }

    if (pathname === "/api/v1/tickets/11111111-1111-4111-8111-111111111111/messages") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            {
              sequence: 1,
              author_kind: "STUDENT",
              body: "Initial student message",
              substantive: true,
              created_at: "2026-10-21T10:00:00Z",
            },
          ],
        }),
      });
    }

    if (pathname === "/api/v1/tickets/11111111-1111-4111-8111-111111111111/attachments" && method === "GET") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: attachments }),
      });
    }

    if (pathname === "/api/v1/tickets/11111111-1111-4111-8111-111111111111/attachments" && method === "POST") {
      if (attachRejectStatus) {
        return route.fulfill({
          status: attachRejectStatus,
          contentType: "application/json",
          body: JSON.stringify({ code: "FILE_ACCESS_DENIED" }),
        });
      }
      const body = JSON.parse(req.postData() || "{}");
      onAttach(body);
      const newAtt = {
        id: "33333333-3333-4333-8333-333333333333",
        asset_id: body.asset_id,
        state: "SHARED",
        version: 1,
        created_at: "2026-10-21T12:00:00Z",
      };
      attachments.push(newAtt);
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(newAtt),
      });
    }

    if (pathname === "/api/v1/files") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: ownedFiles }),
      });
    }

    if (pathname === "/api/v1/tickets/11111111-1111-4111-8111-111111111111/rating" && method === "PUT") {
      const body = JSON.parse(req.postData() || "{}");
      onRating(body);
      rating = body.rating;
      ratingAvailable = false;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ value: rating, rating_available: false, rating_editable: true }),
      });
    }

    return route.continue();
  };
}

test("browser covers attach journey and first rating in English (LTR layout intact)", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();

  let attachedAssetId = null;
  let submittedRating = null;

  const ownedFileId = "22222222-2222-4222-8222-222222222222";
  await page.route(
    "**/api/v1/**",
    createMockHandler({
      ticketSubject: "Transcript verification",
      ownedFiles: [{ id: ownedFileId, state: "ACCEPTED", declared_size: 2048, created_at: "2026-10-21T09:00:00Z" }],
      onAttach: (body) => {
        attachedAssetId = body.asset_id;
      },
      onRating: (body) => {
        submittedRating = body.rating;
      },
    }),
  );

  await page.goto(`${baseUrl}/en/support`);

  // Verify LTR layout and English headers
  assert.equal(await page.getAttribute("html", "dir"), "ltr");
  assert.equal(await page.getAttribute("html", "lang"), "en");
  const mainHeading = await page.locator("main h1").textContent();
  assert.equal(mainHeading, "Support");

  // Open the resolved ticket
  const ticketBtn = page.locator('button:has-text("Transcript verification")');
  await ticketBtn.waitFor();
  await ticketBtn.click();

  // Attach journey: select owned file, confirm checkbox, submit
  await page.waitForSelector("select");
  await page.selectOption("select", ownedFileId);
  await page.check("#confirm-share");
  await page.click('button:has-text("Share the file")');

  // Verify attachment appears on the ticket
  await page.waitForSelector("text=The file was shared with support.");
  assert.equal(attachedAssetId, ownedFileId);
  const sharedBadge = page.locator("span.badge:has-text('shared')");
  await sharedBadge.waitFor();
  assert.equal(await sharedBadge.isVisible(), true);

  // First-rating journey: rate support quality on newly resolved ticket
  await page.waitForSelector("text=Rate the support quality:");
  const ratingBtn = page.locator('div:has-text("Rate the support quality:") button:has-text("5")');
  await ratingBtn.click();

  // Verify rating recorded and acknowledged
  await page.waitForSelector("text=Thank you for the rating.");
  assert.equal(submittedRating, 5);

  // Rating buttons are now gone because rating_available is false
  assert.equal(await page.locator("text=Rate the support quality:").count(), 0);

  await context.close();
});

test("browser covers attach journey and first rating in Arabic (RTL layout intact)", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();

  let attachedAssetId = null;
  let submittedRating = null;

  const ownedFileId = "22222222-2222-4222-8222-222222222222";
  await page.route(
    "**/api/v1/**",
    createMockHandler({
      ticketSubject: "استفسار كشف العلامات",
      ownedFiles: [{ id: ownedFileId, state: "ACCEPTED", declared_size: 4096, created_at: "2026-10-21T09:00:00Z" }],
      onAttach: (body) => {
        attachedAssetId = body.asset_id;
      },
      onRating: (body) => {
        submittedRating = body.rating;
      },
    }),
  );

  await page.goto(`${baseUrl}/ar/support`);

  // Verify RTL layout and Arabic headers
  assert.equal(await page.getAttribute("html", "dir"), "rtl");
  assert.equal(await page.getAttribute("html", "lang"), "ar");
  const mainHeading = await page.locator("main h1").textContent();
  assert.equal(mainHeading, "الدعم");

  // Open the resolved ticket
  const ticketBtn = page.locator('button:has-text("استفسار كشف العلامات")');
  await ticketBtn.waitFor();
  await ticketBtn.click();

  // Attach journey in Arabic: select owned file, confirm checkbox, submit
  await page.waitForSelector("select");
  await page.selectOption("select", ownedFileId);
  await page.check("#confirm-share");
  await page.click('button:has-text("شارك الملف")');

  // Verify attachment appears on ticket in Arabic
  await page.waitForSelector("text=تمت مشاركة الملف مع الدعم.");
  assert.equal(attachedAssetId, ownedFileId);
  const sharedBadge = page.locator("span.badge:has-text('مشارك')");
  await sharedBadge.waitFor();
  assert.equal(await sharedBadge.isVisible(), true);

  // First-rating journey in Arabic
  await page.waitForSelector("text=قيّم جودة الدعم:");
  const ratingBtn = page.locator('div:has-text("قيّم جودة الدعم:") button:has-text("5")');
  await ratingBtn.click();

  // Verify rating recorded and acknowledged in Arabic
  await page.waitForSelector("text=شكرًا على تقييمك.");
  assert.equal(submittedRating, 5);

  // Rating buttons gone
  assert.equal(await page.locator("text=قيّم جودة الدعم:").count(), 0);

  await context.close();
});

test("negative browser case: attaching an unowned file is refused", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();

  const unownedFileId = "99999999-9999-4999-8999-999999999999";
  await page.route(
    "**/api/v1/**",
    createMockHandler({
      ticketSubject: "Security check ticket",
      // Student owns a file in library, but server refuses attachment of unowned file (403)
      ownedFiles: [{ id: unownedFileId, state: "ACCEPTED", declared_size: 1024, created_at: "2026-10-21T09:00:00Z" }],
      attachRejectStatus: 403,
    }),
  );

  await page.goto(`${baseUrl}/en/support`);

  // Open ticket
  const ticketBtn = page.locator('button:has-text("Security check ticket")');
  await ticketBtn.waitFor();
  await ticketBtn.click();

  // Attempt to attach unowned file
  await page.waitForSelector("select");
  await page.selectOption("select", unownedFileId);
  await page.check("#confirm-share");
  await page.click('button:has-text("Share the file")');

  // UI must show refusal (denied access) and must not show attachment as shared
  await page.waitForSelector("text=An activated adult student account is required to use support.");
  const sharedBadges = page.locator("span.badge:has-text('shared')");
  assert.equal(await sharedBadges.count(), 0);

  await context.close();
});
