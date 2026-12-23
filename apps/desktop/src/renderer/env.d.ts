import type { Api, Bridge } from "../shared/types";

declare global {
  interface HTMLTextAreaElement {
    /** Chromium's OpaqueRange, available before the standard DOM typings. */
    createValueRange?: (start: number, end: number) => AbstractRange & { disconnect: () => void; getBoundingClientRect: () => DOMRect };
  }

  interface HTMLInputElement {
    /** Chromium's OpaqueRange, as a textarea's. */
    createValueRange?: (start: number, end: number) => AbstractRange & { disconnect: () => void; getBoundingClientRect: () => DOMRect };
  }

  interface Window {
    bridge: Bridge;
    api: Api;
  }
}

export {};
