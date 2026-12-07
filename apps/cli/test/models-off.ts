// pico/models is a builtin, and a home whose pico.toml sets no main role turns it off at boot.
const reason =
  'role main has no model; set main = "<provider>/<model>#<effort>" in [plugins."pico/models".roles]';

export const modelsOffAtBoot = [`  pico/models: bad settings: ${reason}`, '  at ["roles"]'];

export const modelsOffStatus = [
  "pico/models   off  builtin",
  `  bad settings: ${reason}`,
  '  at ["roles"]',
];
