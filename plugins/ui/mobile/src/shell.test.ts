import { expect, it } from "@effect/vitest";
import shell, { contentSecurityPolicy } from "@usepico/ui-mobile/shell";

it("lets the page pico builds frame the frame document at the root of the app's origin, and no other address, which the page the app comes with cannot do", async () => {
  const html = await shell.html({ id: "0123456789ab", plugins: [] });
  expect(html).toContain("frame-src app://pico/frame.html");
  expect(html.match(/frame-src [^;"]*/gu)).toStrictEqual(["frame-src app://pico/frame.html"]);
  expect(contentSecurityPolicy).not.toContain("frame-src");
  expect(shell.files["frame.html"]).toBe(
    Bun.resolveSync("@usepico/ui/frame.html", import.meta.dirname),
  );
});
