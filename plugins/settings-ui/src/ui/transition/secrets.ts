import type { SecretRow } from "../model/secrets.ts";
import { type SettingsModel, SecretsState } from "../state.ts";

// The model with the secrets a list shows, unless a list asked for after it has been applied.
export const withSecrets = (
  model: SettingsModel,
  fresh: ReadonlyArray<SecretRow> | null,
  ticket: number,
): SettingsModel =>
  fresh === null || ticket < model.secretsTicket
    ? model
    : { ...model, secrets: SecretsState.Listed({ rows: fresh }), secretsTicket: ticket };
