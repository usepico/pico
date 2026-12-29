import { Icons, UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/swap-icons-ui", {}), {
  hooks: [
    Icons.on("filter", (icons) =>
      Reflect.get(globalThis, "swapIconsOff") === true
        ? icons
        : {
            ...icons,
            folder: {
              paint: "fill",
              viewBox: "0 -960 960 960",
              paths: ["M60 -810h300l90 120h450v540H60z"],
            },
            plus: { paint: "stroke", paths: ["M12 3v18", "M3 12h18"] },
          },
    ),
  ],
});
