import { indented } from "./json.ts";
import { type Converted, markdownOf } from "./html.ts";

// A conversion blocks this thread until it ends, so a worker watches for the end of pico.
const endWith = (pico: number) =>
  new Worker(
    URL.createObjectURL(
      new Blob([
        `setInterval(() => { try { process.kill(${pico}, 0); } catch { process.kill(process.pid, "SIGKILL"); } }, 250);`,
      ]),
    ),
  );

// Its first line is the length of the main text in bytes and, before the text of a whole page that
// follows it, the percentage of the page the main text keeps.
const output = ({ main, whole }: Converted) => {
  const length = Buffer.byteLength(main);
  return whole === undefined
    ? `${length}\n${main}`
    : `${length} ${whole.keptPercent}\n${main}${whole.text}`;
};

// Converts stdin, whose first line is the URL, to stdout: `<html|json> <pid of pico>`. Other users of
// the machine can list a process's arguments.
export const main = async () => {
  const [kind, pico] = process.argv.slice(2);
  endWith(Number(pico));
  const input = await Bun.stdin.text();
  const start = input.indexOf("\n");
  const [url, source] = [input.slice(0, start), input.slice(start + 1)];
  try {
    const converted = kind === "json" ? { main: indented(source) } : markdownOf(source, url);
    await Bun.write(Bun.stdout, output(converted));
    process.exit(0);
  } catch (error) {
    await Bun.write(Bun.stderr, error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
};
