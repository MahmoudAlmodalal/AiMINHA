"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { createHealthClient, getCsrf, validateSession } from "@minhaai/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Bell,
  Check,
  CheckCheck,
  RotateCcw,
  ExternalLink,
  ShieldAlert,
  AlertTriangle,
  Info,
  Sliders,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

type Language = "ar" | "en";
type Preferences = {
  revision: number;
  timezone: string;
  deadline_enabled: boolean;
  source_enabled: boolean;
  document_enabled: boolean;
};
type Notice = {
  id: string;
  category: "DEADLINE" | "SOURCE_CHANGE" | "DOCUMENT_MISSING";
  event_id: string;
  event_version: number;
  offset_minutes: number | null;
  created_at: string;
  read_at: string | null;
  target: { kind: "APPLICATION" | "SCHOLARSHIP"; id: string; available: boolean };
  deadline: {
    closes_at: string;
    source_timezone: string;
    display_at: string;
    display_timezone: string;
    current: boolean;
  } | null;
};
type Inbox = {
  items: Notice[];
  total: number;
  unread_count: number;
  page: number;
  page_size: number;
};
const client = createHealthClient();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class RequestFailure extends Error {
  constructor(public code: string, public status = 0) {
    super(code);
  }
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RequestFailure("INVALID_RESPONSE");
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string") throw new RequestFailure("INVALID_RESPONSE");
  return value;
}
function id(value: unknown): string {
  const result = string(value);
  if (!uuid.test(result)) throw new RequestFailure("INVALID_RESPONSE");
  return result;
}
function integer(value: unknown, minimum = 0): number {
  if (!Number.isSafeInteger(value) || Number(value) < minimum)
    throw new RequestFailure("INVALID_RESPONSE");
  return Number(value);
}
function flag(value: unknown): boolean {
  if (typeof value !== "boolean") throw new RequestFailure("INVALID_RESPONSE");
  return value;
}
function instant(value: unknown): string {
  const result = string(value);
  if (!/(?:[zZ]|[+-]\d{2}:\d{2})$/.test(result) || !Number.isFinite(Date.parse(result)))
    throw new RequestFailure("INVALID_RESPONSE");
  return result;
}
function zone(value: unknown): string {
  const result = string(value);
  try {
    new Intl.DateTimeFormat("en", { timeZone: result }).format();
  } catch {
    throw new RequestFailure("INVALID_TIMEZONE");
  }
  return result;
}
function preferences(value: unknown): Preferences {
  const row = record(value);
  return {
    revision: integer(row.revision),
    timezone: zone(row.timezone),
    deadline_enabled: flag(row.deadline_enabled),
    source_enabled: flag(row.source_enabled),
    document_enabled: flag(row.document_enabled),
  };
}
function notice(value: unknown): Notice {
  const row = record(value),
    target = record(row.target);
  if (
    !["DEADLINE", "SOURCE_CHANGE", "DOCUMENT_MISSING"].includes(string(row.category)) ||
    !["APPLICATION", "SCHOLARSHIP"].includes(string(target.kind))
  )
    throw new RequestFailure("INVALID_RESPONSE");
  const deadline = row.deadline === null ? null : record(row.deadline);
  return {
    id: id(row.id),
    category: row.category as Notice["category"],
    event_id: id(row.event_id),
    event_version: integer(row.event_version, 1),
    offset_minutes: row.offset_minutes === null ? null : integer(row.offset_minutes, 1),
    created_at: instant(row.created_at),
    read_at: row.read_at === null ? null : instant(row.read_at),
    target: {
      kind: target.kind as Notice["target"]["kind"],
      id: id(target.id),
      available: flag(target.available),
    },
    deadline: deadline
      ? {
          closes_at: instant(deadline.closes_at),
          source_timezone: zone(deadline.source_timezone),
          display_at: instant(deadline.display_at),
          display_timezone: zone(deadline.display_timezone),
          current: flag(deadline.current),
        }
      : null,
  };
}
function inbox(value: unknown): Inbox {
  const row = record(value);
  if (!Array.isArray(row.items)) throw new RequestFailure("INVALID_RESPONSE");
  return {
    items: row.items.map(notice),
    total: integer(row.total),
    unread_count: integer(row.unread_count),
    page: integer(row.page, 1),
    page_size: integer(row.page_size, 1),
  };
}
async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new RequestFailure(
      body && typeof body === "object" && "code" in body && typeof body.code === "string"
        ? body.code
        : "REQUEST_FAILED",
      response.status
    );
  return body;
}

