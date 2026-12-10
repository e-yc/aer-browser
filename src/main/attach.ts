import * as koffi from "koffi";

// Attaching another program's window to a tab. Nothing is taken apart: the
// window stays the other program's own. It loses its title bar and border for
// as long as it is attached, is made to belong to Aer's window so that it
// stays above it and minimises with it, and is kept exactly over the page
// area. Letting go puts everything back as it was. Windows only.
type Handle = number | bigint;
type Kept = { hwnd: Handle; style: Handle; owner: Handle; rect: { left: number; top: number; right: number; bottom: number }; title: string };

const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const GWLP_HWNDPARENT = -8;
const FRAME = 0x00c00000 | 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000; // caption, sizing border, minimise, maximise, system menu

let api: ReturnType<typeof load> | null | undefined;
function load() {
  const user32 = koffi.load("user32.dll");
  const dwmapi = koffi.load("dwmapi.dll");
  const gdi32 = koffi.load("gdi32.dll");
  const RECT = koffi.struct("AER_RECT", { left: "long", top: "long", right: "long", bottom: "long" });
  koffi.struct("AER_POINT", { x: "long", y: "long" });
  const EnumProc = koffi.proto("bool __stdcall AerEnumProc(intptr hwnd, intptr lparam)");
  return {
    RECT,
    EnumWindows: user32.func("bool __stdcall EnumWindows(AerEnumProc *callback, intptr lparam)"),
    IsWindow: user32.func("bool __stdcall IsWindow(intptr hwnd)"),
    IsWindowVisible: user32.func("bool __stdcall IsWindowVisible(intptr hwnd)"),
    IsIconic: user32.func("bool __stdcall IsIconic(intptr hwnd)"),
    GetWindowTextW: user32.func("int __stdcall GetWindowTextW(intptr hwnd, _Out_ uint16_t *text, int max)"),
    GetWindowThreadProcessId: user32.func("uint32 __stdcall GetWindowThreadProcessId(intptr hwnd, _Out_ uint32 *pid)"),
    GetWindow: user32.func("intptr __stdcall GetWindow(intptr hwnd, uint32 which)"),
    GetWindowLongPtrW: user32.func("intptr __stdcall GetWindowLongPtrW(intptr hwnd, int index)"),
    SetWindowLongPtrW: user32.func("intptr __stdcall SetWindowLongPtrW(intptr hwnd, int index, intptr value)"),
    SetWindowPos: user32.func("bool __stdcall SetWindowPos(intptr hwnd, intptr after, int x, int y, int cx, int cy, uint32 flags)"),
    ShowWindow: user32.func("bool __stdcall ShowWindow(intptr hwnd, int how)"),
    GetWindowRect: user32.func("bool __stdcall GetWindowRect(intptr hwnd, _Out_ AER_RECT *rect)"),
    DwmGetWindowAttribute: dwmapi.func("long __stdcall DwmGetWindowAttribute(intptr hwnd, uint32 which, _Out_ int *value, uint32 size)"),
    SetForegroundWindow: user32.func("bool __stdcall SetForegroundWindow(intptr hwnd)"),
    SetCursorPos: user32.func("bool __stdcall SetCursorPos(int x, int y)"),
    GetCursorPos: user32.func("bool __stdcall GetCursorPos(_Out_ AER_POINT *point)"),
    mouse_event: user32.func("void __stdcall mouse_event(uint32 flags, uint32 dx, uint32 dy, uint32 data, uintptr_t extra)"),
    keybd_event: user32.func("void __stdcall keybd_event(uint8 key, uint8 scan, uint32 flags, uintptr_t extra)"),
    VkKeyScanW: user32.func("short __stdcall VkKeyScanW(uint16 character)"),
    CreateRectRgn: gdi32.func("intptr __stdcall CreateRectRgn(int left, int top, int right, int bottom)"),
    SetWindowRgn: user32.func("int __stdcall SetWindowRgn(intptr hwnd, intptr region, bool redraw)"),
    EnumProc,
  };
}
function windows() {
  if (api === undefined) {
    try {
      api = process.platform === "win32" ? load() : null;
    } catch {
      api = null;
    }
  }
  return api;
}

