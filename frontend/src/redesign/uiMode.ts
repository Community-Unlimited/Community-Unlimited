import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

export type UiMode = "redesign" | "classic";

const STORAGE_KEY = "cuos.ui_mode";
export const forceClassicUi = import.meta.env.VITE_CUOS_FORCE_CLASSIC === "true";

function parseMode(value: string | null | undefined): UiMode | undefined {
  return value === "classic" || value === "redesign" ? value : undefined;
}

function savedMode() {
  try {
    return parseMode(localStorage.getItem(STORAGE_KEY));
  } catch {
    return undefined;
  }
}

function saveMode(mode: UiMode) {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // The current tab can still switch when storage is unavailable.
  }
}

export function useUiMode(): [UiMode, (next: UiMode) => void] {
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(search);
  const urlMode = parseMode(params.get("ui"));
  const [selection, setSelection] = useState<UiMode>();

  useEffect(() => {
    if (!forceClassicUi && urlMode) saveMode(urlMode);
  }, [urlMode]);

  function setMode(next: UiMode) {
    if (forceClassicUi) return;
    setSelection(next);
    saveMode(next);
    if (params.has("ui")) {
      params.set("ui", next);
      navigate({ pathname, search: params.toString(), hash }, { replace: true, state });
    }
  }

  const defaultMode = parseMode(import.meta.env.VITE_CUOS_UI_MODE) ?? "redesign";
  return [forceClassicUi ? "classic" : urlMode ?? savedMode() ?? selection ?? defaultMode, setMode];
}
