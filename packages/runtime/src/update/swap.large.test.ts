import { rm } from "node:fs/promises";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { entries, exists, fileText, finished, writeFile } from "../../test/runtime-process.ts";
import { platform, publish, writeStage } from "../../test/update-release.ts";
import { index, lines, newFiles, pointer, version, world } from "../../test/update-world.ts";

type World = Effect.Success<ReturnType<typeof world>>;

const oldFiles = {
  "bin/usepico": "old usepico\n",
  "bin/pico-launcher": "old launcher\n",
  "app/pico.app/Contents/Info.plist": "<plist old/>\n",
};

const daemonPid = (w: World) => w.status().launcher?.daemon?.pid;

const untilReady = (w: World, not?: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 600; tries++) {
      const daemon = w.status().launcher?.daemon;
      if (daemon?.ready === true && daemon.pid !== not) return daemon.pid;
      yield* Effect.sleep("100 millis");
    }
    return yield* Effect.die("pico did not become ready");
  });

// Publishes `version` again from a stage with these files, over what the world published.
const republished = (w: World, files: Readonly<Record<string, string>>) => {
  writeStage(`${w.root}/stage`, files);
  publish(`${w.root}/dist`, version, `${w.root}/stage`);
};

const brokenDaemon = `#!/bin/sh\nshift 4\nfor arg; do [ "$arg" = version ] && echo ${version} && exit 0; [ "$arg" = daemon ] && exit 1; done\nexit 1\n`;

