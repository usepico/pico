import { inSession, type PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T7F1";
const composer = (selector: string) => inSession(session, selector);
const picker = '[role="dialog"][aria-label="Model"]';

export const modelsUi: PluginShots = {
  plugin: "models-ui",
  prepare: (scene) => scene.chat(session, "Which tests cover the invoice service?"),
  shots: [
    {
      name: "picker",
      session,
      act: async (page) => {
        await page.locator(composer('button[aria-label^="Model: "]')).click();
        await page.getByRole("combobox", { name: "Search models" }).fill("fable");
        await page.getByRole("option", { name: /Haiku/ }).waitFor({ state: "detached" });
        // The popup's height settles a few frames after the list narrows, and a picture taken before is 1 px off.
        await page.waitForFunction(
          (selector) =>
            new Promise<boolean>((done) => {
              let height = -1;
              let still = 0;
              const look = () => {
                const now = document.querySelector(selector)?.getBoundingClientRect().height ?? -1;
                still = now === height ? still + 1 : 0;
                height = now;
                if (still >= 20) done(true);
                else requestAnimationFrame(look);
              };
              look();
            }),
          picker,
        );
      },
      wait: picker,
      shoot: [picker, composer('[data-testid="composer-ui/row"]')],
    },
  ],
};
