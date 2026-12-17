import { type ComponentType, createContext, useContext } from "react";
import type { Call, Outcome } from "@usepico/ui-api";
import type { ClientStore } from "./client-store.ts";
import type { Modules } from "./modules.ts";
import type { SvgProps } from "./svg.tsx";

export interface Subscriber {
  readonly item: (value: unknown) => void;
  readonly end: (problem: string) => void;
  // The subscription starts over on a new connection: what comes next is a new stream.
  readonly restart: () => void;
}

// What a shell gives the renderer to reach the daemon, and the SHA-256 of its platform.
export interface Client {
  readonly call: (call: Call) => Promise<Outcome>;
  readonly subscribe: (call: Call, subscriber: Subscriber) => () => void;
  readonly sha256: (text: string) => Promise<string>;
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
export type Dispatch = (event: string, value?: string | boolean) => void;

export const DispatchContext = createContext<Dispatch | undefined>(undefined);
