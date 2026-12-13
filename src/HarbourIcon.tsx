import type { HarbourRoute } from "./navigation";

// Local, stroke-based glyphs for the navigation rail and search controls.
const paths = {
  "#/keymap": "M5 5h14q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2Z M7 9h.4m2.8 0h.4m2.8 0h.4m2.8 0h.4 M7 12h.4m2.8 0h.4m2.8 0h.4m2.8 0h.4 M9 15h6",
  "#/keyboard/default-layer": "m2 8 10-5 10 5-10 5Z M2 12l10 5 10-5 M2 16l10 5 10-5",
  "#/trackpad/feel": "M3 6h4m4 0h10 M3 12h11m4 0h3 M3 18h5m4 0h9 M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M8 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  "#/trackpad/activation": "M6 5h12q3 0 3 3v8q0 3-3 3H6q-3 0-3-3V8q0-3 3-3Z M3 15h18 M12 15v4 M7 10l2 2 4-4",
  "#/trackpad/gestures": "M9 13V5a1.7 1.7 0 0 1 3.4 0v6-3a1.7 1.7 0 0 1 3.4 0v3-1a1.8 1.8 0 0 1 3.6 0v5q0 6-5 6h-2q-2 0-4-2l-5-6q1-2.5 3.2-1L9 14 M3 7l2-2 2 2",
  "#/trackpad/playground": "M4 3l16 9-7.4 1.6L9 21Z M15 16l5 5",
  "#/setup/keys": "M4 4h10q2 0 2 2v4 M4 4q-1 0-1 2v10q0 2 2 2h4 M7 12l2.5-5 2.5 5 M8 10.5h3 M12 17l3 3 6-7",
  "#/setup/trackpad": "M3 12h4l3-7 4 14 3-7h4 M5 4H3v3 M19 4h2v3 M5 20H3v-3 M19 20h2v-3",
  "#/diagnostics": "m8 6-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6",
  disconnect: "M6 4v5m6-5v5M3 9h12v3a6 6 0 0 1-6 6v3 M17 5l5 5m-5 0 5-5",
  sidebar: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Z M9 4v16",
  enter: "M20 5v9H4m5-5-5 5 5 5",
  usb: "M12 20V4 M9 7l3-4 3 4 M6 10v3l6 4 M18 8v4l-6 3 M5 10a1 1 0 1 0 2 0 1 1 0 1 0-2 0 M17 8h2V6h-2Z M11 20a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
} satisfies Record<HarbourRoute | "search" | "disconnect" | "sidebar" | "enter" | "usb", string>;

export default function HarbourIcon({ name }: { name: keyof typeof paths }) {
  return <svg className="harbour-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}
