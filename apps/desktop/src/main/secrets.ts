import { safeStorage } from "electron";
import { jsonFile } from "./store";

/** Turns a key into bytes that are safe to keep on disk, and back. */
export interface Encryptor {
  encrypt: (plainText: string) => Promise<Buffer>;
  /** `shouldReEncrypt` is set when the OS key changed; the value should then be saved again. */
  decrypt: (encrypted: Buffer) => Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** Electron safeStorage: the macOS Keychain, Windows DPAPI or the Linux secret store. */
export const safeStorageEncryptor: Encryptor = {
  async encrypt(plainText) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("This system can't encrypt the key.");
    return safeStorage.encryptStringAsync(plainText);
  },
  decrypt: (encrypted) => safeStorage.decryptStringAsync(encrypted),
};

/** Not encryption. For automated runs, since the first safeStorage call can raise a Keychain prompt. */
export const fakeEncryptor: Encryptor = {
  encrypt: async (plainText) => Buffer.from(plainText),
  decrypt: async (encrypted) => ({ result: encrypted.toString(), shouldReEncrypt: false }),
};

/** A secret as it's kept: base64 of it encrypted, and its last 4 characters, so it can be shown without decrypting it. */
interface SavedKey {
  encrypted: string;
  hint: string;
}

/**
 * Keys and other secrets, encrypted in a JSON file, by name: a provider's API key by its ID, its other secrets as
 * "<provider>:<field>". Only the main process ever holds them in plain text.
 */
export class Secrets {
  private readonly keys;

  constructor(
    file: string,
    private readonly encryptor: Encryptor,
  ) {
    this.keys = jsonFile<Record<string, SavedKey>>(() => file, () => ({}));
  }

  async hints(): Promise<Record<string, string>> {
    return Object.fromEntries(Object.entries(await this.keys.read()).map(([name, saved]) => [name, saved.hint]));
  }

  async names(): Promise<string[]> {
    return Object.keys(await this.keys.read());
  }

  async save(name: string, value: string): Promise<void> {
    const encrypted = (await this.encryptor.encrypt(value)).toString("base64");
    await this.keys.change((keys) => ({ ...keys, [name]: { encrypted, hint: value.slice(-4) } }));
  }

  /** Clears `name`, and any whose name starts with one of `prefixes`; with none of them, the file's left as it is (or not made). */
  async clear(name: string, prefixes: string[] = []): Promise<void> {
    const gone = (key: string) => key === name || prefixes.some((p) => key.startsWith(p));
    if (Object.keys(await this.keys.read()).some(gone)) await this.keys.change((keys) => Object.fromEntries(Object.entries(keys).filter(([key]) => !gone(key))));
  }

  async get(name: string, options?: { readOnly: boolean }): Promise<string | null> {
    const saved = (await this.keys.read())[name];
    if (!saved) return null;
    const { result, shouldReEncrypt } = await this.encryptor.decrypt(Buffer.from(saved.encrypted, "base64"));
    if (shouldReEncrypt && !options?.readOnly) await this.save(name, result);
    return result;
  }
}
