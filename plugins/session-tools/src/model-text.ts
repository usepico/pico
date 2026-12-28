import type { SessionId } from "@usepico/transcript/api";

export const spawnText = {
  description: [
    "Start a child session that works on prompt and reports back to you.",
    "prompt is the child's whole brief: it starts with none of your context.",
    "cwd is the child's working directory, an absolute path to a directory that exists: pass your own to share files with it, or a directory you made for it.",
    "title names the child's session for the user in a few words, such as Find the login timeout.",
    "profile names a profile for the child; the child never gets a tool or plugin your own profile denies, and without profile it gets yours.",
    "model is for when the user asks for another model for the child; leave it out otherwise and the child gets yours.",
    "Returns at once with the child's id, so keep working or end your reply.",
    "Each time the child finishes, the final reply of each of its runs arrives here as a report from pico/jobs.",
  ].join(" "),
  title: "The child session's title, a few words",
  model: "The child's model; leave it out unless the user asks for another one",
  session: "The parent session, which gets the child's reports",
  started: (child: SessionId) =>
    `Started session ${child}. Its report arrives as a notice when it finishes.`,
  cwdNotFound: (cwd: string) =>
    `${cwd} is not an absolute path to a directory that exists. Pass your own working directory, or make the directory first.`,
  profilesOff: (profile: string) =>
    `pico/profiles is off, so no profile can limit the child's tools and ${profile} was not given to it. Spawn without profile, or tell the user.`,
  profileNotFound: (profile: string, known: ReadonlyArray<string>) =>
    known.length === 0
      ? `No profile is named ${profile}, and no profiles are defined.`
      : `No profile is named ${profile}. Known profiles: ${known.join(", ")}.`,
  titleNotSet: (child: SessionId, reason: string) =>
    `pico/session-tools started session ${child} but could not give it its title: ${reason}`,
};

export const sendText = {
  description: [
    "Send prompt to a child session you started.",
    "A busy child reads it at its next model call; an idle child starts working on it.",
    "Its answer comes in its next report, so send what changes its work: a correction, a fact it is missing, or a new task, not a status question.",
    "Answers NotYourChild for a session you did not start or that was deleted, and Deleted when a delete of the child has started, also one that failed, or it was deleted while the message was on its way.",
  ].join(" "),
  child: "The child session's id, as session_spawn answered it",
  session: "The session that sends: the child's parent",
  sent: (child: string) =>
    `Sent to session ${child}. Its report arrives as a notice when it finishes.`,
  notYourChild: (child: string) =>
    `You cannot send to session ${child}: you did not start it, or it was deleted. Send only to the sessions session_spawn started for you that were not deleted.`,
  deleted: (child: SessionId) =>
    `Session ${child} was deleted or is being deleted, so it cannot take messages. Start a new session with session_spawn if the work still needs one.`,
};

export const groupDescription = "Start child sessions and send them messages.";
