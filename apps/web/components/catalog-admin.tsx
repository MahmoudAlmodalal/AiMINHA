"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createHealthClient, getCsrf, validateSession } from "@minhaai/contracts";
import { catalogLabel } from "./catalog-presentation";
import type { AdminScholarship, Candidate, Source } from "./catalog-types";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ShieldCheck, RotateCcw, CheckCircle2, AlertTriangle } from "lucide-react";

const client = createHealthClient();
type SourceInput = Omit<Source, "id" | "version_id" | "revision" | "editor_id" | "automation_enabled">;
const blankSource: SourceInput = {
  name: "",
  url: "",
  permission_status: "UNVERIFIED",
  license_basis: "",
  permission_evidence: "",
  date_checked: null,
  valid_until: null,
  freshness_days: null,
  allow_manual: true,
  allow_import: false,
  reason: "",
};
const blankCandidate: Candidate = {
  source_id: "",
  title: "",
  provider: "",
  summary: "",
  education_levels: [],
  disciplines: [],
  countries: [],
  languages: [],
  funding: "UNKNOWN",
  criteria: [],
  required_documents: [],
  submission_url: null,
  rounds: [
    { kind: "UNKNOWN", label: "", source_text: "", closes_at: null, deadline_date: null, timezone: null },
  ],
  source_checked_at: null,
  internal_notes: "",
  origin: "MANUAL",
  reason: "",
};
const actionStates = {
  APPROVE: ["DRAFT", "REVERIFY"],
  REJECT: ["DRAFT", "REVERIFY"],
  REVERIFY: ["PUBLISHED", "REVERIFY"],
  SUSPEND: ["PUBLISHED", "REVERIFY"],
  ARCHIVE: ["PUBLISHED", "REVERIFY", "REJECTED", "SUSPENDED"],
  RESTORE: ["SUSPENDED", "ARCHIVED"],
};
function sourceInput(item: Source): SourceInput {
  return {
    name: item.name,
    url: item.url,
    permission_status: item.permission_status,
    license_basis: item.license_basis,
    permission_evidence: item.permission_evidence,
    date_checked: item.date_checked,
    valid_until: item.valid_until,
    freshness_days: item.freshness_days,
    allow_manual: item.allow_manual,
    allow_import: item.allow_import,
    reason: "",
  };
}
export function CatalogAdmin({ locale }: { locale: "ar" | "en" }) {
  const ar = locale === "ar";
  const [sources, setSources] = useState<Source[]>([]);
  const [queue, setQueue] = useState<AdminScholarship[]>([]);
  const [selected, setSelected] = useState<AdminScholarship | null>(null);
  const [, setPrevious] = useState<AdminScholarship["latest"] | null>(null);
  const [, setSourceForm] = useState<SourceInput>(blankSource);
  const [, setSourceEdit] = useState<Source | null>(null);
  const [, setCandidate] = useState<Candidate>(blankCandidate);
  const [, setCandidateEdit] = useState<AdminScholarship | null>(null);
  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [visibility, setVisibility] = useState("");
  const [page, setPage] = useState(1);
  const [, setTotal] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const keys = useRef(new Map<string, string>());

  function clearRestrictedContent() {
    setAuthorized(false);
    setSources([]);
    setQueue([]);
    setSelected(null);
    setPrevious(null);
    setCandidate(blankCandidate);
    setCandidateEdit(null);
    setSourceForm(blankSource);
    setSourceEdit(null);
    setReason("");
    setReviewed(false);
  }

  function errorMessage(code: string) {
    const messages: Record<string, [string, string]> = {
      ADMIN_UNAVAILABLE: [
        "المراجعة غير متاحة. يلزم حساب أدمن بصلاحية المراجعة وتحقق متعدد العوامل حديث من الخادم.",
        "Review is unavailable. A scoped Admin account and recent server-verified MFA are required.",
      ],
      ADMIN_MFA_REQUIRED: [
        "انتهى تحقق الجلسة أو لا تسمح صلاحياتها بالمراجعة. أعد تسجيل الدخول والتحقق المعتمد من الخادم.",
        "The session proof expired or does not permit review. Sign in and complete the approved server verification.",
      ],
      FORBIDDEN: [
        "لا تسمح صلاحيات الجلسة بهذه العملية. اعتماد المصدر يحتاج صلاحية مستقلة.",
        "This session does not permit the action. Source approval requires a separate scope.",
      ],
      SOURCE_NOT_PERMITTED: [
        "المصدر غير مأذون حاليًا لهذه العملية. راجع سجل الإذن.",
        "The source is not currently permitted for this operation. Review its permission record.",
      ],
      PRECONDITION_FAILED: [
        "تغيرت النسخة. أعد التحميل وراجع النسخة الحالية قبل القرار.",
        "The revision changed. Reload and review the current version before deciding.",
      ],
      STALE_REVISION: ["تغيرت النسخة. أعد التحميل وراجعها.", "The revision changed. Reload and review it."],
      UNKNOWN_OUTCOME: [
        "تعذر تأكيد النتيجة. أعد تحميل السجل أولًا؛ إعادة الطلب نفسه تستخدم معرف العملية نفسه.",
        "The outcome could not be confirmed. Reload the record first; retrying the same request uses the same operation key.",
      ],
    };
    return (
      messages[code]?.[ar ? 0 : 1] ??
      (ar
        ? "تعذر تأكيد النتيجة. راجع المدخلات والإذن والسجل الحالي قبل إعادة المحاولة."
        : "The outcome could not be confirmed. Review the input, permission and current record before retrying.")
    );
  }

  async function headers(path: string, body: unknown, revision?: number) {
    const fingerprint = `${path}:${JSON.stringify(body)}:${revision ?? ""}`;
    if (!keys.current.has(fingerprint)) keys.current.set(fingerprint, crypto.randomUUID());
    return {
      "X-CSRFToken": await getCsrf(client),
      "Idempotency-Key": keys.current.get(fingerprint)!,
      ...(revision === undefined ? {} : { "If-Match": `"${revision}"` }),
    };
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await action();
    } catch (error) {
      const code = error instanceof Error ? error.message : "UNKNOWN_OUTCOME";
      if (
        ["ADMIN_UNAVAILABLE", "ADMIN_MFA_REQUIRED", "SESSION_EXPIRED", "VERIFIED_ADULT_REQUIRED"].includes(
          code
        )
      )
        clearRestrictedContent();
      setFailed(true);
      setMessage(errorMessage(code));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const session = await client.GET("/api/v1/session", { signal: controller.signal });
        if (!session.response.ok || !session.data || validateSession(session.data).roles[0] !== "ADMIN")
          throw new Error("ADMIN_UNAVAILABLE");
        const [registry, candidates] = await Promise.all([
          client.GET("/api/v1/admin/sources", { signal: controller.signal }),
          client.GET("/api/v1/admin/scholarships", {
            signal: controller.signal,
            params: {
              query: {
                page,
                page_size: 12,
                visibility: (visibility || undefined) as AdminScholarship["visibility"] | undefined,
              },
            },
          }),
        ]);
        if (controller.signal.aborted) return;
        if (!registry.response.ok || !registry.data || !candidates.response.ok || !candidates.data)
          throw new Error("ADMIN_UNAVAILABLE");
        setSources(registry.data.items);
        setQueue(candidates.data.items);
        setTotal(candidates.data.total);
        setAuthorized(true);
        setFailed(false);
        setBusy(false);
      } catch {
        if (controller.signal.aborted) return;
        clearRestrictedContent();
        setFailed(true);
        setMessage(errorMessage("ADMIN_UNAVAILABLE"));
        setBusy(false);
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh, page, visibility, locale]);

  async function select(item: AdminScholarship) {
    await run(async () => {
      const response = await client.GET("/api/v1/admin/scholarships/{scholarship_id}", {
        params: { path: { scholarship_id: item.id } },
      });
      if (!response.response.ok || !response.data)
        throw new Error(response.response.status === 403 ? "ADMIN_UNAVAILABLE" : "UNKNOWN_OUTCOME");
      setSelected(response.data);
      setPrevious(response.data.versions.at(-2) ?? null);
      setReason("");
      setReviewed(false);
    });
  }

  async function moderate(
    action: "APPROVE" | "REJECT" | "REVERIFY" | "SUSPEND" | "ARCHIVE" | "RESTORE"
  ) {
    if (!selected) return;
    await run(async () => {
      const body = { version_id: selected.latest.id, action, reason };
      const response = await client.POST("/api/v1/admin/scholarships/{scholarship_id}/moderation", {
        body,
        params: {
          path: { scholarship_id: selected.id },
          header: {
            ...(await headers(
              `/api/v1/admin/scholarships/${selected.id}/moderation`,
              body,
              selected.revision
            )),
            "If-Match": `"${selected.revision}"`,
          },
        },
      });
      if (!response.response.ok || !response.data)
        throw new Error(response.error?.code ?? "UNKNOWN_OUTCOME");
      setSelected(response.data);
      setReviewed(false);
      setReason("");
      setRefresh((value) => value + 1);
      setMessage(ar ? "سُجل قرار المراجعة على النسخة المحددة." : "The moderation decision was recorded.");
    });
  }

  const source = selected ? sources.find((item) => item.id === selected.latest.source_id) : null;

  return (
    <section aria-busy={busy} className="space-y-8">
      <Alert variant="info">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>
          {ar
            ? "لوحة مراجعة المشرفين. المراجعة تتطلب صلاحية MODERATION وتحققًا متعدد العوامل حديثًا من الخادم."
            : "Admin Moderation Desk. Scoped permissions and recent server MFA verification are strictly required."}
        </AlertDescription>
      </Alert>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <Button
          disabled={busy}
          variant="outline"
          onClick={() => {
            setBusy(true);
            setRefresh((value) => value + 1);
          }}
          className="gap-2"
        >
          <RotateCcw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>{ar ? "إعادة تحميل السجل" : "Reload records"}</span>
        </Button>

        <Link
          href={`/${locale}/account`}
          className="text-sm font-semibold text-[var(--color-action)] hover:underline"
        >
          {ar ? "الحساب وإدارة الجلسة" : "Account & session"}
        </Link>
      </div>

      {message && (
        <Alert variant={failed ? "danger" : "success"}>
          {failed ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}

      {authorized && (
        <>
          <section className="space-y-4">
            <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "سجل المصادر والأذونات" : "Sources & Permission Registry"}
            </h2>
            <p className="text-sm text-[var(--color-text-secondary)] m-0">
              {ar
                ? "لا توجد أتمتة لجلب المصادر. السماح بالاستيراد ليس تشغيلًا للزحف؛ الإدخال يدوي فقط."
                : "No automated crawling is active. Permitted sources support verified manual entry only."}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {sources.map((item) => (
                <Card key={item.id} className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-bold text-[var(--color-text)] m-0">{item.name}</h3>
                    <Badge
                      variant={
                        item.permission_status === "APPROVED"
                          ? "success"
                          : item.permission_status === "BLOCKED"
                          ? "danger"
                          : "warning"
                      }
                    >
                      {catalogLabel(item.permission_status, ar)}
                    </Badge>
                  </div>

                  <p className="text-xs text-[var(--color-text-secondary)] truncate m-0 font-mono">
                    <bdi>{item.url}</bdi>
                  </p>

                  <dl className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-[var(--color-border-decorative)]/40">
                    <div>
                      <dt className="text-[var(--color-text-secondary)]">{ar ? "أساس الاستخدام" : "Basis"}:</dt>
                      <dd className="font-semibold text-[var(--color-text)] m-0 truncate">{item.license_basis || "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--color-text-secondary)]">{ar ? "نافذة الفحص" : "Window"}:</dt>
                      <dd className="font-semibold text-[var(--color-text)] m-0">
                        {item.freshness_days ? `${item.freshness_days} ${ar ? "يوم" : "days"}` : "—"}
                      </dd>
                    </div>
                  </dl>

                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setSourceEdit(item);
                      setSourceForm(sourceInput(item));
                    }}
                    className="w-full text-xs"
                  >
                    {ar ? "إعداد إصدار مصدر جديد" : "Prepare source revision"}
                  </Button>
                </Card>
              ))}
            </div>
          </section>

          <section className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "قائمة المراجعة البشرية للمنح" : "Human Moderation Queue"}
            </h2>

            <div className="flex items-center gap-3 max-w-xs">
              <Label htmlFor="queue-filter">{ar ? "تصفية بالحالة" : "Filter state"}</Label>
              <Select
                id="queue-filter"
                value={visibility}
                disabled={busy}
                onChange={(e) => {
                  setBusy(true);
                  setPage(1);
                  setVisibility(e.target.value);
                  setSelected(null);
                }}
              >
                <option value="">{ar ? "كل الحالات" : "All states"}</option>
                {["DRAFT", "PUBLISHED", "REVERIFY", "SUSPENDED", "ARCHIVED", "REJECTED"].map((value) => (
                  <option key={value} value={value}>
                    {catalogLabel(value, ar)}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {queue.map((item) => (
                <Card key={item.id} className="p-5 flex flex-col justify-between gap-3">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-base font-bold text-[var(--color-text)] m-0 line-clamp-2">
                        {item.latest.title}
                      </h3>
                      <Badge variant="outline">{catalogLabel(item.visibility, ar)}</Badge>
                    </div>
                    <p className="text-xs text-[var(--color-text-secondary)] m-0">
                      {ar ? "نسخة" : "Version"} {item.latest.version} · {item.latest.provider}
                    </p>
                  </div>

                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void select(item)}
                    className="w-full text-xs"
                  >
                    {ar ? "افتح الأدلة والمراجعة" : "Open evidence & review"}
                  </Button>
                </Card>
              ))}
            </div>
          </section>

          {selected && (
            <Card className="p-6 space-y-6 border-[var(--color-action)]/30">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
                    {ar ? "مراجعة النسخة:" : "Reviewing version:"} {selected.latest.title}
                  </h2>
                  <p className="text-xs font-mono text-[var(--color-text-secondary)] mt-1 m-0">
                    ID: {selected.latest.id} · SHA-256: {selected.latest.content_hash.slice(0, 16)}…
                  </p>
                </div>
                <Badge variant="default">{catalogLabel(selected.visibility, ar)}</Badge>
              </div>

              <div className="space-y-4">
                <Label htmlFor="mod-reason" required>
                  {ar ? "سبب قرار المراجعة (إلزامي)" : "Moderation decision reason (required)"}
                </Label>
                <Textarea
                  id="mod-reason"
                  rows={3}
                  value={reason}
                  placeholder={ar ? "اكتب سبب القرار بالتفصيل…" : "Enter decision rationale in detail…"}
                  onChange={(e) => setReason(e.target.value)}
                />

                <label className="flex items-start gap-2.5 text-sm font-medium text-[var(--color-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-[var(--color-border-control)]"
                  />
                  <span>
                    {ar
                      ? "راجعت هذه النسخة بعينها والأدلة والإذن والتكرارات المحتملة"
                      : "I reviewed this exact version, its evidence, source permission and potential duplicates"}
                  </span>
                </label>

                <div className="flex flex-wrap gap-2 pt-2">
                  {(["APPROVE", "REJECT", "REVERIFY", "SUSPEND", "ARCHIVE", "RESTORE"] as const).map(
                    (action) => (
                      <Button
                        key={action}
                        disabled={
                          busy ||
                          !reason.trim() ||
                          !reviewed ||
                          !actionStates[action].includes(selected.visibility) ||
                          (action === "APPROVE" &&
                            (source?.permission_status !== "APPROVED" ||
                              source.version_id !== selected.latest.source_revision_id))
                        }
                        variant={action === "APPROVE" ? "default" : action === "REJECT" ? "destructive" : "outline"}
                        size="sm"
                        onClick={() => void moderate(action)}
                      >
                        {
                          ({
                            APPROVE: ar ? "اعتماد ونشر النسخة" : "Approve & publish",
                            REJECT: ar ? "رفض" : "Reject",
                            REVERIFY: ar ? "طلب إعادة تحقق" : "Require reverification",
                            SUSPEND: ar ? "تعليق" : "Suspend",
                            ARCHIVE: ar ? "أرشفة" : "Archive",
                            RESTORE: ar ? "استعادة للمراجعة" : "Restore for review",
                          }[action])
                        }
                      </Button>
                    )
                  )}
                </div>
              </div>
            </Card>
          )}
        </>
      )}
    </section>
  );
}
