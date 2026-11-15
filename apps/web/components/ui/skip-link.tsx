import * as React from "react";
import { cn } from "@/lib/utils";

export interface SkipLinkProps
  extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  targetId?: string;
}

function SkipLink({
  className,
  targetId = "main",
  children,
  ...props
}: SkipLinkProps) {
  return (
    <a
      href={`#${targetId}`}
      className={cn(
        "absolute start-4 -top-20 z-50 rounded-[var(--radius-control)] bg-[var(--color-surface)] px-4 py-3 font-semibold text-[var(--color-action)] shadow-md transition-[top] duration-[var(--duration-feedback)] focus:top-4 focus-visible:outline-2 focus-visible:outline-[var(--color-focus)]",
        className
      )}
      {...props}
    >
      {children}
    </a>
  );
}

export { SkipLink };
