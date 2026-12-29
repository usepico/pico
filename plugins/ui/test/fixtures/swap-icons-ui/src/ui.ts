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
              viewBox: "0 0 256 256",
              paths: ["M16 40h80l24 32h120v144H16z"],
            },
            plus: { paint: "stroke", paths: ["M12 3v18", "M3 12h18"] },
          },
    ),
  ],
});
