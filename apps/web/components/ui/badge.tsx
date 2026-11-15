import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-[var(--color-action)] text-white shadow-xs",
        secondary:
          "border-[var(--color-border-decorative)] bg-[var(--color-disabled-surface)] text-[var(--color-text)]",
        success:
          "border-[var(--color-success-text)]/20 bg-[var(--color-success-surface)] text-[var(--color-success-text)]",
        warning:
          "border-[var(--color-warning-text)]/20 bg-[var(--color-warning-surface)] text-[var(--color-warning-text)]",
        danger:
          "border-[var(--color-danger-text)]/20 bg-[var(--color-danger-surface)] text-[var(--color-danger-text)]",
        info:
          "border-[var(--color-info-text)]/20 bg-[var(--color-info-surface)] text-[var(--color-info-text)]",
        outline:
          "border-[var(--color-border-control)] text-[var(--color-text)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
