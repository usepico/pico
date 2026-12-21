import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Feature from "effect/ui/Feature";

const Where = Schema.Literals(["tab", "beside", "replace", "space"]);

export class Layout extends Command.Service<Layout>()("pico/ui/Layout", {
  args: { feature: Schema.String, props: Schema.Unknown, where: Where },
}) {
  static open<
    F extends {
      readonly [Feature.TypeId]: { readonly name: string };
      readonly props: Schema.Top;
    },
  >(feature: F, props: F["props"]["Type"], options?: { readonly where?: typeof Where.Type }) {
    return Layout.make({
      feature: feature[Feature.TypeId].name,
      props,
      where: options?.where ?? "tab",
    });
  }
}
