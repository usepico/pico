import { describe, expect, it } from "@effect/vitest";
import { launchFrom } from "@usepico/ui-desktop/home";

const server = (home: string) => ({ _tag: "Home", serverDir: `${home}/data/@usepico/server` });
const noHome = (problem: string) => ({ _tag: "NoHome", problem });

describe("launchFrom", () => {
  it("takes the home from --home <dir> or --home=<dir>, then PICO_HOME, then .pico-next in the user's home directory, USERPROFILE on Windows, and resolves a relative one", () => {
    const user = { HOME: "/users/ada" };
    expect([
      launchFrom(
        ["electron", "dist", "--home", "/homes/a"],
        { PICO_HOME: "/homes/b", ...user },
        "darwin",
      ),
      launchFrom(["electron", "dist", "--home=/homes/a"], user, "darwin"),
      launchFrom(["electron", "dist"], { PICO_HOME: "/homes/b", ...user }, "darwin"),
      launchFrom(["electron", "dist"], { PICO_HOME: "", ...user }, "darwin"),
      launchFrom(["electron", "dist", "--home", "homes/c"], {}, "darwin"),
      launchFrom(["electron", "dist"], { ...user, USERPROFILE: "/users/bea" }, "linux"),
      launchFrom(["electron", "dist"], { ...user, USERPROFILE: "/users/bea" }, "win32"),
    ]).toStrictEqual([
      server("/homes/a"),
      server("/homes/a"),
      server("/homes/b"),
      server("/users/ada/.pico-next"),
      server(`${process.cwd()}/homes/c`),
      server("/users/ada/.pico-next"),
      server("/users/bea/.pico-next"),
    ]);
  });

  it("names the problem, as the pico launcher does, when neither --home, PICO_HOME nor the user's home directory is set, or --home is malformed", () => {
    expect([
      launchFrom(["electron", "dist"], {}, "darwin"),
      launchFrom(["electron", "dist"], { PICO_HOME: "", HOME: "" }, "darwin"),
      launchFrom(["electron", "dist", "--home"], { PICO_HOME: "/homes/b" }, "darwin"),
      launchFrom(["electron", "dist", "--home", "--background"], {}, "darwin"),
      launchFrom(["electron", "dist", "--home=/a", "--home", "/b"], {}, "darwin"),
      launchFrom(["electron", "dist", "--", "--home", "/a"], {}, "darwin"),
    ]).toStrictEqual([
      noHome("could not find a home: pass --home <dir> or set PICO_HOME"),
      noHome("could not find a home: pass --home <dir> or set PICO_HOME"),
      noHome("option '--home' requires an argument"),
      noHome("option '--home' requires an argument"),
      noHome("option '--home' cannot be given twice"),
      noHome("could not find a home: pass --home <dir> or set PICO_HOME"),
    ]);
  });
});
