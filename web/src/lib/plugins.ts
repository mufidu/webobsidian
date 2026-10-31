/**
 * Obsidian community-plugin loader + API shim (PRD FR-8, browser side).
 *
 * Obsidian plugins are CommonJS modules that `require('obsidian')` and export a
 * default class extending `Plugin`. We provide a compatibility shim exposing a
 * commonly-used subset of the Obsidian API, then evaluate each enabled plugin's
 * main.js against it. Plugins relying on Electron/Node internals will fail
 * softly (their missing-API calls throw and are caught) — logged, not fatal.
 */
import { api } from './api';
import { useStore } from './store';

// ---- Minimal Obsidian API shim ------------------------------------------
class Events {
  private handlers: Record<string, Function[]> = {};
  on(name: string, cb: Function) { (this.handlers[name] ??= []).push(cb); return { name, cb }; }
  off(name: string, cb: Function) { this.handlers[name] = (this.handlers[name] ?? []).filter((h) => h !== cb); }
  trigger(name: string, ...args: unknown[]) { (this.handlers[name] ?? []).forEach((h) => h(...args)); }
}

export class Notice {
  constructor(message: string, _timeout?: number) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 4000);
  }
}

class TFile {
  constructor(public path: string, public name: string) {}
  get basename() { return this.name.replace(/\.[^.]+$/, ''); }
  get extension() { return this.name.split('.').pop() ?? ''; }
}

class TFolder {
  constructor(public path: string, public name: string) {}
}

class Vault extends Events {
  getName() { return 'WebObsidian'; }
  async read(file: TFile) { const r = await api.read(file.path); return typeof r === 'string' ? r : r.content; }
  async cachedRead(file: TFile) { return this.read(file); }
  async modify(file: TFile, data: string) { await api.write(file.path, data); }
  async create(path: string, data: string) { await api.write(path, data); return new TFile(path, path.split('/').pop()!); }
  async delete(file: TFile) { await api.remove(file.path); }
  getMarkdownFiles(): TFile[] { return flattenFiles(); }
  getFiles(): TFile[] { return flattenFiles(); }
  getAbstractFileByPath(path: string) { return new TFile(path, path.split('/').pop() ?? path); }
}

class Workspace extends Events {
  getActiveFile(): TFile | null {
    const p = useStore.getState().activePath;
    return p ? new TFile(p, p.split('/').pop()!) : null;
  }
  onLayoutReady(cb: () => void) { cb(); }
}

class App {
  vault = new Vault();
  workspace = new Workspace();
  metadataCache = new Events();
  keymap = {};
  setting = {};
  commands = {
    addCommand: (_cmd: unknown) => {},
    executeCommandById: (_id: string) => {},
  };
  fileManager = {
    getNewFileParent: (_path: string) => ({ path: '' }),
  };
}

abstract class Component {
  register(cb: Function) { return cb; }
  registerEvent(_e: unknown) { return _e; }
  registerInterval(id: number) { return id; }
  registerDomEvent(_el: any, _type: any, _callback: any, _options?: any) {}
  load() {}
  unload() {}
  addChild<T>(c: T) { return c; }
  removeChild<T>(c: T) { return c; }
}

abstract class Plugin extends Component {
  app: App;
  manifest: unknown;
  constructor(app: App, manifest: unknown) { super(); this.app = app; this.manifest = manifest; }
  addCommand(_cmd: unknown) {}
  addRibbonIcon(_icon: string, _title: string, _cb?: Function) { return document.createElement('div'); }
  addStatusBarItem() { return document.createElement('div'); }
  addSettingTab(_tab: unknown) {}
  registerView(_t: string, _f: unknown) {}
  registerExtensions(_exts: unknown, _viewType: unknown) {}
  registerMarkdownPostProcessor(_fn: unknown) {}
  registerEditorExtension(_ext: unknown) {}
  registerHoverLinkSource(_id: string, _info: unknown) {}
  async loadData() {
    try {
      const id = (this.manifest as any)?.id;
      if (id) {
        const res = await fetch(`/api/plugins/${id}/data.json`, { credentials: 'include' });
        if (res.ok) return await res.json();
      }
    } catch {}
    return {};
  }
  async saveData(data: unknown) {
    try {
      const id = (this.manifest as any)?.id;
      if (id) {
        await fetch(`/api/plugins/${id}/data`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(data),
        });
      }
    } catch {}
  }
  abstract onload(): void | Promise<void>;
  onunload() {}
}

