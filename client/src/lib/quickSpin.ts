import { useEffect, useState } from "react";

const KEY = "gs_quick_spin";
const listeners = new Set<(v: boolean) => void>();

function read(): boolean {
  try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
}

/** "Quick spin" switch shared by cases and the upgrader; remembered on the device. */
export function useQuickSpin(): [boolean, (v: boolean) => void] {
  const [quick, setQuick] = useState(read);
  useEffect(() => {
    listeners.add(setQuick);
    return () => { listeners.delete(setQuick); };
  }, []);
  const set = (v: boolean) => {
    try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* private mode */ }
    listeners.forEach((l) => l(v));
  };
  return [quick, set];
}
