import { expect, it } from "@effect/vitest";
import shell from "@usepico/ui-desktop/shell";

const policyOf = (html: string) =>
  Object.fromEntries(
    (/http-equiv="Content-Security-Policy" content="([^"]*)"/u.exec(html)?.[1] ?? "")
      .split("; ")
      .map((directive) => [directive.split(" ")[0], directive.split(" ").slice(1)]),
  );

it("lets the window's page frame the one frame document of its own id, and no other address", async () => {
  const html = await shell.html({ id: "0123456789ab", plugins: [] });
  expect(policyOf(html)["frame-src"]).toStrictEqual(["app://pico/0123456789ab/frame.html"]);
  expect(shell.files["frame.html"]).toBe(
    Bun.resolveSync("@usepico/ui/frame.html", import.meta.dirname),
  );
});
