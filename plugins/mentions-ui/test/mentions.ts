// Opens the popup of pico/mentions-ui over a Daemon double and the sources a test gives, and collects the rows it
// answers for a range of text.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";
import { PopupHandler, type Row } from "@usepico/composer-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { MentionSource, MentionsUi, popupType, type SourceImpl } from "@usepico/mentions-ui/api";
import mentionsUi from "@usepico/mentions-ui/ui";
import type { SessionId } from "@usepico/transcript/api";
import { Daemon, Drafts, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";

const serviceOf = <I, S>(context: Context.Context<never>, key: Context.Key<I, S>): S =>
  Context.getUnsafe(context as unknown as Context.Context<I>, key);

export const session = "01KDVDNA006WS0A7AS7VS1T4T1" as SessionId;

type Call = (action: { readonly name: string }, input: unknown) => Effect.Effect<unknown, unknown>;

export const sourceOf = (
  type: string,
  title: string,
  search: SourceImpl<never>["search"],
  order?: number,
) =>
  UiPlugin.define(
    UiPlugin.api(type.split("/").slice(0, 2).join("/"), { features: [MentionSource(type)] }),
    {
      features: MentionSource(type).toLayer({ search }),
      hooks: [
        MentionsUi.hooks.sources.on("extend", (all) => [
          ...all,
          { type: ActionName.make(type), title, ...(order === undefined ? {} : { order }) },
        ]),
      ],
    },
  );

export const openMentions = (
  sources: ReadonlyArray<UiPlugin.Defined>,
  call: Call = () => Effect.succeed(null),
) =>
  Effect.gen(function* () {
    const drafts = Context.get(yield* Layer.build(memoryDrafts()), Drafts);
    const defined = [mentionsUi, ...sources];
    const services = Layer.mergeAll(
      Layer.succeed(Daemon, Daemon.of({ call: call as never, subscribe: () => Stream.empty })),
      Layer.succeed(Drafts, drafts),
      Layer.effect(
        UiPlugin.Loaded,
        Effect.map(
          SubscriptionRef.make<UiPlugin.Contributions>({
            handlers: defined.flatMap(({ api, hooks }) =>
              hooks.map((handler) => ({ ...handler, plugin: api.name })),
            ),
            commands: [],
            sidebars: [],
            tabs: [],
          }),
          (loaded) => ({ changes: SubscriptionRef.changes(loaded), openers: Stream.empty }),
        ),
      ),
    );
    const provided = (one: UiPlugin.Defined) =>
      (one.features as Layer.Layer<never, never, Daemon | Drafts | UiPlugin.Loaded>).pipe(
        Layer.provide(services),
      );
    const context = yield* Layer.build(
      Layer.mergeAll(provided(mentionsUi), ...sources.map(provided)),
    );
    const popup = serviceOf(context, PopupHandler(popupType));
    return {
      context,
      popup,
      drafts,
      // The lists of rows the popup answers for the text with the caret at its end, as the clock moves for `until`.
      rowsFor: (
        text: string,
        until: Parameters<typeof TestClock.adjust>[0] = "0 millis",
        caret = text.length,
      ) =>
        Effect.gen(function* () {
          const opened = popup.open({ text, caret });
          if (opened === null) return null;
          const lists: Array<ReadonlyArray<Row>> = [];
          const fiber = yield* Effect.forkChild(
            Stream.runForEach(popup.rows(opened, session), (rows) =>
              Effect.sync(() => void lists.push(rows)),
            ).pipe(Effect.provideContext(context)),
          );
          yield* Effect.repeat(Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")), {
            times: 20,
          });
          yield* TestClock.adjust(until);
          yield* Effect.repeat(Effect.yieldNow, { times: 5 });
          yield* Fiber.interrupt(fiber);
          return { opened, lists };
        }),
    };
  });
