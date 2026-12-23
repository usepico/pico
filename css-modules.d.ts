// scripts/build-plugin.ts scopes the classes of a ./ui's CSS Module and exports their names.
declare module "*.module.css" {
  const classes: { readonly [local: string]: string };
  export default classes;
}
