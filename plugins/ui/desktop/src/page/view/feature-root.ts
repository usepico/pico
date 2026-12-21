import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";

const contracts = new Map<string, Feature.Service<never, unknown, never>>();

// The window knows a plugin's Feature only by name: a contract of that name finds the plugin's
// implementation in the root's context, and props were decoded by the implementation's schema.
const contractOf = (name: string) => {
  const known = contracts.get(name);
  if (known !== undefined) return known;
  class Contract extends Feature.Service<Contract>()(name, { props: Schema.Unknown }) {}
  const contract = Contract as unknown as Feature.Service<never, unknown, never>;
  contracts.set(name, contract);
  return contract;
};

// Shows a plugin's Feature as a child, so it runs with the context its plugin's layer was built
// with, whose query cache every root shares; a root's own cache would hold its own subscriptions.
export const FeatureRoot = Html.component({
  name: "FeatureRoot",
  props: Schema.Struct({ feature: Schema.String, props: Schema.Unknown }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    contractOf(h.props.feature).render(h, {
      key: "feature",
      props: h.props.props,
      fallback: (result) =>
        result._tag === "Initial"
          ? h.p("Loading…")
          : h.p
              .attr("role", "alert")
              .children(`${h.props.feature} failed: ${Cause.pretty(result.cause)}`),
    }),
});
