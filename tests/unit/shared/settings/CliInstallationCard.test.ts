interface MockEl {
  tag: string;
  cls: string;
  classes: Set<string>;
  attrs: Record<string, string>;
  text: string;
  children: MockEl[];
  listeners: Record<string, Array<(event?: unknown) => void>>;
  createDiv: (opts?: { cls?: string; text?: string; attr?: Record<string, string> }) => MockEl;
  createSpan: (opts?: { cls?: string; text?: string; attr?: Record<string, string> }) => MockEl;
  createEl: (tag: string, opts?: { cls?: string; text?: string; attr?: Record<string, string> }) => MockEl;
  setAttribute: (name: string, value: string) => void;
  setText: (text: string) => void;
  addClass: (cls: string) => void;
  toggleClass: (cls: string, force: boolean) => void;
  addEventListener: (event: string, cb: (event?: unknown) => void) => void;
}

function makeMockEl(tag = 'div', opts: { cls?: string; text?: string; attr?: Record<string, string> } = {}): MockEl {
  const el: MockEl = {
    tag,
    cls: opts.cls ?? '',
    classes: new Set((opts.cls ?? '').split(/\s+/).filter(Boolean)),
    attrs: { ...(opts.attr ?? {}) },
    text: opts.text ?? '',
    children: [],
    listeners: {},
    createDiv(childOpts = {}) {
      const child = makeMockEl('div', childOpts);
      el.children.push(child);
      return child;
    },
    createSpan(childOpts = {}) {
      const child = makeMockEl('span', childOpts);
      el.children.push(child);
      return child;
    },
    createEl(childTag, childOpts = {}) {
      const child = makeMockEl(childTag, childOpts);
      el.children.push(child);
      return child;
    },
    setAttribute(name, value) {
      el.attrs[name] = value;
    },
    setText(text) {
      el.text = text;
    },
    addClass(cls) {
      el.classes.add(cls);
    },
    toggleClass(cls, force) {
      if (force) el.classes.add(cls);
      else el.classes.delete(cls);
    },
    addEventListener(event, cb) {
      (el.listeners[event] ??= []).push(cb);
    },
  };
  return el;
}

function findByClass(root: MockEl, cls: string): MockEl | null {
  if (root.classes.has(cls)) return root;
  for (const child of root.children) {
    const found = findByClass(child, cls);
    if (found) return found;
  }
  return null;
}

jest.mock('obsidian', () => ({
  setIcon: jest.fn(),
  Setting: class MockSetting {
    setName() { return this; }
    setDesc() { return this; }
    addToggle(cb: (toggle: Record<string, unknown>) => void) {
      const toggle: Record<string, unknown> = {
        setValue: () => toggle,
        onChange: () => toggle,
      };
      cb(toggle);
      return this;
    }
    addText(cb: (text: Record<string, unknown>) => void) {
      const inputEl = makeMockEl('input');
      const text: Record<string, unknown> = {
        inputEl,
        setPlaceholder: () => text,
        setValue: () => text,
        onChange: () => text,
      };
      cb(text);
      return this;
    }
    addButton(cb: (btn: Record<string, unknown>) => void) {
      const btn: Record<string, unknown> = {
        setButtonText: () => btn,
        onClick: () => btn,
      };
      cb(btn);
      return this;
    }
  },
}));

jest.mock('@/shared/settings/cliPathResolver', () => ({
  createDebouncedAsyncRunner: () => ({
    schedule: jest.fn(),
    flush: jest.fn(async () => undefined),
    nextGeneration: () => 1,
    isLatest: () => true,
    cancel: jest.fn(),
  }),
  detectCliPath: jest.fn(async () => null),
  resolveCliPathInput: jest.fn(async () => ({ path: null, error: null })),
}));

import { ProviderRegistry } from '@/core/providers/ProviderRegistry';
import { renderCliInstallationCard } from '@/shared/settings/CliInstallationCard';
import type { CliInstallationInfo } from '@/shared/settings/cliInstallationInspector';

