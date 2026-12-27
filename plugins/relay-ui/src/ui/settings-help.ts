import type * as Html from "effect/ui/html/Html";
import styles from "./phones.module.css";

const settings = `[plugins."@usepico/relay"]
enabled = true`;

export const settingsHelp = <M>(h: Html.H<M>) => [
  h.p.children("To turn the relay on, user/pico.toml in pico's home must hold these lines:"),
  h.pre.class(styles.settings).children(settings),
  h.p.children(
    "Then restart pico, and set the relay's address, pico/relay/url, in pico's settings.",
  ),
];
