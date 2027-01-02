/** Radix alerts focus Cancel by default. Prefer the field to type in, then the main action if it's ready. */
export function focusAlert(event: Event) {
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const target = event.currentTarget.querySelector<HTMLElement>(".alert-body input:enabled, .alert-buttons > button:is(.primary, .danger):enabled");
  if (!target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
}
