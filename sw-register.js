// Register the service worker on every page load. No-op if unsupported
// or if the page is served over file:// (which can't run SWs).

(function () {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol === 'file:') return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .catch(err => console.warn('[leaf] sw registration failed:', err.message));
  });

  // Re-flush any queued vaults when we come back online
  window.addEventListener('online', () => {
    navigator.serviceWorker.controller?.postMessage({ type: 'flush-queue' });
  });

  // Replay queued vaults when the SW pushes them back to us
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'replay-vault' && window.LeafVault?.postSave) {
      window.LeafVault.postSave(e.data.payload).catch(() => {});
    }
  });
})();
