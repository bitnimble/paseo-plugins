import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { findShortcuts } from "../kit/client/web";

jest.mock("react-native", () => ({ Platform: { OS: "web" } }));

type Listener = (event: FakeEvent) => void;

interface FakeEvent {
  target: unknown;
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  preventDefault: jest.Mock;
  stopPropagation: jest.Mock;
}

const listeners = new Map<string, Listener>();
const fakeWindow = {
  addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
  removeEventListener: (type: string) => listeners.delete(type),
  navigator: { platform: "Linux x86_64" },
};

beforeEach(() => {
  Object.assign(globalThis, { window: fakeWindow });
  fakeWindow.navigator.platform = "Linux x86_64";
});

afterEach(() => listeners.clear());

test("the shortcut opens find in the panel last pressed in, and in no panel once something else is", () => {
  const [first, second] = [panel(), panel()];
  const openFirst = jest.fn();
  const openSecond = jest.fn();
  const stopFirst = findShortcuts.register(() => first, openFirst);
  const stopSecond = findShortcuts.register(() => second, openSecond);

  const opened = press({ ctrlKey: true });
  expect(openSecond).toHaveBeenCalledTimes(1);
  expect(opened.preventDefault).toHaveBeenCalled();
  expect(opened.stopPropagation).toHaveBeenCalled();

  listeners.get("pointerdown")?.(event({ target: first.child }));
  press({ ctrlKey: true });
  expect(openFirst).toHaveBeenCalledTimes(1);

  listeners.get("pointerdown")?.(event({ target: {} }));
  const ignored = press({ ctrlKey: true });
  expect(openFirst).toHaveBeenCalledTimes(1);
  expect(openSecond).toHaveBeenCalledTimes(1);
  expect(ignored.preventDefault).not.toHaveBeenCalled();

  stopFirst();
  stopSecond();
  expect(listeners.size).toBe(0);
});

test("only Cmd+F on a Mac, and only Ctrl+F elsewhere, and never for a hidden panel", () => {
  const shown = panel();
  const open = jest.fn();
  const stop = findShortcuts.register(() => shown, open);

  press({ metaKey: true });
  press({ ctrlKey: true, shiftKey: true });
  press({ ctrlKey: true, altKey: true });
  press({ ctrlKey: true, key: "g" });
  expect(open).not.toHaveBeenCalled();
  fakeWindow.navigator.platform = "MacIntel";
  press({ ctrlKey: true });
  expect(open).not.toHaveBeenCalled();
  press({ metaKey: true });
  expect(open).toHaveBeenCalledTimes(1);

  shown.rects = 0;
  press({ metaKey: true });
  expect(open).toHaveBeenCalledTimes(1);
  stop();
});

function panel(): { child: object; rects: number; contains(node: unknown): boolean; getClientRects(): { length: number } } {
  const child = {};
  return {
    child,
    rects: 1,
    contains(node) {
      return node === child || node === this;
    },
    getClientRects() {
      return { length: this.rects };
    },
  };
}

function press(keys: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean; key?: string }): FakeEvent {
  const pressed = event({ target: null, key: "f", ...keys });
  listeners.get("keydown")?.(pressed);
  return pressed;
}

function event(fields: Omit<FakeEvent, "preventDefault" | "stopPropagation">): FakeEvent {
  return { ...fields, preventDefault: jest.fn(), stopPropagation: jest.fn() };
}
