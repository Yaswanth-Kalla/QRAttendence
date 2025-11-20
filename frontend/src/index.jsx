import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

const root = createRoot(document.getElementById("root"));
root.render(<App />);

// register service worker
if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    try {
      const reg = await navigator.serviceWorker.register("/service-worker.js");
      console.log("SW registered", reg);

      // optionally request a periodic sync registration if supported
    } catch (e) {
      console.warn("SW registration failed", e);
    }
  });
}

// listen for messages from SW (e.g., sync done)
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (ev) => {
    if (ev.data && ev.data.type === "SYNC_DONE") {
      // when sync completes, reload session list if app is a student
      // send a custom event; App.jsx listens to 'sw-sync' event
      window.dispatchEvent(new Event("sw-sync"));
    }
  });
}
