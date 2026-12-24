import { indented } from "./json.ts";
import { markdownOf } from "./html.ts";

// A conversion blocks this thread until it ends, so a worker watches for the end of pico.
const endWith = (pico: number) =>
  new Worker(
    URL.createObjectURL(
      new Blob([
        `setInterval(() => { try { process.kill(${pico}, 0); } catch { process.kill(process.pid, "SIGKILL"); } }, 250);`,
      ]),
    ),
  );

// Converts stdin to stdout: `<html|json> <url> <pid of pico>`.
export const main = async () => {
  const [kind, url = "", pico] = process.argv.slice(2);
  endWith(Number(pico));
  const source = await Bun.stdin.text();
  try {
    await Bun.write(Bun.stdout, kind === "json" ? indented(source) : markdownOf(source, url));
    process.exit(0);
  } catch (error) {
    await Bun.write(Bun.stderr, error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
};
