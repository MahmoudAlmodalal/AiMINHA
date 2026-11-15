import * as React from "react";
import { cn } from "@/lib/utils";

export interface LabelProps
  extends React.LabelHTMLAttributes<HTMLLabelElement> {
  required?: boolean;
}

const Label = React.forwardRef<HTMLLabelElement, LabelProps>(
  ({ className, children, required, ...props }, ref) => (
    <label
      ref={ref}
      className={cn(
        "text-sm font-semibold leading-none text-[var(--color-text)] peer-disabled:cursor-not-allowed peer-disabled:opacity-70 flex items-center gap-1",
        className
      )}
      {...props}
    >
      {children}
      {required && (
        <span className="text-[var(--color-danger-text)] font-bold" aria-hidden="true">
          *
        </span>
      )}
    </label>
  )
);
Label.displayName = "Label";

export { Label };
