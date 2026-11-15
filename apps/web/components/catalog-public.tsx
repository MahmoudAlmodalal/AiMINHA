"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { createHealthClient } from "@minhaai/contracts";
import { CatalogFacts, catalogLabel } from "./catalog-presentation";
import type { Funding, PublicScholarship } from "./catalog-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Search,
  Filter,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  GraduationCap,
  Sparkles,
} from "lucide-react";

const client = createHealthClient();
type Query = {
  q: string;
  education_level: "" | "BACHELOR" | "MASTER" | "PHD";
  discipline: string;
  country: string;
  language: string;
  funding: "" | Funding;
  deadline_before: string;
  sort: "recent" | "relevance" | "deadline";
};
const initialQuery: Query = {
  q: "",
  education_level: "",
  discipline: "",
  country: "",
  language: "",
  funding: "",
  deadline_before: "",
  sort: "recent",
};

export function CatalogSearch({ locale }: { locale: "ar" | "en" }) {
  const ar = locale === "ar";
  const [query, setQuery] = useState<Query>(initialQuery);
  const [applied, setApplied] = useState<Query>(initialQuery);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{
    items: PublicScholarship[];
    total: number;
    page_size: number;
  } | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void client
      .GET("/api/v1/scholarships", {
        signal: controller.signal,
        params: {
          query: {
            q: applied.q || undefined,
            education_level: applied.education_level || undefined,
            discipline: applied.discipline || undefined,
            country: applied.country || undefined,
            language: applied.language || undefined,
            funding: applied.funding || undefined,
            deadline_before: applied.deadline_before || undefined,
            sort: applied.sort,
            page,
            page_size: 12,
            mode: "TEXT",
          },
        },
      })
      .then((response) => {
        if (controller.signal.aborted) return;
        if (!response.response.ok || !response.data) throw new Error("CATALOG_UNAVAILABLE");
        setResult(response.data);
        setFailed(false);
        setBusy(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setResult(null);
        setFailed(true);
        setBusy(false);
      });
    return () => controller.abort();
  }, [applied, page]);

  function apply(event?: FormEvent, next = query) {
    event?.preventDefault();
    setBusy(true);
    setFailed(false);
    setResult(null);
    setPage(1);
    setApplied({ ...next });
  }

  function move(next: number) {
    setBusy(true);
    setFailed(false);
    setResult(null);
    setPage(next);
  }

  return (
    <section aria-busy={busy} className="space-y-6">
      <div className="flex items-start gap-3 rounded-[var(--radius-control)] bg-[var(--color-info-surface)]/60 p-4 border border-[var(--color-info-text)]/20 text-sm">
        <Sparkles className="h-5 w-5 shrink-0 text-[var(--color-action)] mt-0.5" aria-hidden="true" />
        <p className="m-0 text-[var(--color-text)]">
          {ar
            ? "تصفح مجاني دون حساب. لا تظهر إلا النسخ التي راجعها إنسان وأجاز نشرها من مصدر مأذون."
            : "Browse freely without an account. Listings appear only after human review of an exact version from a permitted source."}
        </p>
      </div>

      <form
        onSubmit={apply}
        className="rounded-[var(--radius-card)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] p-5 space-y-5 shadow-xs"
      >
        <div className="space-y-1.5">
          <Label htmlFor="search-input" className="text-base font-bold">
            {ar ? "ابحث في المنح" : "Search scholarships"}
          </Label>
          <div className="relative">
            <Input
              id="search-input"
              type="search"
              placeholder={ar ? "ابحث بالاسم، الجهة، أو الموضوع…" : "Search by title, provider, topic…"}
              value={query.q}
              maxLength={200}
              onChange={(event) => setQuery({ ...query, q: event.target.value })}
              className="ps-10"
            />
            <Search
              className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--color-text-secondary)] pointer-events-none"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <Label>{ar ? "المستوى الدراسي" : "Education level"}</Label>
            <Select
              value={query.education_level}
              onChange={(event) =>
                setQuery({
                  ...query,
                  education_level: event.target.value as Query["education_level"],
                })
              }
            >
              <option value="">{ar ? "كل المستويات" : "All levels"}</option>
              {["BACHELOR", "MASTER", "PHD"].map((value) => (
                <option key={value} value={value}>
                  {catalogLabel(value, ar)}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>{ar ? "نوع التمويل" : "Funding type"}</Label>
            <Select
              value={query.funding}
              onChange={(event) =>
                setQuery({ ...query, funding: event.target.value as Query["funding"] })
              }
            >
              <option value="">{ar ? "كل أنواع التمويل" : "All funding"}</option>
              {["FULL", "PARTIAL", "WAIVER", "AID", "UNKNOWN"].map((value) => (
                <option key={value} value={value}>
                  {catalogLabel(value, ar)}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>{ar ? "البلد" : "Country"}</Label>
            <Input
              value={query.country}
              maxLength={80}
              placeholder={ar ? "مثال: ألمانيا، بريطانيا…" : "e.g., Germany, UK…"}
              onChange={(event) => setQuery({ ...query, country: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{ar ? "التخصص" : "Discipline"}</Label>
            <Input
              value={query.discipline}
              maxLength={80}
              placeholder={ar ? "مثال: هندسة، طب…" : "e.g., Engineering, Medicine…"}
              onChange={(event) => setQuery({ ...query, discipline: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{ar ? "اللغة المطلوبة" : "Required language"}</Label>
            <Input
              value={query.language}
              maxLength={80}
              placeholder={ar ? "مثال: English, Deutsch…" : "e.g., English, French…"}
              onChange={(event) => setQuery({ ...query, language: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{ar ? "موعد مؤكد حتى نهاية يوم (UTC)" : "Confirmed deadline before (UTC)"}</Label>
            <Input
              type="date"
              value={query.deadline_before}
              onChange={(event) => setQuery({ ...query, deadline_before: event.target.value })}
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
            <Label>{ar ? "ترتيب النتائج" : "Sort results"}</Label>
            <Select
              value={query.sort}
              onChange={(event) => setQuery({ ...query, sort: event.target.value as Query["sort"] })}
              className="max-w-xs"
            >
              <option value="recent">{ar ? "أحدث النسخ المعتمدة" : "Newest versions"}</option>
              <option value="relevance">{ar ? "أفضل مطابقة للنص" : "Text relevance"}</option>
              <option value="deadline">{ar ? "أقرب موعد إغلاق مؤكد" : "Confirmed deadline"}</option>
            </Select>
          </div>
        </div>

        <p className="text-xs text-[var(--color-text-secondary)] m-0">
          {ar
            ? "فلتر التاريخ يشمل المواعيد المؤكدة فقط. البحث يطابق النص المعتمد دون تخصيص شخصي."
            : "The date filter includes confirmed deadlines only. Search matches reviewed text without personalizing results."}
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Button disabled={busy} type="submit" className="gap-2">
            <Filter className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "تطبيق البحث والفلاتر" : "Apply filters"}</span>
          </Button>
          <Button
            disabled={busy}
            type="button"
            variant="outline"
            onClick={() => {
              setQuery(initialQuery);
              apply(undefined, initialQuery);
            }}
            className="gap-2"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>{ar ? "مسح الفلاتر" : "Clear filters"}</span>
          </Button>
        </div>
      </form>

      <div
        role={failed ? "alert" : "status"}
        aria-live="polite"
        className="text-sm font-medium text-[var(--color-text-secondary)]"
      >
        {busy ? (
          <div className="flex items-center gap-2">
            <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-[var(--color-action)] border-t-transparent" />
            <span>{ar ? "جارٍ تحميل المنح…" : "Loading scholarships…"}</span>
          </div>
        ) : failed ? (
          <Alert variant="danger">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>
              {ar
                ? "تعذر تحميل المنح. تحقق من الفلاتر وأعد المحاولة."
                : "Scholarships could not be loaded. Check the filters and try again."}
            </AlertDescription>
          </Alert>
        ) : (
          result && (
            <span className="text-[var(--color-text)] font-semibold">
              {ar ? `${result.total} فرصة متاحة` : `${result.total} scholarships found`}
            </span>
          )
        )}
      </div>

      {failed && (
        <Button onClick={() => apply()} variant="outline" className="gap-2">
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>{ar ? "أعد المحاولة" : "Try again"}</span>
        </Button>
      )}

      {result?.items.length === 0 && !busy && (
        <div className="rounded-[var(--radius-card)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] p-8 text-center space-y-3">
          <GraduationCap className="mx-auto h-12 w-12 text-[var(--color-text-secondary)]/50" aria-hidden="true" />
          <h3 className="text-lg font-bold text-[var(--color-text)] m-0">
            {ar ? "لا توجد منح مطابقة" : "No matching scholarships"}
          </h3>
          <p className="text-sm text-[var(--color-text-secondary)] max-w-md mx-auto m-0">
            {ar
              ? "جرّب إزالة بعض الفلاتر، أو عد لاحقًا عند اعتماد فرص جديدة."
              : "Try removing some filters, or check back later when more opportunities have been verified."}
          </p>
        </div>
      )}

      {busy && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <Card key={n} className="p-6 space-y-4">
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <div className="flex gap-2 pt-2">
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
            </Card>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {result?.items.map((item) => (
          <Card key={item.id} className="flex flex-col justify-between">
            <CardHeader>
              <CardTitle>
                <Link
                  href={`/${locale}/scholarships/${item.id}`}
                  className="text-lg font-bold text-[var(--color-text)] hover:text-[var(--color-action)] transition-colors no-underline line-clamp-2"
                >
                  {item.title}
                </Link>
              </CardTitle>
              <p className="text-sm text-[var(--color-text-secondary)] line-clamp-3 mt-2 mb-0">
                {item.summary}
              </p>
            </CardHeader>
            <CardContent>
              <CatalogFacts item={item} locale={locale} />
            </CardContent>
          </Card>
        ))}
      </div>

      {result && result.total > result.page_size && (
        <nav
          className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-[var(--color-border-decorative)]"
          aria-label={ar ? "صفحات النتائج" : "Results pages"}
        >
          <Button
            disabled={busy || page === 1}
            variant="outline"
            onClick={() => move(page - 1)}
            className="gap-2"
          >
            {ar ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            <span>{ar ? "السابق" : "Previous"}</span>
          </Button>

          <span className="text-sm font-semibold text-[var(--color-text)]">
            {ar ? "صفحة" : "Page"} {page} / {Math.ceil(result.total / result.page_size)}
          </span>

          <Button
            disabled={busy || page * result.page_size >= result.total}
            variant="outline"
            onClick={() => move(page + 1)}
            className="gap-2"
          >
            <span>{ar ? "التالي" : "Next"}</span>
            {ar ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </Button>
        </nav>
      )}
    </section>
  );
}

export function CatalogDetail({
  locale,
  scholarshipId,
}: {
  locale: "ar" | "en";
  scholarshipId: string;
}) {
  const ar = locale === "ar";
  const [item, setItem] = useState<PublicScholarship | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void client
      .GET("/api/v1/scholarships/{scholarship_id}", {
        signal: controller.signal,
        params: { path: { scholarship_id: scholarshipId } },
      })
      .then((response) => {
        if (controller.signal.aborted) return;
        if (!response.response.ok || !response.data) throw new Error("CATALOG_UNAVAILABLE");
        setItem(response.data);
        setFailed(false);
        setBusy(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setItem(null);
        setFailed(true);
        setBusy(false);
      });
    return () => controller.abort();
  }, [scholarshipId, attempt]);

  return (
    <section aria-busy={busy} className="space-y-6">
      <div>
        <Link
          href={`/${locale}/scholarships`}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--color-action)] hover:underline"
        >
          {ar ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          <span>{ar ? "العودة إلى قائمة المنح" : "Back to scholarships"}</span>
        </Link>
      </div>

      <div role={failed ? "alert" : "status"} aria-live="polite">
        {busy && (
          <div className="space-y-4">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        )}
        {failed && (
          <Alert variant="danger">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertDescription>
              {ar
                ? "هذه المنحة غير متاحة، أو تعذر تحميل تفاصيلها."
                : "This scholarship is unavailable, or could not be loaded."}
            </AlertDescription>
          </Alert>
        )}
      </div>

      {failed && (
        <Button
          onClick={() => {
            setBusy(true);
            setAttempt((value) => value + 1);
          }}
          variant="outline"
          className="gap-2"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>{ar ? "أعد المحاولة" : "Try again"}</span>
        </Button>
      )}

      {item && (
        <article className="rounded-[var(--radius-card)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <h2 className="text-2xl font-bold tracking-tight text-[var(--color-text)] m-0">
              {item.title}
            </h2>
            <p className="text-base text-[var(--color-text-secondary)] leading-relaxed m-0">
              {item.summary}
            </p>
          </div>

          <CatalogFacts item={item} locale={locale} detail />

          <div className="pt-4 border-t border-[var(--color-border-decorative)]/60 text-xs font-mono text-[var(--color-text-secondary)]">
            <span>{ar ? "النسخة المعتمدة: " : "Reviewed version: "}</span>
            <bdi>{item.version}</bdi>
          </div>
        </article>
      )}
    </section>
  );
}
