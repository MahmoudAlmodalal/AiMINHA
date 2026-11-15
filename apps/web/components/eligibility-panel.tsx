"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { createHealthClient, getCsrf, validateSession, type components } from "@minhaai/contracts";
import type { PublicScholarship } from "./catalog-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  CheckCircle2,
  AlertCircle,
  Save,
  RotateCcw,
  Sparkles,
  Plus,
  Trash2,
  FileCheck,
} from "lucide-react";

type Field = components["schemas"]["EligibilityProfileFieldEnum"];
type Degree = components["schemas"]["EducationLevelEnum"];
type Qualification = components["schemas"]["QualificationEnum"];
type Scale = components["schemas"]["ScaleEnum"];
type LanguageLevel = components["schemas"]["LevelEnum"];
type Profile = components["schemas"]["ProfileFactsOutput"];
type ProfileView = components["schemas"]["Profile"];
type Evaluation = components["schemas"]["Evaluation"];
type Draft = {
  nationalities: string;
  residency_country: string;
  degree_level: Degree | "";
  major: string;
  qualification: Qualification | "";
  gpa_value: string;
  gpa_scale: Scale;
  languages: { language: string; level: LanguageLevel | "" }[];
  preferred_countries: string;
  knownEmpty: Field[];
};
const initialDraft: Draft = {
  nationalities: "",
  residency_country: "",
  degree_level: "",
  major: "",
  qualification: "",
  gpa_value: "",
  gpa_scale: "UNKNOWN",
  languages: [{ language: "", level: "" }],
  preferred_countries: "",
  knownEmpty: [],
};
const client = createHealthClient();

function toDraft(profile: Profile): Draft {
  return {
    nationalities: profile.nationalities?.join(", ") ?? "",
    residency_country: profile.residency_country ?? "",
    degree_level: profile.degree_level ?? "",
    major: profile.major ?? "",
    qualification: profile.qualification ?? "",
    gpa_value: profile.gpa?.value ?? "",
    gpa_scale: profile.gpa?.scale ?? "UNKNOWN",
    languages: profile.languages?.length
      ? profile.languages.map((item) => ({ ...item, level: item.level ?? "" }))
      : [{ language: "", level: "" }],
    preferred_countries: profile.preferred_countries?.join(", ") ?? "",
    knownEmpty: (["nationalities", "languages", "preferred_countries"] as const).filter(
      (field) => profile[field]?.length === 0
    ),
  };
}

function countries(value: string): string[] | null {
  if (!value.trim()) return null;
  const items = value.split(/[,،]/).map((item) => item.trim().toUpperCase());
  if (items.some((item) => !/^[A-Z]{2}$/.test(item))) throw new Error("COUNTRY_CODES");
  return [...new Set(items)];
}

function profileInput(draft: Draft, confirmed: Field[]): Profile {
  const residence = draft.residency_country.trim().toUpperCase();
  if (residence && !/^[A-Z]{2}$/.test(residence)) throw new Error("RESIDENCY_COUNTRY");
  const value = draft.gpa_value
    .trim()
    .replace(/[٠-٩۰-۹]/g, (digit) =>
      String("٠١٢٣٤٥٦٧٨٩".includes(digit) ? "٠١٢٣٤٥٦٧٨٩".indexOf(digit) : "۰۱۲۳۴۵۶۷۸۹".indexOf(digit))
    )
    .replace(/٫/g, ".");
  if (value && (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))))
    throw new Error("GPA_VALUE");
  const languages = draft.languages
    .filter((item) => item.language.trim())
    .map((item) => {
      if (!/^[a-z]{2}(?:-[a-z]{2})?$/i.test(item.language.trim())) throw new Error("LANGUAGE_CODES");
      const [language, region] = item.language.trim().split("-");
      return {
        language: region ? `${language.toLowerCase()}-${region.toUpperCase()}` : language.toLowerCase(),
        level: item.level || null,
      };
    });
  if (languages.some((item) => !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(item.language)))
    throw new Error("LANGUAGE_CODES");
  const profile: Profile = {
    nationalities: draft.knownEmpty.includes("nationalities") ? [] : countries(draft.nationalities),
    residency_country: residence || null,
    degree_level: draft.degree_level || null,
    major: draft.major.trim() || null,
    qualification: draft.qualification || null,
    gpa: value ? { value, scale: draft.gpa_scale } : null,
    languages: draft.knownEmpty.includes("languages")
      ? []
      : languages.length
      ? languages
      : null,
    preferred_countries: draft.knownEmpty.includes("preferred_countries")
      ? []
      : countries(draft.preferred_countries),
    confirmed_fields: [],
  };
  profile.confirmed_fields = confirmed.filter((field) => profile[field] !== null);
  return profile;
}

