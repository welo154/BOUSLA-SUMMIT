/**
 * Inline <head> script: Chrome can fire beforeinstallprompt before the app's
 * JavaScript has loaded, so stash it on window until the install store
 * (components/pwa/install-store.ts) picks it up.
 */
export const EARLY_INSTALL_CAPTURE =
  "addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__bouslaInstall=e});";
