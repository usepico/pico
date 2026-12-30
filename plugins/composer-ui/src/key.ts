import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import type { SessionId } from "@usepico/transcript/api";

export interface Opened {
  readonly from: number;
  readonly to: number;
  readonly query: string;
  readonly next: string;
}

export interface Row {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly group?: string;
  readonly text?: string;
}

export interface PopupImpl<R> {
  readonly open: (field: { readonly text: string; readonly caret: number }) => Opened | null;
  readonly rows: (
    opened: Opened,
    session: SessionId,
  ) => Stream.Stream<ReadonlyArray<Row>, never, R>;
}

export interface PopupService {
  readonly open: PopupImpl<never>["open"];
  readonly rows: PopupImpl<never>["rows"];
}

declare const PopupType: unique symbol;
interface PopupOf<T extends string> {
  readonly [PopupType]: T;
  readonly key: `feature/${T}/popup`;
}

export interface PopupKey<T extends string> extends Context.Key<PopupOf<T>, PopupService> {
  readonly key: `feature/${T}/popup`;
  readonly [Feature.TypeId]: { readonly name: `${T}/popup` };
  readonly props: Schema.Codec<unknown, unknown>;
  readonly toLayer: <R>(popup: PopupImpl<R>) => Layer.Layer<PopupOf<T>, never, R>;
}

const popups = new Map<string, unknown>();

const popupOf = <const T extends string>(type: T): PopupKey<T> => {
  const key = Context.Service<PopupOf<T>, PopupService>(`feature/${type}/popup`);
  return Object.assign(key, {
    key: `feature/${type}/popup` as const,
    [Feature.TypeId]: { name: `${type}/popup` } as const,
    props: Schema.Struct({}),
    toLayer: <R>(popup: PopupImpl<R>) =>
      Layer.effect(
        key,
        Effect.map(Effect.context<R>(), (context): PopupService => ({
          open: popup.open,
          rows: (opened, session) =>
            Stream.suspend(() => popup.rows(opened, session)).pipe(Stream.provideContext(context)),
        })),
      ),
  });
};

export const Popup = <const T extends string>(type: T): PopupKey<T> => {
  const known = popups.get(type);
  if (known !== undefined) return known as PopupKey<T>;
  const made = popupOf(type);
  popups.set(type, made);
  return made;
};
