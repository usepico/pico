import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { entries, fileText, finished, removed, tempDir, writeFile } from "./runtime-process.ts";
import type { Built } from "./rust-binaries.ts";

const cargo = (root: string) => `#!/bin/sh
echo build >> "${root}/cargo-calls"
. "${root}/during-build"
if grep -q broken packages/launcher/src/main.rs; then echo "error: broken source" >&2; exit 101; fi
mkdir -p target/debug
for name in usepico pico-launcher; do
  cat packages/launcher/src/main.rs packages/launcher/src/.part.rs .cargo/config.toml rust-toolchain.toml > "target/debug/$name" 2>/dev/null
  echo "{\\"target\\":{\\"name\\":\\"$name\\"},\\"executable\\":\\"$PWD/target/debug/$name\\"}"
done
`;

const rustc = (root: string) => `#!/bin/sh
cat "${root}/rustc/$(cat rust-toolchain.toml 2>/dev/null || echo default)"
`;

const request = `
import { builtFrom } from ${JSON.stringify(`${import.meta.dirname}/rust-binaries.ts`)};
console.log(JSON.stringify(builtFrom(process.argv.at(-1))));
`;

const answer = (stdout: string) => JSON.parse(stdout) as Built;

const withFakeCargo = Effect.gen(function* () {
  const root = yield* tempDir;
  yield* writeFile(`${root}/bin/cargo`, cargo(root));
  yield* writeFile(`${root}/bin/rustc`, rustc(root));
  yield* writeFile(`${root}/rustc/default`, "rustc 1.0.0");
  yield* writeFile(`${root}/cargo-calls`, "");
  yield* writeFile(`${root}/during-build`, "");
  yield* writeFile(`${root}/tmp/.keep`, "");
  Bun.spawnSync(["chmod", "+x", `${root}/bin/cargo`, `${root}/bin/rustc`]);
  const cache = `${root}/tmp/pico-test-binaries-${process.getuid?.()}`;
  const ask = (checkout: string) =>
    finished({
      runtime: [process.execPath, "-e", request],
      args: [`${root}/${checkout}`],
      root,
      env: { PATH: `${root}/bin:${Bun.env.PATH ?? ""}`, TMPDIR: `${root}/tmp` },
    });
  return {
    root,
    cache,
    ask,
    checkout: (name: string, source: string) =>
      Effect.all([
        writeFile(`${root}/${name}/Cargo.toml`, "[workspace]"),
        writeFile(`${root}/${name}/Cargo.lock`, ""),
        writeFile(`${root}/${name}/packages/launcher/src/main.rs`, source),
      ]),
    binaries: (checkout: string) =>
      Effect.gen(function* () {
        const { code, stdout, stderr } = yield* ask(checkout);
        expect(code, stderr).toBe(0);
        return answer(stdout);
      }),
    builds: Effect.map(fileText(`${root}/cargo-calls`), (calls) => calls.split("\n").length - 1),
  };
});

const contents = ({ pico, launcher }: Built) => Effect.all([fileText(pico), fileText(launcher)]);

