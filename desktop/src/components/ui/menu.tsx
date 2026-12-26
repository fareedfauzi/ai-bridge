import { ContextMenu, DropdownMenu } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "../../lib";
import { Icon } from "../icons";
import { Button } from "./button";

export type MenuItem = { label: string; icon: string; hint?: string; danger?: boolean; onSelect: () => void } | "separator";

const CONTENT = "z-50 min-w-48 rounded-md border bg-popover p-1 shadow-md";
const ITEM = "flex h-7 cursor-default items-center gap-2 rounded px-2 text-sm outline-none data-[highlighted]:bg-accent";
const LINE = "my-1 h-px bg-border";

/** The three-dot button of a row. */
export function MenuButton({ label, items }: { label: string; items: MenuItem[] }) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon" aria-label={label}><Icon name="more_vert" /></Button></DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={2} className={CONTENT}>
      {items.map((item, i) => item === "separator" ? <DropdownMenu.Separator key={i} className={LINE} />
        : <DropdownMenu.Item key={i} className={cn(ITEM, item.danger && "text-destructive")} title={item.hint} onSelect={item.onSelect}><Icon name={item.icon} className={cn("text-[16px]", !item.danger && "text-muted-foreground")} />{item.label}</DropdownMenu.Item>)}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

/** The same menu on right-click. */
export function MenuArea({ items, children }: { items: MenuItem[]; children: ReactNode }) {
  return <ContextMenu.Root>
    <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Content className={CONTENT}>
      {items.map((item, i) => item === "separator" ? <ContextMenu.Separator key={i} className={LINE} />
        : <ContextMenu.Item key={i} className={cn(ITEM, item.danger && "text-destructive")} title={item.hint} onSelect={item.onSelect}><Icon name={item.icon} className={cn("text-[16px]", !item.danger && "text-muted-foreground")} />{item.label}</ContextMenu.Item>)}
    </ContextMenu.Content></ContextMenu.Portal>
  </ContextMenu.Root>;
}