export function EligibilityPanel({ locale }: { locale: "ar" | "en" }) {
  const ar = locale === "ar";
  const [access, setAccess] = useState<"loading" | "ready" | "denied" | "unavailable">("loading");
  const [view, setView] = useState<ProfileView | null>(null);
  const [etag, setEtag] = useState("");
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [confirmed, setConfirmed] = useState<Field[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [scholarships, setScholarships] = useState<PublicScholarship[]>([]);
  const [page, setPage] = useState(1);
  const [, setTotal] = useState(0);
  const [selection, setSelection] = useState("");
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const pageSize = 20;

  const labels: Record<Field, string> = ar
    ? {
        nationalities: "الجنسيات",
        residency_country: "بلد الإقامة",
        degree_level: "المستوى الدراسي المطلوب",
        major: "التخصص",
        qualification: "المؤهل المكتمل",
        gpa: "المعدل وسلمه",
        languages: "اللغات ومستوياتها",
        preferred_countries: "بلدان الدراسة المفضلة",
      }
    : {
        nationalities: "Nationalities",
        residency_country: "Country of residence",
        degree_level: "Desired degree level",
        major: "Major",
        qualification: "Completed qualification",
        gpa: "GPA and scale",
        languages: "Languages and levels",
        preferred_countries: "Preferred study countries",
      };

  const choiceLabels: Record<string, string> = ar
    ? {
        BACHELOR: "بكالوريوس",
        MASTER: "ماجستير",
        PHD: "دكتوراه",
        SECONDARY: "ثانوية",
        DIPLOMA: "دبلوم",
        OTHER: "آخر",
        PERCENT_100: "من 100",
        GPA_4_0: "من 4",
        GPA_5_0: "من 5",
        UNKNOWN: "سلم غير معروف",
        ELIGIBLE: "مستوفٍ للشروط المراجعة",
        INELIGIBLE: "غير مستوفٍ لشرط ملزم",
        INSUFFICIENT_INFORMATION: "معلومات غير كافية",
        PASS: "مستوفى",
        FAIL: "غير مستوفى",
        ACADEMIC: "أكاديمي",
        FIELD: "التخصص",
        NATIONALITY_RESIDENCY: "الجنسية والإقامة",
        LANGUAGE: "اللغة",
        INTEREST: "الاهتمامات",
      }
    : {
        BACHELOR: "Bachelor's",
        MASTER: "Master's",
        PHD: "PhD",
        SECONDARY: "Secondary school",
        DIPLOMA: "Diploma",
        OTHER: "Other",
        PERCENT_100: "Out of 100",
        GPA_4_0: "Out of 4",
        GPA_5_0: "Out of 5",
        UNKNOWN: "Unknown scale",
        ELIGIBLE: "Eligible for reviewed rules",
        INELIGIBLE: "Ineligible: mandatory condition failed",
        INSUFFICIENT_INFORMATION: "Insufficient information",
        PASS: "Pass",
        FAIL: "Fail",
        ACADEMIC: "Academic",
        FIELD: "Field",
        NATIONALITY_RESIDENCY: "Nationality and residency",
        LANGUAGE: "Language",
        INTEREST: "Interest",
      };

  const unknown = ar ? "غير مُدخل / غير معروف" : "Not provided / unknown";
  const percent = (basisPoints: number) =>
    new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(
      basisPoints / 10000
    );

  function explanation(code: string) {
    const messages: Record<string, [string, string]> = {
      REQUIREMENT_UNKNOWN: [
        "المعلومة المطلوبة في شرط المنحة غير كافية للحسم.",
        "The scholarship requirement has insufficient information for a decision.",
      ],
      REQUIREMENT_UNVERIFIED: [
        "هذا الشرط لم يُراجع ويُعتمد، لذلك لا يُعد مستوفى.",
        "This requirement has not been reviewed and approved, so it cannot count as satisfied.",
      ],
      PROFILE_UNKNOWN: [
        "لم تُدخل المعلومة اللازمة في ملفك.",
        "Your profile does not provide the required fact.",
      ],
      PROFILE_UNCONFIRMED: [
        "تحتاج هذه المعلومة إلى مراجعتك وتأكيدك قبل استخدامها.",
        "This fact needs your review and confirmation before it can be used.",
      ],
      GPA_SCALE_UNKNOWN: [
        "سلم معدل الطالب أو شرط المعدل غير معروف؛ لا نخمن السلم.",
        "The student's or requirement's GPA scale is unknown; no scale is guessed.",
      ],
      GPA_SCALE_MISMATCH: [
        "السلمان مختلفان، ولا توجد معادلة تكافؤ معتمدة بينهما.",
        "The GPA scales differ and no approved equivalence is available.",
      ],
      GPA_VALUE_INVALID: [
        "قيمة المعدل غير صالحة ضمن سلمها المحدد.",
        "The GPA value is invalid for its declared scale.",
      ],
      GPA_MEETS_MINIMUM: [
        "المعدل المُدخل يستوفي الحد الأدنى على السلم نفسه.",
        "The reported GPA meets the minimum on the same scale.",
      ],
      GPA_BELOW_MINIMUM: [
        "المعدل المُدخل أقل من الحد الأدنى على السلم نفسه.",
        "The reported GPA is below the minimum on the same scale.",
      ],
      LANGUAGE_NOT_DECLARED: [
        "اللغة المطلوبة غير موجودة في قائمة اللغات التي أكدت اكتمالها.",
        "The required language is absent from the language list you confirmed as complete.",
      ],
      LANGUAGE_LEVEL_UNKNOWN: [
        "مستوى اللغة المطلوبة غير مُدخل أو غير معروف.",
        "The required language's level is missing or unknown.",
      ],
      LANGUAGE_MEETS_MINIMUM: [
        "مستوى اللغة المُدخل يستوفي الحد الأدنى المحدد.",
        "The reported language level meets the specified minimum.",
      ],
      LANGUAGE_BELOW_MINIMUM: [
        "مستوى اللغة المُدخل أقل من الحد الأدنى المحدد.",
        "The reported language level is below the specified minimum.",
      ],
      MATCH: [
        "تتوافق إفادتك المؤكدة مع القيم المقبولة في الشرط المراجع.",
        "Your confirmed self-report matches the accepted values in the reviewed requirement.",
      ],
      NO_MATCH: [
        "لا تتوافق إفادتك المؤكدة مع القيم المقبولة في الشرط المراجع.",
        "Your confirmed self-report does not match the accepted values in the reviewed requirement.",
      ],
      UNSUPPORTED_RULE: [
        "لا يستطيع محرك القواعد الحالي حسم هذا النوع من الشروط.",
        "The current rule engine cannot determine this type of requirement.",
      ],
      FIT_IS_NOT_ADMISSION_PROBABILITY: [
        "الملاءمة ليست احتمال قبول أو ضمانًا له.",
        "Fit is not an acceptance probability or guarantee.",
      ],
      STUDENT_CONFIRMED_IS_SELF_REPORTED: [
        "الحقائق التي أكدها الطالب إفادة ذاتية وليست مؤهلات متحققًا منها مستقلًا.",
        "Student-confirmed facts are self-reported, not independently verified credentials.",
      ],
      WEIGHTS_UNCALIBRATED: [
        "هذه الأوزان أولية وتحتاج معايرة ميدانية.",
        "These initial weights require field calibration.",
      ],
      NO_CROSS_SCALE_GPA_EQUIVALENCE: [
        "لا يفترض الفحص تكافؤ معدلات من سلالم مختلفة.",
        "The check does not assume equivalence between different GPA scales.",
      ],
      INSUFFICIENT_VERIFIED_COVERAGE: [
        "تغطية الأدلة أقل من الحد المطلوب لعرض درجة ملاءمة.",
        "Evidence coverage is below the threshold required to show a fit score.",
      ],
      SOURCE_STALE: [
        "معلومات المصدر قديمة وتحتاج إعادة تحقق؛ لا تُعد شروطها مستوفاة تلقائيًا.",
        "The source information is stale and needs reverification; its requirements do not count as automatically satisfied.",
      ],
      SOURCE_UNKNOWN: [
        "حداثة معلومات المصدر غير معروفة؛ راجع الجهة الرسمية لإعادة التحقق.",
        "The source information's freshness is unknown; check the official provider for reverification.",
      ],
      VERIFIED_RULES_AND_CONFIRMED_DECLARATIONS: [
        "شروط مراجعة وإفادات أكدها الطالب متاحة لهذا المجال.",
        "Reviewed requirements and student-confirmed declarations are available for this domain.",
      ],
      NO_RULE_EVIDENCE: [
        "لا يوجد شرط مراجع لهذا المجال؛ لا نفترضه مستوفى.",
        "This domain has no reviewed requirement; it is not assumed satisfied.",
      ],
      UNRESOLVED_RULE_EVIDENCE: [
        "بعض أدلة هذا المجال غير محسومة؛ لا تدخل في التغطية.",
        "Some evidence in this domain remains unresolved and does not count toward coverage.",
      ],
    };
    return (
      messages[code]?.[ar ? 0 : 1] ??
      (ar
        ? "راجع الأدلة والمعلومات المطلوبة؛ لا توجد معلومات كافية لتفسير إضافي معتمد."
        : "Review the evidence and required facts; no further verified explanation is available.")
    );
  }

  function clearPrivate() {
    setView(null);
    setDraft(initialDraft);
    setConfirmed([]);
    setEvaluation(null);
    setEtag("");
    setDirty(false);
    setScholarships([]);
    setSelection("");
    setTotal(0);
    setPage(1);
  }

  function errorMessage(code: string) {
    const messages: Record<string, [string, string]> = {
      COUNTRY_CODES: [
        "استخدم رموز بلدان من حرفين، وافصل المتعدد بفاصلة، مثل PS, JO.",
        "Use two-letter country codes, separated by commas for multiple countries, such as PS, JO.",
      ],
      RESIDENCY_COUNTRY: [
        "أدخل رمز بلد إقامة واحدًا فقط من حرفين، أو اتركه غير معروف.",
        "Enter exactly one two-letter residence country code, or leave it unknown.",
      ],
      LANGUAGE_CODES: [
        "أدخل رمز لغة من حرفين، مثل ar أو en، مع منطقة اختيارية مثل en-US.",
        "Enter a two-letter language code, such as ar or en, with an optional region such as en-US.",
      ],
      GPA_VALUE: [
        "أدخل معدلًا رقميًا صالحًا، أو اتركه غير مُدخل. لا نحول السلم تلقائيًا.",
        "Enter a valid numeric GPA, or leave it unknown. Scales are never converted automatically.",
      ],
      PROFILE_CHANGED: [
        "تغير إصدار ملفك. أعد تحميله وراجع بياناتك قبل الحفظ أو الفحص.",
        "Your profile version changed. Reload and review it before saving or checking.",
      ],
      STALE_REVISION: [
        "تغير إصدار الملف. أعد تحميله قبل الحفظ، ثم راجع تأكيداتك.",
        "The profile revision changed. Reload before saving, then review your confirmations.",
      ],
      CATALOG_VERSION_UNAVAILABLE: [
        "نسخة المنحة لم تعد متاحة للفحص. أعد تحميل الصفحة واختر منحة منشورة حاليًا.",
        "The scholarship version is no longer available for checking. Reload and select a currently published scholarship.",
      ],
      EVALUATION_STALE: [
        "تغيرت أدلة الفحص. أعد تحميل الملف والمنحة وأجرِ فحصًا جديدًا.",
        "The evidence changed. Reload the profile and scholarship and run a new check.",
      ],
      RATE_LIMITED: ["طلبات كثيرة. حاول لاحقًا.", "Too many requests. Try later."],
    };
    return (
      messages[code]?.[ar ? 0 : 1] ??
      (ar
        ? "تعذر إتمام الطلب. تحقق من المدخلات وحاول مجددًا. لم تُستنتج بيانات ناقصة."
        : "The request could not be completed. Check your inputs and try again. Missing facts have not been inferred.")
    );
  }

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const session = await client.GET("/api/v1/session", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!session.response.ok || !session.data || validateSession(session.data).roles[0] !== "STUDENT") {
          clearPrivate();
          setAccess("denied");
          return;
        }
        const profile = await client.GET("/api/v1/profile", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if ([401, 403].includes(profile.response.status)) {
          clearPrivate();
          setAccess("denied");
          return;
        }
        if (!profile.response.ok || !profile.data || !profile.response.headers.get("ETag")) throw new Error();
        setView(profile.data);
        setEtag(profile.response.headers.get("ETag")!);
        setDraft(toDraft(profile.data.profile));
        setConfirmed(profile.data.profile.confirmed_fields);
        setDirty(false);
        setAccess("ready");
      } catch {
        if (!controller.signal.aborted) {
          clearPrivate();
          setAccess("unavailable");
        }
      }
    })();
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (access !== "ready") return;
    const controller = new AbortController();
    void client
      .GET("/api/v1/scholarships", {
        signal: controller.signal,
        params: { query: { page, page_size: pageSize, sort: "recent", mode: "TEXT" } },
      })
      .then((response) => {
        if (controller.signal.aborted) return;
        if (!response.response.ok || !response.data) throw new Error();
        setScholarships(response.data.items);
        setTotal(response.data.total);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setScholarships([]);
          setFailed(true);
          setMessage(
            ar
              ? "تعذر تحميل المنح؛ أعد تحميل الصفحة للمحاولة مجددًا."
              : "Scholarships could not be loaded. Reload the page to try again."
          );
        }
      });
    return () => controller.abort();
  }, [access, page, ar]);

  function edit(field: Field, changes: Partial<Draft>) {
    setDraft((current) => ({
      ...current,
      knownEmpty: current.knownEmpty.filter((item) => item !== field),
      ...changes,
    }));
    setConfirmed((current) => current.filter((item) => item !== field));
    setDirty(true);
    setEvaluation(null);
    setMessage("");
  }

  function hasValue(field: Field) {
    if (draft.knownEmpty.includes(field)) return true;
    if (field === "gpa") return Boolean(draft.gpa_value.trim());
    if (field === "languages") return draft.languages.some((item) => item.language.trim());
    return Boolean(draft[field].trim());
  }

  function fieldset(field: Field, children: ReactNode) {
    const list = ["nationalities", "languages", "preferred_countries"].includes(field);
    return (
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--color-border-decorative)]/40 pb-2">
          <span className="font-bold text-sm text-[var(--color-text)]">{labels[field]}</span>
          {confirmed.includes(field) && (
            <Badge variant="success" className="gap-1">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              <span>{ar ? "مؤكد ذاتيًا" : "Self-confirmed"}</span>
            </Badge>
          )}
        </div>

        {list && (
          <label className="flex items-start gap-2 text-xs text-[var(--color-text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={draft.knownEmpty.includes(field)}
              disabled={busy}
              onChange={(event) => {
                const blanks: Partial<Draft> =
                  field === "languages"
                    ? { languages: [{ language: "", level: "" }] }
                    : { [field]: "" };
                edit(field, {
                  ...blanks,
                  knownEmpty: event.target.checked
                    ? [...draft.knownEmpty.filter((item) => item !== field), field]
                    : draft.knownEmpty.filter((item) => item !== field),
                });
              }}
              className="mt-0.5"
            />
            <span>{ar ? "أصرّح صراحة بأن هذه القائمة فارغة" : "I declare this list is empty"}</span>
          </label>
        )}

        {draft.knownEmpty.includes(field) ? (
          <p className="text-xs text-[var(--color-text-secondary)] italic m-0">
            {ar
              ? "قائمة فارغة مُصرّح بها؛ تختلف عن معلومة غير معروفة."
              : "Declared empty list; distinct from unknown."}
          </p>
        ) : (
          children
        )}

        <label className="flex items-start gap-2 text-xs font-medium text-[var(--color-text)] cursor-pointer pt-2 border-t border-[var(--color-border-decorative)]/40">
          <input
            type="checkbox"
            checked={confirmed.includes(field)}
            disabled={busy || !hasValue(field)}
            onChange={(event) => {
              setConfirmed((current) =>
                event.target.checked
                  ? [...current.filter((item) => item !== field), field]
                  : current.filter((item) => item !== field)
              );
              setDirty(true);
              setEvaluation(null);
            }}
            className="mt-0.5"
          />
          <span>
            {list
              ? ar
                ? "راجعت وأؤكد أن هذه القائمة كاملة حسب إفادتي"
                : "I confirm this is my complete self-reported list"
              : ar
              ? "راجعت هذا الحقل وأؤكد أنه إفادتي"
              : "I confirm this field is my self-report"}
          </span>
        </label>

        {!hasValue(field) && (
          <span className="text-xs text-[var(--color-warning-text)] italic">{unknown}</span>
        )}
      </Card>
    );
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailed(false);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setFailed(true);
      setMessage(errorMessage(error instanceof Error ? error.message : ""));
    } finally {
      setBusy(false);
    }
  }

  function checkAccess(response: Response) {
    if ([401, 403].includes(response.status)) {
      clearPrivate();
      setAccess("denied");
      throw new Error("ACCESS_DENIED");
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const body = profileInput(draft, confirmed);
      const response = await client.PUT("/api/v1/profile", {
        body,
        params: {
          header: {
            "X-CSRFToken": await getCsrf(client),
            "Idempotency-Key": crypto.randomUUID(),
            "If-Match": etag,
          },
        },
      });
      checkAccess(response.response);
      if (!response.response.ok || !response.data) throw new Error(response.error?.code);
      const nextEtag = response.response.headers.get("ETag");
      if (!nextEtag) throw new Error();
      setView(response.data);
      setEtag(nextEtag);
      setDraft(toDraft(response.data.profile));
      setConfirmed(response.data.profile.confirmed_fields);
      setDirty(false);
      setEvaluation(null);
      setMessage(
        ar
          ? "حُفظ إصدار جديد بنجاح. التأكيد إفادتك، وليس تحققًا مستقلًا من المؤهلات."
          : "New version saved. Confirmation is your self-report, not independent verification."
      );
    });
  }

  async function evaluate(event: FormEvent) {
    event.preventDefault();
    setEvaluation(null);
    await run(async () => {
      const scholarship = scholarships.find((item) => item.id === selection);
      if (!view?.version_id || !scholarship || dirty) throw new Error();
      const response = await client.POST("/api/v1/eligibility/evaluations", {
        body: {
          profile_version_id: view.version_id,
          scholarship_id: scholarship.id,
          scholarship_version_id: scholarship.version_id,
        },
        params: {
          header: {
            "X-CSRFToken": await getCsrf(client),
            "Idempotency-Key": crypto.randomUUID(),
          },
        },
      });
      checkAccess(response.response);
      if (!response.response.ok || !response.data) throw new Error(response.error?.code);
      setEvaluation(response.data);
      setMessage(ar ? "اكتمل فحص الشروط. راجع الأدلة والقيود أدناه." : "Rule check completed. Review the evidence and limitations below.");
    });
  }

  function reload() {
    clearPrivate();
    setAccess("loading");
    setMessage("");
    setAttempt((value) => value + 1);
  }

  return (
    <section className="space-y-8" aria-busy={access === "loading" || busy}>
      <Alert variant="info">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        <AlertDescription>
          {ar
            ? "احفظ الحقائق التي تعرفها فقط. الحقول الفارغة تبقى غير معروفة؛ ولا يعني نقص المعلومات رفضك أو استيفاءك للشروط."
            : "Save only facts you know. Blank fields stay unknown; missing information means neither failure nor satisfaction of a condition."}
        </AlertDescription>
      </Alert>

      {access === "loading" && (
        <p role="status" className="text-sm text-[var(--color-text-secondary)] m-0">
          {ar ? "جارٍ التحقق من الوصول…" : "Checking access…"}
        </p>
      )}

      {access === "denied" && (
        <Alert variant="warning">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar
              ? "هذه الميزة لحساب طالب مؤكد البريد وبالغ. سجّل الدخول أو أكمل التحقق أولًا."
              : "This feature requires a verified adult student account. Sign in or complete verification first."}{" "}
            <Link
              href={`/${locale}/account`}
              className="font-bold underline text-[var(--color-action)]"
            >
              {ar ? "الحساب والتحقق" : "Account and verification"}
            </Link>
          </AlertDescription>
        </Alert>
      )}

      {access === "unavailable" && (
        <Alert variant="danger">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertDescription>
            {ar ? "تعذر تحميل ملفك. حاول مجددًا." : "Your profile could not be loaded. Try again."}
          </AlertDescription>
        </Alert>
      )}

      {access !== "loading" && (
        <Button type="button" variant="outline" disabled={busy} onClick={reload} className="gap-2">
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          <span>{ar ? "إعادة تحميل الملف والمنح" : "Reload profile & scholarships"}</span>
        </Button>
      )}

      {access === "ready" && view && (
        <>
          <form onSubmit={save} className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
                  {ar ? "ملفك الأكاديمي" : "Your Academic Profile"}
                </h2>
                <p className="text-xs font-mono text-[var(--color-text-secondary)] mt-1 m-0">
                  {ar ? "الإصدار الحالي: " : "Current revision: "}
                  <bdi>{view.revision}</bdi>
                </p>
              </div>

              <Button disabled={busy} type="submit" className="gap-2">
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>
                  {busy
                    ? ar
                      ? "جارٍ الحفظ…"
                      : "Saving…"
                    : ar
                    ? "حفظ إصدار الملف"
                    : "Save profile version"}
                </span>
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {fieldset(
                "nationalities",
                <Input
                  value={draft.nationalities}
                  placeholder="PS, JO"
                  maxLength={100}
                  disabled={busy}
                  onChange={(event) => edit("nationalities", { nationalities: event.target.value })}
                />
              )}

              {fieldset(
                "residency_country",
                <Input
                  value={draft.residency_country}
                  placeholder="PS"
                  maxLength={2}
                  disabled={busy}
                  onChange={(event) => edit("residency_country", { residency_country: event.target.value })}
                />
              )}

              {fieldset(
                "degree_level",
                <Select
                  value={draft.degree_level}
                  disabled={busy}
                  onChange={(event) =>
                    edit("degree_level", {
                      degree_level: event.target.value as Draft["degree_level"],
                    })
                  }
                >
                  <option value="">{unknown}</option>
                  {(["BACHELOR", "MASTER", "PHD"] as Degree[]).map((value) => (
                    <option key={value} value={value}>
                      {choiceLabels[value]}
                    </option>
                  ))}
                </Select>
              )}

              {fieldset(
                "major",
                <Input
                  value={draft.major}
                  maxLength={120}
                  placeholder={ar ? "مثال: هندسة حاسوب…" : "e.g., Computer Engineering…"}
                  disabled={busy}
                  onChange={(event) => edit("major", { major: event.target.value })}
                />
              )}

              {fieldset(
                "qualification",
                <Select
                  value={draft.qualification}
                  disabled={busy}
                  onChange={(event) =>
                    edit("qualification", {
                      qualification: event.target.value as Draft["qualification"],
                    })
                  }
                >
                  <option value="">{unknown}</option>
                  {(["SECONDARY", "DIPLOMA", "BACHELOR", "MASTER", "PHD", "OTHER"] as Qualification[]).map(
                    (value) => (
                      <option key={value} value={value}>
                        {choiceLabels[value]}
                      </option>
                    )
                  )}
                </Select>
              )}

              {fieldset(
                "gpa",
                <div className="space-y-3">
                  <Input
                    inputMode="decimal"
                    value={draft.gpa_value}
                    placeholder="3.8 / 90"
                    maxLength={12}
                    disabled={busy}
                    onChange={(event) => edit("gpa", { gpa_value: event.target.value })}
                  />
                  <Select
                    value={draft.gpa_scale}
                    disabled={busy}
                    onChange={(event) => edit("gpa", { gpa_scale: event.target.value as Scale })}
                  >
                    {(["UNKNOWN", "PERCENT_100", "GPA_4_0", "GPA_5_0"] as Scale[]).map((value) => (
                      <option key={value} value={value}>
                        {choiceLabels[value]}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              {fieldset(
                "preferred_countries",
                <Input
                  value={draft.preferred_countries}
                  placeholder="DE, FR, UK"
                  maxLength={150}
                  disabled={busy}
                  onChange={(event) =>
                    edit("preferred_countries", { preferred_countries: event.target.value })
                  }
                />
              )}

              {fieldset(
                "languages",
                <div className="space-y-3">
                  {draft.languages.map((item, index) => (
                    <div
                      key={index}
                      className="p-3 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)]/40 bg-[var(--color-canvas)]/50 space-y-2"
                    >
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          value={item.language}
                          placeholder="en / ar / fr"
                          maxLength={5}
                          disabled={busy}
                          onChange={(event) =>
                            edit("languages", {
                              languages: draft.languages.map((lang, pos) =>
                                pos === index ? { ...lang, language: event.target.value } : lang
                              ),
                            })
                          }
                        />
                        <Select
                          value={item.level}
                          disabled={busy}
                          onChange={(event) =>
                            edit("languages", {
                              languages: draft.languages.map((lang, pos) =>
                                pos === index
                                  ? { ...lang, level: event.target.value as LanguageLevel | "" }
                                  : lang
                              ),
                            })
                          }
                        >
                          <option value="">{unknown}</option>
                          {["A1", "A2", "B1", "B2", "C1", "C2"].map((val) => (
                            <option key={val}>{val}</option>
                          ))}
                        </Select>
                      </div>
                      {draft.languages.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() =>
                            edit("languages", {
                              languages: draft.languages.filter((_, pos) => pos !== index),
                            })
                          }
                          className="gap-1 text-xs text-[var(--color-danger-text)] hover:bg-[var(--color-danger-surface)]"
                        >
                          <Trash2 className="h-3 w-3" />
                          <span>{ar ? "إزالة هذه اللغة" : "Remove"}</span>
                        </Button>
                      )}
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy || draft.languages.length >= 10}
                    onClick={() =>
                      edit("languages", {
                        languages: [...draft.languages, { language: "", level: "" }],
                      })
                    }
                    className="gap-1 w-full text-xs"
                  >
                    <Plus className="h-3 w-3" />
                    <span>{ar ? "إضافة لغة أخرى" : "Add another language"}</span>
                  </Button>
                </div>
              )}
            </div>
          </form>

          <form onSubmit={evaluate} className="space-y-4 pt-6 border-t border-[var(--color-border-decorative)]">
            <h2 className="text-xl font-bold text-[var(--color-text)] m-0">
              {ar ? "فحص شروط منحة بالقواعد الحتمية" : "Deterministic Rule Check"}
            </h2>
            <p className="text-sm text-[var(--color-text-secondary)] m-0">
              {ar
                ? "الفحص حتمي ومستقل عن أي درجة ملاءمة. فشل شرط ملزم يبقي النتيجة غير مستوفاة، مهما ارتفعت الدرجة."
                : "The rule check is deterministic and separate from fit. A mandatory failure keeps the result ineligible regardless of the score."}
            </p>

            <div className="space-y-2 max-w-xl">
              <Label htmlFor="scholarship-select">{ar ? "اختر منحة منشورة" : "Choose a published scholarship"}</Label>
              <Select
                id="scholarship-select"
                value={selection}
                disabled={busy || scholarships.length === 0}
                required
                onChange={(event) => {
                  setSelection(event.target.value);
                  setEvaluation(null);
                }}
              >
                <option value="">{ar ? "اختر منحة للفحص…" : "Choose a scholarship to evaluate…"}</option>
                {scholarships.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} · {ar ? "إصدار" : "v"} {item.version}
                  </option>
                ))}
              </Select>
            </div>

            {dirty && (
              <Alert variant="warning">
                <AlertCircle className="h-4 w-4" aria-hidden="true" />
                <AlertDescription>
                  {ar
                    ? "لديك تغييرات غير محفوظة. احفظ ملفك أولًا لتقييم الإصدار الصحيح."
                    : "You have unsaved changes. Save your profile first to evaluate the correct version."}
                </AlertDescription>
              </Alert>
            )}

            <Button
              type="submit"
              disabled={busy || dirty || !view.version_id || !selection}
              className="gap-2"
            >
              <FileCheck className="h-4 w-4" aria-hidden="true" />
              <span>{ar ? "فحص الشروط دون ذكاء اصطناعي" : "Check rules without AI"}</span>
            </Button>
          </form>

          {evaluation && (
            <section
              className="eligibility-result space-y-6 pt-6 border-t border-[var(--color-border-decorative)]"
              aria-labelledby="eligibility-result-title"
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h2 id="eligibility-result-title" className="text-2xl font-bold text-[var(--color-text)] m-0">
                  {choiceLabels[evaluation.result.status]}
                </h2>
                <Badge
                  variant={
                    evaluation.result.status === "ELIGIBLE"
                      ? "success"
                      : evaluation.result.status === "INELIGIBLE"
                      ? "danger"
                      : "warning"
                  }
                  className="text-sm px-3 py-1"
                >
                  {choiceLabels[evaluation.result.status]}
                </Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Card className="p-4 space-y-1">
                  <span className="text-xs text-[var(--color-text-secondary)]">
                    {ar ? "تغطية الأدلة المؤكدة" : "Confirmed evidence coverage"}
                  </span>
                  <div className="text-2xl font-bold text-[var(--color-text)]">
                    {percent(evaluation.result.coverage_bps)}
                  </div>
                </Card>

                <Card className="p-4 space-y-1">
                  <span className="text-xs text-[var(--color-text-secondary)]">
                    {ar ? "درجة الملاءمة الاسترشادية" : "Indicative fit score"}
                  </span>
                  <div className="text-2xl font-bold text-[var(--color-action)]">
                    {evaluation.result.fit_status === "AVAILABLE" &&
                    evaluation.result.fit_score_bps !== null &&
                    evaluation.result.coverage_bps >= 7000 ? (
                      `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
                        evaluation.result.fit_score_bps / 100
                      )} / 100`
                    ) : (
                      <span className="text-sm font-normal text-[var(--color-text-secondary)]">
                        {ar ? "غير متاحة (تغطية أقل من 70%)" : "Unavailable (coverage < 70%)"}
                      </span>
                    )}
                  </div>
                </Card>
              </div>

              <div className="space-y-3">
                <h3 className="text-base font-bold text-[var(--color-text)] m-0">
                  {ar ? "شروط المنحة والأدلة" : "Requirements & Evidence"}
                </h3>
                {evaluation.result.rules.map((rule) => (
                  <Card key={rule.key} className="p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-sm text-[var(--color-text)]">
                        {labels[rule.field as Field] ?? rule.field}
                      </span>
                      <Badge
                        variant={
                          rule.result === "PASS"
                            ? "success"
                            : rule.result === "FAIL"
                            ? "danger"
                            : "secondary"
                        }
                      >
                        {rule.result === "UNKNOWN"
                          ? ar
                            ? "غير محسوم"
                            : "Undetermined"
                          : choiceLabels[rule.result]}
                      </Badge>
                    </div>

                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      <div>
                        <dt className="text-[var(--color-text-secondary)]">{ar ? "المطلوب" : "Requirement"}:</dt>
                        <dd className="font-semibold text-[var(--color-text)] m-0">{rule.expected_display}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--color-text-secondary)]">{ar ? "بيانات ملفك" : "Your fact"}:</dt>
                        <dd className="font-semibold text-[var(--color-text)] m-0">{rule.actual_display ?? unknown}</dd>
                      </div>
                    </dl>

                    <p className="text-xs text-[var(--color-text-secondary)] m-0 pt-1 border-t border-[var(--color-border-decorative)]/40">
                      {explanation(rule.reason_code)}
                    </p>
                  </Card>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {message && (
        <Alert variant={failed ? "danger" : "success"}>
          {failed ? <AlertCircle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
