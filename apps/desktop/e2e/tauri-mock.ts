import type { Page } from "@playwright/test";

export async function installTauriMock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let uid = 0;
    const callbacks: Record<number, (response: unknown) => void> = {};

    function transformCallback(
      callback: (response: unknown) => void,
      once: boolean,
    ): number {
      const id = uid++;
      if (once) {
        callbacks[id] = (response) => {
          delete callbacks[id];
          callback(response);
        };
      } else {
        callbacks[id] = callback;
      }
      return id;
    }

    function ipc(message: {
      cmd: string;
      callback: number;
      error: number;
      [key: string]: unknown;
    }): void {
      const { callback } = message;
      setTimeout(() => {
        const cb = callbacks[callback];
        if (cb) cb({ type: "Ok", value: null });
      }, 0);
    }

    (window as unknown as Record<string, unknown>)["__TAURI_INTERNALS__"] = {
      transformCallback,
      ipc,
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
    };
  });
}
