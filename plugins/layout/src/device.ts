import * as Schema from "effect/Schema";
import { Call, type Component, type DeviceTree } from "@usepico/ui-api";

const View = Schema.Struct({ title: Schema.String, call: Call });
type View = typeof View.Type;

const decodeProps = Schema.decodeUnknownSync(Schema.Struct({ views: Schema.Array(View) }));

const selectPrefix = "select:";

const canonical = (value: Schema.Json): Schema.Json =>
  Array.isArray(value)
    ? value.map(canonical)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

const keyOf = (call: Call) => JSON.stringify([call.action, canonical(call.input)]);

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

const viewOf = (views: ReadonlyArray<View>, key: Schema.Json | undefined) =>
  views.find((view) => keyOf(view.call) === key);

const tabs = (views: ReadonlyArray<View>, shown: View | undefined): DeviceTree => {
  if (shown === undefined) return empty;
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
  let shown = viewOf(views, host.saved) ?? views[0];
  let disposed = false;
  const render = () => {
    if (!disposed) host.render(tabs(views, shown));
  };
  render();
  return {
    update: (next) => {
      views = decodeProps(next).views;
      shown = (shown && viewOf(views, keyOf(shown.call))) ?? views[0];
      render();
    },
    result: () => undefined,
    dispatch: (event) => {
      if (!event.startsWith(selectPrefix)) return;
      const pressed = viewOf(views, event.slice(selectPrefix.length));
      if (pressed === undefined) return;
      shown = pressed;
      host.save(keyOf(pressed.call));
      render();
    },
    resize: () => undefined,
    dispose: () => {
      disposed = true;
    },
  };
};
