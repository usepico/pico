import type { SessionId } from "@usepico/transcript/api";

export const resumeGate = () => {
  let resume = false;
  const awake = new Set<SessionId>();
  const allows = (session: SessionId) => resume || awake.has(session);
  return {
    decide: (answer: boolean) => {
      resume = answer;
    },
    allows,
    wake: (session: SessionId) => {
      if (allows(session)) return false;
      awake.add(session);
      return true;
    },
  };
};

export type ResumeGate = ReturnType<typeof resumeGate>;
