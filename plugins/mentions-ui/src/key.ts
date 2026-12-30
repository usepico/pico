import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import type { SessionId } from "@usepico/transcript/api";
import type { Workspace } from "@usepico/workspaces/api";
import { type DaemonFailed, UiPlugin } from "@usepico/ui/client";

export interface Where {
  readonly session: SessionId;
  readonly workspace: Workspace | null;
  readonly started: boolean;
}

export interface Item {
  readonly type: string;
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface SourceImpl<R> {
  readonly search: (
    query: string,
    where: Where,
  ) => Stream.Stream<ReadonlyArray<Item>, UiPlugin.CommandFailed, R>;
}

export interface SourceService {
  readonly search: SourceImpl<never>["search"];
}

export const commandFailed = (failed: DaemonFailed) =>
  new UiPlugin.CommandFailed({
    message: failed._tag === "Offline" ? "pico is not connected." : failed.message,
  });

declare const SourceType: unique symbol;
interface SourceOf<T extends string> {
  readonly [SourceType]: T;
  readonly key: `feature/${T}/mention-source`;
}

export interface MentionSourceOf<T extends string> extends Context.Key<SourceOf<T>, SourceService> {
  readonly key: `feature/${T}/mention-source`;
  readonly [Feature.TypeId]: { readonly name: `${T}/mention-source` };
  readonly props: Schema.Codec<unknown, unknown>;
  readonly toLayer: <R>(source: SourceImpl<R>) => Layer.Layer<SourceOf<T>, never, R>;
}

const sources = new Map<string, unknown>();

export const MentionSource = <const T extends string>(type: T): MentionSourceOf<T> => {
  const known = sources.get(type);
  if (known !== undefined) return known as MentionSourceOf<T>;
  const key = Context.Service<SourceOf<T>, SourceService>(`feature/${type}/mention-source`);
  const made = Object.assign(key, {
    key: `feature/${type}/mention-source` as const,
    [Feature.TypeId]: { name: `${type}/mention-source` } as const,
    props: Schema.Struct({}),
    toLayer: <R>(source: SourceImpl<R>) =>
      Layer.effect(
        key,
        Effect.map(Effect.context<R>(), (context): SourceService => ({
          search: (query, where) =>
            Stream.suspend(() => source.search(query, where)).pipe(Stream.provideContext(context)),
        })),
      ),
  });
  sources.set(type, made);
  return made;
};
