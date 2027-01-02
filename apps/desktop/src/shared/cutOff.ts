/** Who stopped an agent's turn: you (its Stop, its card's), its parent (interrupt_agent, archive_agent), or the app quitting. */
export type StopBy = "you" | "parent" | "quit";

/** How a chat's last reply was cut off, if it was, till its next one starts (docs/design.md, Interrupted): fields of its own (ThreadHead). */
export interface CutOff {
  /** Its last turn was stopped, and none has started since: when, and by whom (you, its parent, or the app quitting). */
  stopped?: { at: number; by: StopBy };
  /**
   * Its last reply failed, and none has started since: when, and why, in its agent's or provider's words. `offline`: it goes on by
   * itself once what it waits for is back (main/backOnline.ts): the connection, lost; or (`model`) its own model, not there as the
   * app started again after a quit cut it off (a local one not up yet), why the app's words.
   */
  failed?: { at: number; why: string; offline?: true; model?: true };
}

/** Whether it was cut off by the app quitting or by failing: Interrupted, on its rows and tab too. A Stop isn't. */
export const wasCutOff = ({ stopped, failed }: CutOff): boolean => stopped?.by === "quit" || !!failed;

/** Those fields alone, of a chat's or of what its reset kept of it. */
export const cutOffOf = ({ stopped, failed }: { stopped?: CutOff["stopped"]; failed?: CutOff["failed"] }): CutOff => ({ ...(stopped && { stopped }), ...(failed && { failed }) });
