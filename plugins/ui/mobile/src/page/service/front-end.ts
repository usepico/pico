import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as PubSub from "effect/PubSub";
import type * as Queue from "effect/Queue";
import type { PageContent } from "@usepico/page-build/page";
import type { ShownTabs } from "@usepico/ui/client";
import * as Page from "@usepico/ui-page/front-end";
import { homeKeys } from "@usepico/ui-page/launch";
import { fromHomeFile } from "./home-file.ts";
import { pagePlugins } from "./plugin-source.ts";
import { StackStore } from "./stack-store.ts";
import { type Pico, type Shell, WhichPico } from "./which-pico.ts";

// The states of WhichPico with something to show.
export type ShownPico = Extract<Pico, { readonly _tag: "HomeFile" | "Paired" | "Unpaired" }>;

const unpaired = { message: "pico no longer accepts this phone: pair it again" };

// The pico the phone is paired with, through its relay, until it unpairs the phone. From then on nothing
// dials the relay.
const fromPairing = Effect.map(WhichPico, (which): Page.ConnectionSource =>
  Effect.flatMap(which.now, (pico) => {
    if (pico._tag !== "Paired") return Effect.fail(unpaired);
    const { open, ...target } = Page.relayed(pico, pico);
    return Effect.succeed({
      ...target,
      open: open.pipe(
        Effect.catchIf(
          ({ failure }) => failure === "refused",
          () => Effect.andThen(which.unpaired, Effect.fail(unpaired)),
        ),
      ),
    });
  }),
);

export const connectionOf = (pico: ShownPico, shell: Shell) =>
  pico._tag === "HomeFile"
    ? Effect.succeed({
        source: fromHomeFile(pico.launch, shell.readHomeFile),
        keyPrefix: homeKeys(pico.launch),
      })
    : Effect.map(fromPairing, (source) => ({ source, keyPrefix: `paired:${pico.hostId}/` }));

export const FrontEnd = ({
  pico,
  shell,
  store,
  content,
  importEntry,
  requests,
  tabs,
}: {
  readonly pico: ShownPico;
  readonly shell: Shell;
  readonly store: Page.DeviceStore;
  readonly content: PageContent;
  readonly importEntry: Page.ImportEntry;
  readonly requests: Queue.Enqueue<Page.OpenRequest>;
  readonly tabs: PubSub.PubSub<ShownTabs>;
}) =>
  Layer.unwrap(
    Effect.map(connectionOf(pico, shell), ({ source, keyPrefix }) =>
      Layer.mergeAll(
        StackStore.layer(keyPrefix),
        Page.PlacesLive(keyPrefix),
        Page.FrontEnd({
          source,
          keyPrefix,
          plugins: pagePlugins({ content, importEntry, keyPrefix }),
          requests,
          tabs,
        }),
      ),
    ),
  ).pipe(Layer.provide(store));
