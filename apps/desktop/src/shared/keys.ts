export type KeyScope = "local" | "shared";

/** Main supplies the name of the team that can receive this key. Without one, only Local is available. */
export interface EnvRequest {
  kind: "env";
  name: string;
  reason: string;
  scope: KeyScope;
  team?: string;
}

/** Team metadata only. A revision guards against changing someone else's newer key. */
export interface TeamKeyInfo {
  projectId: string;
  /** Only the key's author sees this entry, to revoke it while its project is off the team list. */
  removedProject?: string;
  name: string;
  ownerId: string;
  version: string;
}

/** As in the database. Never let another team member set arbitrary process controls like PATH or NODE_OPTIONS. */
export const canShareKey = (name: string): boolean =>
  name.length <= 128 && /^([A-Z][A-Z0-9_]*_)?(KEY|TOKEN|SECRET|PASSWORD|APIKEY|CREDENTIALS)$/.test(name);
