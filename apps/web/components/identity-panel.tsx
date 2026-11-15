"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createHealthClient, getCsrf, validateSession, type Session } from "@minhaai/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  LogIn,
  UserPlus,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  LogOut,
  RefreshCw,
  ExternalLink,
} from "lucide-react";

type Mode = "login" | "signup" | "verify" | "resend" | "resetRequest" | "reset" | "recovery" | "restore";
type Disclosure = { id: string; version: number; purpose: string; disclosure: string; available: boolean };
const client = createHealthClient();

export function IdentityPanel({ locale }: { locale: "ar" | "en" }) {
  const ar = locale === "ar";
  const [mode, setMode] = useState<Mode>("login");
  const [session, setSession] = useState<Session | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [token, setToken] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [disclosures, setDisclosures] = useState<Disclosure[]>([]);
  const [impact, setImpact] = useState<{ recovery_days: number; recovery_timezone: string; available: boolean } | null>(null);
  const callbackStarted = useRef(false);

  const labels: Record<Mode, string> = ar
    ? {
        login: "تسجيل الدخول",
        signup: "إنشاء حساب بالغ",
        verify: "تأكيد البريد",
        resend: "إعادة طلب الرمز",
        resetRequest: "طلب استعادة المرور",
        reset: "تغيير كلمة المرور",
        recovery: "طلب استعادة حساب محذوف",
        restore: "استعادة الحساب",
      }
    : {
        login: "Sign in",
        signup: "Create an adult account",
        verify: "Verify email",
        resend: "Resend code",
        resetRequest: "Request password reset",
        reset: "Reset password",
        recovery: "Request recovery",
        restore: "Restore account",
      };

  function errorMessage(code?: string) {
    const messages: Record<string, [string, string]> = {
      ADULT_REQUIRED: ["يجب أن يكون عمرك 18 عامًا على الأقل.", "You must be at least 18."],
      INVALID_CREDENTIALS: ["تعذّر الدخول. تحقق من بياناتك وتأكيد بريدك.", "Sign-in failed. Check your credentials and email verification."],
      PASSWORD_POLICY: ["اختر عبارة مرور قوية من 12 حرفًا على الأقل.", "Choose a strong passphrase of at least 12 characters."],
      GOOGLE_UNAVAILABLE: ["ربط Google غير متاح حاليًا.", "Google account linking is not currently available."],
      LEGAL_RETENTION_UNAVAILABLE: ["الحذف غير متاح لحين اعتماد سياسة الاحتفاظ.", "Deletion is unavailable until the retention policy is approved."],
      RESTORATION_EXPIRED: ["الاستعادة غير متاحة؛ قد تكون المهلة انتهت.", "Restoration is unavailable; the recovery period may have expired."],
      STALE_CONSENT: ["تغيّرت حالة الموافقة. راجعها وحاول مجددًا.", "Consent changed. Review it and try again."],
      IMPACT_REVIEW_REQUIRED: ["راجع مهلة الحذف الحالية قبل التأكيد.", "Review the current deletion period before confirming."],
      RATE_LIMITED: ["محاولات كثيرة. حاول لاحقًا.", "Too many attempts. Try later."],
    };
    return (
      messages[code ?? ""]?.[ar ? 0 : 1] ??
      (ar
        ? "تعذّر إتمام الطلب. تحقق من البيانات والرمز وحاول مجددًا."
        : "The request could not be completed. Check the details/code and try again.")
    );
  }

  async function headers() {
    return { "X-CSRFToken": await getCsrf(client), "Idempotency-Key": crypto.randomUUID() };
  }

  async function refreshImpact() {
    setConfirmed(false);
    setImpact(null);
    const result = await client.GET("/api/v1/account/deletions/impact");
    if (!result.response.ok || !result.data) throw new Error(result.error?.code);
    setImpact(result.data);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await action();
    } catch (error) {
      setFailed(true);
      if (error instanceof Error && error.message === "IMPACT_REVIEW_REQUIRED") {
        try { await refreshImpact(); } catch { setImpact(null); }
      }
      setMessage(errorMessage(error instanceof Error ? error.message : undefined));
    } finally {
      setPassword("");
      setToken("");
      setBusy(false);
    }
  }

  useEffect(() => {
    if (callbackStarted.current) return;
    callbackStarted.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code"),
      state = params.get("state");
    if (window.location.search) window.history.replaceState({}, "", window.location.pathname);
    if (code && state) {
      void (async () => {
        setBusy(true);
        try {
          const csrf = await getCsrf(client);
          const result = await client.POST("/api/v1/auth/google/callbacks", {
            body: { code, state },
            params: { header: { "X-CSRFToken": csrf } },
          });
          if (!result.data || !result.response.ok) throw new Error("GOOGLE_UNAVAILABLE");
          setSession(validateSession(result.data));
        } catch {
          setFailed(true);
          setMessage(ar ? "تعذّر تأكيد Google. حاول تسجيل الدخول بالبريد." : "Google verification failed. Try email sign-in.");
        } finally {
          setBusy(false);
        }
      })();
    } else {
      void client
        .GET("/api/v1/session")
        .then((result) => {
          if (result.data && result.response.ok) setSession(validateSession(result.data));
        })
        .catch(() => setSession(null));
    }
  }, [ar]);

  useEffect(() => {
    if (!session || session.roles[0] !== "STUDENT") return;
    void client
      .GET("/api/v1/consents/disclosures")
      .then((result) => {
        if (result.response.ok && result.data && Array.isArray(result.data.items))
          setDisclosures(result.data.items);
      })
      .catch(() => setDisclosures([]));
    void client
      .GET("/api/v1/account/deletions/impact")
      .then((result) => {
        if (result.response.ok && result.data) setImpact(result.data);
      })
      .catch(() => setImpact(null));
  }, [session]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const h = await headers();
      const params = { header: h };
      if (mode === "login") {
        const result = await client.POST("/api/v1/session/login", { body: { email, password }, params });
        if (!result.data || !result.response.ok) throw new Error(result.error?.code);
        setSession(validateSession(result.data));
        setMessage(ar ? "تم تسجيل الدخول بنجاح." : "Signed in successfully.");
        return;
      }
      const result =
        mode === "signup"
          ? await client.POST("/api/v1/auth/registrations", {
              body: { email, password, birth_date: birthDate, locale },
              params,
            })
          : mode === "verify"
          ? await client.POST("/api/v1/auth/email-verifications", { body: { challenge_token: token }, params })
          : mode === "resend"
          ? await client.POST("/api/v1/auth/email-verification-requests", { body: { email }, params })
          : mode === "resetRequest"
          ? await client.POST("/api/v1/auth/password-reset-requests", { body: { email }, params })
          : mode === "reset"
          ? await client.POST("/api/v1/auth/password-resets", {
              body: { challenge_token: token, password },
              params,
            })
          : mode === "recovery"
          ? await client.POST("/api/v1/account/recovery-requests", { body: { email }, params })
          : await client.POST("/api/v1/account/restorations", { body: { challenge_token: token }, params });
      if (!result.response.ok) throw new Error(result.error?.code);
      setMessage(
        ["verify", "reset", "restore"].includes(mode)
          ? ar
            ? "تم التحقق بنجاح. يمكنك تسجيل الدخول الآن."
            : "Verified. You can now sign in."
          : ar
          ? "تم استلام الطلب. راجع رسالة التحقق في بريدك إن كان الحساب مؤهلًا."
          : "Request received. Check your verification email if the account is eligible."
      );
    });
  }

  async function consent(disclosure: Disclosure, decision: "GRANT" | "REVOKE") {
    await run(async () => {
      const current = await client.GET("/api/v1/consents");
      const etag = current.response.headers.get("ETag");
      if (!current.response.ok || !etag) throw new Error();
      const result = await client.POST("/api/v1/consents", {
        body: { disclosure_id: disclosure.id, decision },
        params: { header: { ...(await headers()), "If-Match": etag } },
      });
      if (!result.response.ok) throw new Error(result.error?.code);
      setMessage(ar ? "تم حفظ قرار الموافقة بإصدار جديد." : "Consent decision saved as a new version.");
    });
  }

  async function reauth() {
    const result = await client.POST("/api/v1/session/reauthentications", {
      body: { password },
      params: { header: await headers() },
    });
    if (!result.data || !result.response.ok) throw new Error(result.error?.code);
    return result.data.reauthentication_token;
  }

  return (
    <section aria-label={ar ? "إدارة الحساب" : "Account management"} className="space-y-6">
      {!session ? (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-1.5 p-1 rounded-[var(--radius-control)] bg-[var(--color-disabled-surface)]">
            {(Object.keys(labels) as Mode[]).map((item) => (
              <button
                key={item}
                type="button"
                disabled={busy}
                aria-pressed={mode === item}
                onClick={() => {
                  setMode(item);
                  setPassword("");
                  setToken("");
                  setMessage("");
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-[calc(var(--radius-control)-2px)] transition-all min-h-[36px] ${
                  mode === item
                    ? "bg-[var(--color-surface)] text-[var(--color-action)] shadow-xs"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text)]"
                }`}
              >
                {labels[item]}
              </button>
            ))}
          </div>

          <form
            onSubmit={submit}
            className="rounded-[var(--radius-card)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] p-6 space-y-4 max-w-lg mx-auto shadow-xs"
          >
            <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
              {labels[mode]}
            </h2>

            {["login", "signup", "resend", "resetRequest", "recovery"].includes(mode) && (
              <div className="space-y-1.5">
                <Label htmlFor="id-email" required>
                  {ar ? "البريد الإلكتروني" : "Email address"}
                </Label>
                <Input
                  id="id-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  maxLength={254}
                />
              </div>
            )}

            {["login", "signup", "reset"].includes(mode) && (
              <div className="space-y-1.5">
                <Label htmlFor="id-password" required>
                  {ar ? "كلمة المرور" : "Password"}
                </Label>
                <Input
                  id="id-password"
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={mode === "login" ? 1 : 12}
                  maxLength={256}
                />
                {mode === "signup" && (
                  <p className="text-xs text-[var(--color-text-secondary)] m-0">
                    {ar
                      ? "اختر عبارة مرور قوية من 12 حرفًا على الأقل."
                      : "Choose a strong passphrase with at least 12 characters."}
                  </p>
                )}
              </div>
            )}

            {mode === "signup" && (
              <div className="space-y-1.5">
                <Label htmlFor="id-birth" required>
                  {ar ? "تاريخ الميلاد (18 عامًا على الأقل)" : "Date of birth (age 18 or older)"}
                </Label>
                <Input
                  id="id-birth"
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  required
                />
              </div>
            )}

            {["verify", "reset", "restore"].includes(mode) && (
              <div className="space-y-1.5">
                <Label htmlFor="id-token" required>
                  {ar ? "رمز التحقق" : "Verification code"}
                </Label>
                <Input
                  id="id-token"
                  type="text"
                  autoComplete="one-time-code"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  required
                  maxLength={2048}
                />
              </div>
            )}

            <Button disabled={busy} type="submit" className="w-full gap-2">
              {busy ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>{ar ? "جارٍ التحقق…" : "Verifying…"}</span>
                </>
              ) : (
                <>
                  {mode === "login" && <LogIn className="h-4 w-4" aria-hidden="true" />}
                  {mode === "signup" && <UserPlus className="h-4 w-4" aria-hidden="true" />}
                  <span>{labels[mode]}</span>
                </>
              )}
            </Button>
          </form>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-[var(--radius-control)] bg-[var(--color-success-surface)] border border-[var(--color-success-text)]/20">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 text-[var(--color-success-text)]" aria-hidden="true" />
              <div>
                <span className="font-bold text-[var(--color-success-text)]">
                  {ar ? "حساب مؤكد وبالغ" : "Verified Adult Account"}
                </span>
                <p className="text-xs text-[var(--color-text-secondary)] m-0">
                  {ar
                    ? "لا تُعرض بياناتك في الروابط أو السجلات العامة."
                    : "Your details are kept out of URLs and logs."}
                </p>
              </div>
            </div>

            <Button
              disabled={busy}
              variant="outline"
              onClick={() =>
                void run(async () => {
                  const result = await client.POST("/api/v1/session/logout", {
                    params: { header: await headers() },
                  });
                  if (!result.response.ok) throw new Error();
                  setSession(null);
                  setDisclosures([]);
                  setImpact(null);
                  setEmail("");
                  setBirthDate("");
                  setMessage(ar ? "تم تسجيل الخروج بنجاح." : "Signed out successfully.");
                })
              }
              className="gap-2"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>{ar ? "تسجيل الخروج" : "Sign out"}</span>
            </Button>
          </div>

          <div className="space-y-4">
            <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "الموافقات وإفصاحات الذكاء الاصطناعي" : "AI Privacy & Consent Disclosures"}
            </h2>
            <p className="text-sm text-[var(--color-text-secondary)] m-0">
              {ar
                ? "موافقة الذكاء الاصطناعي منفصلة واختيارية. لا تعني الموافقة أن معالجة بياناتك متاحة أو معتمدة تلقائيًا."
                : "Personal AI consent is separate and optional. Consent does not enable or approve data processing without contractual safety gates."}
            </p>

            {disclosures.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)] italic">
                {ar ? "لا توجد إفصاحات موافقة متاحة حاليًا." : "No consent disclosures currently available."}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4">
                {disclosures.map((disclosure) => (
                  <Card key={disclosure.id}>
                    <CardHeader>
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-base">
                          <bdi>{disclosure.purpose}</bdi>
                        </CardTitle>
                        <Badge variant="outline">
                          {ar ? "إصدار" : "v"} {disclosure.version}
                        </Badge>
                      </div>
                      <p className="text-sm text-[var(--color-text-secondary)] mt-2 mb-0">
                        {disclosure.disclosure}
                      </p>
                    </CardHeader>
                    <CardContent className="flex flex-wrap gap-2">
                      <Button
                        disabled={busy || !disclosure.available}
                        onClick={() => void consent(disclosure, "GRANT")}
                        size="sm"
                        className="gap-1.5"
                      >
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                        <span>{ar ? "أوافق صراحة" : "I explicitly consent"}</span>
                      </Button>
                      <Button
                        disabled={busy}
                        variant="outline"
                        onClick={() => void consent(disclosure, "REVOKE")}
                        size="sm"
                        className="gap-1.5"
                      >
                        <span>{ar ? "سحب الموافقة" : "Withdraw consent"}</span>
                      </Button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "إعادة التحقق وحذف الحساب" : "Reauthentication & Account Deletion"}
            </h2>

            <div className="max-w-md space-y-3">
              <Label htmlFor="id-cur-pass">
                {ar ? "كلمة المرور الحالية للتأكيد" : "Current password for confirmation"}
              </Label>
              <Input
                id="id-cur-pass"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />

              <Button
                disabled={busy || !password}
                variant="outline"
                onClick={() =>
                  void run(async () => {
                    await reauth();
                    const result = await client.POST("/api/v1/auth/google/authorizations", {
                      body: { intent: "LINK" },
                      params: { header: await headers() },
                    });
                    if (!result.data || !result.response.ok) throw new Error(result.error?.code);
                    window.location.assign(result.data.authorization_url);
                  })
                }
                className="gap-2 w-full"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                <span>{ar ? "ربط Google بعد إعادة التحقق" : "Link Google after reauthentication"}</span>
              </Button>
            </div>

            <div className="rounded-[var(--radius-card)] border border-[var(--color-danger-text)]/20 bg-[var(--color-danger-surface)] p-5 space-y-4 max-w-2xl">
              <div className="flex items-start gap-3">
                <Trash2 className="h-5 w-5 text-[var(--color-danger-text)] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-2">
                  <h3 className="text-base font-bold text-[var(--color-danger-text)] m-0">
                    {ar ? "حذف الحساب والبيانات" : "Account Deletion Impact"}
                  </h3>
                  <p className="text-sm text-[var(--color-danger-text)]/90 leading-relaxed m-0">
                    {ar
                      ? "الحذف يوقف الوصول فورًا. تُثبت مهلة الاستعادة عند التأكيد، ولا تُقبل الاستعادة عند لحظة انتهائها. لا يعني الطلب محو النسخ الاحتياطية فورًا."
                      : "Deletion stops access immediately. The recovery deadline is fixed at confirmation; restoration at that exact instant is too late. This does not promise immediate backup erasure."}
                  </p>
                </div>
              </div>

              {impact && (
                <p className="text-xs font-mono text-[var(--color-text-secondary)] m-0">
                  {ar ? "المهلة الحالية بالأيام الكاملة: " : "Current period in full elapsed days: "}
                  <strong className="text-[var(--color-text)]">{impact.recovery_days}</strong> ·{" "}
                  <bdi>{impact.recovery_timezone}</bdi>
                </p>
              )}

              <Button type="button" variant="outline" disabled={busy} onClick={() => void run(refreshImpact)}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                {ar ? "تحديث مراجعة أثر الحذف" : "Refresh deletion impact"}
              </Button>

              {!impact?.available && (
                <p className="text-xs text-[var(--color-danger-text)] m-0">
                  {ar
                    ? "الحذف غير متاح حاليًا حتى اعتماد سياسة الاحتفاظ."
                    : "Deletion is currently unavailable pending retention policy approval."}
                </p>
              )}

              <label className="flex items-start gap-2.5 text-sm font-medium text-[var(--color-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-[var(--color-border-control)]"
                />
                <span>
                  {ar ? "أفهم أثر الحذف وأؤكد الطلب" : "I understand the impact and confirm deletion"}
                </span>
              </label>

              <Button
                disabled={busy || !confirmed || !password || !impact?.available}
                variant="destructive"
                onClick={() =>
                  void run(async () => {
                    const reauthentication_token = await reauth();
                    const result = await client.POST("/api/v1/account/deletions", {
                      body: { confirm_impact: true, reauthentication_token },
                      params: { header: await headers() },
                    });
                    if (!result.data || !result.response.ok) throw new Error(result.error?.code);
                    setSession(null);
                    setDisclosures([]);
                    setImpact(null);
                    setConfirmed(false);
                    setEmail("");
                    setBirthDate("");
                    setMessage(
                      (ar ? "توقف الوصول. آخر موعد للاستعادة UTC: " : "Access stopped. Recovery deadline UTC: ") +
                        result.data.restore_until
                    );
                  })
                }
                className="gap-2"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>{ar ? "تأكيد حذف الحساب نهائيًا" : "Confirm account deletion"}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {message && (
        <Alert variant={failed ? "danger" : "success"}>
          {failed ? (
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          )}
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
