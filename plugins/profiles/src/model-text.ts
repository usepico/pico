export const undefinedNotice = (profile: string) =>
  `This session's profile ${profile} is not defined now, so it has no tools. Tell the user.`;

export const invalidNotice = (profile: string, reason: string) =>
  `This session has no tools, because its profile ${profile} is invalid in pico.toml: ${reason}. Tell the user; a fix takes effect when pico restarts.`;

const inPicoToml = (reason: string) => `pico.toml: [plugins."@usepico/profiles"] ${reason}`;

export const invalidWarning = (profile: string, reason: string) =>
  `${inPicoToml(reason)}; ignoring the profile ${profile}, so a session assigned ${profile} has no tools`;

export const ignoredWarning = (reason: string) =>
  `${inPicoToml(reason)}; ignoring it, so a session assigned a profile it was to define has no tools`;

export const sharedWarning = (profile: string) =>
  `more than one profile is named ${profile}, so pico/profiles defines none of them; a session assigned ${profile} has no tools`;

export const lateError = (seconds: number) =>
  `the profiles did not arrive within ${seconds} seconds`;
