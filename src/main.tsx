import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installAndroidUsbSerial } from "./androidUsb";
import "./style.css";

installAndroidUsbSerial();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
