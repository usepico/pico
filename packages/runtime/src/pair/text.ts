import { terminalCode } from "./qr.ts";

export interface Offer {
  readonly link: string;
  readonly expiresAt: number;
  readonly hostName: string;
}

// The terminal may be an SSH session in another time zone, so the expiry comes as a duration and a clock time.
const clockTime = (millis: number) =>
  new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(millis);

export const pairingLines = ({ link, expiresAt, hostName }: Offer, now: number) => [
  `Scan with pico on your phone to pair with ${hostName}:`,
  "",
  ...terminalCode(link),
  "",
  link,
  "",
  `The link expires in ${Math.max(0, Math.round((expiresAt - now) / 60_000))} minutes, at ${clockTime(expiresAt)}.`,
  "Anyone with the link can control this pico: treat it like a password.",
];
