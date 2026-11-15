"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createHealthClient, getCsrf, validateSession } from "@minhaai/contracts";
import { collectPages } from "@/lib/collections";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  HelpCircle,
  Send,
  Bot,
  UserCheck,
  CheckCircle2,
  Clock,
  RotateCcw,
  Share2,
  Star,
  AlertTriangle,
  ShieldAlert,
} from "lucide-react";

type Language = "ar" | "en";
type TicketState = "NEW" | "AI_HANDLING" | "AWAITING_ADMIN" | "AWAITING_STUDENT" | "RESOLVED" | "CLOSED";
type Priority = "CRITICAL" | "HIGH" | "NORMAL" | "LOW";
type Sla = {
  cycle_no: number;
  human_requested_at: string | null;
  computed_due_at: string | null;
  calendar_policy_id: string | null;
  target_business_minutes: number | null;
  first_human_response_at: string | null;
  elapsed_business_minutes: number | null;
  warning: boolean;
  breached: boolean;
  met: boolean;
};
type Ticket = {
  id: string;
  state: TicketState;
  category: string;
  subject: string;
  priority: Priority;
  head_sequence: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  assigned: boolean;
  suggested_category: string;
  suggested_priority: string;
  triage_confidence: number | null;
  triage_reason: string;
  resolved_at: string | null;
  closed_at: string | null;
  reopen_until: string | null;
  objection_available: boolean;
  objection_until: string | null;
  reopen_available: boolean;
  rating_window_until: string | null;
  rating: number | null;
  rating_available: boolean;
  rating_editable: boolean;
  sla: Sla;
};
type Notice = {
  sequence: number;
  author_kind: "STUDENT" | "ADMIN" | "AI";
  body: string;
  substantive: boolean;
  created_at: string;
};
type Attachment = { id: string; asset_id: string; state: "SHARED" | "REVOKED"; version: number; created_at: string };
type OwnedFile = { id: string; state: string; declared_size: number; created_at: string };
type AiOutcome = { available: boolean; reason: string; category: string; priority: string; confidence: number | null };

