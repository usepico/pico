import { createContext, useContext } from "react";
import type { Client } from "./client.ts";
import type { Modules } from "./modules.ts";

export interface Renderer {
  readonly client: Client;
  readonly modules: Modules;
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