class PluginSettingTab { constructor(public app: App, public plugin: Plugin) {} display() {} hide() {} }
class Modal { constructor(public app: App) {} open() {} close() {} onOpen() {} onClose() {} }
class Setting {
  constructor(containerEl: HTMLElement) { this.el = containerEl; }
  el: HTMLElement;
  setName(_n: string) { return this; }
  setDesc(_d: string) { return this; }
  addText(cb: Function) { cb({ setValue: () => ({}), onChange: () => ({}), setPlaceholder: () => ({}) }); return this; }
  addToggle(cb: Function) { cb({ setValue: () => ({}), onChange: () => ({}) }); return this; }
  addButton(cb: Function) { cb({ setButtonText: () => ({}), onClick: () => ({}), setCta: () => ({}) }); return this; }
  addDropdown(cb: Function) { cb({ addOption: () => ({}), setValue: () => ({}), onChange: () => ({}) }); return this; }
}

function flattenFiles(): TFile[] {
  const tree = useStore.getState().tree;
  const out: TFile[] = [];
  const walk = (n: any) => {
    if (n.type === 'file') out.push(new TFile(n.path, n.name));
    n.children?.forEach(walk);
  };
  tree?.children?.forEach(walk);
  return out;
}

const Platform = {
  isDesktop: false,
  isDesktopApp: false,
  isMobile: false,
  isMobileApp: false,
  isIosApp: false,
  isAndroidApp: false,
  isMacOS: false,
  isWin: false,
  isLinux: false,
  isSafari: false,
};

const obsidianModule = {
  App, Plugin, Component, Notice, TFile, TFolder, Vault, Workspace, Events,
  PluginSettingTab, Modal, Setting, Platform,
  View: class extends Component {},
  WorkspaceLeaf: class {},
  MarkdownView: class extends Component {},
  ItemView: class extends Component {},
  Menu: class {
    addItem(_cb: Function) { return this; }
    addSeparator() { return this; }
    showAtPosition(_pos: unknown) { return this; }
    hide() {}
  },
  MenuItem: class {
    setTitle(_t: string) { return this; }
    setIcon(_i: string) { return this; }
    onClick(_cb: Function) { return this; }
    setDisabled(_d: boolean) { return this; }
  },
  addIcon: () => {},
  normalizePath: (p: string) => p.replace(/\\/g, '/'),
  moment: Object.assign(() => ({ format: () => new Date().toISOString() }), { locale: () => '' }),
  debounce: (fn: Function, _wait?: number) => fn,
  requestUrl: async (_opt: unknown) => ({ status: 200, json: async () => ({}), text: async () => '' }),
  parseYaml: (_y: string) => ({}),
  stringifyYaml: (_o: unknown) => '',
};

const sharedApp = new App();
const loaded = new Map<string, { instance: Plugin }>();

/** Evaluate one plugin's main.js against the shim. */
export async function loadPlugin(id: string, manifest: any) {
  if (loaded.has(id)) return;
  const code = await fetch(`/api/plugins/${id}/main.js`, { credentials: 'include' }).then((r) => r.text());
  const module = { exports: {} as any };
  const require = (name: string) => {
    if (name === 'obsidian') return obsidianModule;
    if (name === 'path') {
      return {
        join: (...parts: string[]) => parts.filter(Boolean).join('/').replace(/\/+/g, '/'),
        basename: (p: string, ext?: string) => {
          let b = p.split('/').pop() || '';
          if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length);
          return b;
        },
        dirname: (p: string) => p.split('/').slice(0, -1).join('/') || '.',
        extname: (p: string) => {
          const m = p.match(/\.[^.]+$/);
          return m ? m[0] : '';
        },
      };
    }
    throw new Error(`Plugin "${id}" required unsupported module: ${name}`);
  };
  // eslint-disable-next-line no-new-func
  const fn = new Function('module', 'exports', 'require', code);
  fn(module, module.exports, require);
  const PluginClass = module.exports.default ?? module.exports;
  const instance: Plugin = new PluginClass(sharedApp, manifest);
  await instance.onload?.();
  loaded.set(id, { instance });
  // inject plugin styles if any
  if (manifest.hasStyles) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `/api/plugins/${id}/styles.css`;
    document.head.appendChild(link);
  }
  console.log(`[plugin] loaded ${id}`);
}

/** Load all enabled community plugins. Failures are logged, not fatal. */
export async function loadPlugins(): Promise<void> {
  try {
    const { plugins } = await api.listPlugins();
    for (const p of plugins.filter((x: any) => x.enabled)) {
      try {
        await loadPlugin(p.id, p);
      } catch (e) {
        console.warn(`[plugin] failed to load ${p.id}:`, e);
      }
    }
  } catch {
    /* not authed / no plugins */
  }
}
