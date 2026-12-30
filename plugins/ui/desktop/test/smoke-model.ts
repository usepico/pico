// The fake model of the release smoke tests. `serve <url-file>` answers every message with "Reply to: <message>"
// at a local address that it writes to the file; `seed <home> <auth-file>` makes the home's pico call it with an
// API key that is no secret. Run `seed` while the home's pico is stopped; its daemon reads the setting at start.
import * as Effect from "effect/Effect";
import { authFile, fakeAnthropic, said } from "@usepico/pi-providers/testing";
import { seedSettings } from "@usepico/settings/testing";

const lastText = (body: unknown): string => {
  const { messages } = body as { messages: Array<{ content: unknown }> };
  const content = messages.at(-1)?.content;
  if (typeof content === "string") return content;
  return (content as Array<{ text?: string }>).map(({ text }) => text ?? "").join("");
};

const [command, first, second] = Bun.argv.slice(2);
if (command === "serve" && first !== undefined) {
  const fake = fakeAnthropic((body) => [said(`Reply to: ${lastText(body)}`)]);
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request) => fake.fetch(request),
  });
  await Bun.write(first, `http://127.0.0.1:${server.port}`);
} else if (command === "seed" && first !== undefined && second !== undefined) {
  await Effect.runPromise(authFile(second, "sk-ant-smoke-0123456789"));
  await Effect.runPromise(
    seedSettings(`${first}/data/@usepico/settings`, { "pico/pi-providers/authFile": second }),
  );
} else {
  process.stderr.write("usage: bun smoke-model.ts serve <url-file> | seed <home> <auth-file>\n");
  process.exit(64);
}
