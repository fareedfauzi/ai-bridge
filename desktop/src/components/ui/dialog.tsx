import { Dialog as Primitive } from "radix-ui";
import type { ReactNode } from "react";

export function Dialog({ open, onClose, title, description, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; description: string; children?: ReactNode; footer: ReactNode; wide?: boolean;
}) {
  return <Primitive.Root open={open} onOpenChange={next => !next && onClose()}>
    <Primitive.Portal>
      <Primitive.Overlay className="fixed inset-0 z-40 bg-black/50" />
      <Primitive.Content className={`${wide ? "w-[min(760px,94vw)]" : "w-[min(540px,92vw)]"} fixed left-1/2 top-1/2 z-50 flex max-h-[85vh] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-lg border bg-popover p-5 shadow-xl`}>
        <Primitive.Title className="text-lg font-semibold">{title}</Primitive.Title>
        <Primitive.Description className="text-sm text-muted-foreground">{description}</Primitive.Description>
        {children}
        <div className="mt-1 flex justify-end gap-2">{footer}</div>
      </Primitive.Content>
    </Primitive.Portal>
  </Primitive.Root>;
}
