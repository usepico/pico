import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { ImagesApi } from "@usepico/images/api";
import { colours, drawn, plain } from "@usepico/images/testing";
import { called, imagesIn, resultsIn, said } from "@usepico/pi/testing";
import { type ExposedTool, ToolsApi } from "@usepico/tools/api";
import { SessionId } from "@usepico/transcript/api";
import { ask, runEnds, S1, toolResults, until, warningsInto, withKernel } from "../test/tools.ts";

const CameraApi = Plugin.api("acme/camera", {
  actions: {
    shoot: Action.command({
      description: "Take a photo.",
      input: Schema.Struct({
        of: Schema.Literals(["printer", "nothing", "a broken lens"]),
        session: SessionId,
      }),
      output: Schema.Json,
    }),
  },
});

const cameraTool = (tool: string, more: Partial<ExposedTool>): ExposedTool => ({
  tool,
  action: CameraApi.actions.shoot.name,
  mode: "eager",
  context: ["session"],
  imagesField: "photos",
  ...more,
});

// acme/camera adds one image to pico/images for a photo of the printer, answers no photos field for
// one of nothing, and a photos field that holds no references for one of a broken lens.
const camera = Plugin.define(CameraApi, {
  requires: [ImagesApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) =>
          Effect.succeed({
            ...exposed,
            groups: [
              ...exposed.groups,
              {
                group: "camera",
                description: "Takes photos.",
                tools: [
                  cameraTool("shoot", { outputField: "text" }),
                  cameraTool("shoot_json", {}),
                  cameraTool("shoot_later", { outputField: "text", mode: "deferred" }),
                ],
              },
            ],
          }),
        { stage: "extend" },
      );
      return {
        shoot: {
          run: ({ of, session }) =>
            Effect.gen(function* () {
              const answer = { text: `a photo of ${of}`, lens: "wide" };
              if (of === "nothing") return answer;
              if (of === "a broken lens") return { ...answer, photos: ["blur"] };
              const data = yield* drawn(plain(40, 30));
              const photo = yield* Actions.call(ImagesApi.actions.add, { session, data });
              return { ...answer, photos: [photo] };
            }),
        },
      };
    }),
});

describe("a tool with an images field", () => {
  it.effect(
    "shows the model the images its output refers to after the text, called directly or through tool_run, and stores the references beside the output without the field",
    () =>
      Effect.gen(function* () {
        const { result: entries, bodies } = yield* withKernel(
          [
            [
              called("call_1", "shoot", { of: "printer" }),
              called("call_2", "shoot_json", { of: "printer" }),
              called("call_3", "tool_run", { name: "shoot_later", args: { of: "printer" } }),
              called("call_4", "shoot", { of: "nothing" }),
            ],
            [said("好")],
          ],
          [camera],
          Effect.andThen(ask("拍一下打印机"), until(S1, runEnds(1))),
        );
        const sent = imagesIn(bodies[1]);
        const [{ data, hash } = expect.fail("no image was sent")] = sent;
        expect(sent).toStrictEqual(
          ["call_1", "call_2", "call_3"].map((call) => ({ call, mime: "image/png", data, hash })),
        );
        expect(yield* colours(data, 1)).toStrictEqual([[51, 102, 204, 255]]);
        const images = [{ session: S1, hash, mime: "image/png", width: 40, height: 30 }];
        const action = "acme/camera/shoot";
        const text = "a photo of printer";
        const json = `{"text":"${text}","lens":"wide"}`;
        expect(toolResults(entries)).toStrictEqual([
          { call: "call_1", failed: false, text, action, output: { lens: "wide" }, images },
          {
            call: "call_2",
            failed: false,
            text: json,
            action,
            output: { text, lens: "wide" },
            images,
          },
          { call: "call_3", failed: false, text, action, output: { lens: "wide" }, images },
          {
            call: "call_4",
            failed: false,
            text: "a photo of nothing",
            action,
            output: { lens: "wide" },
          },
        ]);
        expect(resultsIn(bodies[1]).map(({ text }) => text)).toStrictEqual([
          text,
          json,
          text,
          "a photo of nothing",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a call whose field holds no references without images, and logs one warning",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const { result: entries, bodies } = yield* withKernel(
          [
            [
              called("call_1", "shoot", { of: "a broken lens" }),
              called("call_2", "shoot", { of: "a broken lens" }),
              called("call_3", "shoot_json", { of: "nothing" }),
            ],
            [said("好")],
          ],
          [camera],
          Effect.andThen(ask("拍一下打印机"), until(S1, runEnds(1))),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(toolResults(entries).slice(0, 2)).toStrictEqual(
          ["call_1", "call_2"].map((call) => ({
            call,
            failed: false,
            text: "a photo of a broken lens",
            action: "acme/camera/shoot",
            output: { lens: "wide", photos: ["blur"] },
          })),
        );
        expect(imagesIn(bodies[1])).toStrictEqual([]);
        expect(warnings).toStrictEqual([
          "the tool shoot of acme/camera/shoot answered no image references in the field photos: the model sees no image",
        ]);
      }).pipe(Effect.scoped),
  );
});
