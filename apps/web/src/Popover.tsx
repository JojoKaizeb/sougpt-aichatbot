import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function Popover({
  label,
  trigger,
  children,
  placement = "below",
}: {
  label: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  placement?: "below" | "above";
}) {
  const [anchor, setAnchor] = useState<DOMRect>();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  function close() {
    setAnchor(undefined);
  }
  useEffect(() => {
    if (!anchor) return;
    menu.current
      ?.querySelector<HTMLElement>("button:not([disabled])")
      ?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      if (
        e.target instanceof Node &&
        !button.current?.contains(e.target) &&
        !menu.current?.contains(e.target)
      )
        close();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", close);
    };
  }, [anchor]);
  const maxWidth = placement === "above" ? 280 : 220;
  return (
    <>
      <button
        type="button"
        ref={button}
        className="popover-trigger"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        aria-controls={anchor ? id : undefined}
        onClick={() =>
          anchor ? close() : setAnchor(button.current?.getBoundingClientRect())
        }
      >
        {trigger}
      </button>
      {anchor &&
        createPortal(
          <div
            className={"popover-panel " + placement}
            role="menu"
            id={id}
            aria-label={label}
            ref={menu}
            style={{
              width: Math.min(maxWidth, innerWidth - 16),
              left: Math.max(
                8,
                Math.min(anchor.left, innerWidth - maxWidth - 8),
              ),
              ...(placement === "above" || anchor.bottom + 150 > innerHeight
                ? { bottom: innerHeight - anchor.top + 6 }
                : { top: anchor.bottom + 6 }),
            }}
            onBlur={(e) => {
              if (
                e.relatedTarget &&
                !menu.current?.contains(e.relatedTarget) &&
                e.relatedTarget !== button.current
              )
                close();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                close();
                button.current?.focus();
              }
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key))
                return;
              e.preventDefault();
              const items = Array.from(
                menu.current?.querySelectorAll<HTMLButtonElement>(
                  "button:not([disabled])",
                ) ?? [],
              );
              const i = items.findIndex(
                (item) => item === document.activeElement,
              );
              const next =
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? items.length - 1
                    : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) %
                      items.length;
              items[next]?.focus();
            }}
          >
            {children(() => {
              close();
              button.current?.focus({ preventScroll: true });
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
