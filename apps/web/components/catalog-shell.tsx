import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";

export function CatalogShell({
  locale,
  title,
  path,
  children,
}: {
  locale: "ar" | "en";
  title: string;
  path: string;
  children: ReactNode;
}) {
  return (
    <AppShell locale={locale} title={title} path={path} maxWidth="wide">
      {children}
    </AppShell>
  );
}
