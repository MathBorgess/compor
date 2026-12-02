"use client";
import StudioIcon from "./studio-icon";
import { useEffect, useRef, type ReactNode } from "react";
export default function StudioDialog({ title, children, onClose, className, closeLabel, closeDisabled = false }: { title: string; children: ReactNode; onClose: () => void; className?: string; closeLabel?: string; closeDisabled?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const element = dialog.current,
      prior = document.activeElement;
    if (!element) return;
    element.showModal();
    return () => {
      element.close();
      if (prior instanceof HTMLElement) prior.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={className ? `studio-modal ${className}` : "studio-modal"}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!closeDisabled) close.current?.();
      }}
    >
      {closeLabel && (
        <button type="button" className="studio-modal-close" disabled={closeDisabled} aria-label={closeLabel} title={closeLabel} onClick={() => close.current?.()}>
          <StudioIcon name="close" size={20} strokeWidth={2}/>
        </button>
      )}
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
