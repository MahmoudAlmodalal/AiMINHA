"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createHealthClient, validateSession, type components } from "@minhaai/contracts";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  RefreshCw,
  AlertTriangle,
  Info,
  ChevronLeft,
  ChevronRight,
  ShieldAlert,
  ArrowUpRight,
  ArrowDownLeft,
} from "lucide-react";

type Wallet = components["schemas"]["Wallet"];
type CreditEntries = components["schemas"]["CreditEntries"];
type CreditOperations = components["schemas"]["CreditOperations"];
type CreditOperation = components["schemas"]["CreditOperation"];
type CreditService = CreditOperation["service"];
type CreditState = CreditOperation["state"];
type Page<T> = { items: T[]; total: number; page: number; page_size: number };
const client = createHealthClient();
const pageSize = 10;

export function CreditWallet({ locale }: { locale: "ar" | "en" }) {
  const ar = locale === "ar";
  const [access, setAccess] = useState<"loading" | "ready" | "denied" | "unavailable">("loading");
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [entries, setEntries] = useState<CreditEntries | null>(null);
  const [operations, setOperations] = useState<CreditOperations | null>(null);
  const [entryPage, setEntryPage] = useState(1);
  const [operationPage, setOperationPage] = useState(1);
  const [attempt, setAttempt] = useState(0);

  const count = (value: number) => new Intl.NumberFormat(locale).format(value);
  const credits = (value: number) => `${count(value)} ${ar ? "رصيد استخدام" : "Credits"}`;
  const dateTime = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Hebron",
    }).format(new Date(value));

  const services: Record<CreditService, string> = ar
    ? {
        MATCHING_AI: "شرح المطابقة بالذكاء الاصطناعي",
        CV_EXTRACTION: "استخراج بيانات السيرة الذاتية",
        DOCUMENT_NEW: "إنشاء مستند جديد",
      }
    : {
        MATCHING_AI: "AI matching explanation",
        CV_EXTRACTION: "CV extraction",
        DOCUMENT_NEW: "New document",
      };

  const stateLabels: Record<CreditState, string> = ar
    ? {
        RESERVED: "محجوزة",
        RUNNING: "قيد التنفيذ",
        RECONCILING: "قيد المطابقة والتحقق",
        SETTLED: "خُصمت مرة واحدة",
        RELEASED: "حُرّر الحجز",
      }
    : {
        RESERVED: "Reserved",
        RUNNING: "Running",
        RECONCILING: "Reconciling",
        SETTLED: "Settled once",
        RELEASED: "Reservation released",
      };

  const stateVariants: Record<CreditState, "warning" | "info" | "success" | "secondary"> = {
    RESERVED: "warning",
    RUNNING: "info",
    RECONCILING: "warning",
    SETTLED: "success",
    RELEASED: "secondary",
  };

  const stateExplanations: Record<CreditState, string> = ar
    ? {
        RESERVED: "الرصيد محجوز، ولم يحدث خصم نهائي بعد.",
        RUNNING: "الرصيد محجوز أثناء التنفيذ. لا يعني بدء العملية نجاح المخرج.",
        RECONCILING: "نتيجة العملية غير محسومة. يبقى الحجز حتى التحقق؛ مرور الوقت لا يحرر الرصيد تلقائيًا.",
        SETTLED: "تم اعتماد مخرج صالح ومحفوظ قبل الخصم النهائي.",
        RELEASED: "حُرّر الحجز بعد ثبوت الفشل، من دون خصم نهائي لهذه العملية.",
      }
    : {
        RESERVED: "Credits are held. No final debit has been posted.",
        RUNNING: "Credits remain held during execution. Starting an operation does not mean its output succeeded.",
        RECONCILING: "The outcome is uncertain. Credits remain held until verified; elapsed time does not automatically release them.",
        SETTLED: "A valid saved output was accepted before the final debit.",
        RELEASED: "The reservation was released after a proven failure, without a final debit for this operation.",
      };

  useEffect(() => {
    const controller = new AbortController();
    function clearPrivate() {
      setWallet(null);
      setEntries(null);
      setOperations(null);
    }
    void (async () => {
      clearPrivate();
      setAccess("loading");
      try {
        const session = await client.GET("/api/v1/session", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if ([401, 403].includes(session.response.status)) {
          setAccess("denied");
          return;
        }
        if (!session.response.ok || !session.data) throw new Error();
        if (validateSession(session.data).roles[0] !== "STUDENT") {
          setAccess("denied");
          return;
        }
        const [balance, history, progress] = await Promise.all([
          client.GET("/api/v1/wallet", { signal: controller.signal }),
          client.GET("/api/v1/wallet/entries", {
            signal: controller.signal,
            params: { query: { page: entryPage, page_size: pageSize } },
          }),
          client.GET("/api/v1/operations", {
            signal: controller.signal,
            params: { query: { page: operationPage, page_size: pageSize } },
          }),
        ]);
        if (controller.signal.aborted) return;
        if ([balance, history, progress].some((result) => [401, 403].includes(result.response.status))) {
          clearPrivate();
          setAccess("denied");
          return;
        }
        if (
          !balance.response.ok ||
          !balance.data ||
          !history.response.ok ||
          !history.data ||
          !progress.response.ok ||
          !progress.data
        )
          throw new Error();
        setWallet(balance.data);
        setEntries(history.data);
        setOperations(progress.data);
        setAccess("ready");
      } catch {
        if (!controller.signal.aborted) {
          clearPrivate();
          setAccess("unavailable");
        }
      }
    })();
    return () => controller.abort();
  }, [entryPage, operationPage, attempt]);

  function paginate<T>(page: Page<T>, move: (value: number) => void, label: string) {
    return (
      <nav
        className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-[var(--color-border-decorative)]/60"
        aria-label={label}
      >
        <Button
          type="button"
          variant="outline"
          disabled={page.page <= 1}
          onClick={() => move(page.page - 1)}
          className="gap-2"
        >
          {ar ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          <span>{ar ? "السابق" : "Previous"}</span>
        </Button>
        <span className="text-xs font-medium text-[var(--color-text-secondary)]">
          {ar
            ? `الصفحة ${count(page.page)} · ${count(page.total)} سجلًا إجمالًا`
            : `Page ${count(page.page)} · ${count(page.total)} records in total`}
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={page.page * page.page_size >= page.total}
          onClick={() => move(page.page + 1)}
          className="gap-2"
        >
          <span>{ar ? "التالي" : "Next"}</span>
          {ar ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </Button>
      </nav>
    );
  }

  return (
    <section
      className="space-y-8"
      aria-label={ar ? "رصيدك وسجل الاستخدام" : "Your Credits and usage history"}
      aria-busy={access === "loading"}
    >
      <Alert variant="info">
        <Info className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>
          {ar
            ? "الرصيد وحدات استخدام داخلية، وليس نقودًا. الشراء غير متاح في التجربة. التصفح وفحص الأهلية بالقواعد مجانيان."
            : "Credits are internal usage units, not money. Purchases are unavailable during beta. Browsing and rules-based eligibility are free."}
        </AlertDescription>
      </Alert>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <Button
          type="button"
          variant="outline"
          disabled={access === "loading"}
          onClick={() => setAttempt((value) => value + 1)}
          className="gap-2"
        >
          <RefreshCw
            className={`h-4 w-4 ${access === "loading" ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{ar ? "تحديث البيانات" : "Refresh data"}</span>
        </Button>

        {access === "loading" && (
          <p role="status" className="text-sm text-[var(--color-text-secondary)] m-0">
            {ar ? "جارٍ التحقق وتحميل الرصيد…" : "Verifying access and loading your wallet…"}
          </p>
        )}
      </div>

      {access === "denied" && (
        <Alert variant="danger">
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "يلزم حساب طالب بالغ ومؤكد البريد لعرض رصيدك."
              : "A verified adult student account is required to view your own wallet."}{" "}
            <Link
              href={`/${locale}/account`}
              className="font-bold underline text-[var(--color-action)]"
            >
              {ar ? "إدارة الحساب والدخول" : "Sign in or manage your account"}
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {access === "unavailable" && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "تعذر تحميل الرصيد. لا يمكن استنتاج أن رصيدك صفر أو أن الحجز تحرر. حاول التحديث."
              : "Your wallet could not be loaded. This does not mean your balance is zero or that a hold was released. Try refreshing."}
          </AlertDescription>
        </Alert>
      )}

      {access === "loading" && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[1, 2, 3].map((n) => (
            <Card key={n} className="p-6 space-y-2">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-8 w-3/4" />
            </Card>
          ))}
        </div>
      )}

      {access === "ready" && wallet && entries && operations && (
        <>
          <section aria-labelledby="credit-balance-title" className="space-y-4">
            <h2 id="credit-balance-title" className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "الرصيد الحالي" : "Current balance"}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Card className="border-[var(--color-action)]/30 bg-[var(--color-surface)]">
                <CardHeader className="pb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-action)]">
                    {ar ? "المتاح للإنفاق" : "Available to spend"}
                  </span>
                </CardHeader>
                <CardContent>
                  <div className="text-3xl font-black text-[var(--color-text)]">
                    {credits(wallet.available_balance)}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-warning-text)]">
                    {ar ? "المحجوز" : "Reserved"}
                  </span>
                </CardHeader>
                <CardContent>
                  <div className="text-3xl font-bold text-[var(--color-text)]">
                    {credits(wallet.reserved_balance)}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
                    {ar ? "صافي الرصيد المثبت" : "Posted balance"}
                  </span>
                </CardHeader>
                <CardContent>
                  <div className="text-3xl font-bold text-[var(--color-text)]">
                    {credits(wallet.posted_balance)}
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="text-sm text-[var(--color-text-secondary)] space-y-2 bg-[var(--color-canvas)]/50 p-4 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)]/60">
              <p className="m-0">
                {ar
                  ? "المتاح هو صافي الرصيد المثبت ناقص المحجوز. لا تجمعهما كرصيد إضافي؛ الحجز ليس خصمًا نهائيًا."
                  : "Available Credits equal the posted balance minus reservations. Do not add these balances together; a reservation is not a final debit."}
              </p>
              <p className="m-0">
                {wallet.signup_grant.awarded && wallet.signup_grant.amount !== null ? (
                  ar ? (
                    `مُنحت ${credits(wallet.signup_grant.amount)} مرة واحدة بعد تفعيل حسابك المؤهل.`
                  ) : (
                    `Your eligible activation received a once-only grant of ${credits(wallet.signup_grant.amount)}.`
                  )
                ) : ar ? (
                  "لا توجد منحة تفعيل مسجلة في البيانات الحالية."
                ) : (
                  "No activation grant is recorded in the current data."
                )}
                {wallet.signup_grant.awarded_at && (
                  <>
                    {" "}
                    {ar ? "وقت المنحة: " : "Granted: "}
                    <time dateTime={wallet.signup_grant.awarded_at}>
                      {dateTime(wallet.signup_grant.awarded_at)}
                    </time>
                    .
                  </>
                )}
              </p>
              <p className="m-0">
                {ar
                  ? "لا تنتهي صلاحية الرصيد لمجرد مرور الوقت أثناء نشاط الحساب. طلب حذف الحساب يوقف الاستخدام ويجمّد الرصيد وفق سياسة الاستعادة."
                  : "Credits do not expire just because time passes while your account is active. Account deletion disables usage and freezes Credits under the recovery policy."}
              </p>
            </div>
          </section>

          <section aria-labelledby="credit-limits-title" className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 id="credit-limits-title" className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "حدود الاستخدام اليومي" : "Daily usage limits"}
            </h2>

            <Alert variant="warning">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>
                {ar
                  ? "الحد اليومي سقف إنفاق، وليس تعبئة رصيد. بدء يوم جديد لا يضيف أي رصيد."
                  : "The daily limit caps spending; it is not a refill. A new day does not add Credits."}
              </AlertDescription>
            </Alert>

            <p className="text-xs font-mono text-[var(--color-text-secondary)] m-0">
              {ar ? "اليوم المحاسبي: " : "Accounting day: "}
              <bdi dir="ltr">
                {wallet.daily.day} · {wallet.daily.timezone}
              </bdi>
            </p>

            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
              <div className="p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)]">
                <dt className="text-xs text-[var(--color-text-secondary)]">{ar ? "حد إنفاقك اليومي" : "Your daily spending cap"}</dt>
                <dd className="text-lg font-bold text-[var(--color-text)] m-0 mt-1">{credits(wallet.daily.cap)}</dd>
              </div>
              <div className="p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)]">
                <dt className="text-xs text-[var(--color-text-secondary)]">{ar ? "خُصم لهذا اليوم" : "Settled for this day"}</dt>
                <dd className="text-lg font-bold text-[var(--color-text)] m-0 mt-1">{credits(wallet.daily.spent)}</dd>
              </div>
              <div className="p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)]">
                <dt className="text-xs text-[var(--color-text-secondary)]">{ar ? "محجوز لهذا اليوم" : "Reserved for this day"}</dt>
                <dd className="text-lg font-bold text-[var(--color-text)] m-0 mt-1">{credits(wallet.daily.reserved)}</dd>
              </div>
              <div className="p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)]">
                <dt className="text-xs text-[var(--color-text-secondary)]">{ar ? "المتبقي ضمن الحد اليومي" : "Remaining daily allowance"}</dt>
                <dd className="text-lg font-bold text-[var(--color-action)] m-0 mt-1">{credits(wallet.daily.remaining)}</dd>
              </div>
              <div className="p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] sm:col-span-2">
                <dt className="text-xs text-[var(--color-text-secondary)]">
                  {ar ? "عمليات الذكاء الاصطناعي المقبولة عالميًا" : "Global AI operations admitted"}
                </dt>
                <dd className="text-lg font-bold text-[var(--color-text)] m-0 mt-1">
                  {count(wallet.global_daily.admitted_operations)} / {count(wallet.global_daily.cap)} ·{" "}
                  <span className="text-sm font-normal text-[var(--color-text-secondary)]">
                    {ar ? "المتبقي: " : "remaining: "}
                    {count(wallet.global_daily.remaining)}
                  </span>
                </dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="credit-policy-title" className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 id="credit-policy-title" className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "السياسة والأسعار الداخلية الحالية" : "Current policy and internal prices"}
            </h2>
            <p className="text-sm text-[var(--color-text-secondary)] m-0">
              {ar ? "إصدار السياسة: " : "Policy version: "}
              <strong>{count(wallet.policy.version)}</strong>.{" "}
              {ar
                ? "تسري تغييرات الأسعار على العمليات الجديدة؛ تحتفظ العملية السابقة بسعرها وإصدارها المسجلين."
                : "Price changes apply to new operations; earlier operations retain their captured price and version."}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              {(Object.keys(services) as CreditService[]).map((service) => (
                <div
                  key={service}
                  className="flex items-center justify-between p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)]"
                >
                  <span className="font-medium text-[var(--color-text)]">{services[service]}</span>
                  <Badge variant="outline">{credits(wallet.policy.prices[service])}</Badge>
                </div>
              ))}
              <div className="flex items-center justify-between p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)]">
                <span className="font-medium text-[var(--color-text)]">
                  {ar ? "منحة التفعيل للطلاب الجدد" : "Activation grant for new students"}
                </span>
                <Badge variant="success">{credits(wallet.policy.signup_grant)}</Badge>
              </div>
            </div>
          </section>

          <section aria-labelledby="credit-operations-title" className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 id="credit-operations-title" className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "حالة العمليات" : "Operation status"}
            </h2>

            {operations.total === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)] italic">
                {ar
                  ? "لا توجد عمليات مسجلة. لا يبدأ عرض هذه الصفحة أي عملية."
                  : "No operations are recorded. Viewing this page does not start one."}
              </p>
            ) : (
              <div className="space-y-3">
                {operations.items.map((operation) => (
                  <Card key={operation.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-bold text-[var(--color-text)] m-0">
                        {services[operation.service]}
                      </h3>
                      <Badge variant={stateVariants[operation.state]}>
                        {stateLabels[operation.state]}
                      </Badge>
                    </div>

                    <p className="text-xs text-[var(--color-text-secondary)] m-0">
                      {stateExplanations[operation.state]}
                    </p>

                    {operation.resolution_overdue && (
                      <Alert variant="warning">
                        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                        <AlertDescription>
                          {ar
                            ? "تجاوزت العملية هدف المتابعة. لا يعني ذلك ثبوت الفشل أو تحرير الحجز."
                            : "This operation is past its review target. This does not prove failure or release the reservation."}
                        </AlertDescription>
                      </Alert>
                    )}

                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-2 border-t border-[var(--color-border-decorative)]/40">
                      <div>
                        <dt className="text-[var(--color-text-secondary)]">{ar ? "السعر" : "Price"}</dt>
                        <dd className="font-semibold text-[var(--color-text)] m-0">{credits(operation.price)}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--color-text-secondary)]">{ar ? "تاريخ الإنشاء" : "Created"}</dt>
                        <dd className="font-mono text-[var(--color-text)] m-0">{dateTime(operation.created_at)}</dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[var(--color-text-secondary)]">{ar ? "معرّف العملية" : "Operation ID"}</dt>
                        <dd className="font-mono text-[var(--color-text-secondary)] truncate m-0">
                          <bdi dir="ltr">{operation.id}</bdi>
                        </dd>
                      </div>
                    </dl>
                  </Card>
                ))}
              </div>
            )}
            {operations.total > 0 &&
              paginate(operations, setOperationPage, ar ? "صفحات العمليات" : "Operation pages")}
          </section>

          <section aria-labelledby="credit-ledger-title" className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 id="credit-ledger-title" className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "سجل الحركات المثبتة" : "Posted ledger history"}
            </h2>

            {entries.total === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)] italic">
                {ar
                  ? "لا توجد حركات مثبتة في السجل. لا يُستنتج من ذلك عدم وجود حجوزات."
                  : "No ledger entries are posted. This does not imply that no reservations exist."}
              </p>
            ) : (
              <div className="space-y-3">
                {entries.items.map((entry) => (
                  <Card key={entry.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        {entry.amount > 0 ? (
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-success-surface)] text-[var(--color-success-text)]">
                            <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                          </span>
                        ) : (
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-canvas)] text-[var(--color-text)]">
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                          </span>
                        )}
                        <h3 className="text-sm font-bold text-[var(--color-text)] m-0">
                          {entry.kind === "SIGNUP_GRANT"
                            ? ar
                              ? "منحة التفعيل مرة واحدة"
                              : "Once-only activation grant"
                            : ar
                            ? "خصم بعد اعتماد مخرج محفوظ"
                            : "Debit after accepting saved output"}
                        </h3>
                      </div>
                      <p className="text-xs text-[var(--color-text-secondary)] font-mono m-0">
                        {dateTime(entry.created_at)} · ID: <bdi dir="ltr">{entry.id}</bdi>
                      </p>
                    </div>

                    <div
                      className={`text-base font-black ${
                        entry.amount > 0 ? "text-[var(--color-success-text)]" : "text-[var(--color-text)]"
                      }`}
                    >
                      <bdi dir="ltr">
                        {new Intl.NumberFormat(locale, { signDisplay: "always" }).format(entry.amount)}
                      </bdi>{" "}
                      {ar ? "رصيد" : "Credits"}
                    </div>
                  </Card>
                ))}
              </div>
            )}
            {entries.total > 0 &&
              paginate(entries, setEntryPage, ar ? "صفحات سجل الحركات" : "Ledger pages")}
          </section>
        </>
      )}
    </section>
  );
}
