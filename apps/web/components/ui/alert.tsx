import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva(
  "relative w-full rounded-[var(--radius-control)] border p-4 text-sm [&>svg+div]:translate-y-[-3px] [&>svg]:absolute [&>svg]:start-4 [&>svg]:top-4 [&>svg]:text-[var(--color-text)] [&>div]:ps-7 rtl:[&>div]:pe-7 rtl:[&>div]:ps-0",
  {
    variants: {
      variant: {
        default:
          "border-[var(--color-border-decorative)] bg-[var(--color-surface)] text-[var(--color-text)]",
        destructive:
          "border-[var(--color-danger-text)]/30 bg-[var(--color-danger-surface)] text-[var(--color-danger-text)]",
        danger:
          "border-[var(--color-danger-text)]/30 bg-[var(--color-danger-surface)] text-[var(--color-danger-text)]",
        warning:
          "border-[var(--color-warning-text)]/30 bg-[var(--color-warning-surface)] text-[var(--color-warning-text)]",
        success:
          "border-[var(--color-success-text)]/30 bg-[var(--color-success-surface)] text-[var(--color-success-text)]",
        info:
          "border-[var(--color-info-text)]/30 bg-[var(--color-info-surface)] text-[var(--color-info-text)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

const Alert = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>
>(({ className, variant, ...props }, ref) => {
  const role = variant === "destructive" || variant === "danger" ? "alert" : "status";
  return (
    <div
      ref={ref}
      role={role}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
});
Alert.displayName = "Alert";

const AlertTitle = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h5
    ref={ref}
    className={cn("mb-1 font-semibold leading-none tracking-tight", className)}
    {...props}
  />
));
AlertTitle.displayName = "AlertTitle";

const AlertDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("text-sm leading-relaxed", className)}
    {...props}
  />
));
AlertDescription.displayName = "AlertDescription";

export { Alert, AlertTitle, AlertDescription };
