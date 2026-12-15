"use client";

import { useEffect } from "react";

/**
 * Marks the page once React is running in it (`<html data-ready>`). The desktop app watches for
 * this after loading a page, and loads the page again if it never comes (desktop/main.mjs).
 */
export function ReadyMark() {
  useEffect(() => {
    document.documentElement.dataset.ready = "1";
  }, []);
  return null;
}
