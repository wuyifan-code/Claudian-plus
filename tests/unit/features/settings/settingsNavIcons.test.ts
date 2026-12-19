import { createMockEl } from '@test/helpers/mockElement';
import { setIcon } from 'obsidian';

import {
  renderSettingsNavIcon,
  SETTINGS_NAV_ICON_ELEMENTS,
} from '@/features/settings/settingsNavIcons';

jest.mock('obsidian', () => ({
  ...jest.requireActual('obsidian'),
  setIcon: jest.fn(),
}));

const EXPECTED_CATEGORY_IDS = [
  'general',
  'appearance',
  'memory',
  'providers',
  'agents-skills',
  'workspace',
  'advanced',
] as const;

describe('settingsNavIcons', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('defines simplified linear elements for all seven top-level settings categories', () => {
    expect(Object.keys(SETTINGS_NAV_ICON_ELEMENTS).sort()).toEqual([...EXPECTED_CATEGORY_IDS].sort());
    expect(SETTINGS_NAV_ICON_ELEMENTS.memory).toHaveLength(1);
    expect(SETTINGS_NAV_ICON_ELEMENTS.providers).toHaveLength(3);
    expect(SETTINGS_NAV_ICON_ELEMENTS.advanced).toHaveLength(3);
  });

  it.each(EXPECTED_CATEGORY_IDS)('renders linear inline svg for "%s"', (categoryId) => {
    const iconEl = createMockEl('span');

    renderSettingsNavIcon(iconEl, categoryId, 'fallback-icon');

    const svg = iconEl.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg?.getAttribute('fill')).toBe('none');
    expect(svg?.getAttribute('stroke')).toBe('currentColor');
    expect(svg?.getAttribute('stroke-width')).toBe('1.75');
    expect(svg?.getAttribute('stroke-linecap')).toBe('round');
    expect(svg?.getAttribute('stroke-linejoin')).toBe('round');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');

    const defs = SETTINGS_NAV_ICON_ELEMENTS[categoryId];
    const children = svg?.children ?? [];
    expect(children).toHaveLength(defs.length);
    for (let i = 0; i < defs.length; i += 1) {
      const def = defs[i];
      const node = children[i];
      expect(node.tagName.toLowerCase()).toBe(def.tag);
      const isPath = def.tag === 'path';
      expect(node.getAttribute('d')).toBe(isPath ? def.d : null);
      expect(node.getAttribute('cx')).toBe(isPath ? null : def.cx);
      expect(node.getAttribute('cy')).toBe(isPath ? null : def.cy);
      expect(node.getAttribute('r')).toBe(isPath ? null : def.r);
      const isDot = !isPath && Boolean(def.dot);
      expect(node.getAttribute('fill')).toBe(isDot ? 'currentColor' : null);
      expect(node.getAttribute('stroke')).toBe(isDot ? 'none' : null);
    }
    expect(setIcon).not.toHaveBeenCalled();
  });

  it('falls back to setIcon for unknown category ids', () => {
    const iconEl = createMockEl('span');

    renderSettingsNavIcon(iconEl, 'custom-category', 'puzzle');

    expect(iconEl.querySelector('svg')).toBeNull();
    expect(setIcon).toHaveBeenCalledWith(iconEl, 'puzzle');
  });

  it('falls back to setIcon when createSvg is unavailable', () => {
    const iconEl = { createSvg: undefined } as unknown as HTMLElement;

    renderSettingsNavIcon(iconEl, 'general', 'settings');

    expect(setIcon).toHaveBeenCalledWith(iconEl, 'settings');
  });
});
