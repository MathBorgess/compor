import { useEffect, useRef, type KeyboardEvent, type RefObject, type SyntheticEvent } from 'react';

const DOCK_MIN_WIDTH = 700;

type ReferencePanelOptions = {
  open?: boolean;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
};

export function useFirstPostReferencePanel({ open = false, onClose, triggerRef }: ReferencePanelOptions) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const root = rootRef.current, dialog = dialogRef.current, trigger = triggerRef.current;
    if (!open || !root || !dialog) return;
    const main = root.closest('#studio-main');
    const originalScroll = main?.scrollTop;
    const windowScroll = window.scrollY;

    const syncLayout = () => {
      const layout = root.clientWidth >= DOCK_MIN_WIDTH ? 'docked' : 'sheet';
      if (dialog.open && dialog.dataset.layout === layout) return;
      const active = document.activeElement;
      const focus = active instanceof HTMLElement && dialog.contains(active) ? active : dialogHeadingRef.current;
      if (dialog.open) dialog.close();
      dialog.dataset.layout = layout;
      if (layout === 'docked') dialog.show();
      else dialog.showModal();
      focus?.focus({ preventScroll: true });
    };

    syncLayout();
    const resize = new ResizeObserver(syncLayout);
    resize.observe(root);
    return () => {
      resize.disconnect();
      dialog.close();
      if (!trigger?.isConnected) return;
      trigger.focus({ preventScroll: true });
      if (dialog.dataset.layout === 'sheet') {
        if (main && originalScroll !== undefined) main.scrollTop = originalScroll;
        window.scrollTo({ top: windowScroll, behavior: 'instant' });
      }
    };
  }, [open]);

  function onCancel(event: SyntheticEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.defaultPrevented || event.key !== 'Escape' || event.currentTarget.dataset.layout !== 'docked') return;
    if (event.target instanceof Element && event.target.closest('dialog') !== event.currentTarget) return;
    event.preventDefault();
    onClose();
  }

  const materialSummaryLive = open ? 'off' : 'polite';
  return { open, rootRef, dialogRef, dialogHeadingRef, onCancel, onKeyDown, materialSummaryLive } as const;
}
