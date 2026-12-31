import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { Links } from "./links.ts";
import { isMod } from "../mod.ts";
import { Layout } from "../tabs/layout.ts";

const Target = Schema.Struct({ feature: Schema.String, props: Schema.Json });

const Opening = UiSchema.TaggedEnum({
  Claimed: {
    href: Schema.String,
    base: Schema.NullOr(Schema.String),
    target: Schema.NullOr(Target),
  },
  Pressed: { selection: Schema.String },
  Opened: { target: Target, where: Schema.Literals(["reuse", "reveal", "beside"]) },
});

// The browser's own, which the types this package is checked with leave out.
const selectionOf = (): { readonly isCollapsed: boolean } | null | undefined =>
  (
    globalThis as { readonly getSelection?: () => { readonly isCollapsed: boolean } | null }
  ).getSelection?.();

const selectedText = () => String(selectionOf() ?? "");

// A click that ends a drag across text fires on the element that holds both ends, and leaves the
// selection the drag made. A selection that was there before the press does not count: a press on a
// focusable element does not clear it.
const endsDrag = (pressed: string) =>
  selectionOf()?.isCollapsed === false && selectedText() !== pressed;

const placeOf = (
  plain: "reuse" | "reveal",
  { ctrl, meta }: { readonly ctrl: boolean; readonly meta: boolean },
) => (isMod({ ctrl, meta }) ? ("beside" as const) : ctrl ? undefined : plain);

export const OpenLink = Html.component({
  name: "PicoOpenLink",
  props: Schema.Struct({
    href: Schema.String,
    base: Schema.NullOr(Schema.String),
    plain: Schema.Literals(["reuse", "reveal"]),
  }),
  model: Schema.Struct({
    claim: Schema.NullOr(Opening.cases.Claimed),
    pressed: Schema.String,
  }),
  message: Opening,
}).make({
  init: () => ({ claim: null, pressed: "" }),
  update: {
    Claimed: ($, claim) => $.evolve({ claim: () => claim }),
    Pressed: ($, { selection }) => $.evolve({ pressed: () => selection }),
    Opened: ($, { target, where }) =>
      $.run(Layout.make({ feature: target.feature, props: target.props, where })),
  },
  subscriptions: ({ props: { href, base } }) => [
    Subscription.make("claim", [href, base], () =>
      Stream.unwrap(
        Effect.map(Links.runner, (run) => run(Stream.succeed({ href, base, target: null }))),
      ).pipe(Stream.map((link) => Opening.Claimed(link))),
    ),
  ],
  parts: (p, { claim, pressed }) => {
    const { href, base, plain } = p.props;
    const target = claim?.href === href && claim.base === base ? claim.target : null;
    return {
      claimed: target !== null,
      link: p.part(["a", "span"], (builder) =>
        target === null
          ? builder
          : builder
              .attrs({ role: "link", tabindex: "0" })
              .on("pointerdown", () => Opening.Pressed({ selection: selectedText() }), {
                preventDefault: false,
              })
              .on(
                "click",
                (click) => {
                  const where =
                    click.button === 0 && !endsDrag(pressed) ? placeOf(plain, click) : undefined;
                  return where === undefined ? undefined : Opening.Opened({ target, where });
                },
                { preventDefault: false },
              )
              .on(
                "keydown",
                (press) => {
                  const where =
                    press.key === "Enter" && !press.composing ? placeOf(plain, press) : undefined;
                  return where === undefined ? undefined : Opening.Opened({ target, where });
                },
                { preventDefault: false },
              ),
      ),
    };
  },
});
