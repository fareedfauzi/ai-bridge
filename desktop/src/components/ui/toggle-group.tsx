import { ToggleGroup as Primitive } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "../../lib";

/** One choice out of a few, shown side by side. */
export function ToggleGroup({ value, onChange, options, label, className, disabled }: {
  value: string; onChange: (value: string) => void; label: string; className?: string; disabled?: boolean;
  options: { value: string; label: ReactNode; disabled?: boolean; title?: string }[];
}) {
  return <Primitive.Root type="single" value={value} onValueChange={next => next && onChange(next)} aria-label={label} disabled={disabled}
    className={cn("grid auto-cols-fr grid-flow-col rounded-md border border-input p-0.5", className)}>
    {options.map(option => <Primitive.Item key={option.value} value={option.value} disabled={option.disabled} title={option.title}
      className="flex h-7 min-w-0 items-center justify-center gap-1.5 rounded px-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40 data-[state=on]:bg-accent data-[state=on]:font-medium data-[state=on]:text-foreground">
      {option.label}
    </Primitive.Item>)}
  </Primitive.Root>;
}