const titleOf = (w: NonNullable<typeof api>, hwnd: Handle) => {
  const text = new Uint16Array(260);
  const length = w.GetWindowTextW(hwnd, text, 259);
  return String.fromCharCode(...text.subarray(0, Math.max(0, length)));
};

/** The windows a person would call "open programs", other than this process's own. */
export function listWindows(ownPids: number[]): { hwnd: string; title: string }[] {
  const w = windows();
  if (!w) return [];
  const found: { hwnd: string; title: string }[] = [];
  const each = koffi.register((hwnd: Handle) => {
    try {
      if (!w.IsWindowVisible(hwnd) || Number(w.GetWindow(hwnd, 4)) !== 0) return true; // hidden, or owned by another window
      if (Number(w.GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) & 0x80) return true; // a tool window
      const cloaked = [0];
      w.DwmGetWindowAttribute(hwnd, 14, cloaked, 4);
      if (cloaked[0]) return true; // a store app's window that is not really on screen
      const pid = [0];
      w.GetWindowThreadProcessId(hwnd, pid);
      if (ownPids.includes(pid[0])) return true;
      const title = titleOf(w, hwnd);
      if (title && title !== "Program Manager") found.push({ hwnd: String(hwnd), title });
    } catch {
      // Skip a window that cannot be asked about.
    }
    return true;
  }, koffi.pointer(w.EnumProc));
  try {
    w.EnumWindows(each, 0);
  } finally {
    koffi.unregister(each);
  }
  return found;
}

const held = new Map<string, Kept>();
const parse = (hwnd: string): Handle => (/^\d{1,15}$/.test(hwnd) ? Number(hwnd) : BigInt(hwnd));

export function attach(tabId: string, hwndText: string, owner: Handle): string | null {
  const w = windows();
  if (!w) return null;
  const hwnd = parse(hwndText);
  if (!w.IsWindow(hwnd)) return null;
  if (w.IsIconic(hwnd)) w.ShowWindow(hwnd, 9);
  w.ShowWindow(hwnd, 1); // out of maximised, so that it can be sized
  const rect = { left: 0, top: 0, right: 0, bottom: 0 };
  w.GetWindowRect(hwnd, rect);
  const style = w.GetWindowLongPtrW(hwnd, GWL_STYLE);
  const before = w.GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT);
  const title = titleOf(w, hwnd);
  held.set(tabId, { hwnd, style, owner: before, rect, title });
  w.SetWindowLongPtrW(hwnd, GWL_STYLE, Number(BigInt(style) & ~BigInt(FRAME)));
  w.SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner);
  return title;
}

/**
 * Put an attached window over the given screen rectangle (in real pixels), or
 * out of sight. Many programs refuse to be smaller than some size of their
 * own. One that will not fit is kept at the size it insists on and cut off at
 * the rectangle's edge, so that it never spills over the rest of Aer or out
 * of the window; the size it wants is returned, for Aer to make room if it can.
 */
export function place(tabId: string, rect: { x: number; y: number; width: number; height: number } | null): { width: number; height: number } | null {
  const w = windows();
  const kept = held.get(tabId);
  if (!w || !kept) return null;
  if (!rect) {
    w.ShowWindow(kept.hwnd, 0);
    return null;
  }
  const [x, y, width, height] = [rect.x, rect.y, rect.width, rect.height].map(Math.round);
  // No z-order change, no activation, frame redrawn, shown.
  w.SetWindowPos(kept.hwnd, 0, x, y, width, height, 0x0004 | 0x0010 | 0x0020 | 0x0040);
  const now = { left: 0, top: 0, right: 0, bottom: 0 };
  w.GetWindowRect(kept.hwnd, now);
  const got = { width: now.right - now.left, height: now.bottom - now.top };
  const cramped = got.width > width + 2 || got.height > height + 2;
  // The region belongs to the window once set; no region at all means the whole window shows.
  w.SetWindowRgn(kept.hwnd, cramped ? w.CreateRectRgn(0, 0, width, height) : 0, true);
  return cramped ? got : null;
}

