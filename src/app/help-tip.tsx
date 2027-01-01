import { useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";

/** Time to move the pointer from the button to what it opened. */
const GRACE_MS = 150;

/** A "?" that explains what's next to it: on hover, on a tap or with the keyboard. Escape or a click elsewhere closes it. */
export function HelpTip({ id, name, children }: { id: string; name: string; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Opened with a click, so it stays when the pointer leaves. */
  const isPinned = useRef(false);
  const [isOpen, setIsOpen] = useState(false);

  const open = () => {
    clearTimeout(closing.current);
    if (button.current && !bubble.current?.matches(":popover-open")) {
      bubble.current?.showPopover({ source: button.current });
    }
  };
  const toggle = () => {
    if (isPinned.current) {
      bubble.current?.hidePopover();
    } else {
      open();
      isPinned.current = true;
    }
  };
  const enter = ({ pointerType }: PointerEvent) => {
    if (pointerType === "mouse") {
      open();
    }
  };
  const leave = ({ pointerType }: PointerEvent) => {
    if (pointerType === "mouse" && !isPinned.current) {
      closing.current = setTimeout(() => bubble.current?.hidePopover(), GRACE_MS);
    }
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className="help"
        aria-label={name}
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={toggle}
        onPointerEnter={enter}
        onPointerLeave={leave}
      >
        <span aria-hidden="true">?</span>
      </button>
      <div
        ref={bubble}
        id={id}
        popover="auto"
        role="note"
        className="tip"
        onPointerEnter={enter}
        onPointerLeave={leave}
        onToggle={({ newState }) => {
          setIsOpen(newState === "open");
          isPinned.current &&= newState === "open";
        }}
      >
        {children}
      </div>
    </>
  );
}
