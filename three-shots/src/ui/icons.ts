// Иконки интерфейса: простые силуэты (SVG, 64×64), цвет — currentColor (кремовый на дереве).
const S = (body: string, extra = '') =>
  `<svg viewBox="0 0 64 64" ${extra} fill="currentColor" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
/** Фигурка: голова + линии конечностей. */
const fig = (lines: string, head: [number, number]) =>
  `<circle cx="${head[0]}" cy="${head[1]}" r="5.5" stroke="none"/><path d="${lines}" fill="none" stroke-width="6"/>`;

export const ICONS = {
  revolver: S('<path stroke="none" d="M6 22h34l3-4h6v4h9v7H42l-3 3h-7l-2 4c-1 3-3 4-6 4h-2l-4 14c-.5 2-2 3-4 3H8c-2 0-3-2-2-4l6-15c1-2 1-4 0-5L6 29z"/><circle cx="34" cy="31" r="2.5" fill="#000" stroke="none" opacity=".4"/>'),
  rifle: S('<path stroke="none" d="M2 34l14-3 6-3h40v5H30l-3 3h-6l-1 3h-4l-11 6c-2 1-3 0-3-2z"/><rect x="40" y="25" width="3" height="3" stroke="none"/>'),
  bow: S('<path d="M18 6c22 10 22 42 0 52" fill="none" stroke-width="5"/><path d="M18 6v52" fill="none" stroke-width="2"/><path d="M10 32h46M48 26l8 6-8 6" fill="none" stroke-width="4"/>'),
  pistol: S('<path stroke="none" d="M10 20h40v8H34l-2 3h-6l-3 4h-2l-4 16c-.5 2-2 3-4 3H9c-2 0-3-2-2-4l5-15c1-2 0-4-1-5l-3-3z"/>'),
  dynamite: S('<g transform="rotate(30 32 34)"><rect x="22" y="14" width="18" height="42" rx="3" fill="#d23a22" stroke="#5a1408" stroke-width="2"/><rect x="22" y="20" width="18" height="3" fill="#8a1c0e" stroke="none"/><path d="M31 14c0-5 3-7 7-8" fill="none" stroke="#3a2a1a" stroke-width="3"/></g><path d="M44 6l2 4 4-2-2 4 4 2-4 1 1 4-3-3-3 3 1-4-4-1 4-2-2-4z" fill="#ffe08a" stroke="none"/>'),
  run: S(fig('M30 22l-5 14 9 7-3 14M25 36l-10 6M30 24l10 6 8-3M26 34l12 3', [34, 12])),
  crouch: S(fig('M28 22l-2 16h12l2 16M26 38l-12 2v14M28 26l14 6M42 32l14-6', [30, 13])),
  cover: S('<rect x="34" y="10" width="20" height="46" rx="2" stroke="none" opacity=".85"/>' + fig('M22 24l2 14-6 16M24 38l6 16M22 28l8 6', [22, 14])),
  hand: S('<path stroke="none" d="M20 34V16a3 3 0 016 0v14-18a3 3 0 016 0v18-16a3 3 0 016 0v18-12a3 3 0 016 0v20c0 10-6 16-15 16h-2c-6 0-10-4-13-9l-6-10a3 3 0 015-3z"/>'),
  fist: S('<path stroke="none" d="M14 24c0-4 3-6 6-6h22c4 0 8 3 8 8v12c0 9-6 16-15 16h-6c-8 0-15-6-15-15z"/><path d="M24 18v10M33 18v10M42 18v10" stroke="#3a2210" stroke-width="2.5" fill="none"/>'),
  stun: S('<path stroke="none" d="M32 6l5 12 13 1-10 8 4 13-12-8-12 8 4-13-10-8 13-1z"/><circle cx="14" cy="46" r="4" stroke="none"/><circle cx="50" cy="48" r="3" stroke="none"/><circle cx="32" cy="54" r="3.5" stroke="none"/>'),
  gesture: S('<path stroke="none" d="M26 36V10a4 4 0 018 0v18h2a4 4 0 014 1 4 4 0 016 2 4 4 0 016 3v10c0 9-6 15-15 15h-3c-6 0-10-3-13-8l-6-10a3.5 3.5 0 016-4l5 6z"/>'),
  whistle: S('<path stroke="none" d="M10 30c0-8 7-14 15-14h29v12H40c3 3 4 6 4 10 0 9-8 16-17 16S10 47 10 38z"/><circle cx="27" cy="38" r="6" fill="#3a2210" stroke="none"/><path d="M48 8l4-4M54 12l6-2M42 6l0-4" stroke-width="3" fill="none"/>'),
  shout: S('<path stroke="none" d="M8 26h10l22-14v40L18 38H8z"/><path d="M14 38l4 14h7l-3-14" stroke="none"/><path d="M48 22c4 6 4 14 0 20M54 16c7 9 7 23 0 32" fill="none" stroke-width="4"/>'),
  hourglass: S('<path d="M16 6h32M16 58h32" stroke-width="5" fill="none"/><path stroke="none" d="M20 8h24c0 12-8 16-8 24s8 12 8 24H20c0-12 8-16 8-24s-8-12-8-24z" opacity=".9"/><path d="M24 54h16l-8-10z" fill="#3a2210" stroke="none"/>'),
  eye: S('<path stroke="none" d="M4 32c8-12 18-18 28-18s20 6 28 18c-8 12-18 18-28 18S12 44 4 32z"/><circle cx="32" cy="32" r="10" fill="#3a2210" stroke="none"/><circle cx="32" cy="32" r="4" stroke="none"/>'),
  zone: S('<path d="M32 6l24 26-24 26L8 32z" fill="none" stroke-width="5"/><circle cx="32" cy="32" r="5" stroke="none"/>'),
  airshot: S('<path stroke="none" d="M28 62V30h8v32z"/><path stroke="none" d="M32 2l12 20H20z"/><path d="M14 18l-6-6M50 18l6-6M12 30H4M52 30h8" stroke-width="4" fill="none"/>'),
  rotate: S('<path d="M50 30a18 18 0 10-5 14" fill="none" stroke-width="6"/><path stroke="none" d="M42 26l14-2-2 14z"/>'),
  home: S('<path stroke="none" d="M32 8l26 22h-7v24H38V40H26v14H13V30H6z"/>'),
  pause: S('<rect x="16" y="12" width="11" height="40" rx="2" stroke="none"/><rect x="37" y="12" width="11" height="40" rx="2" stroke="none"/>'),
  fan: S('<g stroke="none"><rect x="8" y="22" width="10" height="26" rx="5"/><rect x="27" y="14" width="10" height="34" rx="5"/><rect x="46" y="22" width="10" height="26" rx="5"/></g><path d="M8 54h48" stroke-width="4"/>'),
  tracks: S('<g stroke="none"><ellipse cx="22" cy="44" rx="7" ry="11"/><ellipse cx="42" cy="22" rx="7" ry="11"/><circle cx="16" cy="28" r="3"/><circle cx="22" cy="27" r="3"/><circle cx="28" cy="29" r="3"/><circle cx="36" cy="7" r="3"/><circle cx="42" cy="6" r="3"/><circle cx="48" cy="8" r="3"/></g>'),
  snare: S('<circle cx="32" cy="38" r="16" fill="none" stroke-width="5"/><path d="M32 22V4M26 10l6-6 6 6" fill="none" stroke-width="5"/>'),
  dots: S('<circle cx="14" cy="32" r="6" stroke="none"/><circle cx="32" cy="32" r="6" stroke="none"/><circle cx="50" cy="32" r="6" stroke="none"/>'),
  heart: S('<path stroke="none" d="M32 56L10 34C2 26 6 12 18 12c6 0 10 4 14 9 4-5 8-9 14-9 12 0 16 14 8 22z"/>'),
  plus: S('<path stroke="none" d="M24 6h16v18h18v16H40v18H24V40H6V24h18z"/>'),
  skull: S('<path stroke="none" d="M32 6C18 6 10 16 10 28c0 7 3 12 8 15v9h28v-9c5-3 8-8 8-15C54 16 46 6 32 6z"/><circle cx="23" cy="29" r="6" fill="#3a2210" stroke="none"/><circle cx="41" cy="29" r="6" fill="#3a2210" stroke="none"/>'),
};
export type IconName = keyof typeof ICONS;
