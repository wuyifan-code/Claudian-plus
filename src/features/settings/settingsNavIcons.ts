import { setIcon } from 'obsidian';

export type SettingsNavIconElement =
  | { tag: 'path'; d: string }
  | { tag: 'circle'; cx: string; cy: string; r: string; dot?: boolean };

/** Simplified 1.75px linear 24px icons for top-level settings navigation tabs. */
export const SETTINGS_NAV_ICON_ELEMENTS: Readonly<Record<string, readonly SettingsNavIconElement[]>> = {
  general: [
    {
      tag: 'path',
      d: 'M12 2.75l2.1 1.68 2.68-.18.92 2.53 2.4 1.24-.54 2.63L21 12l-1.44 1.35.54 2.63-2.4 1.24-.92 2.53-2.68-.18L12 21.25l-2.1-1.68-2.68.18-.92-2.53-2.4-1.24.54-2.63L3 12l1.44-1.35-.54-2.63 2.4-1.24.92-2.53 2.68.18L12 2.75Z',
    },
    { tag: 'circle', cx: '12', cy: '12', r: '3' },
  ],
  appearance: [
    {
      tag: 'path',
      d: 'M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-.9-.5-1.3-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-7.7-9-7.7Z',
    },
    { tag: 'circle', cx: '8', cy: '11.5', r: '1', dot: true },
    { tag: 'circle', cx: '10.5', cy: '7.8', r: '1', dot: true },
    { tag: 'circle', cx: '15.2', cy: '8.4', r: '1', dot: true },
  ],
  memory: [
    {
      tag: 'path',
      d: 'M6.5 4.5A2.5 2.5 0 0 1 9 2h6a2.5 2.5 0 0 1 2.5 2.5V21L12 17l-5.5 4V4.5Z',
    },
  ],
  providers: [
    { tag: 'path', d: 'M12 3 3.5 7.5 12 12l8.5-4.5L12 3Z' },
    { tag: 'path', d: 'M3.5 12 12 16.5l8.5-4.5' },
    { tag: 'path', d: 'M3.5 16.5 12 21l8.5-4.5' },
  ],
  'agents-skills': [
    { tag: 'path', d: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3Z' },
    { tag: 'path', d: 'M19 3.5v3M20.5 5h-3' },
  ],
  workspace: [
    {
      tag: 'path',
      d: 'M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
    },
  ],
  advanced: [
    { tag: 'path', d: 'M4 8h8.5M17.5 8H20M4 16h2.5M11.5 16H20' },
    { tag: 'circle', cx: '15', cy: '8', r: '2.3' },
    { tag: 'circle', cx: '9', cy: '16', r: '2.3' },
  ],
};

export function renderSettingsNavIcon(
  iconEl: HTMLElement,
  categoryId: string,
  fallbackIcon?: string,
): void {
  const elements = SETTINGS_NAV_ICON_ELEMENTS[categoryId];
  if (elements && typeof iconEl.createSvg === 'function') {
    const svg = iconEl.createSvg('svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const def of elements) {
      const node = svg.createSvg(def.tag);
      if (def.tag === 'path') {
        node.setAttribute('d', def.d);
      } else {
        node.setAttribute('cx', def.cx);
        node.setAttribute('cy', def.cy);
        node.setAttribute('r', def.r);
        if (def.dot) {
          node.setAttribute('fill', 'currentColor');
          node.setAttribute('stroke', 'none');
        }
      }
    }
    return;
  }

  if (fallbackIcon) {
    setIcon(iconEl, fallbackIcon);
  }
}