const client = createHealthClient();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATES: TicketState[] = ["NEW", "AI_HANDLING", "AWAITING_ADMIN", "AWAITING_STUDENT", "RESOLVED", "CLOSED"];
const PRIORITIES: Priority[] = ["CRITICAL", "HIGH", "NORMAL", "LOW"];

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
function text(value: unknown, maximum = 12000): string {
  if (typeof value !== "string" || value.length > maximum)
    throw new RequestFailure("INVALID_RESPONSE");
  return value;
}
function id(value: unknown): string {
  const result = text(value, 64);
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
  const result = text(value, 64);
  if (!/(?:[zZ]|[+-]\d{2}:\d{2})$/.test(result) || !Number.isFinite(Date.parse(result)))
    throw new RequestFailure("INVALID_RESPONSE");
  return result;
}
function optionalInstant(value: unknown): string | null {
  return value === null ? null : instant(value);
}
function optionalInteger(value: unknown): number | null {
  return value === null ? null : integer(value);
}
function sla(value: unknown): Sla {
  const row = record(value);
  return {
    cycle_no: integer(row.cycle_no),
    human_requested_at: optionalInstant(row.human_requested_at),
    computed_due_at: optionalInstant(row.computed_due_at),
    calendar_policy_id: row.calendar_policy_id === null ? null : id(row.calendar_policy_id),
    target_business_minutes: optionalInteger(row.target_business_minutes),
    first_human_response_at: optionalInstant(row.first_human_response_at),
    elapsed_business_minutes: optionalInteger(row.elapsed_business_minutes),
    warning: flag(row.warning),
    breached: flag(row.breached),
    met: flag(row.met),
  };
}
function ticket(value: unknown): Ticket {
  const row = record(value);
  const state = text(row.state, 32) as TicketState;
  const priority = text(row.priority, 16) as Priority;
  if (!STATES.includes(state) || !PRIORITIES.includes(priority))
    throw new RequestFailure("INVALID_RESPONSE");
  return {
    id: id(row.id),
    state,
    category: text(row.category, 128),
    subject: text(row.subject, 256),
    priority,
    head_sequence: integer(row.head_sequence),
    row_version: integer(row.row_version, 1),
    created_at: instant(row.created_at),
    updated_at: instant(row.updated_at),
    assigned: flag(row.assigned),
    suggested_category: text(row.suggested_category, 128),
    suggested_priority: text(row.suggested_priority, 16),
    triage_confidence: optionalInteger(row.triage_confidence),
    triage_reason: text(row.triage_reason, 512),
    resolved_at: optionalInstant(row.resolved_at),
    closed_at: optionalInstant(row.closed_at),
    reopen_until: optionalInstant(row.reopen_until),
    objection_available: flag(row.objection_available),
    objection_until: optionalInstant(row.objection_until),
    reopen_available: flag(row.reopen_available),
    rating_window_until: optionalInstant(row.rating_window_until),
    rating: optionalInteger(row.rating),
    rating_available: flag(row.rating_available),
    rating_editable: flag(row.rating_editable),
    sla: sla(row.sla),
  };
}
function notice(value: unknown): Notice {
  const row = record(value);
  const kind = text(row.author_kind, 16);
  if (!["STUDENT", "ADMIN", "AI"].includes(kind)) throw new RequestFailure("INVALID_RESPONSE");
  return {
    sequence: integer(row.sequence, 1),
    author_kind: kind as Notice["author_kind"],
    body: text(row.body),
    substantive: flag(row.substantive),
    created_at: instant(row.created_at),
  };
}
function attachment(value: unknown): Attachment {
  const row = record(value);
  const state = text(row.state, 16);
  if (state !== "SHARED" && state !== "REVOKED") throw new RequestFailure("INVALID_RESPONSE");
  return {
    id: id(row.id),
    asset_id: id(row.asset_id),
    state,
    version: integer(row.version, 1),
    created_at: instant(row.created_at),
  };
}
function ownedFile(value: unknown): OwnedFile {
  const row = record(value);
  return {
    id: id(row.id),
    state: text(row.state, 16),
    declared_size: integer(row.declared_size, 0),
    created_at: instant(row.created_at),
  };
}
function aiOutcome(value: unknown): AiOutcome {
  const row = record(value);
  return {
    available: flag(row.available),
    reason: text(row.reason, 512),
    category: text(row.category, 128),
    priority: text(row.priority, 16),
    confidence: optionalInteger(row.confidence),
  };
}
async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code =
      body && typeof body === "object" && "code" in body && typeof body.code === "string"
        ? body.code
        : "REQUEST_FAILED";
    throw new RequestFailure(code, response.status);
  }
  return body;
}

