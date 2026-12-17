import type { Call, Outcome } from "@usepico/ui-api";

export interface Subscriber {
  readonly item: (value: unknown) => void;
  readonly end: (problem: string) => void;
}

// What a shell gives the renderer to reach the daemon, and the SHA-256 of its platform.
export interface Client {
  readonly call: (call: Call) => Promise<Outcome>;
  readonly subscribe: (call: Call, subscriber: Subscriber) => () => void;
  readonly sha256: (text: string) => Promise<string>;
}
