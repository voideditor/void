import type { Api, Bridge } from "../shared/types";

declare global {
  interface Window {
    bridge: Bridge;
    api: Api;
  }
}

export {};
