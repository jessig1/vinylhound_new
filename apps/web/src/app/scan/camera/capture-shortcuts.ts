/**
 * Keyboard shutter for the live camera (ADR-0034): Space captures, unless the
 * user is typing or operating another control. A focused shutter button is
 * excluded too, so its own Space activation cannot capture twice.
 */
export type ShutterKeyEvent = {
  key: string;
  repeat: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
};

const INTERACTIVE = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "[contenteditable]:not([contenteditable='false'])",
  "[role='button']",
  "[role='checkbox']",
  "[role='link']",
  "[role='menuitem']",
  "[role='option']",
  "[role='slider']",
  "[role='switch']",
  "[role='tab']",
  "[role='textbox']",
].join(", ");

export function isShutterKey(event: ShutterKeyEvent): boolean {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return false;
  if (event.key !== " " && event.key !== "Spacebar") return false;
  const target = event.target as {
    closest?: (selector: string) => unknown;
  } | null;
  return !target?.closest?.(INTERACTIVE);
}
