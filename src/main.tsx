import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./style.css";

const root = createRoot(document.getElementById("root")!);
// Isolate the read-only BLE bench from all settings editors and auto-apply
// calls. Production builds never load the preview, even with the flag set.
if (import.meta.env.DEV && import.meta.env.VITE_EXPERIMENTAL_BLE === "1" &&
    new URLSearchParams(window.location.search).has("wireless-preview")) {
  void import("./WirelessConnect").then(({ default: WirelessConnect }) => {
    root.render(<React.StrictMode><WirelessConnect /></React.StrictMode>);
  });
} else {
  root.render(<React.StrictMode><App /></React.StrictMode>);
}
