import type { ReactNode } from "react";
import Link from "next/link";
import {
  GraduationCap,
  FileText,
  Send,
  HelpCircle,
  Bell,
  User,
  Languages,
} from "lucide-react";
import { SkipLink } from "@/components/ui/skip-link";
import { cn } from "@/lib/utils";

export interface AppShellProps {
  locale: "ar" | "en";
  title: string;
  path: string;
  children: ReactNode;
  maxWidth?: "default" | "form" | "wide";
  headerActions?: ReactNode;
}

export function AppShell({
  locale,
  title,
  path,
  children,
  maxWidth = "default",
  headerActions,
}: AppShellProps) {
  const ar = locale === "ar";

  const navLinks = [
    {
      href: `/${locale}/scholarships`,
      label: ar ? "المنح الدراسية" : "Scholarships",
      icon: GraduationCap,
    },
    {
      href: `/${locale}/documents`,
      label: ar ? "ملفاتي ومستنداتي" : "Documents",
      icon: FileText,
    },
    {
      href: `/${locale}/applications`,
      label: ar ? "طلباتي" : "Applications",
      icon: Send,
    },
    {
      href: `/${locale}/support`,
      label: ar ? "الدعم" : "Support",
      icon: HelpCircle,
    },
    {
      href: `/${locale}/notifications`,
      label: ar ? "الإشعارات" : "Notifications",
      icon: Bell,
    },
    {
      href: `/${locale}/account`,
      label: ar ? "الحساب" : "Account",
      icon: User,
    },
  ];

  const maxWClass =
    maxWidth === "form"
      ? "max-w-2xl"
      : maxWidth === "wide"
      ? "max-w-6xl"
      : "max-w-4xl";

  return (
    <div className="min-h-screen bg-[var(--color-canvas)] text-[var(--color-text)] flex flex-col">
      <SkipLink>{ar ? "انتقل إلى المحتوى الرئيسي" : "Skip to content"}</SkipLink>

      <header className="sticky top-0 z-40 w-full border-b border-[var(--color-border-decorative)] bg-[var(--color-surface)]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link
            href={`/${locale}`}
            className="flex items-center gap-2 text-xl font-bold tracking-tight text-[var(--color-text)] no-underline hover:text-[var(--color-action)] transition-colors"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] bg-[var(--color-action)] text-white font-black text-lg">
              M
            </span>
            <bdi>MinhaAI</bdi>
          </Link>

          <nav
            aria-label={ar ? "التنقل الأساسي" : "Main Navigation"}
            className="flex flex-wrap items-center gap-1 sm:gap-2"
          >
            {navLinks.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-control)] px-3 py-2 text-sm font-semibold text-[var(--color-text)] no-underline transition-colors duration-[var(--duration-feedback)] hover:bg-[var(--color-canvas)] hover:text-[var(--color-action)]"
              >
                <Icon className="h-4 w-4 shrink-0 text-[var(--color-action)]" aria-hidden="true" />
                <span>{label}</span>
              </Link>
            ))}

            <Link
              href={`/${ar ? "en" : "ar"}${path}`}
              lang={ar ? "en" : "ar"}
              hrefLang={ar ? "en" : "ar"}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-control)] border border-[var(--color-border-control)]/40 px-3 py-2 text-sm font-semibold text-[var(--color-action)] no-underline transition-colors hover:bg-[var(--color-canvas)]"
            >
              <Languages className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{ar ? "English" : "العربية"}</span>
            </Link>
          </nav>
        </div>
      </header>

      <main
        id="main"
        tabIndex={-1}
        className={cn(
          "mx-auto my-6 w-full flex-1 px-4 sm:px-6 outline-none",
          maxWClass
        )}
      >
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl text-[var(--color-text)] m-0">
            {title}
          </h1>
          {headerActions && <div>{headerActions}</div>}
        </div>

        <div className="rounded-[var(--radius-card)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)] p-6 sm:p-8 shadow-xs">
          {children}
        </div>
      </main>

      <footer className="border-t border-[var(--color-border-decorative)] bg-[var(--color-surface)] py-6 text-center text-sm text-[var(--color-text-secondary)]">
        <div className="mx-auto max-w-6xl px-4">
          <p className="m-0">
            {ar
              ? "MinhaAI · منصة المنح الدراسية الشاملة · متوافقة مع معايير الوصول الرقمي WCAG 2.2 AA"
              : "MinhaAI · Comprehensive Scholarship Platform · WCAG 2.2 AA Accessible"}
          </p>
        </div>
      </footer>
    </div>
  );
}
