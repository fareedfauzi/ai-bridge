import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib";

const styles = cva("inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 text-xs font-medium", {
  variants: {
    variant: {
      default: "border-border text-muted-foreground",
      success: "border-success/35 text-success",
      warning: "border-warning/40 text-warning",
    },
  },
  defaultVariants: { variant: "default" },
});

export function Badge({ className, variant, ...props }: ComponentProps<"span"> & VariantProps<typeof styles>) {
  return <span className={cn(styles({ variant }), className)} {...props} />;
}
