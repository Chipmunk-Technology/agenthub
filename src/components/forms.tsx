"use client";

import {
  createContext,
  startTransition,
  use,
  useActionState,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { ActionState } from "@/app/actions";
import { useT } from "@/i18n/client";
import { ConfirmDialog } from "./overlay";

type Action = (prev: ActionState, formData: FormData) => Promise<ActionState>;

const PendingContext = createContext(false);

/**
 * A form bound to a server action. Shows the action's error message and keeps what the user typed
 * when the action fails; `resetOnSuccess` clears the fields after it succeeds.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
  submitOnEnter,
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  /** Enter submits, Shift+Enter adds a line. For chat-style inputs. */
  submitOnEnter?: boolean;
}) {
  const t = useT();
  const [state, dispatch, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state.ok, resetOnSuccess]);

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (!submitOnEnter || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    if (!(event.target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    ref.current?.requestSubmit();
  };

  return (
    <form
      ref={ref}
      className={className}
      onKeyDown={onKeyDown}
      onSubmit={(event) => {
        // Dispatched by hand rather than through the form's `action`, so React does not
        // reset the fields when the action returns a validation error.
        event.preventDefault();
        const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
        startTransition(() => dispatch(formData));
      }}
    >
      <PendingContext value={pending}>{children}</PendingContext>
      {state.error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {state.error}
        </p>
      )}
      {state.secret && (
        <div role="status" className="mt-3 rounded-2xl bg-cream px-4 py-3 text-sm">
          <p className="font-medium">{t("forms.copyOnce")}</p>
          <code className="mt-1 block select-all break-all font-mono text-xs">{state.secret}</code>
        </div>
      )}
    </form>
  );
}

/** A submit button that disables itself while its form's action is running. */
export function SubmitButton({ children, className = "btn btn-dark", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  const pending = use(PendingContext);
  return (
    <button type="submit" className={className} {...props} disabled={pending || props.disabled}>
      {children}
    </button>
  );
}

/** A submit button that asks, in an accessible dialog, before going ahead. For destructive actions. */
export function ConfirmButton({
  confirm,
  children,
  className = "btn btn-ghost",
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { confirm: string }) {
  const pending = use(PendingContext);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  // Set when the user has said yes, so the click that follows is let through to submit the form.
  const approved = useRef(false);

  return (
    <>
      <button
        ref={ref}
        type="submit"
        className={className}
        disabled={pending}
        onClick={(event) => {
          onClick?.(event);
          if (approved.current) {
            approved.current = false;
            return;
          }
          event.preventDefault();
          setOpen(true);
        }}
        {...props}
      >
        {children}
      </button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        message={confirm}
        onConfirm={() => {
          approved.current = true;
          setOpen(false);
          ref.current?.click();
        }}
      />
    </>
  );
}
