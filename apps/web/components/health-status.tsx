"use client";

import { useState } from "react";
import { getHealth } from "@minhaai/contracts";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Activity, CheckCircle2, AlertCircle, RefreshCw } from "lucide-react";

export function HealthStatus({ locale }: { locale: "ar" | "en" }) {
  const [state, setState] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const ar = locale === "ar";
  const messages = ar
    ? {
        idle: "يمكنك التحقق من الاتصال بالخادم.",
        loading: "جارٍ التحقق من الاتصال…",
        ok: "الاتصال متاح والخدمة جاهزة.",
        error: "تعذّر الاتصال بالخادم. يرجى المحاولة مجددًا.",
      }
    : {
        idle: "You can check server connection.",
        loading: "Checking connection…",
        ok: "Connection is healthy and ready.",
        error: "Could not connect to server. Please try again.",
      };

  async function check() {
    setState("loading");
    try {
      await getHealth();
      setState("ok");
    } catch {
      setState("error");
    }
  }

  return (
    <section
      aria-label={ar ? "حالة الاتصال" : "Connection status"}
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-[var(--radius-control)] border border-[var(--color-border-decorative)] bg-[var(--color-surface)]"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--color-canvas)] text-[var(--color-action)]">
          <Activity className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[var(--color-text)]">
              {ar ? "حالة النظام" : "System Status"}
            </span>
            {state === "ok" && (
              <Badge variant="success" className="gap-1">
                <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                {ar ? "نشط" : "Online"}
              </Badge>
            )}
            {state === "error" && (
              <Badge variant="danger" className="gap-1">
                <AlertCircle className="h-3 w-3" aria-hidden="true" />
                {ar ? "غير متصل" : "Offline"}
              </Badge>
            )}
            {state === "loading" && (
              <Badge variant="info" className="gap-1">
                <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                {ar ? "جارٍ الفحص" : "Checking"}
              </Badge>
            )}
          </div>
          <p
            role="status"
            aria-live="polite"
            className="text-sm text-[var(--color-text-secondary)] mt-0.5 m-0"
          >
            {messages[state]}
          </p>
        </div>
      </div>

      <Button
        onClick={check}
        disabled={state === "loading"}
        variant="outline"
        className="gap-2 shrink-0 self-start sm:self-auto"
      >
        <RefreshCw
          className={`h-4 w-4 ${state === "loading" ? "animate-spin" : ""}`}
          aria-hidden="true"
        />
        {ar ? "تحقّق من الاتصال" : "Check connection"}
      </Button>
    </section>
  );
}
