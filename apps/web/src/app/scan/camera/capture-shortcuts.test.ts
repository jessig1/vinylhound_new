import { describe, expect, it } from "vitest";

import { isShutterKey, type ShutterKeyEvent } from "./capture-shortcuts";

function target(interactive: boolean) {
  return {
    closest: (selector: string) =>
      interactive && selector.includes("button") ? {} : null,
  } as unknown as EventTarget;
}

function key(overrides: Partial<ShutterKeyEvent> = {}): ShutterKeyEvent {
  return {
    key: " ",
    repeat: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
    target: target(false),
    ...overrides,
  };
}

describe("live camera keyboard shutter", () => {
  it("captures on Space from the page body or a non-interactive element", () => {
    expect(isShutterKey(key())).toBe(true);
    expect(isShutterKey(key({ key: "Spacebar" }))).toBe(true);
    expect(isShutterKey(key({ target: null }))).toBe(true);
  });

  it("leaves typing, other controls, and the focused shutter alone", () => {
    expect(isShutterKey(key({ target: target(true) }))).toBe(false);
  });

  it("ignores other keys, modifiers, auto-repeat, and handled events", () => {
    expect(isShutterKey(key({ key: "Enter" }))).toBe(false);
    expect(isShutterKey(key({ key: "k" }))).toBe(false);
    for (const modifier of [
      "altKey",
      "ctrlKey",
      "metaKey",
      "shiftKey",
    ] as const)
      expect(isShutterKey(key({ [modifier]: true }))).toBe(false);
    expect(isShutterKey(key({ repeat: true }))).toBe(false);
    expect(isShutterKey(key({ defaultPrevented: true }))).toBe(false);
  });
});
