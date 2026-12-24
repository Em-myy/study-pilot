"use client";

import { useEffect } from "react";

const PwaRegister = () => {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }

    // public/sw.js only handles push & notificationclick (no fetch cache),
    // so it is safe to register on localhost and in production without stale assets.
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch((err) => {
        console.error("Service worker registration failed:", err);
      });
  }, []);

  return null;
};

export default PwaRegister;
