import { Select as Primitive } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "../../lib";
import { Icon } from "../icons";

export interface Option { value: string; label: string; icon?: ReactNode }

export function Select({ value, onChange, options, label, className, placeholder }: {
  value: string; onChange: (value: string) => void; options: Option[]; label: string; className?: string; placeholder?: string;
}) {
  return <Primitive.Root value={value} onValueChange={onChange}>
    <Primitive.Trigger aria-label={label} className={cn("flex h-8 min-w-0 items-center justify-between gap-1.5 rounded-md border border-input bg-background pl-2.5 pr-1.5 text-sm hover:bg-accent", className)}>
      <span className="truncate"><Primitive.Value placeholder={placeholder} /></span><Icon name="expand_more" className="text-muted-foreground" />
    </Primitive.Trigger>
    <Primitive.Portal>
      <Primitive.Content position="popper" sideOffset={4} className="z-50 max-h-80 min-w-[var(--radix-select-trigger-width)] max-w-sm overflow-hidden rounded-md border bg-popover p-1 shadow-md">
        <Primitive.Viewport>
          {options.map(option => <Primitive.Item key={option.value} value={option.value}
            className="flex h-7 cursor-default items-center gap-2 rounded pl-2 pr-7 text-sm outline-none data-[highlighted]:bg-accent">
            {option.icon}<span className="truncate"><Primitive.ItemText>{option.label}</Primitive.ItemText></span>
            <Primitive.ItemIndicator className="absolute right-2.5"><Icon name="check" className="text-[15px]" /></Primitive.ItemIndicator>
          </Primitive.Item>)}
        </Primitive.Viewport>
      </Primitive.Content>
    </Primitive.Portal>
  </Primitive.Root>;
}
