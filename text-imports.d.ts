// Bun loads a file imported `with { type: "text" }` as its contents; bun-types declares *.txt only.
declare module "*.md" {
  const text: string;
  export default text;
}
