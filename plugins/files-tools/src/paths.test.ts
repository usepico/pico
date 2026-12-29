import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { localOf, placeOf, resolve, shown } from "@usepico/files-tools/paths";

describe("the paths of the files tools", () => {
  it.effect(
    "take a Windows drive path as absolute, in either slash, and give it with forward slashes that .. cannot climb out of",
    () =>
      Effect.gen(function* () {
        const place = yield* placeOf("C:\\Users\\me", "C:\\work\\proj");
        expect(place.cwd).toBe("C:/work/proj");
        expect(yield* resolve(place, "src\\a.ts")).toBe("C:/work/proj/src/a.ts");
        expect(yield* resolve(place, "D:\\other\\..\\b.txt")).toBe("D:/b.txt");
        expect(yield* resolve(place, "e:/x/../../../y")).toBe("e:/y");
        expect(shown(place, "C:/work/proj/src/a.ts")).toBe("src/a.ts");
        expect(shown(place, "C:/work/other/a.ts")).toBe("C:/work/other/a.ts");
        expect(shown({ home: "C:\\h", cwd: "C:/" }, "C:/a.ts")).toBe("a.ts");
      }),
  );

  it.effect("keep a backslash in a POSIX file name", () =>
    Effect.gen(function* () {
      const place = yield* placeOf("/home/me", "/work");
      expect(yield* resolve(place, "a\\b.txt")).toBe("/work/a\\b.txt");
      expect(yield* resolve(place, "/x\\y/./z")).toBe("/x\\y/z");
      expect(yield* resolve(place, "C:/notes.txt")).toBe("/work/C:/notes.txt");
      expect(yield* resolve({ home: "/home/me", cwd: undefined }, "/x")).toBe("/x");
      expect(localOf({ home: "/home/me", cwd: undefined }, "C:/notes.txt")).toBeUndefined();
    }),
  );
});
