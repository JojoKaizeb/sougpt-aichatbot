import type { ComponentProps, ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Dialog } from "../../../packages/ui/Dialog";

export function Select(props: ComponentProps<"select">) {
  return (
    <span className="select-control">
      <select {...props} />
      <ChevronDown size={15} aria-hidden />
    </span>
  );
}

export function Switch({ children, ...props }: ComponentProps<"input">) {
  return (
    <label className="switch-control">
      <span>{children}</span>
      <input {...props} type="checkbox" role="switch" />
      <span aria-hidden />
    </label>
  );
}

export function Feedback({
  children,
  error = false,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  if (!children) return null;
  return (
    <p
      className={error ? "feedback error" : "feedback"}
      role={error ? "alert" : "status"}
    >
      {children}
    </p>
  );
}

export function Skeleton({ label }: { label: string }) {
  return (
    <div className="loading-lines" role="status" aria-label={label}>
      <i />
      <i />
      <i />
    </div>
  );
}

export function Confirm({
  title,
  children,
  close,
  action,
  busy,
  label,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  action: () => void;
  busy: boolean;
  label: string;
}) {
  return (
    <Dialog title={title} close={close} dismissible={!busy}>
      <div className="form-stack">
        {children}
        <div className="button-row">
          <button onClick={close} disabled={busy}>
            Batal
          </button>
          <button className="danger" onClick={action} disabled={busy}>
            {label}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
