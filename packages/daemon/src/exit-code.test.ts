import { expect, it } from "vitest";
import { ExitCode } from "./exit-code.ts";

const rustFile = "packages/launcher/src/exit.rs";
const tsFile = "packages/daemon/src/exit-code.ts";

const rustName: Readonly<Record<keyof typeof ExitCode, string>> = {
  ok: "OK",
  failure: "FAILURE",
  restart: "RESTART",
  usage: "USAGE",
  homeLocked: "LOCKED",
  badConfig: "CONFIG",
};

const rustText = await Bun.file(`${import.meta.dirname}/../../../${rustFile}`).text();
const rustCodes = new Map(
  [...rustText.matchAll(/^pub const (\w+): u8 = (\d+);$/gmu)].map(
    ([, name = "", code = ""]) => [name, Number(code)] as const,
  ),
);

it("gives every exit code the same number in pico-launcher and the daemon", () => {
  const problems = [
    ...Object.entries(rustName).flatMap(([ts, rust]) => {
      const code = ExitCode[ts as keyof typeof ExitCode];
      const other = rustCodes.get(rust);
      return other === code
        ? []
        : [`${rust} is ${other ?? "missing"} in ${rustFile}, but ${ts} is ${code} in ${tsFile}`];
    }),
    ...[...rustCodes.keys()]
      .filter((rust) => !Object.values(rustName).includes(rust))
      .map((rust) => `${rust} in ${rustFile} has no counterpart in ${tsFile}`),
  ];
  expect(problems).toEqual([]);
});
