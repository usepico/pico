import { withInferenceUserAgent } from "@oh-my-pi/pi-ai/providers/inference-headers";
import { getProxyForProvider, withProxyInit } from "@oh-my-pi/pi-ai/utils/proxy";
import { transportFetch } from "@oh-my-pi/pi-ai/utils/transport-fetch";
import { resolveExtraCa, withExtraCaInit } from "@oh-my-pi/pi-utils";
import type { CatalogModel } from "../catalog/catalog.ts";
import type { Fetch } from "./retry-guard.ts";

const coworkFetch: Fetch = async (input, init) =>
  (await import("@oh-my-pi/pi-ai/providers/cowork-fetch")).coworkFetch(input, init);

// pi-ai's transport (utils/transport-fetch.ts) without its PI_REQ_DEBUG recording, which pi-ai
// reads from the environment on every request and writes, with each request and reply, into the
// working directory. Like pi-ai, it sends a direct Anthropic request through Cowork, which reads
// no proxy variable, and so hands it the standard proxy.
export const transportOf = (target: CatalogModel, given: Fetch | undefined): Fetch => {
  const base =
    given ??
    (target.provider === "anthropic" && target.api === "anthropic-messages" ? coworkFetch : fetch);
  const proxy = getProxyForProvider(target.provider);
  const fallback = base === coworkFetch ? "standard" : undefined;
  return (input, init) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    let sent = withInferenceUserAgent(input, init);
    const extraCa = resolveExtraCa();
    if (extraCa !== undefined) sent = withExtraCaInit(sent, extraCa);
    if (proxy !== undefined || fallback !== undefined)
      sent = withProxyInit(input, sent, proxy, fallback);
    return base(input, sent);
  };
};

// pi-ai sends a fetch it built itself as it is, and marks one with a symbol it keeps private; pico
// reads the symbol off a fetch pi-ai builds, so that pi-ai adds no transport of its own.
export const asBuiltTransport = (target: CatalogModel, send: Fetch): Fetch => {
  const built = transportFetch(target, send);
  const mark = Object.getOwnPropertySymbols(built).find(
    (symbol) => symbol.description === "omp.transportFetch",
  );
  return mark === undefined ? send : Object.assign(send, { [mark]: true });
};
