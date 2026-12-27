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
  startRefused: "START_REFUSED",
};

const fileText = (file: string) => Bun.file(`${import.meta.dirname}/../../../${file}`).text();

const rustText = await fileText(rustFile);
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
    // The other constants are pico-launcher's own exit codes, such as REJECTED for a stage.
    ...[...rustCodes]
      .filter(([rust]) => !Object.values(rustName).includes(rust))
      .flatMap(([rust, code]) =>
        Object.entries(ExitCode)
          .filter(([, daemonCode]) => daemonCode === code)
          .map(([ts]) => `${rust} is ${code} in ${rustFile}, the number ${ts} has in ${tsFile}`),
      ),
  ];
  expect(problems).toEqual([]);
});

const rustSpawnFile = "packages/launcher/src/daemon.rs";
const tsLifelineFile = "packages/daemon/src/daemon.ts";

const rustPidVariables = [
  ...(await fileText(rustSpawnFile)).matchAll(/\.env\(\s*"(\w+)",\s*std::process::id\(\)/gu),
].map(([, name = ""]) => name);

const tsPidVariable = /^const launcherPidVariable = "(\w+)";$/mu.exec(
  await fileText(tsLifelineFile),
)?.[1];

it("reads the launcher's pid from the variable pico-launcher sets it in", () => {
  const problems =
    rustPidVariables.length === 1 && rustPidVariables[0] === tsPidVariable
      ? []
      : [
          `pico-launcher sets its pid in ${rustPidVariables.join(", ") || "no variable"} in ${rustSpawnFile}, but the daemon reads ${tsPidVariable ?? "no variable"} in ${tsLifelineFile}`,
        ];
  expect(problems).toEqual([]);
});