describe('CliInstallationCard', () => {
  it('renders found status, version pill, and resolved path while keeping body collapsed', async () => {
    const container = makeMockEl();
    const inspect = jest.fn(async (): Promise<CliInstallationInfo> => ({
      status: 'found',
      path: 'C:\\Users\\demo\\AppData\\Roaming\\npm\\codex.cmd',
      version: '0.104.0',
      source: 'auto',
    }));

    const handle = renderCliInstallationCard({
      container: container as unknown as HTMLElement,
      cliName: 'Codex CLI',
      providerId: 'codex',
      cliPath: {
        name: 'CLI path',
        desc: 'Codex CLI path',
        binaryName: 'codex',
        placeholder: 'codex',
        currentValue: '',
        getEnvPath: () => undefined,
        onPersistPath: async () => undefined,
      },
      inspect,
    });

    await Promise.resolve();
    await Promise.resolve();

    const dot = findByClass(container, 'claudian-plus-cli-installation-dot')!;
    const version = findByClass(container, 'claudian-plus-cli-installation-version')!;
    const pathEl = findByClass(container, 'claudian-plus-cli-installation-path')!;
    const body = findByClass(container, 'claudian-plus-cli-installation-body')!;

    expect(dot.attrs['data-state']).toBe('found');
    expect(version.text).toBe('v0.104.0');
    expect(pathEl.text).toBe('C:\\Users\\demo\\AppData\\Roaming\\npm\\codex.cmd');
    expect(body.classes.has('claudian-plus-hidden')).toBe(true);

    // Header click toggles expansion
    const header = findByClass(container, 'claudian-plus-cli-installation-header')!;
    header.listeners.click?.[0]?.();
    expect(body.classes.has('claudian-plus-hidden')).toBe(false);
    expect(handle.cliPathHandle).toBeDefined();
  });

  it('auto-expands when missing and discards stale concurrent probe results', async () => {
    const container = makeMockEl();
    let resolveFirst!: (info: CliInstallationInfo) => void;
    const inspect = jest.fn()
      .mockImplementationOnce(() => new Promise<CliInstallationInfo>((resolve) => {
        resolveFirst = resolve;
      }))
      .mockResolvedValueOnce({
        status: 'missing',
        path: null,
        version: null,
        source: 'auto',
      });

    const handle = renderCliInstallationCard({
      container: container as unknown as HTMLElement,
      cliName: 'Pi',
      providerId: 'pi',
      cliPath: {
        name: 'CLI path',
        desc: 'Pi CLI path',
        binaryName: 'pi',
        placeholder: 'pi',
        currentValue: '',
        getEnvPath: () => undefined,
        onPersistPath: async () => undefined,
      },
      inspect,
    });

    // Trigger a newer refresh before the first completes
    const secondRefresh = handle.refresh();
    await secondRefresh;

    // Now resolve the stale first probe — it must not overwrite the newer missing state
    resolveFirst({
      status: 'found',
      path: '/stale/pi',
      version: '9.9.9',
      source: 'auto',
    });
    await Promise.resolve();

    const dot = findByClass(container, 'claudian-plus-cli-installation-dot')!;
    const body = findByClass(container, 'claudian-plus-cli-installation-body')!;
    expect(dot.attrs['data-state']).toBe('missing');
    expect(body.classes.has('claudian-plus-hidden')).toBe(false);
  });

  it('prefers the registered provider brand SVG over the Lucide fallback icon', () => {
    const spy = jest.spyOn(ProviderRegistry, 'getChatUIConfig').mockReturnValue({
      getProviderIcon: () => ({ kind: 'path', viewBox: '0 0 24 24', path: 'M0 0h24v24H0z' }),
    } as never);

    const svgChildren: MockEl[] = [];
    const container = makeMockEl();
    const attachCreateSvg = (el: MockEl): MockEl => {
      const origCreateSpan = el.createSpan;
      el.createSpan = (opts = {}) => attachCreateSvg(origCreateSpan(opts));
      const origCreateDiv = el.createDiv;
      el.createDiv = (opts = {}) => attachCreateSvg(origCreateDiv(opts));
      const origCreateEl = el.createEl;
      el.createEl = (tag, opts = {}) => attachCreateSvg(origCreateEl(tag, opts));
      (el as unknown as { createSvg: (tag: string) => unknown }).createSvg = (tag: string) => {
        const node = makeMockEl(tag);
        (node as unknown as { classList: { add: (...names: string[]) => void } }).classList = {
          add: (...names: string[]) => names.forEach(n => node.classes.add(n)),
        };
        (node as unknown as { appendChild: (child: MockEl) => MockEl }).appendChild = (child) => {
          node.children.push(child);
          return child;
        };
        attachCreateSvg(node);
        el.children.push(node);
        svgChildren.push(node);
        return node;
      };
      return el;
    };
    attachCreateSvg(container);

    try {
      renderCliInstallationCard({
        container: container as unknown as HTMLElement,
        cliName: 'Codex CLI',
        providerId: 'codex',
        icon: 'terminal',
        cliPath: {
          name: 'CLI path',
          desc: 'Codex CLI path',
          binaryName: 'codex',
          placeholder: 'codex',
          currentValue: '',
          getEnvPath: () => undefined,
          onPersistPath: async () => undefined,
        },
        inspect: async () => ({ status: 'found', path: '/bin/codex', version: '1.0.0', source: 'auto' }),
      });

      const iconWrap = findByClass(container, 'claudian-plus-cli-installation-icon')!;
      const svg = findByClass(iconWrap, 'claudian-plus-provider-icon');
      expect(svg).not.toBeNull();
      expect(svg?.attrs['data-provider']).toBe('codex');
      expect(svgChildren.some(node => node.tag === 'path')).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});
