import type { HarnessAdapter, HarnessTurnPlan } from "./index";

const DEFAULT_PLAN: HarnessTurnPlan = {
  id: "default",
  systemSuffix: "",
  toolPolicy: "full",
  historyPolicy: "full",
  reuseSession: true,
};

/** Pass-through harness preserving Void's existing behavior byte-for-byte. */
export const defaultHarness: HarnessAdapter = {
  id: "default",
  prepare: async () => DEFAULT_PLAN,
};

