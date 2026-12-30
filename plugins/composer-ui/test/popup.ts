// A popup of a test plugin for the message field: it opens on the @word before the caret, and answers
// each range with the rows a test gives, after the time the test gives.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ComposerUi, PopupHandler, type Opened, type Row } from "@usepico/composer-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const wordsAt = ({ text, caret }: { readonly text: string; readonly caret: number }) => {
  const found = /@[^\s@]*$/u.exec(text.slice(0, caret));
  return found === null
    ? null
    : {
        from: found.index,
        to: caret,
        query: found[0].slice(1),
        next: text.slice(caret, caret + 1),
      };
};

export const choice = (label: string, group?: string): Row => ({
  id: label,
  label,
  text: `[@${label}](mention:acme/words/word?id=${label}) `,
  ...(group === undefined ? {} : { group }),
});

export interface Answer {
  readonly rows: ReadonlyArray<Row>;
  readonly after?: Duration.Input;
}

// `answerOf` decides the answer to each range; `asked` records the ranges the composer asked about.
export const wordsPopup = (
  name: string,
  answerOf: (opened: Opened) => Answer | "never",
  options: { readonly open?: typeof wordsAt } = {},
) => {
  const type = `${name}/popup`;
  const asked: Array<Opened> = [];
  const plugin = UiPlugin.define(UiPlugin.api(name, { features: [PopupHandler(type)] }), {
    features: PopupHandler(type).toLayer({
      open: options.open ?? wordsAt,
      rows: (opened) => {
        asked.push(opened);
        const answer = answerOf(opened);
        return answer === "never"
          ? Stream.never
          : Stream.fromEffect(
              Effect.as(
                answer.after === undefined ? Effect.void : Effect.sleep(answer.after),
                answer.rows,
              ),
            );
      },
    }),
    hooks: [ComposerUi.hooks.popups.on("extend", (all) => [...all, { type: type as never }])],
  });
  return { plugin, asked };
};
