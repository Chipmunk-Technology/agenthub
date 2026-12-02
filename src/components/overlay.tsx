"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import type { ReactNode } from "react";
import { useT } from "@/i18n/client";

/**
 * Overlays on Base UI (focus is trapped and restored, Esc closes, the page behind is inert, screen readers get the title).
 * One look that adapts: a bottom sheet on phones, a centred dialog from the `sm` width up.
 * shortcut: the sheet closes with its button, the backdrop or Esc but cannot be dragged down yet; add drag-to-dismiss with real-device testing (U9.9).
 */

const BACKDROP = "fixed inset-0 z-40 bg-scrim";
const POPUP =
  "fixed z-50 border border-line bg-solid text-fg outline-none " +
  "inset-x-0 bottom-0 max-h-[88dvh] overflow-y-auto rounded-t-[28px] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] " +
  "sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[min(32rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[28px] sm:pb-6";

function Handle() {
  return <span aria-hidden className="mx-auto mb-4 block h-1 w-10 rounded-full bg-line sm:hidden" />;
}

/** General overlay: a form, details, a picker. */
export function Overlay({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={BACKDROP} />
        <Dialog.Popup className={POPUP}>
          <Handle />
          <Dialog.Title className="h1 text-xl">{title}</Dialog.Title>
          {description && <Dialog.Description className="sub">{description}</Dialog.Description>}
          <div className="mt-4">{children}</div>
          <Dialog.Close className="btn btn-ghost mt-4 w-full">{t("common.close")}</Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Asks before something that cannot be undone. Focus starts on Cancel. */
export function ConfirmDialog({
  open,
  onOpenChange,
  message,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
}) {
  const t = useT();
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={BACKDROP} />
        <AlertDialog.Popup className={POPUP} initialFocus={false}>
          <Handle />
          <AlertDialog.Title className="h1 text-xl">{t("common.confirmTitle")}</AlertDialog.Title>
          <AlertDialog.Description className="sub text-fg">{message}</AlertDialog.Description>
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <AlertDialog.Close className="btn btn-ghost" autoFocus>
              {t("common.cancel")}
            </AlertDialog.Close>
            <button type="button" className="btn btn-dark" onClick={onConfirm}>
              {confirmLabel ?? t("common.confirm")}
            </button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
