// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import type * as Schema from "effect/Schema";
import { fakeDaemon, sha256, shown, snapshot } from "../test/daemon.tsx";

const root = { action: "acme/app/root", input: {} };
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6YQAAAABJRU5ErkJggg==";

const image = (sha: string, action: string, alt: string) => ({
  t: "Image",
  p: { src: { sha256: sha, fetch: { action, input: {} } }, alt, width: 1, height: 1 },
});

const daemonWith = async (actions: Parameters<typeof fakeDaemon>[0]) => {
  const daemon = fakeDaemon(actions);
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  return { daemon, screen };
};

const answer = (output: Schema.Json) => () => ({ _tag: "Success" as const, output });

const fetched = (calls: ReadonlyArray<{ readonly action: string }>, action: string) =>
  calls.filter((call) => call.action === action).length;

it("shows a fetched Image's data: URI once its SHA-256 matches, and fetches it once per SHA-256", async () => {
  const { daemon, screen } = await daemonWith({ "fixture/app/image": answer(png) });
  const sha = await sha256(png);
  daemon.send(
    root.action,
    snapshot(
      image(sha, "fixture/app/image", "fixture image"),
      image(sha, "fixture/app/image", "fixture image again"),
    ),
  );
  await vi.waitFor(() =>
    expect(
      [...screen.container.querySelectorAll("img")].map((img) => [
        img.getAttribute("alt"),
        img.getAttribute("src"),
      ]),
    ).toEqual([
      ["fixture image", png],
      ["fixture image again", png],
    ]),
  );
  expect(fetched(daemon.calls, "fixture/app/image")).toBe(1);
  screen.unmount();
});

it("renders a placeholder, and no image, in place of a fetched Image whose SHA-256 differs, whose fetch answers no data: URI or no text, or whose fetch fails, and the nodes beside it", async () => {
  const notData = "https://example.com/a.png";
  const { daemon, screen } = await daemonWith({
    "fixture/app/image": answer(png),
    "fixture/app/link": answer(notData),
    "fixture/app/number": answer(7),
  });
  daemon.send(
    root.action,
    snapshot(
      image(await sha256("something else"), "fixture/app/image", "wrong hash"),
      image(await sha256(notData), "fixture/app/link", "a link"),
      image(await sha256("7"), "fixture/app/number", "a number"),
      image(await sha256(png), "fixture/app/missing", "failing fetch"),
      "sibling",
    ),
  );
  await vi.waitFor(() => expect(screen.text()).toContain("sibling"));
  await vi.waitFor(() =>
    expect(screen.container.querySelectorAll('[role="alert"]')).toHaveLength(4),
  );
  const text = screen.text();
  expect(text).toContain(
    `Cannot show the image "wrong hash": its image has SHA-256 ${await sha256(png)}, not the ${await sha256("something else")} its node names, so it was not shown`,
  );
  expect(text).toContain('Cannot show the image "a link": its image is not a data: URI');
  expect(text).toContain(
    'Cannot show the image "a number": fetching its image answered something other than text',
  );
  expect(text).toContain(
    'Cannot show the image "failing fetch": fetching its image failed: unknown action fixture/app/missing',
  );
  expect(screen.container.querySelectorAll("img")).toHaveLength(0);
  screen.unmount();
});

// happy-dom decodes no image, so the test decodes in the browser's place: the 1x1 PNG decodes, and
// anything else fails.
class Decoder {
  static requested: string[] = [];
  onload: ((event: object) => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 0;
  naturalHeight = 0;
  set src(uri: string) {
    Decoder.requested.push(uri);
    queueMicrotask(() => {
      if (uri !== png) return this.onerror?.();
      this.naturalWidth = 1;
      this.naturalHeight = 1;
      this.onload?.({});
    });
  }
  decode = () => Promise.resolve();
}

it("renders a placeholder in place of a fetched Image whose data does not decode, and shows one that does", async () => {
  const browserImage = window.Image;
  Reflect.set(window, "Image", Decoder);
  onTestFinished(() => void Reflect.set(window, "Image", browserImage));
  const broken = "data:image/png;base64,iVBORw0KGgo=";
  const { daemon, screen } = await daemonWith({
    "fixture/app/broken": answer(broken),
    "fixture/app/image": answer(png),
  });
  daemon.send(
    root.action,
    snapshot(
      image(await sha256(broken), "fixture/app/broken", "broken image"),
      image(await sha256(png), "fixture/app/image", "fixture image"),
      "sibling",
    ),
  );
  await vi.waitFor(() =>
    expect(screen.text()).toBe(
      'Cannot show the image "broken image": its image data does not decode' + "sibling",
    ),
  );
  expect(
    [...screen.container.querySelectorAll("img")].map((img) => img.getAttribute("alt")),
  ).toEqual(["fixture image"]);
  screen.unmount();
});

const linked = (uri: string, alt: string) => ({
  t: "Image",
  p: { src: { uri }, alt, width: 1, height: 1 },
});

it("renders a placeholder in place of an Image whose URI is not a data: URI without loading it, and of one whose data does not decode, and shows one that does", async () => {
  const browserImage = window.Image;
  Reflect.set(window, "Image", Decoder);
  Decoder.requested = [];
  onTestFinished(() => void Reflect.set(window, "Image", browserImage));
  const remote = "http://127.0.0.1:9/one.png";
  const { daemon, screen } = await daemonWith({});
  daemon.send(
    root.action,
    snapshot(
      linked(remote, "direct uri"),
      linked("data:image/png;base64,iVBORw0KGgo=", "broken data"),
      linked(png, "fixture image"),
      "sibling",
    ),
  );
  await vi.waitFor(() =>
    expect(screen.text()).toBe(
      'Cannot show the image "direct uri": its URI is not a data: URI, so it was not loaded' +
        'Cannot show the image "broken data": its image data does not decode' +
        "sibling",
    ),
  );
  expect(
    [...screen.container.querySelectorAll("img")].map((img) => img.getAttribute("alt")),
  ).toEqual(["fixture image"]);
  expect(Decoder.requested).not.toContain(remote);
  screen.unmount();
});