export function release(tabId: string) {
  const w = windows();
  const kept = held.get(tabId);
  held.delete(tabId);
  if (!w || !kept || !w.IsWindow(kept.hwnd)) return;
  w.SetWindowRgn(kept.hwnd, 0, true);
  w.SetWindowLongPtrW(kept.hwnd, GWLP_HWNDPARENT, kept.owner);
  w.SetWindowLongPtrW(kept.hwnd, GWL_STYLE, kept.style);
  const { left, top, right, bottom } = kept.rect;
  w.SetWindowPos(kept.hwnd, 0, left, top, Math.max(200, right - left), Math.max(150, bottom - top), 0x0004 | 0x0020 | 0x0040);
}

export const attachedTabs = () => [...held.keys()];
export const titleOfTab = (tabId: string) => held.get(tabId)?.title ?? "";
export const handleOfTab = (tabId: string) => (held.has(tabId) ? String(held.get(tabId)!.hwnd) : "");

/** Where an attached window is on screen, in real pixels. */
export function rectOfTab(tabId: string) {
  const w = windows();
  const kept = held.get(tabId);
  if (!w || !kept) return null;
  const r = { left: 0, top: 0, right: 0, bottom: 0 };
  w.GetWindowRect(kept.hwnd, r);
  return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top };
}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
const KEYS: Record<string, number> = {
  enter: 0x0d, return: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08, delete: 0x2e, space: 0x20,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, win: 0x5b,
};
for (let n = 1; n <= 12; n++) KEYS["f" + n] = 0x6f + n;

/** Click in an attached program, at a point measured from its top-left corner. The real pointer is used, and put back. */
export async function clickIn(tabId: string, x: number, y: number, double = false) {
  const w = windows();
  const kept = held.get(tabId);
  const rect = rectOfTab(tabId);
  if (!w || !kept || !rect) throw new Error("that program is not attached");
  const before = { x: 0, y: 0 };
  w.GetCursorPos(before);
  w.SetForegroundWindow(kept.hwnd);
  w.SetCursorPos(Math.round(rect.x + x), Math.round(rect.y + y));
  await wait(60);
  for (let n = 0; n < (double ? 2 : 1); n++) {
    w.mouse_event(0x0002, 0, 0, 0, 0);
    w.mouse_event(0x0004, 0, 0, 0, 0);
    await wait(70);
  }
  w.SetCursorPos(before.x, before.y);
}

/** Press a key or combination ("ctrl+shift+p", "enter") in an attached program. */
export async function pressIn(tabId: string, combo: string) {
  const w = windows();
  const kept = held.get(tabId);
  if (!w || !kept) throw new Error("that program is not attached");
  const codes = combo.toLowerCase().split("+").map(part => part.trim()).filter(Boolean).map(part => {
    if (KEYS[part]) return KEYS[part];
    if (part.length === 1) return w.VkKeyScanW(part.charCodeAt(0)) & 0xff;
    throw new Error("unknown key: " + part);
  });
  w.SetForegroundWindow(kept.hwnd);
  await wait(60);
  for (const code of codes) w.keybd_event(code, 0, 0, 0);
  for (const code of [...codes].reverse()) w.keybd_event(code, 0, 0x0002, 0);
  await wait(60);
}
/** Tabs whose program has closed its window. */
export const goneTabs = () => {
  const w = windows();
  return w ? [...held].filter(([, kept]) => !w.IsWindow(kept.hwnd)).map(([id]) => id) : [];
};
