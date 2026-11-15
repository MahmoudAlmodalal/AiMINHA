"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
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
  FileText,
  Upload,
  Download,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Plus,
  Eye,
  FileCheck,
  ShieldAlert,
  Info,
  AlertCircle,
} from "lucide-react";

type Language = "ar" | "en";
type Kind = "CV" | "MOTIVATION_LETTER" | "PERSONAL_STATEMENT" | "ESSAY";
type Version = {
  id: string;
  number: number;
  title: string;
  language: Language;
  content: string;
  content_hash: string;
  approved: boolean;
  created_at: string;
};
type Document = { id: string; kind: Kind; revision: number; current: Version };
type Asset = { id: string; state: string; declared_size: number; created_at: string };
type FileCapabilities = { upload_available: boolean; max_file_bytes: number; max_student_bytes: number };
type Access = "loading" | "ready" | "denied" | "unavailable";
const client = createHealthClient();
const kinds: Kind[] = ["CV", "MOTIVATION_LETTER", "PERSONAL_STATEMENT", "ESSAY"];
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
function identifier(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value)) throw new RequestFailure("INVALID_RESPONSE");
  return value;
}
function version(value: unknown): Version {
  const row = record(value);
  if (
    !Number.isInteger(row.number) ||
    Number(row.number) < 1 ||
    typeof row.title !== "string" ||
    typeof row.content !== "string" ||
    row.content.length > 40000 ||
    !["ar", "en"].includes(String(row.language)) ||
    typeof row.content_hash !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.content_hash) ||
    typeof row.approved !== "boolean" ||
    typeof row.created_at !== "string" ||
    !Number.isFinite(Date.parse(row.created_at))
  ) {
    throw new RequestFailure("INVALID_RESPONSE");
  }
  return {
    id: identifier(row.id),
    number: Number(row.number),
    title: row.title,
    content: row.content,
    language: row.language as Language,
    content_hash: row.content_hash,
    approved: row.approved,
    created_at: row.created_at,
  };
}
function document(value: unknown): Document {
  const row = record(value);
  if (
    !kinds.includes(row.kind as Kind) ||
    !Number.isInteger(row.revision) ||
    Number(row.revision) < 1
  )
    throw new RequestFailure("INVALID_RESPONSE");
  return {
    id: identifier(row.id),
    kind: row.kind as Kind,
    revision: Number(row.revision),
    current: version(row.current),
  };
}
function asset(value: unknown): Asset {
  const row = record(value);
  if (
    typeof row.state !== "string" ||
    !Number.isInteger(row.declared_size) ||
    Number(row.declared_size) < 1 ||
    typeof row.created_at !== "string" ||
    !Number.isFinite(Date.parse(row.created_at))
  )
    throw new RequestFailure("INVALID_RESPONSE");
  return {
    id: identifier(row.id),
    state: row.state,
    declared_size: Number(row.declared_size),
    created_at: row.created_at,
  };
}
function items(value: unknown): unknown[] {
  const rows = record(value).items;
  if (!Array.isArray(rows)) throw new RequestFailure("INVALID_RESPONSE");
  return rows;
}
async function jsonRequest(path: string, init: RequestInit = {}): Promise<unknown> {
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

export function DocumentWorkspace({ locale }: { locale: Language }) {
  const ar = locale === "ar";
  const [access, setAccess] = useState<Access>("loading");
  const [documents, setDocuments] = useState<Document[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [capabilities, setCapabilities] = useState<FileCapabilities | null>(null);
  const [manualAvailable, setManualAvailable] = useState(false);
  const [selected, setSelected] = useState<Document | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [viewed, setViewed] = useState<Version | null>(null);
  const [kind, setKind] = useState<Kind>("CV");
  const [language, setLanguage] = useState<Language>(locale);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const keys = useRef(new Map<string, string>());
  const uploadKey = useRef<{ file: File; key: string } | null>(null);

  const kindLabels: Record<Kind, string> = ar
    ? {
        CV: "سيرة ذاتية",
        MOTIVATION_LETTER: "خطاب الدافع",
        PERSONAL_STATEMENT: "بيان شخصي",
        ESSAY: "مقال المنحة",
      }
    : {
        CV: "CV",
        MOTIVATION_LETTER: "Motivation letter",
        PERSONAL_STATEMENT: "Personal statement",
        ESSAY: "Scholarship essay",
      };

  const dirty = viewed
    ? title !== viewed.title || content !== viewed.content || language !== viewed.language
    : Boolean(title || content);
  const count = (value: number) => new Intl.NumberFormat(locale).format(value);

  function clearPrivate() {
    setDocuments([]);
    setAssets([]);
    setSelected(null);
    setVersions([]);
    setViewed(null);
    setTitle("");
    setContent("");
    setFile(null);
    setReviewed(false);
    keys.current.clear();
    uploadKey.current = null;
    if (fileInput.current) fileInput.current.value = "";
  }

  function errorMessage(error: unknown) {
    const code = error instanceof RequestFailure ? error.code : "REQUEST_FAILED";
    const messages: Record<string, [string, string]> = {
      FILE_SCANNER_UNAVAILABLE: [
        "فحص الملفات غير متاح حاليًا. لم يُقبل الملف؛ يمكنك إدخال معلوماتك يدويًا.",
        "File scanning is currently unavailable. The file was not accepted; you can enter your information manually.",
      ],
      PRIVATE_STORAGE_UNAVAILABLE: [
        "رفع الملفات وتنزيلها غير متاح حاليًا. احتفظ بنسختك واستخدم الإدخال اليدوي.",
        "File upload and download are currently unavailable. Keep your copy and use manual entry.",
      ],
      FILE_TYPE_REJECTED: [
        "تعذر التحقق من صيغة الملف أو محتواه. استخدم ملف PDF أو DOCX أو PNG أو JPG صالحًا.",
        "The file format or content could not be verified. Use a valid PDF, DOCX, PNG or JPG file.",
      ],
      FILE_TOO_LARGE: [
        "يتجاوز الملف حد 5 ميغابايت. اختر ملفًا أصغر أو أدخل المعلومات يدويًا.",
        "This file exceeds 5 MB. Choose a smaller file or enter the information manually.",
      ],
      FILE_MALWARE_DETECTED: [
        "رفض فحص الأمان هذا الملف. لم يُقبل؛ استخدم ملفًا آمنًا أو الإدخال اليدوي.",
        "The security scan rejected this file. It was not accepted; use a safe file or manual entry.",
      ],
      STORAGE_QUOTA_EXCEEDED: [
        "مساحة التخزين المتاحة لا تكفي. يمكنك متابعة العمل بإدخال المعلومات يدويًا.",
        "There is not enough available storage. You can continue by entering information manually.",
      ],
      FILE_NOT_READY: [
        "الملف غير جاهز للتنزيل. حدّث القائمة وحاول لاحقًا.",
        "The file is not ready to download. Refresh the list and try later.",
      ],
      ACCESS_GRANT_INVALID: [
        "انتهت صلاحية التنزيل أو تغيّر الوصول. حاول التنزيل مجددًا.",
        "Download access expired or changed. Try downloading again.",
      ],
      PRIVATE_AI_PIPELINE_UNAVAILABLE: [
        "معالجة المستندات بالذكاء الاصطناعي غير متاحة حاليًا. يمكنك التحرير وإدخال معلوماتك يدويًا.",
        "AI document processing is currently unavailable. You can edit and enter your information manually.",
      ],
      DOCUMENT_NOT_APPROVED: [
        "راجع النسخة المحفوظة واعتمدها قبل التصدير.",
        "Review and approve the saved version before exporting.",
      ],
      EXPORT_UNAVAILABLE: [
        "تعذر إتمام التصدير. بقي المستند المحفوظ متاحًا؛ أعد تصدير النسخة نفسها دون خصم إضافي.",
        "Export could not be completed. Your saved document remains available; retry the same version without an additional charge.",
      ],
      STALE_DOCUMENT: [
        "تغيّر المستند. احتفظ بنصك، وحدّث المستند قبل إعادة الحفظ.",
        "The document changed. Keep your text and reload the document before saving again.",
      ],
      IDEMPOTENCY_CONFLICT: [
        "تغيّر الطلب عن المحاولة السابقة. حدّث المستند وتحقق من النسخة المحفوظة.",
        "This request differs from the previous attempt. Reload the document and check the saved version.",
      ],
    };
    if (error instanceof RequestFailure && [412, 428].includes(error.status))
      return messages.STALE_DOCUMENT[ar ? 0 : 1];
    return (
      messages[code]?.[ar ? 0 : 1] ??
      (ar
        ? "تعذر إتمام الطلب. بقي النص الحالي كما هو. تحقق من النسخة المحفوظة ثم أعد المحاولة."
        : "The request could not be completed. Your current text is unchanged. Check the saved version and try again.")
    );
  }

  async function mutation(path: string, body: unknown, revision?: number) {
    const encoded = JSON.stringify(body);
    const fingerprint = `${path}:${revision ?? ""}:${encoded}`;
    let key = keys.current.get(fingerprint);
    if (!key) {
      key = crypto.randomUUID();
      keys.current.set(fingerprint, key);
    }
    const result = await jsonRequest(path, {
      method: "POST",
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

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      await action();
    } catch (error) {
      if (error instanceof RequestFailure && error.status === 401) {
        clearPrivate();
        setAccess("denied");
      } else {
        setFailed(true);
        setMessage(errorMessage(error));
      }
    } finally {
      setBusy(false);
    }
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
        const results = await Promise.all([
          collectPages(jsonRequest, "/documents", { signal: controller.signal }),
          collectPages(jsonRequest, "/files", { signal: controller.signal }),
          jsonRequest("/files/capabilities", { signal: controller.signal }),
          jsonRequest("/documents/capabilities", { signal: controller.signal }),
        ]);
        if (controller.signal.aborted) return;
        const caps = record(results[2]);
        if (
          typeof caps.upload_available !== "boolean" ||
          !Number.isInteger(caps.max_file_bytes) ||
          !Number.isInteger(caps.max_student_bytes)
        )
          throw new RequestFailure("INVALID_RESPONSE");
        setDocuments((results[0] as unknown[]).map(document));
        setAssets((results[1] as unknown[]).map(asset));
        setCapabilities({
          upload_available: caps.upload_available,
          max_file_bytes: Number(caps.max_file_bytes),
          max_student_bytes: Number(caps.max_student_bytes),
        });
        setManualAvailable(record(results[3]).manual_editing === true);
        setAccess("ready");
      } catch (error) {
        if (!controller.signal.aborted) {
          clearPrivate();
          setCapabilities(null);
          setManualAvailable(false);
          setAccess(
            error instanceof RequestFailure && [401, 403].includes(error.status)
              ? "denied"
              : "unavailable"
          );
        }
      }
    })();
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function showVersion(value: Version) {
    setViewed(value);
    setTitle(value.title);
    setContent(value.content);
    setLanguage(value.language);
    setReviewed(false);
  }

  function mayDiscard() {
    return (
      !dirty ||
      window.confirm(
        ar ? "توجد تعديلات غير محفوظة. هل تريد تركها؟" : "You have unsaved changes. Discard them?"
      )
    );
  }

  async function loadDocument(id: string, versionId?: string) {
    const [detail, history] = await Promise.all([
      jsonRequest(`/documents/${id}`),
      jsonRequest(`/documents/${id}/versions`),
    ]);
    const current = document(detail);
    const savedVersions = items(history).map(version);
    setSelected(current);
    setKind(current.kind);
    setVersions(savedVersions);
    showVersion(savedVersions.find((row) => row.id === versionId) ?? current.current);
    setDocuments((rows) =>
      rows.some((row) => row.id === id)
        ? rows.map((row) => (row.id === id ? current : row))
        : [current, ...rows]
    );
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const path = selected ? `/documents/${selected.id}/versions` : "/documents";
      const body = { title, language, content, ...(selected ? {} : { kind }) };
      const saved = document(await mutation(path, body, selected?.revision));
      setSelected(saved);
      setVersions((rows) => [...(selected ? rows : []).filter((row) => row.id !== saved.current.id), saved.current]);
      showVersion(saved.current);
      setDocuments((rows) => [saved, ...rows.filter((row) => row.id !== saved.id)]);
      setMessage(
        ar
          ? "حُفظت نسخة جديدة بنجاح. راجعها قبل الاعتماد والتصدير."
          : "A new version was saved. Review it before approval and export."
      );
    });
  }

  async function download(assetId: string, filename: string) {
    const grant = record(
      await jsonRequest(`/files/${identifier(assetId)}/access-grants`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": await getCsrf(client),
        },
        body: "{}",
      })
    );
    if (typeof grant.token !== "string" || !grant.token)
      throw new RequestFailure("INVALID_RESPONSE");
    const response = await fetch(`/api/v1/files/${assetId}/content`, {
      credentials: "same-origin",
      cache: "no-store",
      headers: { "X-File-Access-Grant": grant.token },
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      throw new RequestFailure(
        body && typeof body === "object" && "code" in body && typeof body.code === "string"
          ? body.code
          : "REQUEST_FAILED",
        response.status
      );
    }
    const blob = await response.blob();
    if (blob.size === 0) throw new RequestFailure("INVALID_RESPONSE");
    const extensions: Record<string, string> = {
      "application/pdf": "pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
      "image/png": "png",
      "image/jpeg": "jpg",
    };
    const extension = extensions[response.headers.get("Content-Type")?.split(";")[0] ?? ""];
    const downloadName =
      /\.(pdf|docx|png|jpg|jpeg)$/i.test(filename) || !extension ? filename : `${filename}.${extension}`;
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = downloadName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportDocument(format: "PDF" | "DOCX") {
    if (!selected || !viewed) return;
    await run(async () => {
      try {
        const result = record(
          await mutation(`/documents/${selected.id}/exports`, { version_id: viewed.id, format })
        );
        await download(
          identifier(result.asset_id),
          `${
            viewed.title.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 100) || "document"
          }.${format.toLowerCase()}`
        );
      } catch (error) {
        if (error instanceof RequestFailure && [401, 403, 404].includes(error.status)) throw error;
        throw new RequestFailure("EXPORT_UNAVAILABLE", error instanceof RequestFailure ? error.status : 0);
      }
      setMessage(
        ar
          ? "أُرسل الملف إلى التنزيل. إعادة تصدير هذه النسخة لا تخصم رصيدًا إضافيًا."
          : "The file was sent to download. Re-exporting this version does not charge additional Credits."
      );
    });
  }

  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || !capabilities?.upload_available) return;
    await run(async () => {
      if (file.size > capabilities.max_file_bytes) throw new RequestFailure("FILE_TOO_LARGE", 413);
      if (uploadKey.current?.file !== file) uploadKey.current = { file, key: crypto.randomUUID() };
      const body = new FormData();
      body.append("file", file);
      const saved = asset(
        await jsonRequest("/files/uploads", {
          method: "POST",
          headers: {
            "X-CSRFToken": await getCsrf(client),
            "Idempotency-Key": uploadKey.current.key,
          },
          body,
        })
      );
      if (saved.state !== "ACCEPTED") throw new RequestFailure("FILE_NOT_READY", 409);
      setAssets((rows) => (rows.some((row) => row.id === saved.id) ? rows : [saved, ...rows]));
      setFile(null);
      uploadKey.current = null;
      if (fileInput.current) fileInput.current.value = "";
      setMessage(
        ar
          ? "قُبل الملف بعد اجتياز فحص الأمان. لا تُرسل الملفات إلى الذكاء الاصطناعي تلقائيًا."
          : "The file passed its security scan and was accepted. Files are not sent to AI automatically."
      );
    });
  }

  return (
    <div className="space-y-8" dir={ar ? "rtl" : "ltr"} aria-busy={access === "loading" || busy}>
      <Alert variant="info">
        <Info className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>
          {ar
            ? "مستنداتك وملفاتك خاصة بحسابك. التحرير اليدوي وإعادة تصدير النسخة المحفوظة مجانيان تمامًا."
            : "Your documents and files are private to your account. Manual editing and re-exporting a saved version are completely free."}
        </AlertDescription>
      </Alert>

      {access === "loading" && (
        <p role="status" className="text-sm text-[var(--color-text-secondary)] m-0">
          {ar ? "جارٍ التحقق وتحميل مستنداتك…" : "Verifying access and loading your documents…"}
        </p>
      )}

      {access === "denied" && (
        <Alert variant="danger">
          <ShieldAlert className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "يلزم حساب طالب بالغ ومؤكد البريد لعرض مستنداتك الخاصة."
              : "A verified adult student account is required to access your private documents."}{" "}
            <Link
              href={`/${locale}/account`}
              className="font-bold underline text-[var(--color-action)]"
            >
              {ar ? "تسجيل الدخول وإدارة الحساب" : "Sign in or manage your account"}
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {access === "unavailable" && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "تعذر تحميل مكتبتك. لا يعني ذلك حذف الملفات أو فقدان مستنداتك."
              : "Your library could not be loaded. This does not mean your files or documents were deleted."}
          </AlertDescription>
        </Alert>
      )}

      {access !== "loading" && (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => {
            if (mayDiscard()) {
              clearPrivate();
              setAttempt((value) => value + 1);
            }
          }}
          className="gap-2"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>{ar ? "تحديث المكتبة" : "Refresh library"}</span>
        </Button>
      )}

      {message && (
        <Alert variant={failed ? "danger" : "success"}>
          {failed ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}

      {access === "ready" && (
        <>
          <section aria-labelledby="document-library-title" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h2 id="document-library-title" className="text-xl font-bold text-[var(--color-text)] m-0">
                {ar ? "المستندات المحفوظة" : "Saved Documents"}
              </h2>

              <Button
                type="button"
                disabled={busy || !manualAvailable}
                onClick={() => {
                  if (!mayDiscard()) return;
                  for (const key of keys.current.keys()) {
                    if (key.startsWith("/documents:")) keys.current.delete(key);
                  }
                  setSelected(null);
                  setVersions([]);
                  setViewed(null);
                  setTitle("");
                  setContent("");
                  setLanguage(locale);
                  setKind("CV");
                  setReviewed(false);
                  setMessage("");
                }}
                className="gap-2"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{ar ? "مستند يدوي جديد" : "New manual document"}</span>
              </Button>
            </div>

            {documents.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)] italic">
                {ar
                  ? "لا توجد مستندات محفوظة. ابدأ مستندًا يدويًا أدناه."
                  : "No documents are saved. Start a manual document below."}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {documents.map((row) => {
                  const isSelected = selected?.id === row.id;
                  return (
                    <Card
                      key={row.id}
                      className={`p-4 cursor-pointer transition-all ${
                        isSelected
                          ? "border-[var(--color-action)] ring-2 ring-[var(--color-action)]/20 shadow-sm"
                          : "hover:border-[var(--color-border-control)]"
                      }`}
                      onClick={() => {
                        if (mayDiscard()) void run(() => loadDocument(row.id));
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-bold text-[var(--color-text)] truncate">
                          <bdi>{row.current.title}</bdi>
                        </span>
                        <Badge variant={row.current.approved ? "success" : "warning"}>
                          {row.current.approved
                            ? ar
                              ? "معتمدة"
                              : "Approved"
                            : ar
                            ? "تحتاج مراجعة"
                            : "Needs review"}
                        </Badge>
                      </div>

                      <div className="flex items-center gap-2 mt-2 text-xs text-[var(--color-text-secondary)]">
                        <span>{kindLabels[row.kind]}</span>
                        <span>·</span>
                        <span>
                          {ar ? "إصدار" : "v"} {count(row.current.number)}
                        </span>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          <section aria-labelledby="document-editor-title" className="space-y-6 pt-6 border-t border-[var(--color-border-decorative)]">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 id="document-editor-title" className="text-xl font-bold text-[var(--color-text)] m-0">
                  {selected
                    ? ar
                      ? "تحرير نسخة جديدة"
                      : "Edit a new version"
                    : ar
                    ? "اكتب مستندك يدويًا"
                    : "Write your document"}
                </h2>
                <p className="text-xs text-[var(--color-text-secondary)] mt-1 m-0">
                  {ar
                    ? "اكتب حقائقك المؤكدة فقط. حفظ التعديل ينشئ نسخة جديدة ويحافظ على النسخ السابقة."
                    : "Use only your confirmed facts. Saving edits creates a new version while preserving history."}
                </p>
              </div>

              {dirty && (
                <Badge variant="warning" className="gap-1">
                  <AlertCircle className="h-3 w-3" />
                  <span>{ar ? "تعديلات غير محفوظة" : "Unsaved changes"}</span>
                </Badge>
              )}
            </div>

            {selected && (
              <div className="space-y-3">
                <span className="text-xs font-semibold text-[var(--color-text-secondary)]">
                  {ar ? "النسخ المحفوظة لهذا المستند:" : "Saved versions for this document:"}
                </span>
                <div className="flex flex-wrap gap-2">
                  {versions.map((row) => (
                    <Button
                      key={row.id}
                      type="button"
                      variant={viewed?.id === row.id ? "default" : "outline"}
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        if (mayDiscard()) showVersion(row);
                      }}
                      className="text-xs"
                    >
                      {ar ? "نسخة" : "Version"} {count(row.number)}
                      {row.id === selected.current.id && (ar ? " (الحالية)" : " (current)")}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={save} className="space-y-4">
              <fieldset disabled={busy || !manualAvailable} className="space-y-4 border-0 p-0 m-0">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label>{ar ? "نوع المستند" : "Document type"}</Label>
                    <Select
                      value={kind}
                      disabled={Boolean(selected)}
                      onChange={(event) => setKind(event.target.value as Kind)}
                    >
                      {kinds.map((value) => (
                        <option key={value} value={value}>
                          {kindLabels[value]}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>{ar ? "لغة المستند" : "Document language"}</Label>
                    <Select
                      value={language}
                      onChange={(event) => {
                        setLanguage(event.target.value as Language);
                        setReviewed(false);
                      }}
                    >
                      <option value="ar">العربية (Arabic)</option>
                      <option value="en">English</option>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="doc-title" required>
                    {ar ? "عنوان المستند" : "Document title"}
                  </Label>
                  <Input
                    id="doc-title"
                    value={title}
                    dir="auto"
                    placeholder={ar ? "مثال: سيرتي الذاتية 2026…" : "e.g., Academic CV 2026…"}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      setReviewed(false);
                    }}
                    required
                    maxLength={200}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="doc-content" required>
                      {ar ? "نص المستند" : "Document content"}
                    </Label>
                    <span className="text-xs font-mono text-[var(--color-text-secondary)]">
                      {count(content.length)} / {count(40000)}
                    </span>
                  </div>
                  <Textarea
                    id="doc-content"
                    value={content}
                    dir={language === "ar" ? "rtl" : "ltr"}
                    lang={language}
                    rows={12}
                    placeholder={
                      ar
                        ? "اكتب هنا نص مستندك بالتفصيل…"
                        : "Write your document text here in detail…"
                    }
                    onChange={(event) => {
                      setContent(event.target.value);
                      setReviewed(false);
                    }}
                    required
                    maxLength={40000}
                    className="font-sans"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={!dirty || !title.trim() || !content.trim()}
                  className="gap-2"
                >
                  <FileCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{ar ? "حفظ كنسخة جديدة" : "Save as new version"}</span>
                </Button>
              </fieldset>
            </form>

            <div className="space-y-3 pt-4 border-t border-[var(--color-border-decorative)]/40">
              <h3 className="text-base font-bold text-[var(--color-text)] flex items-center gap-1.5 m-0">
                <Eye className="h-4 w-4 text-[var(--color-action)]" aria-hidden="true" />
                <span>{ar ? "معاينة النص كما يظهر" : "Document preview"}</span>
              </h3>

              <div
                className="p-6 rounded-[var(--radius-card)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] shadow-xs min-h-[140px]"
                dir={language === "ar" ? "rtl" : "ltr"}
                lang={language}
              >
                <h4 className="text-lg font-bold text-[var(--color-text)] border-b border-[var(--color-border-decorative)]/40 pb-2 mb-4">
                  <bdi>{title || (ar ? "دون عنوان" : "Untitled")}</bdi>
                </h4>
                <div className="text-sm text-[var(--color-text)] whitespace-pre-wrap leading-relaxed">
                  {content || (
                    <span className="text-[var(--color-text-secondary)] italic">
                      {ar ? "اكتب نصًا لعرض المعاينة المباشرة." : "Enter text above to preview it live."}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {selected && viewed && (
              <div className="p-4 rounded-[var(--radius-card)] bg-[var(--color-canvas)]/60 border border-[var(--color-border-decorative)] space-y-4">
                <div className="flex items-center gap-2">
                  <Badge variant={viewed.approved ? "success" : "warning"}>
                    {viewed.approved
                      ? ar
                        ? "هذه النسخة معتمدة للتصدير"
                        : "Approved for export"
                      : ar
                      ? "تحتاج اعتمادك قبل التصدير"
                      : "Approval required before export"}
                  </Badge>
                </div>

                <label className="flex items-start gap-2.5 text-sm font-medium text-[var(--color-text)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={reviewed}
                    disabled={busy || dirty || viewed.approved}
                    onChange={(event) => setReviewed(event.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-[var(--color-border-control)]"
                  />
                  <span>
                    {ar
                      ? "راجعت النسخة المحفوظة وأؤكد صحة معلوماتها"
                      : "I reviewed the saved version and confirm its information"}
                  </span>
                </label>

                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    disabled={busy || dirty || !reviewed || viewed.approved}
                    onClick={() =>
                      void run(async () => {
                        await mutation(`/documents/${selected.id}/approvals`, {
                          version_id: viewed.id,
                          content_hash: viewed.content_hash,
                          confirm: true,
                        });
                        await loadDocument(selected.id, viewed.id);
                        setMessage(ar ? "تم اعتماد النسخة بنجاح." : "Version approved successfully.");
                      })
                    }
                    className="gap-2"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{ar ? "اعتماد النسخة" : "Approve version"}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || dirty || !viewed.approved}
                    onClick={() => void exportDocument("PDF")}
                    className="gap-2"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>{ar ? "تصدير PDF" : "Export PDF"}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || dirty || !viewed.approved}
                    onClick={() => void exportDocument("DOCX")}
                    className="gap-2"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>{ar ? "تصدير DOCX" : "Export DOCX"}</span>
                  </Button>
                </div>
              </div>
            )}
          </section>

          <section aria-labelledby="document-upload-title" className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 id="document-upload-title" className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "رفع ملف خاص مع فحص الأمان" : "Upload Private File"}
            </h2>
            <p className="text-sm text-[var(--color-text-secondary)] m-0">
              {ar
                ? "الصيغ المقبولة: PDF وDOCX وPNG وJPG. الحد: 5 ميغابايت للملف و10 ميغابايت للحساب."
                : "Accepted formats: PDF, DOCX, PNG, JPG. Limit: 5 MB per file and 10 MB per account."}
            </p>

            <form onSubmit={upload} className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5 flex-1 min-w-[240px]">
                <Label htmlFor="file-upload">{ar ? "اختر ملفًا" : "Choose file"}</Label>
                <input
                  id="file-upload"
                  ref={fileInput}
                  type="file"
                  accept=".pdf,.docx,.png,.jpg,.jpeg"
                  disabled={busy || !capabilities?.upload_available}
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                  className="flex h-11 w-full rounded-[var(--radius-control)] border border-[var(--color-border-control)] bg-[var(--color-surface)] px-3 py-2 text-sm file:border-0 file:bg-[var(--color-canvas)] file:text-sm file:font-semibold file:text-[var(--color-action)]"
                />
              </div>

              <Button
                type="submit"
                disabled={busy || !file || !capabilities?.upload_available}
                className="gap-2"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>{ar ? "رفع وفحص الملف" : "Upload & scan"}</span>
              </Button>
            </form>

            <div className="space-y-2 pt-2">
              <h3 className="text-base font-bold text-[var(--color-text)] m-0">
                {ar ? "ملفاتك الخاصة المرفوعة" : "Your uploaded private files"}
              </h3>
              {assets.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)] italic">
                  {ar ? "لا توجد ملفات في مكتبتك الحالية." : "No files in your library currently."}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {assets.map((row, index) => (
                    <Card key={row.id} className="p-4 flex items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <FileText className="h-4 w-4 text-[var(--color-action)]" />
                          <span className="font-semibold text-sm text-[var(--color-text)]">
                            {ar ? "ملف" : "File"} {count(index + 1)}
                          </span>
                          <Badge variant={row.state === "ACCEPTED" ? "success" : "warning"}>
                            {row.state === "ACCEPTED" ? (ar ? "مقبول" : "Accepted") : row.state}
                          </Badge>
                        </div>
                        <p className="text-xs text-[var(--color-text-secondary)] font-mono m-0">
                          {count(row.declared_size)} {ar ? "بايت" : "bytes"}
                        </p>
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || row.state !== "ACCEPTED"}
                        onClick={() =>
                          void run(async () => {
                            await download(row.id, `private-file-${index + 1}`);
                            setMessage(ar ? "أُرسل الملف إلى التنزيل." : "The file was sent to download.");
                          })
                        }
                        className="gap-1.5"
                      >
                        <Download className="h-3 w-3" />
                        <span>{ar ? "تنزيل" : "Download"}</span>
                      </Button>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
