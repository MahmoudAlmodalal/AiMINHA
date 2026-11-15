import type { PublicScholarship, Round } from "./catalog-types";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  ExternalLink,
  Calendar,
  AlertTriangle,
  Info,
  Clock,
  CheckCircle2,
} from "lucide-react";

export function safeCatalogUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function catalogTime(value: string | null, locale: "ar" | "en", timeZone = "UTC"): string {
  if (!value || !Number.isFinite(Date.parse(value))) return locale === "ar" ? "غير معروف" : "Unknown";
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value));
  } catch {
    return value;
  }
}

export function catalogLabel(value: string, ar: boolean): string {
  const labels: Record<string, [string, string]> = {
    FULL: ["تمويل كامل", "Full funding"],
    PARTIAL: ["تمويل جزئي", "Partial funding"],
    WAIVER: ["إعفاء من الرسوم", "Tuition waiver"],
    AID: ["مساعدة مالية", "Financial aid"],
    UNKNOWN: ["غير معروف", "Unknown"],
    CURRENT: ["تم التحقق حديثًا", "Recently verified"],
    STALE: ["تحتاج إعادة تحقق", "Needs reverification"],
    BACHELOR: ["بكالوريوس", "Bachelor’s"],
    MASTER: ["ماجستير", "Master’s"],
    PHD: ["دكتوراه", "PhD"],
    DRAFT: ["مسودة", "Draft"],
    PUBLISHED: ["منشورة", "Published"],
    REVERIFY: ["إعادة تحقق", "Reverify"],
    SUSPENDED: ["معلقة", "Suspended"],
    ARCHIVED: ["مؤرشفة", "Archived"],
    REJECTED: ["مرفوضة", "Rejected"],
    UNVERIFIED: ["إذن غير متحقق", "Unverified permission"],
    APPROVED: ["معتمد", "Approved"],
    BLOCKED: ["محظور", "Blocked"],
    REVOKED: ["إذن ملغى", "Revoked permission"],
  };
  return labels[value]?.[ar ? 0 : 1] ?? value;
}

export function CatalogRound({ round, locale }: { round: Round; locale: "ar" | "en" }) {
  const ar = locale === "ar";
  return (
    <li className="flex items-start gap-2 py-1.5 border-b border-[var(--color-border-decorative)]/50 last:border-0">
      <Clock className="h-4 w-4 shrink-0 text-[var(--color-action)] mt-1" aria-hidden="true" />
      <div>
        {round.label && <strong className="text-[var(--color-text)]">{round.label}: </strong>}
        {round.kind === "CONFIRMED" && round.closes_at && round.timezone ? (
          <span className="text-[var(--color-text)]">
            <bdi>{catalogTime(round.closes_at, locale, round.timezone)}</bdi> · <bdi className="font-mono text-xs">{round.timezone}</bdi>
          </span>
        ) : round.kind === "DATE_ONLY" && round.deadline_date ? (
          <span>
            <bdi className="font-semibold">{round.deadline_date}</bdi> —{" "}
            <span className="text-[var(--color-text-secondary)]">
              {ar ? "تاريخ فقط؛ ساعة الإغلاق غير مؤكدة" : "Date only; closing time is unconfirmed"}
            </span>
          </span>
        ) : round.kind === "ROLLING" ? (
          <span className="text-[var(--color-text-secondary)]">
            {ar ? "التقديم مستمر بحسب المصدر؛ لا موعد إغلاق مؤكد" : "Rolling according to the source; no confirmed closing instant"}
          </span>
        ) : (
          <span className="text-[var(--color-text-secondary)]">
            {ar ? "الموعد غير معروف أو غير مؤكد" : "Deadline unknown or unconfirmed"}
          </span>
        )}
        {round.source_text && (
          <p className="text-xs text-[var(--color-text-secondary)] mt-1 mb-0">
            {ar ? "النص الوارد من المصدر: " : "Source wording: "}
            <span className="italic">{round.source_text}</span>
          </p>
        )}
      </div>
    </li>
  );
}

