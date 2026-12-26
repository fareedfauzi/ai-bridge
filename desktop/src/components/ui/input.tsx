import type { ComponentProps } from "react";
import { cn } from "../../lib";

const field = "w-full rounded-md border border-input bg-background text-sm placeholder:text-muted-foreground disabled:opacity-50";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(field, "h-8 px-2.5", className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(field, "resize-none px-2.5 py-2", className)} {...props} />;
}
