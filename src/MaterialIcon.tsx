// Google Material Icons, Apache-2.0. See public/licenses/Apache-2.0.txt.
// The paths are kept locally so device setup does not depend on a font download.
const paths = {
  menu: 'M3 18h18v-2H3zm0-5h18v-2H3zm0-7v2h18V6z',
  close: 'M19 6.41L17.59 5L12 10.59L6.41 5L5 6.41L10.59 12L5 17.59L6.41 19L12 13.41L17.59 19L19 17.59L13.41 12z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19L21 7l-1.41-1.41z',
  keyboard: 'M20 5H4c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2M11 8h2v2h-2zm0 3h2v2h-2zM8 8h2v2H8zm0 3h2v2H8zM7 13H5v-2h2zm0-3H5V8h2zm9 7H8v-2h8zm0-4h-2v-2h2zm0-3h-2V8h2zm3 3h-2v-2h2zm0-3h-2V8h2z',
  tune: 'M3 17v2h6v-2zm0-12v2h10V5zm10 16v-2h8v-2h-8v-2h-2v6zM7 9v2H3v2h4v2h2V9zm14 4v-2H11v2zm-6-4h2V7h4V5h-4V3h-2z',
  checklist: 'M22 7h-9v2h9zm0 8h-9v2h9zM5.54 11 2 7.46l1.41-1.41 2.12 2.12 4.24-4.24 1.41 1.41zm0 8L2 15.46l1.41-1.41 2.12 2.12 4.24-4.24 1.41 1.41z',
  mouse: 'M13 1.07V9h7.93C20.46 4.83 17.17 1.54 13 1.07M12 23c4.97 0 9-4.03 9-9v-3H3v3c0 4.97 4.03 9 9 9M11 1.07C6.83 1.54 3.54 4.83 3.07 9H11z',
  code: 'M9.4 16.6 4.8 12l4.6-4.6L8 6l-6 6 6 6zm5.2 0 4.6-4.6-4.6-4.6L16 6l6 6-6 6z',
  arrow_upward: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.59 5.58L20 12l-8-8z',
  arrow_downward: 'M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.59-5.58L4 12l8 8z',
  refresh: 'M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.93 9h-2.02A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z',
  progress: 'M12 2a10 10 0 1 0 10 10h-2a8 8 0 1 1-8-8z',
  remove: 'M19 13H5v-2h14z',
  circle: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  drive_file_rename_outline: 'M3 17.25V21h3.75l11.06-11.06-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83zM11 19h10v2H9z',
  warning: 'M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z',
} as const;

export type MaterialIconName = keyof typeof paths;
export default function MaterialIcon({ name, className = '' }: { name: MaterialIconName; className?: string }) {
  return <svg className={`material-icon ${className}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d={paths[name]} /></svg>;
}
