import { useCallback, useEffect, useState } from "react";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";

export type NotificationPermissionState = "checking" | "granted" | "denied" | "unavailable";

// OS-level notification permission, surfaced in Settings so the system
// notification toggle can't claim to work while the OS is silently dropping
// every notification. `active` keeps the check scoped to the tab that shows
// it instead of probing the permission on every Settings open.
export function useNotificationPermission(active: boolean) {
  const [state, setState] = useState<NotificationPermissionState>("checking");
  const [sending, setSending] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setState((await isPermissionGranted()) ? "granted" : "denied");
    } catch {
      setState("unavailable");
    }
  }, []);

  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);

  const sendTest = useCallback(async () => {
    setSending(true);
    try {
      let granted = await isPermissionGranted();
      if (!granted) granted = (await requestPermission()) === "granted";
      setState(granted ? "granted" : "denied");
      if (!granted) return false;
      sendNotification({ title: "Atelier", body: "Notifications are working." });
      return true;
    } catch {
      setState("unavailable");
      return false;
    } finally {
      setSending(false);
    }
  }, []);

  return { state, sending, sendTest };
}
