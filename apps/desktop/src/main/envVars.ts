import type { SavedKeyInfo } from "../shared/types";
import type { Encryptor } from "./secrets";
import { jsonFile } from "./store";

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Device-local project credentials. Shared credentials are resolved separately in projectKeys.ts. */
export class EnvVars {
  /** Project id -> variable name -> its value, encrypted, in base64. */
  private readonly saved;

  constructor(
    file: string,
    private readonly encryptor: Encryptor,
    private readonly changed: () => void = () => {},
  ) {
    this.saved = jsonFile<Partial<Record<string, Record<string, string>>>>(() => file, () => ({}));
  }

  async names(projectId: string): Promise<string[]> {
    return Object.keys((await this.saved.read())[projectId] ?? {}).sort();
  }

  /** Start from the saved names so projects removed from the sidebar keep their entries. */
  async savedKeys(projects: { id: string; name: string }[]): Promise<SavedKeyInfo[]> {
    const names = new Map(projects.map((p) => [p.id, p.name]));
    return Object.entries(await this.saved.read()).flatMap(([id, vars]) =>
      Object.keys(vars ?? {}).map((label) => ({ kind: "project" as const, id, name: names.get(id) || "Removed project", label })),
    );
  }

  async set(projectId: string, name: string, value: string): Promise<void> {
    if (!ENV_NAME.test(name)) throw new Error("That isn’t a variable name.");
    const encrypted = (await this.encryptor.encrypt(value)).toString("base64");
    await this.saved.change((saved) => ({ ...saved, [projectId]: { ...saved[projectId], [name]: encrypted } }));
    this.changed();
  }

  async remove(projectId: string, name: string): Promise<void> {
    await this.saved.change((saved) => {
      delete saved[projectId]?.[name];
      return saved;
    });
    this.changed();
  }

  async value(projectId: string, name: string): Promise<string> {
    const encrypted = (await this.saved.read())[projectId]?.[name];
    if (!encrypted) throw new Error("This local key is no longer available.");
    return (await this.encryptor.decrypt(Buffer.from(encrypted, "base64"))).result;
  }

  async values(projectId: string): Promise<Record<string, string>> {
    const decrypt = async ([name, encrypted]: [string, string]): Promise<[string, string]> => [name, (await this.encryptor.decrypt(Buffer.from(encrypted, "base64"))).result];
    return Object.fromEntries(await Promise.all(Object.entries((await this.saved.read())[projectId] ?? {}).map(decrypt)));
  }
}

/** Each value in `output`'s strings replaced by its variable's name, so command output doesn't show them to the agent. */
export function redact<T extends object>(output: T, env: Record<string, string>): T {
  const secrets = Object.entries(env).filter(([, value]) => value.length >= 4).sort((a, b) => b[1].length - a[1].length);
  if (secrets.length === 0) return output;
  const hide = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string") Reflect.set(value, key, secrets.reduce((text, [name, secret]) => text.split(secret).join(`[${name}]`), item));
      else hide(item);
    }
  };
  const copy = structuredClone(output);
  hide(copy);
  return copy;
}
