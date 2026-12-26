import { Tooltip as Primitive } from "radix-ui";
import type { ReactNode } from "react";

export const TooltipProvider = Primitive.Provider;

export function Tooltip({ text, side = "bottom", children }: { text: string; side?: "right" | "bottom" | "left"; children: ReactNode }) {
  return <Primitive.Root>
    <Primitive.Trigger asChild>{children}</Primitive.Trigger>
    <Primitive.Portal>
      <Primitive.Content side={side} sideOffset={6} className="z-50 max-w-xs rounded-md border bg-popover px-2 py-1 text-xs shadow-md">{text}</Primitive.Content>
    </Primitive.Portal>
  </Primitive.Root>;
}
