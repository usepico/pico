import type * as Host from "@pico/host";

const stepText = (step: Host.BootStep): string => {
  switch (step._tag) {
    case "ImportDirectory":
      return `importing plugin directory ${step.dir}`;
    case "CheckSettings":
      return "checking plugin settings";
    case "OpenDatabase":
      return "opening pico.db";
    case "SetUp":
      return `setting up ${step.plugin}`;
    case "Stop":
      return `stopping ${step.plugin}`;
    case "Recover":
      return "recovering interrupted runs";
    case "StartWork":
      return "starting background work";
  }
};

const escapes: Readonly<Record<string, string>> = {
  "\\": "\\\\",
  '"': '\\"',
  "\x07": "\\a",
  "\b": "\\b",
  "\f": "\\f",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\v": "\\v",
};

const utf8 = new TextEncoder();

const octal = (char: string) =>
  Array.from(utf8.encode(char), (byte) => `\\${byte.toString(8).padStart(3, "0")}`).join("");

const escaped = (text: string) =>
  text.replace(/[\\"\p{Cc}]/gu, (char) => escapes[char] ?? octal(char));

export const bootStepLine = (step: Host.BootStep) =>
  `pico-daemon booting ${escaped(stepText(step))}`;
