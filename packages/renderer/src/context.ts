import { type ComponentType, createContext, useContext } from "react";
import type * as Schema from "effect/Schema";
import type { Call, Modifiers, Outcome } from "@usepico/ui-api";
import type { ClientStore } from "./client-store.ts";
import type { Modules } from "./modules.ts";
import type { SvgProps } from "./svg.tsx";

export interface Subscriber {
  readonly item: (value: unknown) => void;
  readonly end: (problem: string) => void;
  // The subscription starts over on a new connection: what comes next is a new stream.
  readonly restart: () => void;
}

// The code of a call's failure when its connection closed, or no connection was up.
export const disconnected = "disconnected";

export interface Connections {
  readonly count: () => number;
  // Resolves once more than count connections have come up.
  readonly after: (count: number) => Promise<void>;
}

// What a shell gives the renderer to reach the daemon, and the SHA-256 of its platform. A client
// that connects again after it lost its connection counts its connections.
export interface Client {
  readonly call: (call: Call) => Promise<Outcome>;
  readonly subscribe: (call: Call, subscriber: Subscriber) => () => void;
  readonly sha256: (text: string) => Promise<string>;
  readonly connections?: Connections;
}

export interface Renderer {
  readonly client: Client;
  readonly modules: Modules;
  readonly store: ClientStore;
  readonly Svg: ComponentType<SvgProps>;
}

export const RendererContext = createContext<Renderer | undefined>(undefined);

export const useRenderer = (): Renderer => {
  const renderer = useContext(RendererContext);
  if (renderer === undefined) throw new Error("a pico UI node rendered outside Roots");
  return renderer;
};

// How a node inside a Device's tree sends an event back to that Device's instance.
export type Dispatch = (event: string, value?: Schema.Json) => void;

export const DispatchContext = createContext<Dispatch | undefined>(undefined);

// How a daemon tree's open reaches the nearest Device above it that handles opens.
export type OpenTo = (call: Call, modifiers: Modifiers) => void;

export const OpenContext = createContext<OpenTo | undefined>(undefined);
