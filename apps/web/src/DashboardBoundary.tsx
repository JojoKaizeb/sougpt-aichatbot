import { Component, type ReactNode } from "react";
import { Feedback } from "./Controls";

export function DashboardError({
  message,
  retry,
  busy = false,
}: {
  message: string;
  retry: () => void;
  busy?: boolean;
}) {
  return (
    <div className="form-stack">
      <Feedback error>{message}</Feedback>
      <button type="button" onClick={retry} disabled={busy}>
        Coba lagi
      </button>
    </div>
  );
}

export class DashboardBoundary extends Component<
  {
    children: ReactNode;
    message: string;
  },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed)
      return (
        <DashboardError
          message={this.props.message}
          retry={() => this.setState({ failed: false })}
        />
      );
    return this.props.children;
  }
}
