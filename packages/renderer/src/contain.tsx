import { Component, type ReactNode } from "react";
import { Placeholder } from "./text.tsx";

export const problemOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const renderFailed = (problem: string) => `showing it threw "${problem}"`;

interface Props {
  readonly what: string;
  // A new value shows the children again after they threw.
  readonly reset?: unknown;
  readonly onError?: (error: unknown) => void;
  readonly children: ReactNode;
}

interface State {
  readonly problem: string | undefined;
  readonly reset: unknown;
}

// Keeps an exception thrown while rendering its children to a placeholder in their place.
export class Contain extends Component<Props, State> {
  override state: State = { problem: undefined, reset: this.props.reset };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { problem: problemOf(error) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.reset === state.reset ? null : { problem: undefined, reset: props.reset };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }

  override render() {
    return this.state.problem === undefined ? (
      this.props.children
    ) : (
      <Placeholder text={`Cannot show ${this.props.what}: ${renderFailed(this.state.problem)}`} />
    );
  }
}