describe("usepico update, the swap", () => {
  it.live(
    "a pointer that names an older version changes nothing: one line, no asset asked, and pico keeps its pid",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        expect((yield* w.run(["start"])).code).toBe(0);
        expect((yield* w.update()).code).toBe(0);
        expect(w.status().running).toBe(version);
        const pid = daemonPid(w);
        writeStage(`${w.root}/older`, newFiles());
        publish(`${w.root}/dist`, "2027.102.0", `${w.root}/older`);
        const asked = w.served.requests.length;

        const run = yield* w.update();
        expect(run.code, run.stderr).toBe(0);
        expect(lines(run.stdout)).toEqual([
          `pico is at ${version}, which is newer than 2027.102.0; nothing changed`,
        ]);
        expect(w.served.requests.slice(asked).map(({ path }) => path)).toEqual([pointer]);
        expect(daemonPid(w)).toBe(pid);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "compares versions as numbers: 2027.102.10 is newer than 2027.102.9",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        const released = (at: string) => {
          writeStage(`${w.root}/stage-${at}`, newFiles({}, at));
          publish(`${w.root}/dist`, at, `${w.root}/stage-${at}`);
        };
        expect((yield* w.run(["start"])).code).toBe(0);
        released("2027.102.9");
        const first = yield* w.update();
        expect(lines(first.stdout).at(-1), first.stderr).toBe(
          "pico updated to 2027.102.9 (from dev)",
        );
        released("2027.102.10");
        const second = yield* w.update();
        expect(lines(second.stdout).at(-1), second.stderr).toBe(
          "pico updated to 2027.102.10 (from 2027.102.9)",
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.live(
    "a connection that sends nothing for a minute ends the download with an error and leaves pico as it was",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        expect((yield* w.run(["start"])).code).toBe(0);
        const pid = daemonPid(w);
        w.served.faults.set(`/${version}/pico-${version}-${platform}.blob`, { kind: "stall" });
        const run = yield* w.update();
        expect(run.code).toBe(1);
        expect(run.stderr).toContain("sent nothing for 1m");
        expect(run.stderr).toContain("check the network and run `usepico update` again");
        expect(daemonPid(w)).toBe(pid);
        expect(yield* exists(`${w.cached}/${version}`)).toBe(false);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "after --download, a daemon killed with SIGKILL comes back as the old version, and the next update finishes from the pointer alone",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        expect((yield* w.run(["start"])).code).toBe(0);
        expect((yield* w.update("--download")).code).toBe(0);
        const pid = daemonPid(w);
        process.kill(pid ?? 0, "SIGKILL");
        yield* untilReady(w, pid);
        expect(w.status()).toMatchObject({ running: "dev", staged: null });
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");
        const asked = w.served.requests.length;

        const run = yield* w.update();
        expect(run.code, run.stderr).toBe(0);
        expect(w.status().running).toBe(version);
        expect(w.served.requests.slice(asked).map(({ path }) => path)).toEqual([pointer]);
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("new usepico\n");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "a new version that does not start, not even restricted, leaves pico on the old version with both old programs back, and exits 1 with the reasons",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        republished(w, newFiles({ "release/pico-runtime": brokenDaemon }));
        expect((yield* w.run(["start"])).code).toBe(0);

        const run = yield* w.update();
        expect(run.code).toBe(1);
        expect(run.stderr).toContain(`${version} did not start`);
        expect(w.status()).toMatchObject({ running: "dev", staged: null });
        expect(w.status().launcher?.daemon?.ready).toBe(true);
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");
        expect(yield* fileText(`${w.home}/bin/pico-launcher`)).toBe("old launcher\n");
        expect(yield* fileText(`${w.home}/app/pico.app/Contents/Info.plist`)).toBe(
          "<plist old/>\n",
        );
        expect(yield* exists(`${w.cached}/old`)).toBe(false);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.live(
    "a version that the launcher refuses to stage puts bin/ and app/ back in the same run, leaves the download whole, and pico keeps its pid",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        republished(w, newFiles({ "release/pico-runtime": "#!/bin/sh\nexit 1\n" }));
        expect((yield* w.run(["start"])).code).toBe(0);
        const pid = daemonPid(w);

        const run = yield* w.update();
        expect(run.code).not.toBe(0);
        expect(daemonPid(w)).toBe(pid);
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");
        expect(yield* fileText(`${w.home}/bin/pico-launcher`)).toBe("old launcher\n");
        expect(yield* fileText(`${w.home}/app/pico.app/Contents/Info.plist`)).toBe(
          "<plist old/>\n",
        );
        expect(yield* entries(`${w.cached}/${version}`)).toEqual([
          "app",
          "bin",
          "index.json.gz",
          "release",
        ]);
        expect(yield* entries(`${w.cached}`)).toEqual([version]);
        expect(yield* fileText(`${w.cached}/${version}/bin/usepico`)).toBe("new usepico\n");
      }).pipe(Effect.scoped),
    180_000,
  );

  // A ps that sees no window on its first call and one on its second: the window opens between the two checks.
  const windowOpensLater = (w: World) =>
    Effect.gen(function* () {
      yield* writeFile(
        `${w.root}/fake-bin/ps`,
        `#!/bin/sh\nn=$(cat "${w.root}/ps-calls" 2>/dev/null || echo 0)\nn=$((n + 1))\necho $n > "${w.root}/ps-calls"\n[ $n -ge 2 ] && echo "${w.home}/app/pico.app/Contents/MacOS/pico"\nexit 0\n`,
      );
      Bun.spawnSync(["chmod", "+x", `${w.root}/fake-bin/ps`]);
      return { PATH: `${w.root}/fake-bin:${Bun.env.PATH ?? ""}` };
    });

  it.live(
    "a window that opens between the two window checks puts bin/ back with app/, and the download is still whole",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        expect((yield* w.run(["start"])).code).toBe(0);
        const pid = daemonPid(w);
        const env = yield* windowOpensLater(w);

        const run = yield* w.run(["update"], { ...w.env, ...env });
        expect(run.code).toBe(1);
        expect(run.stderr).toContain("pico's window was opened while the update ran");
        expect(daemonPid(w)).toBe(pid);
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");
        expect(yield* fileText(`${w.home}/app/pico.app/Contents/Info.plist`)).toBe(
          "<plist old/>\n",
        );
        expect(yield* entries(`${w.cached}/${version}`)).toEqual([
          "app",
          "bin",
          "index.json.gz",
          "release",
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  // The launcher is copied into the home, as an installed pico has it, and named by PICO_LAUNCHER.
  const installedLauncher = (w: World) =>
    Effect.gen(function* () {
      yield* Effect.promise(
        () =>
          Bun.$`rm -f ${w.home}/bin/pico-launcher && cp ${w.binaries.launcher} ${w.home}/bin/pico-launcher`,
      );
      const env = { ...w.env, PICO_LAUNCHER: `${w.home}/bin/pico-launcher` };
      return (args: ReadonlyArray<string>) =>
        finished({ root: w.root, args: ["--home", w.home, ...args], env });
    });

  // An installed pico whose new version brings this launcher script, which may start from the real launcher. The update
  // fails, the old programs are back, and pico runs with a launcher that reports its status.
  const launcherCase = (
    title: string,
    script: (real: string, flag: string) => string,
    pointer: "keeps" | "restarts",
  ) =>
    it.live(
      title,
      () =>
        Effect.gen(function* () {
          const w = yield* world(newFiles(oldFiles));
          const run = yield* installedLauncher(w);
          const started = yield* run(["start"]);
          expect(started.code, started.stderr).toBe(0);
          const pid = daemonPid(w);
          republished(
            w,
            newFiles({ "bin/pico-launcher": script(w.binaries.launcher, `${w.root}/staged`) }),
          );

          const failed = yield* run(["update"]);
          expect(failed.code).toBe(1);
          if (pointer === "keeps") {
            expect(failed.stderr).toContain(`the pico-launcher of ${version} does not work`);
            expect(yield* entries(`${w.cached}/${version}`)).toContain("bin");
            expect(yield* exists(`${w.cached}/old`)).toBe(false);
          }
          expect(w.status().launcher?.daemon?.ready).toBe(true);
          if (pointer === "keeps") expect(daemonPid(w)).toBe(pid);
          expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");
          expect(
            Bun.spawnSync([`${w.home}/bin/pico-launcher`, "status", "--home", w.home]).exitCode,
          ).toBe(0);
          expect(yield* exists(`${w.cached}/old`)).toBe(false);
        }).pipe(Effect.scoped),
      240_000,
    );

  launcherCase(
    "a new launcher that cannot even report its status is put back before anything stops, and pico keeps its pid",
    () => "#!/bin/sh\nexit 1\n",
    "keeps",
  );
  launcherCase(
    "a new launcher that stages but then cannot supervise is put back, and pico runs",
    (real) => `#!/bin/sh\ncase "$1" in status|stage) exec "${real}" "$@";; esac\nexit 1\n`,
    "restarts",
  );
  launcherCase(
    "a new launcher that stages and then cannot report its status is put back, and pico runs",
    (real, flag) =>
      `#!/bin/sh\ncase "$1" in stage) touch "${flag}"; exec "${real}" "$@";; status) [ -e "${flag}" ] && exit 1; exec "${real}" "$@";; esac\nexit 1\n`,
    "restarts",
  );

  it.live(
    "a new launcher whose status this version cannot read is refused before anything changes, and a stopped pico is not said to keep running",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        const run = yield* installedLauncher(w);
        republished(w, newFiles({ "bin/pico-launcher": "#!/bin/sh\necho nothing\n" }));

        const stopped = yield* run(["update"]);
        expect(stopped.code).toBe(1);
        expect(stopped.stderr).toContain(`the pico-launcher of ${version} does not work`);
        expect(stopped.stderr).not.toContain("keeps running");
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");

        expect((yield* run(["start"])).code).toBe(0);
        const running = yield* run(["update"]);
        expect(running.code).toBe(1);
        expect(running.stderr).toContain("pico was not updated and keeps running");
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");
      }).pipe(Effect.scoped),
    240_000,
  );

  // A new launcher that breaks the way back too: bin/usepico becomes a folder with a file in it, which the old program
  // cannot be renamed onto.
  const breaksWayBack = (w: World, on: "stage" | "start") =>
    `#!/bin/sh\ncase "$1" in status${on === "start" ? "|stage" : ""}) exec "${w.binaries.launcher}" "$@";; esac\nrm -rf "${w.home}/bin/usepico"; mkdir "${w.home}/bin/usepico"; touch "${w.home}/bin/usepico/x"; exit 1\n`;

  const wayBackFails = (title: string, script: (w: World) => string, running: boolean) =>
    it.live(
      title,
      () =>
        Effect.gen(function* () {
          const w = yield* world(newFiles(oldFiles));
          const run = yield* installedLauncher(w);
          if (running) expect((yield* run(["start"])).code).toBe(0);
          republished(
            w,
            newFiles({
              "bin/pico-launcher": script(w),
              ...(running ? { "release/pico-runtime": brokenDaemon } : {}),
            }),
          );

          const failed = yield* run(["update"]);
          expect(failed.code).toBe(1);
          expect(failed.stderr).toContain("could not put back the old files of pico");
          expect(failed.stderr).toContain(`the old files are in ${w.cached}/old`);
          expect(failed.stderr).toContain("the next `usepico update` puts them back");
          expect(yield* exists(`${w.cached}/old/bin/usepico`)).toBe(true);
          if (running) {
            yield* untilReady(w);
            expect(w.status()).toMatchObject({ running: "dev" });
          }

          yield* Effect.promise(() =>
            rm(`${w.home}/bin/usepico`, { recursive: true, force: true }),
          );
          const working = `#!/bin/sh\nexec "${w.binaries.launcher}" "$@"\n`;
          republished(w, newFiles({ "bin/pico-launcher": working }));
          const again = yield* run(["update"]);
          expect(again.code, again.stderr).toBe(0);
          expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("new usepico\n");
          expect(yield* fileText(`${w.home}/bin/pico-launcher`)).toBe(working);
          if (running) expect(w.status().running).toBe(version);
          expect(yield* exists(`${w.cached}/old`)).toBe(false);
          expect(yield* exists(`${w.cached}/${version}.partial`)).toBe(false);
        }).pipe(Effect.scoped),
      240_000,
    );

  wayBackFails(
    "an update that fails and cannot put the old files back says what is left and where, and keeps them",
    (w) => breaksWayBack(w, "stage"),
    false,
  );
  wayBackFails(
    "a restart that fails and whose way back fails says what is left and where, and keeps the old files",
    (w) => breaksWayBack(w, "start"),
    true,
  );

  it.live(
    "bin/ and app/ are the new version's when pico-launcher is told to stage",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        const run = yield* installedLauncher(w);
        expect((yield* run(["start"])).code).toBe(0);
        const seen = `${w.root}/seen-at-stage`;
        republished(
          w,
          newFiles({
            "bin/pico-launcher": `#!/bin/sh\ncase "$1" in stage) echo "$(cat "${w.home}/bin/usepico")|$(cat "${w.home}/app/pico.app/Contents/Info.plist")" > "${seen}";; esac\nexec "${w.binaries.launcher}" "$@"\n`,
          }),
        );
        const done = yield* run(["update"]);
        expect(done.code, done.stderr).toBe(0);
        expect(yield* fileText(seen)).toBe("new usepico|<plist new/>\n");
      }).pipe(Effect.scoped),
    240_000,
  );

  // The command is a child of something that dies: its stdout is a pipe that the test closes, and the command is killed.
  const orphaned = (w: World, stopsAt: string) =>
    Effect.gen(function* () {
      const child = Bun.spawn([w.binaries.pico, "--home", w.home, "update"], {
        cwd: w.root,
        detached: true,
        stdin: Bun.file("/dev/null"),
        stdout: "pipe",
        stderr: "pipe",
        env: { ...Bun.env, HOME: w.root, ...w.env },
      });
      const reader = child.stdout.getReader();
      let seen = "";
      const decoder = new TextDecoder();
      while (!seen.includes(stopsAt)) {
        const { done, value } = yield* Effect.promise(() => reader.read());
        if (done) break;
        seen += decoder.decode(value);
      }
      process.kill(-child.pid, "SIGKILL");
      yield* Effect.promise(() => reader.cancel());
      yield* Effect.promise(() => child.stderr.cancel());
      yield* Effect.promise(() => child.exited);
    });

  it.live(
    "a command whose caller dies right after the helper starts, and one whose caller dies when pico stops, still end with pico on the new version",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        expect((yield* w.run(["start"])).code).toBe(0);
        expect((yield* w.update("--download")).code).toBe(0);
        yield* orphaned(w, "replacing");
        for (let tries = 0; tries < 600 && w.status().running !== version; tries++)
          yield* Effect.sleep("100 millis");
        expect(w.status().running).toBe(version);
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("new usepico\n");

        const again = yield* world(newFiles(oldFiles));
        expect((yield* again.run(["start"])).code).toBe(0);
        expect((yield* again.update("--download")).code).toBe(0);
        yield* orphaned(again, "stopping pico");
        for (let tries = 0; tries < 600 && again.status().running !== version; tries++)
          yield* Effect.sleep("100 millis");
        expect(again.status().running).toBe(version);
        for (let tries = 0; tries < 300 && (yield* exists(again.cached)); tries++)
          yield* Effect.sleep("100 millis");
        expect(yield* exists(again.cached)).toBe(false);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.live(
    "a helper handed a version installs that one only: another download is left alone, a gone one exits 1 and says to run it again, the version pico already has exits 0 with a line, and it repeats the pico.toml check",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        expect((yield* w.run(["start"])).code).toBe(0);
        expect((yield* w.update("--download")).code).toBe(0);
        const pid = daemonPid(w);

        const gone = yield* w.run(["update", "--handed-over", "2027.102.9"], w.env);
        expect(gone.code).toBe(1);
        expect(gone.stderr).toContain("the download of 2027.102.9 is gone");
        expect(gone.stderr).toContain("run `usepico update` again");
        expect(daemonPid(w)).toBe(pid);
        expect(yield* exists(`${w.cached}/${version}`)).toBe(true);

        const there = yield* w.run(["update", "--handed-over", "dev"], w.env);
        expect(there.code).toBe(0);
        expect(lines(there.stdout)).toEqual(["pico is already at dev"]);

        yield* writeFile(`${w.home}/user/pico.toml`, "[plugins\n");
        const refused = yield* w.run(["update", "--handed-over", version], w.env);
        expect(refused.code).toBe(78);
        expect(daemonPid(w)).toBe(pid);
        expect(yield* exists(`${w.cached}/${version}`)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a damaged index is never kept: one answer that is not an index fails the run, and the next run fetches it again",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        w.served.faults.set(index, { kind: "garbage", once: true });
        const bad = yield* w.update("--download");
        expect(bad.code).toBe(1);
        expect(bad.stderr).toContain("the index: cannot be read");
        expect(yield* exists(`${w.cached}/${version}.partial/index.json.gz`)).toBe(false);

        yield* writeFile(`${w.cached}/${version}.partial/index.json.gz`, "not an index");
        const good = yield* w.update("--download");
        expect(good.code, good.stderr).toBe(0);
        expect(yield* exists(`${w.cached}/${version}`)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a pico.toml with a syntax error stops the new path with exit 78 before anything stops, and keeps the download",
    () =>
      Effect.gen(function* () {
        const w = yield* world(newFiles(oldFiles));
        expect((yield* w.run(["start"])).code).toBe(0);
        const pid = daemonPid(w);
        yield* writeFile(`${w.home}/user/pico.toml`, "[plugins\n");

        const run = yield* w.update();
        expect(run.code).toBe(78);
        expect(run.stderr).toContain("pico was not updated and keeps running");
        expect(daemonPid(w)).toBe(pid);
        expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("old usepico\n");
        expect(yield* exists(`${w.cached}/${version}`)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "with pico stopped and the version staged, a second update says so and asks for the pointer only",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        expect((yield* w.update()).code).toBe(0);
        const asked = w.served.requests.length;
        const again = yield* w.update();
        expect(
          again.code,
          again.stderr +
            again.stdout +
            (yield* fileText(`${w.home}/logs/launcher.log`).pipe(
              Effect.orElseSucceed(() => "nolog"),
            )),
        ).toBe(0);
        expect(lines(again.stdout)).toEqual([
          `pico is not running for ${w.home}; the next \`usepico start\` runs ${version}`,
        ]);
        expect(w.served.requests.slice(asked).map(({ path }) => path)).toEqual([pointer]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "starting, restarting and status ask the update server for nothing",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        for (const command of ["start", "restart", "status"])
          expect((yield* w.run([command], w.env)).code).toBe(0);
        expect(w.served.requests).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  describe("what an earlier update left behind", () => {
    // pico stopped, `version` staged, so that it is the version that starts next.
    const staged = Effect.gen(function* () {
      const w = yield* world(newFiles(oldFiles));
      expect((yield* w.update()).code).toBe(0);
      return w;
    });

    it.live(
      "when its version starts next, its old files are finished with: the new bin/ stays and nothing is left",
      () =>
        Effect.gen(function* () {
          const w = yield* staged;
          yield* writeFile(`${w.cached}/old/bin/usepico`, "old usepico\n");
          yield* writeFile(`${w.cached}/${version}.partial/index.json.gz`, "x");
          const run = yield* w.update("--download");
          expect(run.code, run.stderr).toBe(0);
          expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("new usepico\n");
          expect(yield* exists(w.cached)).toBe(false);
        }).pipe(Effect.scoped),
      120_000,
    );

    it.live(
      "when another version is what starts, the old files go back, with their contents",
      () =>
        Effect.gen(function* () {
          const w = yield* world(newFiles(oldFiles));
          yield* writeFile(`${w.cached}/old/bin/usepico`, "put back usepico\n");
          yield* writeFile(`${w.cached}/old/bin/usepico.copy`, "half a copy");
          yield* writeFile(`${w.cached}/old/app/pico.app/Contents/Info.plist`, "<plist back/>\n");
          yield* writeFile(`${w.cached}/2027.101.9.partial/index.json.gz`, "x");
          const run = yield* w.update("--download");
          expect(run.code, run.stderr).toBe(0);
          expect(yield* fileText(`${w.home}/bin/usepico`)).toBe("put back usepico\n");
          expect(yield* exists(`${w.home}/bin/usepico.copy`)).toBe(false);
          expect(yield* fileText(`${w.home}/app/pico.app/Contents/Info.plist`)).toBe(
            "<plist back/>\n",
          );
          expect(yield* entries(w.cached)).toEqual([version]);
        }).pipe(Effect.scoped),
      120_000,
    );

    for (const open of [true, false])
      it.live(
        `with the window ${open ? "open" : "closed"}, the app that an update moved in ${open ? "stays where it is" : "goes back"}`,
        () =>
          Effect.gen(function* () {
            const w = yield* world(newFiles(oldFiles));
            yield* writeFile(`${w.cached}/old/app/pico.app/Contents/Info.plist`, "<plist back/>\n");
            yield* writeFile(`${w.cached}/2027.101.9.partial/index.json.gz`, "x");
            const env = open
              ? yield* Effect.gen(function* () {
                  yield* writeFile(
                    `${w.root}/fake-bin/ps`,
                    `#!/bin/sh\necho "${w.home}/app/pico.app/Contents/MacOS/pico"\n`,
                  );
                  Bun.spawnSync(["chmod", "+x", `${w.root}/fake-bin/ps`]);
                  return { PATH: `${w.root}/fake-bin:${Bun.env.PATH ?? ""}` };
                })
              : {};
            const run = yield* w.run(["update", "--download"], { ...w.env, ...env });
            expect(run.code, run.stderr).toBe(0);
            expect(yield* fileText(`${w.home}/app/pico.app/Contents/Info.plist`)).toBe(
              open ? "<plist old/>\n" : "<plist back/>\n",
            );
          }).pipe(Effect.scoped),
        120_000,
      );

    it.live(
      "a folder that a kill left half removed is removed by the next run, also when nothing is downloaded",
      () =>
        Effect.gen(function* () {
          const w = yield* staged;
          yield* writeFile(`${w.cached}/2027.101.9.removing/x`, "x");
          const run = yield* w.update();
          expect(run.code, run.stderr).toBe(0);
          expect(yield* exists(w.cached)).toBe(false);
        }).pipe(Effect.scoped),
      120_000,
    );
  });
});
