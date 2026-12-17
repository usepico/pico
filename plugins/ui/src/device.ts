import * as Schema from "effect/Schema";
import type { Call, Component, DeviceTree } from "@usepico/ui-api";
import { View } from "./view.ts";

const decodeProps = Schema.decodeUnknownSync(Schema.Struct({ views: Schema.Array(View) }));

const selectPrefix = "select:";
const keyOf = (call: Call) => JSON.stringify([call.action, call.input]);

const empty: DeviceTree = {
  t: "View",
  p: { style: { flex: 1, alignItems: "center", justifyContent: "center" } },
  c: [{ t: "Text", p: { style: { color: "$muted-foreground" } }, c: ["No views"] }],
};

const tab = (view: View, selected: boolean): DeviceTree => ({
  t: "Pressable",
  p: {
    onPress: { event: `${selectPrefix}${keyOf(view.call)}` },
    label: view.title,
    style: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: "$radius",
      backgroundColor: selected ? "$background" : "transparent",
    },
  },
  c: [
    {
      t: "Text",
      p: {
        style: {
          fontSize: 14,
          fontWeight: "500",
          color: selected ? "$foreground" : "$muted-foreground",
        },
      },
      c: [view.title],
    },
  ],
});

const tabs = (views: ReadonlyArray<View>, chosen: string | undefined): DeviceTree => {
  const [first] = views;
  if (first === undefined) return empty;
  const shown = views.find((view) => keyOf(view.call) === chosen) ?? first;
  return {
    t: "View",
    p: { style: { flex: 1, gap: 8 } },
    c: [
      {
        t: "View",
        p: {
          style: {
            flexDirection: "row",
            alignSelf: "flex-start",
            padding: 3,
            borderRadius: "$radius",
            backgroundColor: "$muted",
          },
        },
        c: views.map((view) => tab(view, view === shown)),
      },
      { t: "View", p: { style: { flex: 1 } }, c: [{ t: "Subscribe", p: shown.call }] },
    ],
  };
};

export const Tabs: Component = (props, host) => {
  let views = decodeProps(props).views;
  let chosen: string | undefined;
  let disposed = false;
  const render = () => {
    if (!disposed) host.render(tabs(views, chosen));
  };
  render();
  return {
    update: (next) => {
      views = decodeProps(next).views;
      render();
    },
    result: () => undefined,
    dispatch: (event) => {
      if (!event.startsWith(selectPrefix)) return;
      chosen = event.slice(selectPrefix.length);
      render();
    },
    resize: () => undefined,
    dispose: () => {
      disposed = true;
    },
  };
};
