import * as Redacted from "effect/Redacted";
import type * as Html from "effect/ui/html/Html";
import { correction, generate } from "lean-qr";
import { toSvgPath } from "lean-qr/extras/svg";
import styles from "./phones.module.css";

const quietZone = 4;
const modulePixels = 4;

// Black on white in the dark theme too, because many readers find no code in light on dark.
export const qrCode = <M>(h: Html.H<M>, link: Redacted.Redacted) => {
  const code = generate(Redacted.value(link), { minCorrectionLevel: correction.M });
  const span = code.size + quietZone * 2;
  return h.svg
    .class(styles.code)
    .attrs({
      role: "img",
      "aria-label": "Pairing QR code",
      viewBox: `${-quietZone} ${-quietZone} ${span} ${span}`,
      width: `${span * modulePixels}`,
      "shape-rendering": "crispEdges",
    })
    .children(
      h.rect.attrs({
        x: `${-quietZone}`,
        y: `${-quietZone}`,
        width: `${span}`,
        height: `${span}`,
        fill: "#fff",
      }),
      h.path.attrs({ d: toSvgPath(code), fill: "#000" }),
    );
};