export function CatalogFacts({
  item,
  locale,
  detail = false,
}: {
  item: PublicScholarship;
  locale: "ar" | "en";
  detail?: boolean;
}) {
  const ar = locale === "ar";
  const unknown = ar ? "غير معروف" : "Unknown";
  const source = safeCatalogUrl(item.source.url);
  const submission = safeCatalogUrl(item.submission_url);
  const terms = (values: string[]) =>
    values.length ? values.map((value) => catalogLabel(value, ar)).join(ar ? "، " : ", ") : unknown;

  const freshnessVariant =
    item.freshness === "CURRENT" ? "success" : item.freshness === "STALE" ? "warning" : "secondary";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="default">{catalogLabel(item.funding, ar)}</Badge>
        <Badge variant={freshnessVariant} className="gap-1">
          {item.freshness === "CURRENT" && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
          {item.freshness === "STALE" && <AlertTriangle className="h-3 w-3" aria-hidden="true" />}
          {catalogLabel(item.freshness, ar)}
        </Badge>
      </div>

      {item.freshness !== "CURRENT" && (
        <Alert variant="warning">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "قد تكون المعلومات قديمة أو غير متحققة؛ راجع الجهة المانحة قبل الاعتماد عليها."
              : "Information may be stale or unverified. Confirm it with the provider before relying on it."}
          </AlertDescription>
        </Alert>
      )}

      <dl className="grid grid-cols-1 sm:grid-cols-[minmax(8rem,1fr)_3fr] gap-x-4 gap-y-2 text-sm bg-[var(--color-canvas)]/50 p-4 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)]/60">
        <dt className="font-semibold text-[var(--color-text)]">{ar ? "الجهة المانحة" : "Provider"}</dt>
        <dd className="m-0 text-[var(--color-text)]">{item.provider || unknown}</dd>

        <dt className="font-semibold text-[var(--color-text)]">{ar ? "المستوى" : "Education level"}</dt>
        <dd className="m-0 text-[var(--color-text)]">{terms(item.education_levels)}</dd>

        {detail && (
          <>
            <dt className="font-semibold text-[var(--color-text)]">{ar ? "التخصصات" : "Disciplines"}</dt>
            <dd className="m-0 text-[var(--color-text)]">{terms(item.disciplines)}</dd>

            <dt className="font-semibold text-[var(--color-text)]">{ar ? "البلدان" : "Countries"}</dt>
            <dd className="m-0 text-[var(--color-text)]">{terms(item.countries)}</dd>

            <dt className="font-semibold text-[var(--color-text)]">{ar ? "اللغات" : "Languages"}</dt>
            <dd className="m-0 text-[var(--color-text)]">{terms(item.languages)}</dd>
          </>
        )}

        <dt className="font-semibold text-[var(--color-text)]">{ar ? "المصدر" : "Source"}</dt>
        <dd className="m-0">
          {source ? (
            <a
              href={source}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-[var(--color-action)] hover:underline"
            >
              <span>{item.source.name}</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : (
            <span className="text-[var(--color-text)]">{item.source.name}</span>
          )}
        </dd>

        <dt className="font-semibold text-[var(--color-text)]">{ar ? "فحص المصدر UTC" : "Source checked UTC"}</dt>
        <dd className="m-0 font-mono text-xs text-[var(--color-text-secondary)]">
          <bdi>{catalogTime(item.source_checked_at, locale)}</bdi>
        </dd>

        <dt className="font-semibold text-[var(--color-text)]">{ar ? "آخر اعتماد UTC" : "Last reviewed UTC"}</dt>
        <dd className="m-0 font-mono text-xs text-[var(--color-text-secondary)]">
          <bdi>{catalogTime(item.verified_at, locale)}</bdi>
        </dd>
      </dl>

      <div className="space-y-2 pt-2">
        <h4 className="text-sm font-bold text-[var(--color-text)] flex items-center gap-1.5 m-0">
          <Calendar className="h-4 w-4 text-[var(--color-action)]" aria-hidden="true" />
          <span>{ar ? "المواعيد والجولات" : "Deadlines and rounds"}</span>
        </h4>
        {item.rounds.length ? (
          <ul className="list-none p-0 m-0 divide-y divide-[var(--color-border-decorative)]/40">
            {item.rounds.map((round, i) => (
              <CatalogRound key={i} round={round} locale={locale} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--color-text-secondary)] m-0">
            {ar ? "الموعد غير معروف" : "Deadline unknown"}
          </p>
        )}

        {!item.reminder_eligible && (
          <p className="text-xs text-[var(--color-text-secondary)] mt-2 italic">
            {ar
              ? "لا يوجد موعد مؤكد صالح للتذكيرات. لا يُنشأ تذكير من تاريخ مجهول أو قديم."
              : "No confirmed deadline is eligible for reminders. An unknown or stale date does not create a reminder."}
          </p>
        )}
      </div>

      {detail && (
        <div className="space-y-6 pt-4 border-t border-[var(--color-border-decorative)]">
          <div>
            <h3 className="text-base font-bold text-[var(--color-text)] mb-2">
              {ar ? "معايير الجهة المانحة" : "Provider criteria"}
            </h3>
            {item.criteria.length ? (
              <ul className="list-disc ps-5 space-y-1 text-sm text-[var(--color-text)]">
                {item.criteria.map((value, i) => (
                  <li key={i}>{value}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--color-text-secondary)]">{unknown}</p>
            )}
          </div>

          <div>
            <h3 className="text-base font-bold text-[var(--color-text)] mb-2">
              {ar ? "المستندات المطلوبة" : "Required documents"}
            </h3>
            {item.required_documents.length ? (
              <ul className="list-disc ps-5 space-y-1 text-sm text-[var(--color-text)]">
                {item.required_documents.map((value, i) => (
                  <li key={i}>{value}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[var(--color-text-secondary)]">{unknown}</p>
            )}
          </div>

          {submission ? (
            <div className="pt-2">
              <a
                href={submission}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-control)] bg-[var(--color-action)] px-5 py-2.5 font-semibold text-white no-underline shadow-xs hover:bg-[var(--color-action-hover)] transition-colors"
              >
                <span>{ar ? "افتح رابط التقديم لدى الجهة المانحة" : "Open provider’s application page"}</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          ) : (
            <p className="text-sm text-[var(--color-text-secondary)] italic">
              {ar ? "رابط تقديم موثوق غير متاح." : "A trusted application link is unavailable."}
            </p>
          )}

          <Alert variant="info">
            <Info className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>
              {ar
                ? "هذه معلومات منشورة من المصدر وليست ضمانًا للأهلية أو القبول. التقديم يتم لدى الجهة المانحة."
                : "This catalog summarizes source information and does not guarantee eligibility or admission. Apply with the provider."}
            </AlertDescription>
          </Alert>
        </div>
      )}
    </div>
  );
}
