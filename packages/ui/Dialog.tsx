import * as D from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

export function Dialog({
  title,
  close,
  children,
  className = "",
  dismissible = true,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  className?: string;
  dismissible?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const origin = useRef<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  function dismiss() {
    if (!dismissible || timer.current) return;
    setOpen(false);
    timer.current = setTimeout(close, 160);
  }
  return (
    <D.Root
      open={open}
      onOpenChange={(value) => {
        if (!value) dismiss();
      }}
    >
      <D.Portal>
        <D.Overlay className="overlay" />
        <D.Content
          aria-describedby={undefined}
          className={"modal " + className}
          onOpenAutoFocus={() => {
            origin.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
          }}
          onCloseAutoFocus={(event) => {
            if (origin.current?.isConnected) {
              event.preventDefault();
              origin.current.focus({ preventScroll: true });
            }
          }}
        >
          <header>
            <D.Title>{title}</D.Title>
            <D.Close aria-label="Tutup" disabled={!dismissible}>
              <X size={18} />
            </D.Close>
          </header>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
