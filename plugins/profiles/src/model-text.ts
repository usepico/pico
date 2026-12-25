export const undefinedNotice = (profile: string) =>
  `This session's profile ${profile} is not defined now, so it has no tools. Tell the user.`;

export const sharedWarning = (profile: string) =>
  `more than one profile is named ${profile}, so pico/profiles defines none of them; a session assigned ${profile} has no tools`;

export const lateError = (seconds: number) =>
  `the profiles did not arrive within ${seconds} seconds`;
