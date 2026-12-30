import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Feature from "effect/ui/Feature";
import { PanelId } from "./panel.ts";

export const Where = Schema.Literals(["tab", "beside", "replace", "reuse", "space", "reveal"]);
export type Where = typeof Where.Type;

const From = Schema.Struct({ feature: Schema.String, props: Schema.Unknown });

export class Layout extends Command.Service<Layout>()("pico/ui/Layout", {
  args: {
    feature: Schema.String,
    props: Schema.Unknown,
    where: Where,
    from: Schema.optionalKey(From),
    at: Schema.optionalKey(Schema.Unknown),
    into: Schema.optionalKey(PanelId),
  },
}) {
  static open<
    F extends {
      readonly [Feature.TypeId]: { readonly name: string };
      readonly props: Schema.Codec<unknown, unknown>;
    },
  >(
    feature: F,
    props: F["props"]["Type"],
    options?: {
      readonly where?: Where;
      readonly from?: typeof From.Type;
      readonly at?: unknown;
      readonly into?: PanelId;
    },
  ) {
    return Layout.make({
      feature: feature[Feature.TypeId].name,
      props: Schema.encodeSync(feature.props)(props),
      where: options?.where ?? "tab",
      ...(options?.from === undefined ? {} : { from: options.from }),
      ...(options?.at === undefined ? {} : { at: options.at }),
      ...(options?.into === undefined ? {} : { into: options.into }),
    });
  }
}