export function SupportDesk({ locale }: { locale: Language }) {
  const ar = locale === "ar";
  const [access, setAccess] = useState<"loading" | "ready" | "denied" | "unavailable">("loading");
  const [rows, setRows] = useState<Ticket[]>([]);
  const [pageNumber, setPageNumber] = useState(1);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [thread, setThread] = useState<Notice[]>([]);
  const [shares, setShares] = useState<Attachment[]>([]);
  const [files, setFiles] = useState<OwnedFile[]>([]);
  const [chosenFile, setChosenFile] = useState("");
  const [confirmShare, setConfirmShare] = useState(false);
  const [draft, setDraft] = useState({ category: "", subject: "", message: "", request_human: false });
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const keys = useRef(new Map<string, string>());
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

  const labels: Record<TicketState, string> = ar
    ? {
        NEW: "جديد",
        AI_HANDLING: "مع المساعد الذكي",
        AWAITING_ADMIN: "بانتظار الدعم البشري",
        AWAITING_STUDENT: "بانتظار ردك",
        RESOLVED: "مُحل",
        CLOSED: "مغلق",
      }
    : {
        NEW: "New",
        AI_HANDLING: "AI handling",
        AWAITING_ADMIN: "Awaiting a human agent",
        AWAITING_STUDENT: "Awaiting your reply",
        RESOLVED: "Resolved",
        CLOSED: "Closed",
      };

  const priorityLabels: Record<Priority, string> = ar
    ? { CRITICAL: "حرجة", HIGH: "عالية", NORMAL: "عادية", LOW: "منخفضة" }
    : { CRITICAL: "Critical", HIGH: "High", NORMAL: "Normal", LOW: "Low" };

  const priorityVariants: Record<Priority, "danger" | "warning" | "default" | "secondary"> = {
    CRITICAL: "danger",
    HIGH: "warning",
    NORMAL: "default",
    LOW: "secondary",
  };

  function clearPrivate() {
    setRows([]);
    setSelected(null);
    setThread([]);
    setShares([]);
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
        ar ? "تغيّرت التذكرة. حدّث البيانات قبل المتابعة." : "The ticket changed. Refresh it before continuing."
      );
    } else {
      setMessage(
        ar
          ? "تعذر إتمام الطلب. لم نفترض نجاحه؛ أعد المحاولة."
          : "The request could not be completed. Success was not assumed; retry."
      );
    }
  }
  async function mutate(path: string, method: string, body: unknown, revision?: number | string) {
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
  async function loadTicket(ticketId: string) {
    const [detail, messages, attachments, owned] = await Promise.all([
      request(`/tickets/${ticketId}`),
      request(`/tickets/${ticketId}/messages`),
      request(`/tickets/${ticketId}/attachments`),
      collectPages(request, "/files"),
    ]);
    const current = ticket(detail);
    const threadRows = record(messages);
    if (!Array.isArray(threadRows.items)) throw new RequestFailure("INVALID_RESPONSE");
    const shareRows = record(attachments);
    if (!Array.isArray(shareRows.items)) throw new RequestFailure("INVALID_RESPONSE");
    setSelected(current);
    setThread(threadRows.items.map(notice));
    setShares(shareRows.items.map(attachment));
    setFiles(owned.map(ownedFile).filter((item) => item.state === "ACCEPTED"));
    setRows((rows) => rows.map((row) => row.id === current.id ? current : row));
    return current;
  }
  async function loadPage(number: number) {
    const page = record(await request(`/tickets?page=${number}&page_size=20`));
    if (!Array.isArray(page.items)) throw new RequestFailure("INVALID_RESPONSE");
    setRows(page.items.map(ticket));
    setPageNumber(integer(page.page, 1));
    setTotal(integer(page.total));
  }
  async function navigate(number: number) {
    setBusy(true);
    try { await loadPage(number); } catch (error) { report(error); }
    finally { setBusy(false); }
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
        if (!session.response.ok || !session.data) throw new RequestFailure("SESSION_UNAVAILABLE");
        const proof = validateSession(session.data);
        if (proof.roles[0] !== "STUDENT" || Date.parse(proof.expires_at) <= Date.now()) {
          clearPrivate();
          setAccess("denied");
          return;
        }
        await loadPage(1);
        if (controller.signal.aborted) return;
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
  }, []);

  async function open(ticketId: string) {
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await loadTicket(ticketId);
      setStale(false);
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const created = ticket(await mutate("/tickets", "POST", draft));
      await loadPage(1);
      setDraft({ category: "", subject: "", message: "", request_human: false });
      await loadTicket(created.id);
      setMessage(ar ? "تم فتح التذكرة بنجاح." : "The ticket was opened successfully.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function sendReply(event: FormEvent) {
    event.preventDefault();
    if (!selected || !reply.trim()) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const updated = ticket(
        await mutate(`/tickets/${selected.id}/messages`, "POST", { body: reply, request_human: false })
      );
      setReply("");
      setSelected(updated);
      await loadTicket(updated.id);
      setMessage(ar ? "أُرسلت الرسالة بنجاح." : "The message was sent.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function askAi() {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const result = record(await mutate(`/tickets/${selected.id}/ai-replies`, "POST", {}));
      const outcome = aiOutcome(result.ai);
      setSelected(ticket(result.ticket));
      await loadTicket(selected.id);
      setMessage(
        outcome.available
          ? ar
            ? "رد المساعد الذكي. يمكنك طلب تدخل بشري في أي وقت."
            : "The AI assistant replied. You can ask for a human at any time."
          : ar
          ? "لم يتوفر رد ذكي؛ أُحيل طلبك إلى الدعم البشري."
          : "No AI answer was available; your request went to a human agent."
      );
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function requestHuman() {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const updated = ticket(
        await mutate(
          `/tickets/${selected.id}/transitions`,
          "POST",
          { to_state: "AWAITING_ADMIN", reason_code: "STUDENT_REQUESTED_HUMAN" },
          selected.row_version
        )
      );
      setSelected(updated);
      await loadTicket(updated.id);
      setStale(false);
      setMessage(ar ? "أُحيل طلبك إلى الدعم البشري." : "Your request went to a human agent.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function confirmResolution() {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const updated = ticket(
        await mutate(
          `/tickets/${selected.id}/transitions`,
          "POST",
          { to_state: "RESOLVED", reason_code: "STUDENT_CONFIRMED" },
          selected.row_version
        )
      );
      setSelected(updated);
      await loadTicket(updated.id);
      setStale(false);
      setMessage(ar ? "تم تأكيد الحل. تبقى التذكرة محلولة خلال فترة الاعتراض." : "Resolution confirmed. The ticket remains resolved during the objection period.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function reopen() {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const updated = ticket(
        await mutate(
          `/tickets/${selected.id}/transitions`,
          "POST",
          { to_state: "AWAITING_ADMIN", reason_code: "STUDENT_REOPENED" },
          selected.row_version
        )
      );
      setSelected(updated);
      await loadTicket(updated.id);
      setStale(false);
      setMessage(ar ? "أُعيد فتح التذكرة." : "The ticket was reopened.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  async function rate(value: number) {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await mutate(`/tickets/${selected.id}/rating`, "PUT", { rating: value }, selected.row_version);
      await loadTicket(selected.id);
      setStale(false);
      setMessage(ar ? "شكرًا على تقييمك." : "Thank you for the rating.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function attachFile() {
    if (!selected || !chosenFile || !confirmShare) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await mutate(`/tickets/${selected.id}/attachments`, "POST", { asset_id: chosenFile });
      setChosenFile("");
      setConfirmShare(false);
      await loadTicket(selected.id);
      setMessage(ar ? "تمت مشاركة الملف مع الدعم." : "The file was shared with support.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  async function revokeShare(item: Attachment) {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await mutate(
        `/tickets/${selected.id}/attachments/${item.id}`,
        "DELETE",
        undefined,
        `share-${item.id}-${item.version}`
      );
      await loadTicket(selected.id);
      setMessage(ar ? "أُلغيت مشاركة الملف." : "The file share was revoked.");
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  if (access === "loading")
    return (
      <div className="flex items-center gap-2 text-sm text-[var(--color-text-secondary)]">
        <RotateCcw className="h-4 w-4 animate-spin" />
        <span>{ar ? "جارٍ التحقق وتحميل مكتب الدعم…" : "Loading support desk…"}</span>
      </div>
    );
  if (access === "denied")
    return (
      <Alert variant="danger">
        <ShieldAlert className="h-4 w-4" />
        <AlertDescription>
          {ar
            ? "يلزم حساب طالب بالغ مُفعّل لعرض الدعم."
            : "An activated adult student account is required to use support."}
        </AlertDescription>
      </Alert>
    );
  if (access === "unavailable")
    return (
      <Alert variant="warning">
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription>
          {ar
            ? "خدمة الدعم غير متاحة الآن. حاول لاحقًا."
            : "The support service is unavailable right now. Try again later."}
        </AlertDescription>
      </Alert>
    );

  const slaExpectation = selected?.sla;
  const canReopen = Boolean(selected?.reopen_available);
  const canRate = Boolean(selected && selected.rating_available);
  const attachable = files.filter(
    (file) => !shares.some((share) => share.asset_id === file.id && share.state === "SHARED")
  );

  return (
    <div className="space-y-8">
      <Alert variant="info">
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>
          {ar
            ? "خدمة تذاكر الدعم مع تتبع SLA والردود الذكية. يمكنك دائمًا طلب تدخل من وكيل بشري."
            : "Support ticketing with SLA tracking and AI responses. You can always escalate to a human agent."}
        </AlertDescription>
      </Alert>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
          {ar ? "فتح تذكرة دعم جديدة" : "Open a support ticket"}
        </h2>
        <form
          onSubmit={create}
          className="rounded-[var(--radius-card)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] p-6 space-y-4 max-w-xl shadow-xs"
        >
          <div className="space-y-1.5">
            <Label htmlFor="ticket-cat" required>
              {ar ? "فئة الاستفسار" : "Category"}
            </Label>
            <Input
              id="ticket-cat"
              type="text"
              required
              maxLength={128}
              placeholder={ar ? "مثال: استفسار عن منحة، مشكلة تقنية…" : "e.g., Eligibility, Documents…"}
              value={draft.category}
              onChange={(event) => setDraft({ ...draft, category: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ticket-sub" required>
              {ar ? "موضوع التذكرة" : "Subject"}
            </Label>
            <Input
              id="ticket-sub"
              type="text"
              required
              maxLength={256}
              placeholder={ar ? "ملخص قصير للاستفسار…" : "Brief summary…"}
              value={draft.subject}
              onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="ticket-body" required>
              {ar ? "تفاصيل الطلب" : "Details"}
            </Label>
            <Textarea
              id="ticket-body"
              required
              maxLength={12000}
              rows={5}
              placeholder={ar ? "اشرح استفسارك بالتفصيل…" : "Explain your question in detail…"}
              value={draft.message}
              onChange={(event) => setDraft({ ...draft, message: event.target.value })}
            />
          </div>

          <label className="flex items-start gap-2.5 text-sm font-medium text-[var(--color-text)] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.request_human}
              onChange={(event) => setDraft({ ...draft, request_human: event.target.checked })}
              className="mt-1 h-4 w-4 rounded border-[var(--color-border-control)]"
            />
            <span>{ar ? "أريد ردًا من دعم بشري مباشرة" : "I want a reply from a human agent directly"}</span>
          </label>

          <Button type="submit" disabled={busy} className="gap-2">
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "فتح التذكرة" : "Submit ticket"}</span>
          </Button>
        </form>
      </section>

      <section className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
        <h2 className="text-xl font-bold text-[var(--color-text)] m-0">{ar ? "تذاكري" : "My tickets"}</h2>
        <nav aria-label={ar ? "صفحات التذاكر" : "Ticket pages"} className="flex items-center gap-3">
          <Button type="button" variant="outline" disabled={busy || pageNumber <= 1} onClick={() => navigate(pageNumber - 1)}>
            {ar ? "السابق" : "Previous"}
          </Button>
          <span>{ar ? "الصفحة" : "Page"} {pageNumber} / {Math.max(1, Math.ceil(total / 20))}</span>
          <Button type="button" variant="outline" disabled={busy || pageNumber * 20 >= total} onClick={() => navigate(pageNumber + 1)}>
            {ar ? "التالي" : "Next"}
          </Button>
        </nav>
        {rows.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)] italic">
            {ar ? "لا توجد تذاكر مسجلة بعد." : "No tickets yet."}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {rows.map((row) => (
              <Card
                key={row.id}
                className={`p-5 flex flex-col justify-between gap-3 cursor-pointer transition-all ${
                  selected?.id === row.id
                    ? "border-[var(--color-action)] ring-2 ring-[var(--color-action)]/20 shadow-sm"
                    : "hover:border-[var(--color-border-control)]"
                }`}
                onClick={() => open(row.id)}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-base font-bold text-[var(--color-text)] m-0 line-clamp-2">
                      {row.subject}
                    </h3>
                    <Badge variant={row.state === "RESOLVED" || row.state === "CLOSED" ? "secondary" : "default"}>
                      {labels[row.state]}
                    </Badge>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <Badge variant={priorityVariants[row.priority]}>
                      {priorityLabels[row.priority]}
                    </Badge>
                    <span className="text-[var(--color-text-secondary)]">{row.category}</span>
                  </div>
                </div>

                <div className="text-xs text-[var(--color-text-secondary)] font-mono pt-2 border-t border-[var(--color-border-decorative)]/40 flex items-center justify-between">
                  <span>{date(row.created_at)}</span>
                  <span className="font-semibold text-[var(--color-action)]">{ar ? "عرض الحوار ←" : "View thread →"}</span>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {selected && (
        <Card className="p-6 space-y-6 border-[var(--color-action)]/30">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-border-decorative)] pb-4">
            <div>
              <h2 className="text-xl font-bold text-[var(--color-text)] m-0">{selected.subject}</h2>
              <div className="flex items-center gap-3 mt-1 text-xs text-[var(--color-text-secondary)]">
                <span>{selected.category}</span>
                <span>·</span>
                <span>{date(selected.created_at)}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Badge variant={priorityVariants[selected.priority]}>{priorityLabels[selected.priority]}</Badge>
              <Badge variant="outline">{labels[selected.state]}</Badge>
            </div>
          </div>

          {slaExpectation?.computed_due_at && (
            <div className="flex items-center gap-2 text-xs text-[var(--color-text-secondary)] bg-[var(--color-canvas)]/60 p-3 rounded-[var(--radius-control)]">
              <Clock className="h-4 w-4 text-[var(--color-action)]" />
              <span>
                {ar ? "أول رد بشري متوقع بحلول: " : "Expected human response by: "}
                <strong>{date(slaExpectation.computed_due_at)}</strong>
              </span>
            </div>
          )}

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-[var(--color-text)] m-0">{ar ? "محادثة الدعم" : "Message Thread"}</h3>
            <ol className="list-none p-0 m-0 space-y-3">
              {thread.map((item) => {
                const isStudent = item.author_kind === "STUDENT";
                const isAi = item.author_kind === "AI";
                return (
                  <li
                    key={item.sequence}
                    className={`p-4 rounded-[var(--radius-card)] border ${
                      isStudent
                        ? "border-[var(--color-border-decorative)] bg-[var(--color-surface)]"
                        : isAi
                        ? "border-[var(--color-info-text)]/30 bg-[var(--color-info-surface)]/40"
                        : "border-[var(--color-action)]/30 bg-[var(--color-surface)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--color-text)]">
                        {isAi ? (
                          <Bot className="h-3.5 w-3.5 text-[var(--color-info-text)]" />
                        ) : isStudent ? (
                          <UserCheck className="h-3.5 w-3.5 text-[var(--color-action)]" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[var(--color-action)]" />
                        )}
                        <span>
                          {isAi
                            ? ar
                              ? "المساعد الذكي"
                              : "AI Assistant"
                            : isStudent
                            ? ar
                              ? "أنت"
                              : "You"
                            : ar
                            ? "فريق الدعم البشري"
                            : "Support Agent"}
                        </span>
                      </div>
                      <span className="text-xs text-[var(--color-text-secondary)] font-mono">
                        {date(item.created_at)}
                      </span>
                    </div>
                    <p className="text-sm text-[var(--color-text)] whitespace-pre-wrap leading-relaxed m-0">
                      {item.body}
                    </p>
                  </li>
                );
              })}
            </ol>
          </div>

          <form onSubmit={sendReply} className="space-y-3">
            <Label htmlFor="reply-body">{ar ? "إضافة رد جديد" : "Add a reply"}</Label>
            <Textarea
              id="reply-body"
              required
              maxLength={12000}
              rows={3}
              placeholder={ar ? "اكتب ردك هنا…" : "Type your reply…"}
              value={reply}
              onChange={(event) => setReply(event.target.value)}
            />
            <Button type="submit" disabled={busy} className="gap-2">
              <Send className="h-4 w-4" />
              <span>{ar ? "إرسال الرد" : "Send reply"}</span>
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-2 pt-4 border-t border-[var(--color-border-decorative)]">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={askAi}
              disabled={busy || !["NEW", "AI_HANDLING"].includes(selected.state)}
              className="gap-1.5 text-xs"
            >
              <Bot className="h-3.5 w-3.5" />
              <span>{ar ? "طلب رد من المساعد الذكي" : "Ask AI assistant"}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={requestHuman}
              disabled={busy || ["RESOLVED", "CLOSED"].includes(selected.state)}
              className="gap-1.5 text-xs"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>{ar ? "طلب دعم بشري" : "Request human agent"}</span>
            </Button>

            {selected.state !== "CLOSED" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={confirmResolution}
                disabled={busy}
                className="gap-1.5 text-xs"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{ar ? "أكّد حل المشكلة" : "Confirm resolved"}</span>
              </Button>
            )}

            {(selected.objection_available || canReopen) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={reopen}
                disabled={busy}
                className="gap-1.5 text-xs"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{selected.state === "RESOLVED" ? (ar ? "الاعتراض على الحل" : "Object to resolution") : (ar ? "إعادة فتح التذكرة" : "Reopen ticket")}</span>
              </Button>
            )}
            {selected.objection_until && <p className="text-sm">
              {ar ? "يمكنك الاعتراض حتى: " : "You can object until: "}{date(selected.objection_until)}
            </p>}
          </div>

          <div className="space-y-3 pt-4 border-t border-[var(--color-border-decorative)]">
            <Label className="text-xs font-bold">{ar ? "مشاركة ملف مع الدعم" : "Share a file with support"}</Label>
            <div className="flex flex-wrap items-center gap-3">
              <Select
                value={chosenFile}
                onChange={(event) => setChosenFile(event.target.value)}
                className="max-w-xs text-xs h-9 min-h-[36px]"
              >
                <option value="">{ar ? "اختر ملفًا من مكتبتك…" : "Choose a file from library…"}</option>
                {attachable.map((file) => (
                  <option key={file.id} value={file.id}>
                    {ar ? "ملف" : "File"} · {file.id.slice(0, 8)} · {file.declared_size} B
                  </option>
                ))}
              </Select>

              <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-text)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmShare}
                  onChange={(event) => setConfirmShare(event.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[var(--color-border-control)]"
                />
                <span>{ar ? "أؤكد مشاركة هذا الملف مع فريق الدعم" : "Confirm sharing"}</span>
              </label>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={attachFile}
                disabled={busy || !chosenFile || !confirmShare}
                className="gap-1.5 text-xs h-9 min-h-[36px]"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>{ar ? "مشاركة الملف" : "Share file"}</span>
              </Button>
            </div>

            {shares.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-2">
                {shares.map((item) => (
                  <Badge key={item.id} variant="secondary" className="gap-2 py-1">
                    <span>
                      {ar ? "ملف" : "File"} {item.asset_id.slice(0, 8)}
                    </span>
                    {item.state === "SHARED" && (
                      <button
                        type="button"
                        onClick={() => revokeShare(item)}
                        className="text-[var(--color-danger-text)] hover:underline cursor-pointer"
                      >
                        {ar ? "إلغاء" : "Revoke"}
                      </button>
                    )}
                  </Badge>
                ))}
              </div>
            )}
          </div>

          {canRate && (
            <div className="flex items-center gap-2 pt-4 border-t border-[var(--color-border-decorative)]">
              <span className="text-xs font-semibold text-[var(--color-text)]">
                {ar ? "تقييم جودة الدعم:" : "Rate support:"}
              </span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => rate(val)}
                    disabled={busy}
                    className="p-1 rounded hover:bg-[var(--color-canvas)] text-[var(--color-text-secondary)] hover:text-amber-500 cursor-pointer"
                    aria-label={`Rate ${val}`}
                  >
                    <Star className="h-4 w-4" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {message ? (
        <Alert variant={failed ? "destructive" : stale ? "warning" : "info"} role="status">
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