export function NotificationInbox({ locale }: { locale: Language }) {
  const ar = locale === "ar";
  const [access, setAccess] = useState<"loading" | "ready" | "denied" | "unavailable">("loading");
  const [data, setData] = useState<Inbox | null>(null);
  const [savedPreferences, setSavedPreferences] = useState<Preferences | null>(null);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const keys = useRef(new Map<string, string>());

  const count = (value: number) => new Intl.NumberFormat(locale).format(value);
  const date = (value: string, timezone: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(new Date(value));

  const labels: Record<Notice["category"], string> = ar
    ? {
        DEADLINE: "تذكير بموعد مؤكد",
        SOURCE_CHANGE: "تغيير في مصدر المنحة",
        DOCUMENT_MISSING: "متطلبات مستندات الطلب",
      }
    : {
        DEADLINE: "Confirmed deadline reminder",
        SOURCE_CHANGE: "Scholarship source change",
        DOCUMENT_MISSING: "Application document requirements",
      };

  function clearPrivate() {
    setData(null);
    setSavedPreferences(null);
    setDraft(null);
    keys.current.clear();
  }

  function report(error: unknown) {
    if (error instanceof RequestFailure && [401, 403].includes(error.status)) {
      clearPrivate();
      setAccess("denied");
      return;
    }
    setFailed(true);
    if (error instanceof RequestFailure && [409, 412, 428].includes(error.status)) {
      setStale(true);
      setMessage(
        ar
          ? "تغيّرت الإعدادات. حدّث البيانات وراجع النسخة الحالية قبل الحفظ."
          : "Preferences changed. Refresh and review the current version before saving."
      );
    } else {
      setMessage(
        ar
          ? "تعذر إتمام الطلب. لم نفترض نجاحه؛ حدّث البيانات ثم أعد المحاولة."
          : "The request could not be completed. Success was not assumed; refresh the data and retry."
      );
    }
  }

  async function mutate(path: string, method: string, body: unknown, revision?: number) {
    const encoded = JSON.stringify(body);
    const fingerprint = `${path}:${revision ?? ""}:${encoded}`;
    let key = keys.current.get(fingerprint);
    if (!key) {
      key = crypto.randomUUID();
      keys.current.set(fingerprint, key);
    }
    const result = await request(path, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-CSRFToken": await getCsrf(client),
        "Idempotency-Key": key,
        ...(revision === undefined ? {} : { "If-Match": `"${revision}"` }),
      },
      body: encoded,
    });
    keys.current.delete(fingerprint);
    return result;
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setAccess("loading");
      try {
        const session = await client.GET("/api/v1/session", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if ([401, 403].includes(session.response.status)) {
          clearPrivate();
          setAccess("denied");
          return;
        }
        if (!session.response.ok || !session.data)
          throw new RequestFailure("SESSION_UNAVAILABLE");
        const proof = validateSession(session.data);
        if (proof.roles[0] !== "STUDENT" || Date.parse(proof.expires_at) <= Date.now()) {
          clearPrivate();
          setAccess("denied");
          return;
        }
        const [rows, settings] = await Promise.all([
          request(`/notifications?page=${page}&page_size=20&unread_only=${unreadOnly}`, {
            signal: controller.signal,
          }),
          request("/notification-preferences", { signal: controller.signal }),
        ]);
        if (controller.signal.aborted) return;
        const parsed = preferences(settings);
        setData(inbox(rows));
        setSavedPreferences(parsed);
        setDraft(parsed);
        setStale(false);
        setAccess("ready");
      } catch (error) {
        if (!controller.signal.aborted) {
          clearPrivate();
          setAccess(
            error instanceof RequestFailure && [401, 403].includes(error.status)
              ? "denied"
              : "unavailable"
          );
        }
      }
    })();
    return () => controller.abort();
  }, [page, unreadOnly, attempt]);

  async function markRead(item: Notice) {
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const result = notice(await mutate(`/notifications/${item.id}/read`, "POST", {}));
      if (result.id !== item.id || !result.read_at) throw new RequestFailure("INVALID_RESPONSE");
      setData((current) =>
        current
          ? {
              ...current,
              items: unreadOnly
                ? current.items.filter((row) => row.id !== result.id)
                : current.items.map((row) => (row.id === result.id ? result : row)),
              total: unreadOnly ? Math.max(0, current.total - 1) : current.total,
              unread_count: Math.max(0, current.unread_count - (item.read_at ? 0 : 1)),
            }
          : null
      );
      setMessage(ar ? "سُجلت قراءة الإشعار." : "The notification was marked as read.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !savedPreferences) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      zone(draft.timezone);
      const { revision: _revision, ...body } = draft;
      void _revision;
      const result = preferences(
        await mutate("/notification-preferences", "PUT", body, savedPreferences.revision)
      );
      setSavedPreferences(result);
      setDraft(result);
      setStale(false);
      setMessage(ar ? "حُفظت التفضيلات بنجاح." : "Preferences saved successfully.");
    } catch (error) {
      if (error instanceof RequestFailure && error.code === "INVALID_TIMEZONE") {
        setFailed(true);
        setMessage(
          ar
            ? "أدخل منطقة زمنية IANA صالحة مثل Asia/Hebron."
            : "Enter a valid IANA timezone such as Asia/Hebron."
        );
      } else {
        report(error);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8" aria-busy={access === "loading" || busy}>
      <Alert variant="info">
        <Info className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>
          {ar
            ? "الإشعارات داخل المنصة. لا تضمن عرض الطالب للتذكير، ولا تؤكد تقديم طلب على موقع خارجي."
            : "Notifications appear in the app. A reminder does not guarantee that you will see it or confirm submission on an external site."}
        </AlertDescription>
      </Alert>

      {access === "loading" && (
        <p role="status" className="text-sm text-[var(--color-text-secondary)] m-0">
          {ar ? "جارٍ التحقق وتحميل الإشعارات…" : "Verifying access and loading notifications…"}
        </p>
      )}

      {access === "denied" && (
        <Alert variant="danger">
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "يلزم حساب طالب بالغ ومؤكد البريد لعرض إشعاراتك الخاصة."
              : "A verified adult student account is required to view your own notifications."}{" "}
            <Link
              href={`/${locale}/account`}
              className="font-bold underline text-[var(--color-action)]"
            >
              {ar ? "الدخول وإدارة الحساب" : "Sign in or manage account"}
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {access === "unavailable" && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "تعذر تحميل الإشعارات؛ لا يعني ذلك عدم وجود إشعارات."
              : "Notifications could not be loaded; this does not mean there are none."}
          </AlertDescription>
        </Alert>
      )}

      {access !== "loading" && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setMessage("");
            setAttempt((value) => value + 1);
          }}
          className="gap-2"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>{ar ? "تحديث البيانات" : "Refresh data"}</span>
        </Button>
      )}

      {message && (
        <Alert variant={failed ? "danger" : "success"}>
          {failed ? <AlertTriangle className="h-4 w-4" /> : <Check className="h-4 w-4" />}
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}

      {access === "ready" && data && savedPreferences && draft && (
        <>
          <section aria-labelledby="inbox-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 id="inbox-heading" className="text-xl font-bold text-[var(--color-text)] m-0">
                  {ar ? "صندوق الإشعارات" : "Notification Inbox"}
                </h2>
                <div className="flex items-center gap-3 mt-1 text-xs text-[var(--color-text-secondary)]">
                  <span>
                    {ar ? "غير المقروء: " : "Unread: "}
                    <strong className="text-[var(--color-action)] font-bold">
                      {count(data.unread_count)}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    {ar ? "منطقة العرض: " : "Display zone: "}
                    <bdi dir="ltr" className="font-mono">
                      {savedPreferences.timezone}
                    </bdi>
                  </span>
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm font-medium text-[var(--color-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  disabled={busy}
                  onChange={(event) => {
                    setPage(1);
                    setUnreadOnly(event.target.checked);
                  }}
                  className="h-4 w-4 rounded border-[var(--color-border-control)]"
                />
                <span>{ar ? "عرض غير المقروء فقط" : "Show unread only"}</span>
              </label>
            </div>

            {data.items.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)] italic">
                {ar ? "لا توجد إشعارات ضمن هذا العرض." : "There are no notifications in this view."}
              </p>
            ) : (
              <div className="space-y-3">
                {data.items.map((item) => {
                  const isUnread = item.read_at === null;
                  return (
                    <Card
                      key={item.id}
                      className={`p-5 transition-all ${
                        isUnread
                          ? "border-s-4 border-s-[var(--color-action)] bg-[var(--color-surface)] shadow-xs"
                          : "opacity-80 hover:opacity-100"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Bell
                              className={`h-4 w-4 ${
                                isUnread ? "text-[var(--color-action)]" : "text-[var(--color-text-secondary)]"
                              }`}
                              aria-hidden="true"
                            />
                            <h3 className="text-base font-bold text-[var(--color-text)] m-0">
                              {labels[item.category]}
                            </h3>
                          </div>
                          <p className="text-xs text-[var(--color-text-secondary)] m-0">
                            <time dateTime={item.created_at}>
                              {date(item.created_at, savedPreferences.timezone)}
                            </time>
                          </p>
                        </div>

                        <Badge variant={isUnread ? "default" : "secondary"}>
                          {isUnread ? (ar ? "جديد" : "Unread") : (ar ? "تمت القراءة" : "Read")}
                        </Badge>
                      </div>

                      {item.deadline && (
                        <div className="mt-3 text-xs space-y-1 bg-[var(--color-canvas)]/60 p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)]/60">
                          <p
                            className={`m-0 font-semibold ${
                              item.deadline.current
                                ? "text-[var(--color-text)]"
                                : "text-[var(--color-warning-text)]"
                            }`}
                          >
                            {item.deadline.current
                              ? ar
                                ? "الموعد المؤكد المسجل: "
                                : "Confirmed deadline: "
                              : ar
                              ? "تذكير تاريخي؛ قد يكون الموعد تغيّر: "
                              : "Historical reminder (deadline may have changed): "}
                            <time dateTime={item.deadline.closes_at}>
                              {date(item.deadline.closes_at, savedPreferences.timezone)}
                            </time>
                          </p>
                          <p className="text-[var(--color-text-secondary)] m-0">
                            {ar ? "بتوقيت الجهة المانحة: " : "Sponsor timezone: "}
                            <time dateTime={item.deadline.closes_at}>
                              {date(item.deadline.closes_at, item.deadline.source_timezone)}
                            </time>{" "}
                            · <bdi dir="ltr">{item.deadline.source_timezone}</bdi>
                          </p>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 mt-3 border-t border-[var(--color-border-decorative)]/40">
                        <div>
                          {item.target.available ? (
                            <Link
                              href={
                                item.target.kind === "APPLICATION"
                                  ? `/${locale}/applications?application=${item.target.id}`
                                  : `/${locale}/scholarships/${item.target.id}`
                              }
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-action)] hover:underline"
                            >
                              <span>
                                {item.target.kind === "APPLICATION"
                                  ? ar
                                    ? "فتح تفاصيل الطلب"
                                    : "Open application"
                                  : ar
                                  ? "فتح تفاصيل المنحة"
                                  : "Open scholarship"}
                              </span>
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : (
                            <span className="text-xs text-[var(--color-text-secondary)] italic">
                              {ar ? "الوجهة غير متاحة حاليًا." : "Target currently unavailable."}
                            </span>
                          )}
                        </div>

                        {isUnread && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void markRead(item)}
                            className="gap-1.5 text-xs h-8 min-h-[32px]"
                          >
                            <Check className="h-3 w-3" />
                            <span>{ar ? "تحديد كمقروء" : "Mark read"}</span>
                          </Button>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}

            {data.total > data.page_size && (
              <nav
                className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-[var(--color-border-decorative)]/60"
                aria-label={ar ? "صفحات الإشعارات" : "Notification pages"}
              >
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || data.page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                  className="gap-2"
                >
                  {ar ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
                  <span>{ar ? "السابق" : "Previous"}</span>
                </Button>

                <span className="text-xs text-[var(--color-text-secondary)] font-medium">
                  {ar ? "الصفحة " : "Page "}
                  {count(data.page)} · {count(data.total)}{" "}
                  {ar ? "إشعارًا" : "notifications"}
                </span>

                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || data.page * data.page_size >= data.total}
                  onClick={() => setPage((value) => value + 1)}
                  className="gap-2"
                >
                  <span>{ar ? "التالي" : "Next"}</span>
                  {ar ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
              </nav>
            )}
          </section>

          <section aria-labelledby="notice-preferences-heading" className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <div className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-[var(--color-action)]" />
              <h2 id="notice-preferences-heading" className="text-xl font-bold text-[var(--color-text)] m-0">
                {ar ? "المنطقة الزمنية وتفضيلات الإشعارات" : "Timezone & Preferences"}
              </h2>
            </div>

            <form onSubmit={save} className="max-w-xl space-y-4">
              <fieldset disabled={busy || stale} className="space-y-4 border-0 p-0 m-0">
                <div className="space-y-1.5">
                  <Label htmlFor="notification-timezone">
                    {ar ? "منطقة العرض الزمنية (IANA)" : "Display timezone (IANA)"}
                  </Label>
                  <Input
                    id="notification-timezone"
                    type="text"
                    dir="ltr"
                    required
                    maxLength={100}
                    value={draft.timezone}
                    onChange={(event) => setDraft({ ...draft, timezone: event.target.value })}
                  />
                  <p className="text-xs text-[var(--color-text-secondary)] m-0">
                    {ar
                      ? "مثل Asia/Hebron أو Europe/London أو America/New_York."
                      : "e.g., Asia/Hebron, Europe/London, America/New_York."}
                  </p>
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--color-border-decorative)]/40">
                  <label className="flex items-start gap-2.5 text-sm font-medium text-[var(--color-text)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.deadline_enabled}
                      onChange={(event) =>
                        setDraft({ ...draft, deadline_enabled: event.target.checked })
                      }
                      className="mt-1 h-4 w-4 rounded border-[var(--color-border-control)]"
                    />
                    <span>{ar ? "تذكير المواعيد المؤكدة" : "Confirmed deadline reminders"}</span>
                  </label>

                  <label className="flex items-start gap-2.5 text-sm font-medium text-[var(--color-text)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.source_enabled}
                      onChange={(event) =>
                        setDraft({ ...draft, source_enabled: event.target.checked })
                      }
                      className="mt-1 h-4 w-4 rounded border-[var(--color-border-control)]"
                    />
                    <span>{ar ? "تغييرات مصدر المنحة" : "Scholarship source changes"}</span>
                  </label>

                  <label className="flex items-start gap-2.5 text-sm font-medium text-[var(--color-text)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.document_enabled}
                      onChange={(event) =>
                        setDraft({ ...draft, document_enabled: event.target.checked })
                      }
                      className="mt-1 h-4 w-4 rounded border-[var(--color-border-control)]"
                    />
                    <span>{ar ? "تنبيهات المستندات الناقصة" : "Missing document alerts"}</span>
                  </label>
                </div>

                <Button type="submit" disabled={busy || stale} className="gap-2">
                  <CheckCheck className="h-4 w-4" />
                  <span>{ar ? "حفظ التفضيلات" : "Save preferences"}</span>
                </Button>
              </fieldset>
            </form>
          </section>
        </>
      )}
    </div>
  );
}
