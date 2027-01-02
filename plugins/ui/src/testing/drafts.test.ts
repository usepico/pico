import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SessionId } from "@usepico/transcript/api";
import { Drafts } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import { memoryDrafts } from "@usepico/ui/testing";

const [old, fresh] = [
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2"),
];

describe("the drafts of a window without a device, once a draft moved", () => {
  it.effect("attach and discard by the id the draft left reach the draft", () =>
    Effect.gen(function* () {
      const drafts = Context.get(yield* Layer.build(memoryDrafts()), Drafts);
      yield* drafts.begin(old, WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1"));
      yield* drafts.move(old, fresh);
      yield* drafts.attach(old, [new File(["a"], "a.png", { type: "image/png" })]);
      expect((yield* drafts.of(fresh)).images.map(({ name }) => name)).toStrictEqual(["a.png"]);
      expect(yield* drafts.discard(old)).toBe(true);
      expect((yield* drafts.of(fresh)).images).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
