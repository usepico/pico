interface Off {
  readonly package: string;
  readonly reason: string;
  // True for a plugin of pico's own, which is counted instead of named when many share a reason.
  readonly own?: boolean;
}

const linesOf = (reason: string) => {
  const [first = "", ...rest] = reason.split(/\r\n|\r|\n/u).map((line) => line.trimEnd());
  return [first.trimStart(), ...rest];
};

// A restricted start turns off dozens of pico's own plugins for one reason, which would bury the
// user's plugins in the list.
const manyOwn = 5;

const namesOf = (group: ReadonlyArray<Off>) => {
  const own = group.filter(({ own }) => own === true);
  const names = group.map(({ package: pkg }) => pkg);
  return own.length > manyOwn
    ? [
        ...group.filter(({ own }) => own !== true).map(({ package: pkg }) => pkg),
        `${own.length} of pico's own plugins`,
      ]
    : names;
};

const isOff = (count: number) => (count === 1 ? "1 plugin is off:" : `${count} plugins are off:`);

export const pluginsOffText = (
  plugins: ReadonlyArray<Off>,
  heading: (count: number) => string = isOff,
) => {
  const groups = [...Map.groupBy(plugins, ({ reason }) => reason)].map(([reason, group]) => ({
    names: namesOf(group),
    lines: linesOf(reason),
  }));
  const alone = groups.filter(({ names, lines }) => names.length === 1 && lines.length === 1);
  const width = Math.max(0, ...alone.map(({ names }) => names[0]?.length ?? 0));
  return [
    heading(plugins.length),
    ...groups.flatMap(({ names, lines }) =>
      names.length === 1 && lines.length === 1
        ? [`  ${(names[0] ?? "").padEnd(width)}  ${lines[0]}`]
        : [`  ${names.join(", ")}`, ...lines.map((line) => `    ${line}`)],
    ),
  ].join("\n");
};
