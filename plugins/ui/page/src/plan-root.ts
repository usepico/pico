import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Feature from "effect/ui/Feature";
import { chooseFeatures } from "./service/chosen.ts";
import type { Plugin } from "./service/plugins.ts";
import type { Tab } from "./tab.ts";

export type Plan =
  | {
      readonly _tag: "Show";
      readonly key: string;
      readonly mounts: string;
      readonly encoded: string;
      readonly feature: string;
      readonly context: Context.Context<never>;
      readonly hold: Effect.Effect<boolean, never, Scope.Scope>;
      readonly props: unknown;
      readonly providers: ReadonlySet<string>;
    }
  | { readonly _tag: "Problem"; readonly key: string; readonly text: string };

const oneLine = (error: { readonly message: string }) =>
  error.message.replaceAll(/\s*\n\s*/gu, " ");

// What a tab shows: its Feature with props decoded by the implementation's schema, or why it
// cannot. A root gets every Feature the window chose, so a Feature can show any plugin's Feature. The
// key stays the same while the window chooses the same plugins with the same code, as a root's
// Feature instances keep the context they mounted with and only a new root shows another choice.
export const planRoot = (plugins: ReadonlyArray<Plugin>, tab: Tab): Effect.Effect<Plan> => {
  const chosen = [...chooseFeatures(plugins).features];
  const context = Context.makeUnsafe<never>(
    new Map(chosen.map(([name, { implementation }]) => [`feature/${name}`, implementation])),
  );
  const found = Context.getOption(
    context,
    Context.Service<Feature.Implementation<unknown, unknown>>(`feature/${tab.feature}`),
  );
  const props = JSON.stringify(tab.props);
  if (Option.isNone(found))
    return Effect.succeed({
      _tag: "Problem",
      key: `${tab.feature} ${props} missing`,
      text: `no plugin provides ${tab.feature}`,
    });
  const mounts = `${chosen.map(([name, { plugin }]) => `${name} ${plugin.plugin} ${plugin.id}`).join(" ")} ${tab.feature}`;
  const key = `${mounts} ${props}`;
  const providers = [...new Set(chosen.map(([, { plugin }]) => plugin))];
  const loaded = plugins.flatMap((each) =>
    each._tag === "Loaded" ? [`${each.plugin} ${each.id}`] : [],
  );
  return Schema.decodeUnknownEffect(found.value.component.props)(tab.props).pipe(
    Effect.match({
      onFailure: (error): Plan => ({
        _tag: "Problem",
        key,
        text: `invalid props for ${tab.feature}: ${oneLine(error)}`,
      }),
      onSuccess: (decoded): Plan => ({
        _tag: "Show",
        key,
        mounts,
        encoded: props,
        feature: tab.feature,
        context,
        hold: Effect.map(
          Effect.forEach(providers, ({ hold }) => hold),
          (held) => held.every(Boolean),
        ),
        props: decoded,
        providers: new Set(loaded),
      }),
    }),
  );
};
