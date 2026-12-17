import { app } from "electron";
import { z } from "zod";

/** The app as it identifies itself to providers, agents and plugins. Checks also run these modules in plain Node. */
export const APP_NAME = "Void";
export const APP_WEBSITE = "https://voideditor.com";
export const APP_VERSION = process.type === "browser" ? app.getVersion() : z.object({ version: z.string() }).parse(require("../../package.json")).version;

export const agentIdentity = () => ({ name: "void", title: APP_NAME, version: APP_VERSION });
