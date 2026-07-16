type InvokeHandlers = Record<string, (args?: Record<string, unknown>) => unknown>;

// Storybook has no Tauri runtime, so `invoke()` from @tauri-apps/api/core rejects.
// Stubbing window.__TAURI_INTERNALS__ (the global the real invoke() delegates to)
// lets story decorators feed plausible responses without module-mocking `invoke` itself.
export function mockTauriInvoke(handlers: InvokeHandlers) {
  (
    window as unknown as {
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
    }
  ).__TAURI_INTERNALS__ = {
    invoke: async (cmd, args) => {
      const handler = handlers[cmd];
      if (!handler) throw new Error(`Unhandled Tauri command in Storybook: ${cmd}`);
      return handler(args);
    },
  };
}
