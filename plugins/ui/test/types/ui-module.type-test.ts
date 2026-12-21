// Compiled by `bun run typecheck` and never run.
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { Daemon, type UiModule } from "@usepico/ui/client";

class Clock extends Context.Service<Clock, { readonly now: number }>()("test/Clock") {}

const needsDaemon = Layer.effectDiscard(Daemon.useSync(() => undefined));
const needsClock = Layer.effectDiscard(Clock.useSync(() => undefined));

export const accepted: UiModule = { layer: needsDaemon, tabs: [] };
// @effect-diagnostics missingLayerContext:off
// @ts-expect-error a layer that needs a service besides Daemon
export const needsMore: UiModule = { layer: needsClock, tabs: [] };
// @effect-diagnostics missingLayerContext:error
// @ts-expect-error tabs that are not Features
export const notFeatures: UiModule = { layer: Layer.empty, tabs: ["acme/todo/list"] };
