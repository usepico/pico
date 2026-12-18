import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { withUi, withWarnings } from "../test/ui.ts";

const view = (name: string, title: string) => ({
  title,
  call: { action: `acme/${name}/view`, input: {} },
});

const inspector = {
  title: "Inspector",
  call: { action: "acme/beta/inspect", input: {} },
  kind: "tool",
  label: "acme/beta/title",
};

const views = Actions.call(UiApi.actions.list, {});

describe("pico/ui/list", () => {
  it.effect("starts without pico/server, and answers no views when no plugin adds one", () =>
    withUi(
      [],
      Effect.map(views, (answered) => expect(answered).toStrictEqual([])),
    ),
  );

  it.effect(
    "answers the views every plugin adds, in plugin-name order, with a view's kind and label only when its plugin gives them",
    () =>
      withUi(
        ["beta", "alpha"],
        Effect.map(views, (answered) =>
          expect(answered).toStrictEqual([view("alpha", "Alpha"), view("beta", "Beta"), inspector]),
        ),
      ),
  );

  it.effect(
    "skips a views handler that fails or returns a value the schema rejects, and keeps the views the other plugins add",
    () =>
      withWarnings(withUi(["alpha", "beta", "broken-views", "rejected-views"], views)).pipe(
        Effect.map(([answered, warnings]) => {
          expect(answered).toStrictEqual([view("alpha", "Alpha"), view("beta", "Beta"), inspector]);
          expect(warnings).toStrictEqual([
            {
              message:
                "the pico/ui/views handler of acme/broken-views failed; the hook goes on without it",
              cause: "the views of this plugin are unavailable",
            },
            {
              message:
                "the pico/ui/views handler of acme/rejected-views failed; the hook goes on without it",
              cause: expect.stringContaining("does not match the hook's value schema"),
            },
            {
              message:
                "the pico/ui/views handler of acme/rejected-views failed; the hook goes on without it",
              cause: expect.stringContaining("does not match the hook's value schema"),
            },
            {
              message:
                "the pico/ui/views handler of acme/rejected-views failed; the hook goes on without it",
              cause: expect.stringContaining("does not match the hook's value schema"),
            },
          ]);
        }),
      ),
  );

  it.effect("runs the views hook again on each call", () =>
    withUi(
      ["shifting-views"],
      Effect.gen(function* () {
        expect(yield* views).toStrictEqual([view("shifting-views", "View 1")]);
        expect(yield* views).toStrictEqual([view("shifting-views", "View 2")]);
      }),
    ),
  );
});
