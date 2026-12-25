/**
 * Inline, dependency-free SVG icon set (24x24 grid, 1.8px stroke).
 * Static markup only — never interpolate user-provided strings here.
 */
export const ICON_PATHS = {
  logo: `<rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="url(#ff-logo-grad)" stroke="none"/><path d="M8 7.5h8M8 12h6M8 16.5h3.5" stroke="#fff" stroke-width="2.1" stroke-linecap="round"/><circle cx="17" cy="16.5" r="2.1" fill="#fff"/>`,
  reels: `<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M8 4l2.5 5M14 4l2.5 5"/><path d="m11.5 12.5 4 2.2-4 2.2z" fill="currentColor" stroke="none"/>`,
  message: `<path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L3.5 21l1.4-5A8.5 8.5 0 1 1 21 12Z"/><path d="M8.5 10.5h7M8.5 14h4.5"/>`,
  explore: `<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>`,
  sparkles: `<path d="M12 3.5 13.7 9l5.3 1.8-5.3 1.7L12 18l-1.7-5.5L5 10.8 10.3 9z"/><path d="M19 16.5v4M17 18.5h4"/>`,
  megaphone: `<path d="M4 10v4a1 1 0 0 0 1 1h2l6 4V5L7 9H5a1 1 0 0 0-1 1Z"/><path d="M17 9.5a4 4 0 0 1 0 5M7 15l1 4h3l-1-4"/>`,
  stories: `<circle cx="12" cy="12" r="8.5" stroke-dasharray="3.2 3.2"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>`,
  pause: `<rect x="6" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1.2" fill="currentColor" stroke="none"/>`,
  play: `<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>`,
  settings: `<path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.7 2.7-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-3.8v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.6 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3.2v-3.8h.2a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.6 7.2 7.3 4.5l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6v-.2h3.8v.2a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1 2.7 2.7-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v3.8h-.2a1.7 1.7 0 0 0-1.6 1Z"/>`,
  reset: `<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4.5v4.2h4.2"/>`,
  shield: `<path d="M12 3.2 4.8 6v5.6c0 4.4 3 7.8 7.2 9.2 4.2-1.4 7.2-4.8 7.2-9.2V6z"/><path d="m9 12 2.1 2.1 4-4.1"/>`,
  filter: `<path d="M3.5 5h17l-6.5 7.6V19l-4 1.5v-7.9z"/>`,
  userBlock: `<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20a6.5 6.5 0 0 1 10.2-5.3"/><circle cx="18" cy="17.5" r="3.5"/><path d="m15.5 20 5-5"/>`,
  userCheck: `<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20a6.5 6.5 0 0 1 10.2-5.3"/><path d="m15.5 17.5 1.8 1.8 3.4-3.6"/>`,
  user: `<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  trash: `<path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7"/><path d="M10 11v5M14 11v5"/>`,
  download: `<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15"/>`,
  upload: `<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 19.5h15"/>`,
  search: `<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 4.5 4.5"/>`,
  check: `<path d="m5 12.5 4.5 4.5L19 7.5"/>`,
  x: `<path d="M6 6l12 12M18 6 6 18"/>`,
  info: `<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.7v.1"/>`,
  sliders: `<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>`,
  database: `<ellipse cx="12" cy="5.5" rx="7.5" ry="3"/><path d="M4.5 5.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/><path d="M4.5 11.5v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>`,
  eyeOff: `<path d="M3 3l18 18"/><path d="M10.6 6.2A9.7 9.7 0 0 1 12 6c5 0 8.5 4.5 9.5 6a12 12 0 0 1-2.1 2.7M6.4 7.3A12.6 12.6 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6 1.5 0 2.8-.4 4-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>`,
  layers: `<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>`,
  external: `<path d="M14 4h6v6M20 4l-9 9M18 14v5.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5v-13a.5.5 0 0 1 .5-.5H10"/>`,
} as const;

export type IconName = keyof typeof ICON_PATHS;

export function iconSvg(name: IconName, className = 'icon'): string {
  return `<svg class="${className}" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name]}</svg>`;
}
