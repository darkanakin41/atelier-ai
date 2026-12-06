import { useEffect } from "react";
import { useSettings } from "@/store/settings";
import { useUpdates } from "@/store/updates";

// Atelier often runs for days from the tray, so a check at startup alone
// would rarely see a release.
const RECHECK_MS = 6 * 60 * 60 * 1000;

export function useUpdateChecks() {
  const loaded = useSettings((s) => s.loaded);
  const enabled = useSettings((s) => s.checkUpdates);

  useEffect(() => {
    if (!loaded || !enabled) return;
    const check = () => void useUpdates.getState().check({ quiet: true });
    check();
    const timer = setInterval(check, RECHECK_MS);
    return () => clearInterval(timer);
  }, [loaded, enabled]);
}
