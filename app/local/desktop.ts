// Local Cuts in the Static-Cuts desktop app (desktop/ in this repo).
//
// The app opens this page in its own window and adds what a browser can't
// do: remember two folders (where your music lands, and where the tidy
// library goes), watch the first one, and read / write files there. The
// app itself only lets this page read inside the watched folder and write
// inside the library folder; nothing else on the computer.
//
// On the website none of this exists (no window.__TAURI__) and the page works
// as before.
//
// The Static-Cuts Android app (android/) does the same job on a phone
// (owner, 2 Dec): the same two folders (picked with Android's folder picker),
// new songs noticed while the app is open and when it opens, files read
// through the app (/__app/watched) and written back through its bridge
// (window.StaticCutsApp, lc* methods). No tray, start-up or self-update
// there: the app has its own update prompt.

type Invoke = (cmd: string, args?: unknown, options?: { headers?: Record<string, string> }) => Promise<unknown>;
type Listen = (event: string, cb: (e: { payload: unknown }) => void) => Promise<() => void>;
type TauriGlobal = { core: { invoke: Invoke }; event: { listen: Listen } };

function tauri(): TauriGlobal | null {
  if (typeof window === "undefined") return null;
  return ((window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__) ?? null;
}

export const inDesktopApp = () => tauri() !== null;

// ---- Android app
type PhoneLc = {
  lcFolders(): string; lcChoose(which: string, id: string): void; lcList(id: string): void;
  lcWrite(path: string, b64: string, first: boolean, last: boolean): string; lcTidied(count: number, failed: number): void;
  lcTakePending(): string;
  lcWriteWatch?(path: string, b64: string, first: boolean, last: boolean): string;
  lcSetMode?(mode: string): string;
  lcReplace?(rel: string, newName: string, b64: string, first: boolean, last: boolean): string;
  // App 0.1.(next)+: keep working in the background (WorkService).
  workStart?(title: string, done: number, total: number): void;
  workInBackground?(): boolean;
  workProgress?(title: string, done: number, total: number): void;
  workStop?(): void;
  version(): string;
};
function phone(): PhoneLc | null {
  if (typeof window === "undefined") return null;
  const b = (window as unknown as { StaticCutsApp?: Partial<PhoneLc> }).StaticCutsApp;
  return b && typeof b.lcFolders === "function" ? (b as PhoneLc) : null;
}
// The Android app with Local Cuts in it (older app versions don't have it).
export const inPhoneApp = () => phone() !== null;
// Local Cuts can run automatically here: the Windows app or the Android app.
export const autoKind = (): "windows" | "android" | null => (tauri() ? "windows" : phone() ? "android" : null);

// An answer the app sends back later (folder picker, folder listing).
function phoneAsync<T>(start: (id: string) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = Math.random().toString(36).slice(2);
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail as { id: string; ok: boolean; value?: T; error?: string };
      if (d?.id !== id) return;
      window.removeEventListener("staticcuts-app-result", on);
      if (d.ok) resolve(d.value as T); else reject(new Error(d.error ?? "The app couldn't do that."));
    };
    window.addEventListener("staticcuts-app-result", on);
    start(id);
  });
}
function toB64(b: Uint8Array) {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const androidDesk = {
  folders: async (): Promise<Folders> => JSON.parse(phone()!.lcFolders()) as Folders,
  choose: (which: "watch" | "library") => phoneAsync<Folders>((id) => phone()!.lcChoose(which, id)),
  list: () => phoneAsync<string[]>((id) => phone()!.lcList(id)),
  file: async (rel: string): Promise<File> => {
    const r = await fetch(`/__app/watched?rel=${encodeURIComponent(rel)}`);
    if (!r.ok) throw new Error(`Couldn't read ${rel}`);
    return new File([await r.blob()], rel.split("/").pop() || rel);
  },
  // New songs wait in the app until this page takes them: straight away, and
  // whenever the app says more arrived.
  onNewFiles: async (cb: (rels: string[]) => void) => {
    const take = () => {
      try { const rels = JSON.parse(phone()!.lcTakePending()) as string[]; if (rels.length) cb(rels); } catch { /* fine */ }
    };
    window.addEventListener("staticcuts-new-files", take);
    take();
    return () => window.removeEventListener("staticcuts-new-files", take);
  },
  write: async (path: string, blob: Blob, into: "library" | "watch" = "library") => {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const CH = 768 * 1024;
    const b = phone()!;
    for (let i = 0; i === 0 || i < bytes.length; i += CH) {
      const part = toB64(bytes.subarray(i, i + CH)), first = i === 0, last = i + CH >= bytes.length;
      const err = into === "watch" ? (b.lcWriteWatch?.(path, part, first, last) ?? "Update the app.") : b.lcWrite(path, part, first, last);
      if (err) throw new Error(err);
    }
  },
  // Fix a song where it is: the tidied file replaces the original, under
  // its new name. Answers where it is now (and its size), so it's not tidied
  // again.
  replace: async (rel: string, newName: string, blob: Blob): Promise<{ rel: string; size: number }> => {
    const b = phone()!;
    if (!b.lcReplace) throw new Error("Update the app to fix songs in place.");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const CH = 768 * 1024;
    let res: { rel?: string; size?: number; error?: string } = {};
    for (let i = 0; i === 0 || i < bytes.length; i += CH) {
      res = JSON.parse(b.lcReplace(rel, newName, toB64(bytes.subarray(i, i + CH)), i === 0, i + CH >= bytes.length));
      if (res.error) throw new Error(res.error);
    }
    return { rel: res.rel ?? rel, size: res.size ?? bytes.length };
  },
  setMode: async (mode: "copy" | "replace"): Promise<Folders> => {
    const b = phone()!;
    if (!b.lcSetMode) throw new Error("Update the app to fix songs in place.");
    return JSON.parse(b.lcSetMode(mode)) as Folders;
  },
  canReplace: () => typeof phone()?.lcReplace === "function",
};

// mode (Android and Windows apps): "copy" = tidy copies in folder 2;
// "replace" = fix songs where they are.
export type Folders = { watch: string | null; library: string | null; mode?: "copy" | "replace" };

// Android app: while Local Cuts works through a folder, the app keeps going
// with the app in the background or the screen locked (a progress
// notification), and keeps the screen awake while it's open. Older app
// versions don't have it: nothing happens.
export const phoneWork = {
  start: (title: string, done: number, total: number) => { try { phone()?.workStart?.(title, done, total); } catch { /* fine */ } },
  progress: (title: string, done: number, total: number) => { try { phone()?.workProgress?.(title, done, total); } catch { /* fine */ } },
  stop: () => { try { phone()?.workStop?.(); } catch { /* fine */ } },
  // App updates from 3 Dec keep the job going with the app in the background.
  background: () => { try { return !!phone()?.workInBackground?.(); } catch { return false; } },
};

// Files are named by their path inside the watched folder ("Carti/x.mp3").
// Fixing songs in place: the Android app, and the Windows app since 3 Dec
// (set_mode / replace_watched / write_watched; older installs answer with
// "update the app").
const NEED_UPDATE = "Update the app to fix songs where they are (tray icon → Check for updates).";
export const inPlace = {
  can: () => !!tauri() || androidDesk.canReplace(),
  setMode: async (mode: "copy" | "replace"): Promise<Folders> => {
    if (!tauri()) return androidDesk.setMode(mode);
    try { return (await tauri()!.core.invoke("set_mode", { mode })) as Folders; }
    catch (e) { throw new Error(/not found|not allowed|unknown|command/i.test(String(e)) ? NEED_UPDATE : String(e)); }
  },
  replace: async (rel: string, newName: string, blob: Blob): Promise<{ rel: string; size: number }> => {
    if (!tauri()) return androidDesk.replace(rel, newName, blob);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return (await tauri()!.core.invoke("replace_watched", bytes, {
      headers: { "x-rel": encodeURIComponent(rel), "x-name": encodeURIComponent(newName) },
    })) as { rel: string; size: number };
  },
  writeWatch: async (path: string, blob: Blob) => {
    if (!tauri()) return androidDesk.write(path, blob, "watch");
    await tauri()!.core.invoke("write_watched", new Uint8Array(await blob.arrayBuffer()), { headers: { "x-path": encodeURIComponent(path) } });
  },
};

export const desktop = {
  folders: async (): Promise<Folders> => tauri() ? (await tauri()!.core.invoke("get_folders")) as Folders : androidDesk.folders(),
  choose: async (which: "watch" | "library"): Promise<Folders> => tauri() ? (await tauri()!.core.invoke("choose_folder", { which })) as Folders : androidDesk.choose(which),
  // Every song already in the watched folder.
  list: async (): Promise<string[]> => tauri() ? (await tauri()!.core.invoke("list_watched")) as string[] : androidDesk.list(),
  // One song from the watched folder, as a File the page can read.
  file: async (rel: string): Promise<File> => {
    if (!tauri()) return androidDesk.file(rel);
    const bytes = (await tauri()!.core.invoke("read_watched", { rel })) as ArrayBuffer;
    return new File([bytes], rel.split("/").pop() || rel);
  },
  // New songs that have finished arriving (the app waits until a file has
  // stopped growing, so half-downloaded files aren't picked up).
  onNewFiles: (cb: (rels: string[]) => void) => !tauri() ? androidDesk.onNewFiles(cb) :
    tauri()!.event.listen("local-cuts://new-files", (e) => cb((e.payload as string[]) ?? [])),
  // Start with Windows (quietly, in the tray).
  autostart: async (): Promise<boolean> => tauri() ? (await tauri()!.core.invoke("get_autostart")) as boolean : false,
  setAutostart: async (on: boolean): Promise<boolean> => (await tauri()!.core.invoke("set_autostart", { on })) as boolean,
  // A Windows notification after a batch ("3 new songs tidied…").
  tidied: (count: number, failed: number) => {
    if (!tauri()) { try { phone()?.lcTidied(count, failed); } catch { /* fine */ } return Promise.resolve(); }
    return tauri()!.core.invoke("tidied", { count, failed }).catch(() => {});
  },
  // A newer app version already downloaded (its version), or null. Older
  // installs don't have these commands; they just answer null.
  updateReady: async (): Promise<string | null> => {
    if (!tauri()) return null;
    try { return ((await tauri()!.core.invoke("update_status")) as string | null) ?? null; } catch { return null; }
  },
  onUpdateReady: (cb: (version: string) => void) => !tauri() ? Promise.resolve(() => {}) :
    tauri()!.event.listen("local-cuts://update-ready", (e) => cb(String(e.payload ?? ""))),
  installUpdate: () => tauri()!.core.invoke("install_update"),
  // This app's version (null on installs too old to say).
  appVersion: async (): Promise<string | null> => {
    if (!tauri()) { try { return phone()?.version() ?? null; } catch { return null; } }
    try { return (await tauri()!.core.invoke("app_version")) as string; } catch { return null; }
  },
  // Look for an update now: the version downloaded and waiting, or null if
  // this is the newest. Throws with a plain message if it can't (old install).
  checkUpdate: async (): Promise<string | null> => {
    try { return ((await tauri()!.core.invoke("check_update")) as string | null) ?? null; }
    catch (e) {
      const m = String(e);
      if (/not found|not allowed|unknown|command/i.test(m)) throw new Error(OLD_APP);
      throw new Error(m);
    }
  },
  // NIX on this PC (owner): the local Ollama's models, and one answer from it.
  // Older installs don't have these commands: appTooOld.
  aiStatus: async (): Promise<AiStatus> => {
    try { return (await tauri()!.core.invoke("ai_status")) as AiStatus; }
    catch { return { ollama: false, models: [], pc: "this PC", appTooOld: true }; }
  },
  aiGenerate: async (model: string, prompt: string, json: boolean): Promise<string> =>
    (await tauri()!.core.invoke("ai_generate", { model, prompt, json })) as string,
};

const OLD_APP = "This copy of the app can't update itself. Download the newest version from static-cuts.com/desktop and install it over the top (no need to uninstall).";

export type AiStatus = { ollama: boolean; models: string[]; pc: string; appTooOld?: boolean };

// Writes the tidy library into the library folder ("Static-Cuts/Artist/Album/x.mp3").
export class LibraryWriter {
  async add(path: string, blob: Blob) {
    if (!tauri()) return androidDesk.write(path, blob);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    await tauri()!.core.invoke("write_library", bytes, { headers: { "x-path": encodeURIComponent(path) } });
  }
}

// Songs already tidied on this computer, so they aren't done twice
// ("path|size"). Kept in this window's storage.
// "Fix them where they are" keeps its own list (3 Dec): songs only copied
// before were never fixed, so they mustn't count as done when fixing.
const DONE_KEY = "local_desktop_done";
// v2 (3 Dec): songs fixed before this could have lost their cover, so all
// get looked at again; ones that are complete are left alone.
const FIXED_KEY = "local_fixed_done_v2";
export function doneSet(fixing = false): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(fixing ? FIXED_KEY : DONE_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
export function markDone(keys: string[], fixing = false) {
  try {
    const s = doneSet(fixing);
    keys.forEach((k) => s.add(k));
    localStorage.setItem(fixing ? FIXED_KEY : DONE_KEY, JSON.stringify([...s].slice(-50000)));
  } catch { /* fine */ }
}