describe("the usepico and pico-launcher that tests share", () => {
  it.live(
    "are built once for every checkout with the same Rust sources and compiler, and again for an edit or another compiler",
    () =>
      Effect.gen(function* () {
        const { root, checkout, binaries, builds } = yield* withFakeCargo;
        yield* checkout("one", "v1");
        yield* checkout("two", "v1");
        const first = yield* binaries("one");
        expect(yield* contents(first)).toEqual(["v1", "v1"]);
        expect(yield* binaries("two")).toEqual(first);
        expect(yield* builds).toBe(1);

        yield* checkout("two", "v2");
        expect(yield* contents(yield* binaries("two"))).toEqual(["v2", "v2"]);
        expect(yield* builds).toBe(2);
        yield* checkout("two", "v1");
        expect(yield* binaries("two")).toEqual(first);
        expect(yield* builds).toBe(2);

        yield* writeFile(`${root}/rustc/default`, "rustc 1.0.1");
        yield* binaries("one");
        expect(yield* builds).toBe(3);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "are built with the checkout's hidden Rust files, Cargo config and toolchain, and again when one of them changes",
    () =>
      Effect.gen(function* () {
        const { root, checkout, binaries, builds } = yield* withFakeCargo;
        yield* checkout("one", "v1 ");
        yield* writeFile(`${root}/rustc/pinned`, "rustc 1.0.0");
        yield* binaries("one");
        const add = (path: string, text: string) =>
          Effect.andThen(
            writeFile(`${root}/one/${path}`, text),
            Effect.flatMap(binaries("one"), contents),
          );
        expect(yield* add("packages/launcher/src/.part.rs", "part ")).toEqual([
          "v1 part ",
          "v1 part ",
        ]);
        expect(yield* add(".cargo/config.toml", "config ")).toEqual([
          "v1 part config ",
          "v1 part config ",
        ]);
        expect(yield* add("rust-toolchain.toml", "pinned")).toEqual([
          "v1 part config pinned",
          "v1 part config pinned",
        ]);
        expect(yield* builds).toBe(4);

        yield* writeFile(`${root}/rustc/pinned`, "rustc 1.0.1");
        yield* binaries("one");
        expect(yield* builds).toBe(5);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "are built from the sources as they were asked for, though an edit lands during the build",
    () =>
      Effect.gen(function* () {
        const { root, checkout, binaries } = yield* withFakeCargo;
        yield* checkout("one", "v1");
        yield* checkout("two", "v1");
        yield* writeFile(
          `${root}/during-build`,
          `printf v2 > "${root}/one/packages/launcher/src/main.rs"`,
        );
        yield* binaries("one");
        expect(yield* contents(yield* binaries("two"))).toEqual(["v1", "v1"]);
        expect(yield* contents(yield* binaries("one"))).toEqual(["v2", "v2"]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "are built once when two processes ask at the same time, and both processes get them",
    () =>
      Effect.gen(function* () {
        const { root, checkout, binaries, builds } = yield* withFakeCargo;
        yield* checkout("one", "v1");
        yield* writeFile(`${root}/during-build`, "sleep 1");
        const both = yield* Effect.all([binaries("one"), binaries("one")], { concurrency: 2 });
        expect(yield* Effect.forEach(both, contents)).toEqual([
          ["v1", "v1"],
          ["v1", "v1"],
        ]);
        expect(yield* builds).toBe(1);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "are built again when either one is gone",
    () =>
      Effect.gen(function* () {
        const { checkout, binaries, builds } = yield* withFakeCargo;
        yield* checkout("one", "v1");
        const first = yield* binaries("one");
        yield* removed(first.launcher);
        expect(yield* contents(yield* binaries("one"))).toEqual(["v1", "v1"]);
        yield* removed(first.pico);
        expect(yield* contents(yield* binaries("one"))).toEqual(["v1", "v1"]);
        expect(yield* builds).toBe(3);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "are missing after a failed build, which shows cargo's error, leaves none of its files and is tried again by the next request",
    () =>
      Effect.gen(function* () {
        const { cache, checkout, ask, builds } = yield* withFakeCargo;
        yield* checkout("one", "broken");
        for (const tries of [1, 2]) {
          const failed = yield* ask("one");
          expect(failed.code).toBe(1);
          expect(failed.stderr).toContain("error: broken source");
          expect(yield* builds).toBe(tries);
        }
        const left = yield* entries(cache, { recursive: true });
        expect(left.filter((path) => path.endsWith("main.rs"))).toEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "are refused from a cache directory that other users can reach, naming it",
    () =>
      Effect.gen(function* () {
        const { cache, checkout, ask, builds } = yield* withFakeCargo;
        yield* checkout("one", "v1");
        yield* writeFile(`${cache}/planted`, "");
        Bun.spawnSync(["chmod", "755", cache]);
        const refused = yield* ask("one");
        expect(refused.code).toBe(1);
        expect(refused.stderr).toContain(`bad ownership or modes for directory ${cache}`);
        expect(yield* builds).toBe(0);
      }).pipe(Effect.scoped),
    60_000,
  );
});
