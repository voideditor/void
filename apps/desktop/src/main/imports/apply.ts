import type { ImportSetting } from "../../shared/imports";
import { chooseTheme } from "../appearance";
import { save } from "../chatSettings";
import { personalInstructions, setPersonalInstructions } from "../personalInstructions";
import type { FoundInstructions } from "./instructions";
import { asInstructions, type FoundMemory } from "./memories";

/** Settings brought over, as Settings would set them: the theme (shown once getting started's done), the default model and its effort, Full access. */
export async function applySettings(settings: ImportSetting[]): Promise<void> {
  for (const setting of settings) {
    switch (setting.key) {
      case "theme":
        await chooseTheme(setting.theme);
        break;
      case "model": {
        const { model, effort } = setting;
        await save((current) => ({ model, ...(effort && { efforts: { ...current.efforts, [model]: effort } }) }));
        break;
      }
      case "full-access":
        await save(() => ({ autoApprove: true }));
        break;
    }
  }
}

/** Other apps' instructions for every project, after Void's own (personalInstructions.ts), each app's apart. */
export async function applyInstructions(found: FoundInstructions[]): Promise<void> {
  const now = (await personalInstructions()).trim();
  await setPersonalInstructions([now, ...found.map((f) => f.text)].filter(Boolean).join("\n\n"));
}

/** What other apps remember about the user, for every project: after Void's instructions, each app's under its name (memories.ts). */
export async function applyEveryProjectMemories(found: FoundMemory[]): Promise<void> {
  const now = (await personalInstructions()).trim();
  await setPersonalInstructions([now, asInstructions(found)].filter(Boolean).join("\n\n"));
}
