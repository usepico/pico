import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Query from "effect/ui/Query";
import * as UiAtom from "effect/ui/UiAtom";
import { ComposerUi, itemTypes, RowItem } from "../../api.ts";

export class RowList extends Query.StreamService<RowList>()("pico/composer-ui/Row", {
  args: {},
  success: Schema.Array(RowItem),
  error: Schema.Never,
}) {}

const ownItems: ReadonlyArray<RowItem> = [
  { type: itemTypes.attach, side: "left" },
  { type: itemTypes.model, side: "left" },
  { type: itemTypes.send, side: "right" },
];

const lastRow = Atom.make<ReadonlyArray<RowItem>>(ownItems).pipe(Atom.keepAlive);

// The list the hook answered last, which a composer opened later draws until the hook answers for it.
export const LastRow = UiAtom.share(lastRow, { name: "LastRow" });

export const row = RowList.toLayer(
  Effect.gen(function* () {
    const run = yield* ComposerUi.hooks.row.runner;
    const registry = yield* AtomRegistry.AtomRegistry;
    return () =>
      run(Stream.succeed(ownItems)).pipe(
        Stream.tap((items) => Effect.sync(() => registry.set(lastRow, items))),
      );
  }),
).pipe(Layer.provide(AtomRegistry.layer));
