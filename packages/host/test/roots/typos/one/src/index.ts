// A file with a real syntax error breaks fmt, lint and typecheck; Bun.Transpiler throws the errors Bun's loader throws.
new Bun.Transpiler({ loader: "ts" }).transformSync("export default 1 +;\n");
