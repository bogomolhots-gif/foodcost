export function hasTelegramLaunch(app) {
  if (typeof app?.initData !== "string" || !app.initData) return false;
  const fields = new URLSearchParams(app.initData);
  return /^[1-9]\d*$/.test(fields.get("auth_date") || "") && /^[a-f0-9]{64}$/i.test(fields.get("hash") || "");
}

export function openTelegramSurface(app) {
  if (!hasTelegramLaunch(app)) return;
  app.ready?.();
  if (app.isFullscreen) return;
  if (typeof app.requestFullscreen !== "function" || app.isVersionAtLeast?.("8.0") === false) {
    app.expand?.();
    return;
  }

  function unsubscribe() {
    app.offEvent?.("fullscreenFailed", onFailure);
    app.offEvent?.("fullscreenChanged", onChange);
  }
  function onFailure({ error } = {}) {
    unsubscribe();
    if (error !== "ALREADY_FULLSCREEN" && !app.isFullscreen) app.expand?.();
  }
  function onChange() {
    if (app.isFullscreen) unsubscribe();
  }
  app.onEvent?.("fullscreenFailed", onFailure);
  app.onEvent?.("fullscreenChanged", onChange);
  try {
    app.requestFullscreen();
  } catch {
    onFailure();
  }
}
