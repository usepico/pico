interface Off {
  readonly package: string;
  readonly reason: string;
}

const linesOf = (reason: string) => {
  const [first = "", ...rest] = reason.split(/\r\n|\r|\n/u).map((line) => line.trimEnd());
  return [first.trimStart(), ...rest];
};

export const pluginsOffText = (plugins: ReadonlyArray<Off>) => {
  const groups = [...Map.groupBy(plugins, ({ reason }) => reason)].map(([reason, group]) => ({
    names: group.map(({ package: pkg }) => pkg),
    lines: linesOf(reason),
  }));
  const alone = groups.filter(({ names, lines }) => names.length === 1 && lines.length === 1);
  const width = Math.max(0, ...alone.map(({ names }) => names[0]?.length ?? 0));
  return [
    plugins.length === 1 ? "1 plugin is off:" : `${plugins.length} plugins are off:`,
    ...groups.flatMap(({ names, lines }) =>
      names.length === 1 && lines.length === 1
        ? [`  ${(names[0] ?? "").padEnd(width)}  ${lines[0]}`]
        : [`  ${names.join(", ")}`, ...lines.map((line) => `    ${line}`)],
    ),
  ].join("\n");
};
