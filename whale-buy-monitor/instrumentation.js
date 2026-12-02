export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensureWatchStarted } = await import("./api_handlers.js");
    ensureWatchStarted();
  }
}
