// Optional error tracking via Sentry's free tier (5k events/month).
//
// Activates only if `services.errorTracking.dsn` is set in leaf-config.json.
// When inactive, all calls become silent no-ops so app code can call
// LeafSentry.captureException(err) anywhere without conditional checks.

(function () {
  const cfg = (window.LeafConfig?.loadConfig() || {});
  const dsn = cfg.services?.errorTracking?.dsn;

  // No-op stub used when Sentry isn't configured
  const noop = () => {};
  const stub = {
    captureException: noop,
    captureMessage: noop,
    addBreadcrumb: noop,
    setUser: noop,
    setTag: noop,
    flush: () => Promise.resolve(),
  };

  if (!dsn) {
    window.LeafSentry = stub;
    return;
  }

  // Real Sentry from CDN (free tier, no install needed)
  const SDK = 'https://browser.sentry-cdn.com/8.20.0/bundle.tracing.min.js';
  const s = document.createElement('script');
  s.src = SDK;
  s.crossOrigin = 'anonymous';
  s.onload = () => {
    if (!window.Sentry) { window.LeafSentry = stub; return; }
    window.Sentry.init({
      dsn,
      environment: cfg.services.errorTracking.environment || 'production',
      release: 'leaf@1.0.0',
      tracesSampleRate: 0.1,
      // Don't accidentally ship vault contents in error reports
      beforeSend(event) {
        if (event.request?.data) delete event.request.data;
        if (event.contexts?.state?.localStorage) delete event.contexts.state.localStorage;
        return event;
      },
    });
    window.LeafSentry = window.Sentry;

    // Global handlers
    window.addEventListener('error', (e) => window.Sentry.captureException(e.error || e.message));
    window.addEventListener('unhandledrejection', (e) => window.Sentry.captureException(e.reason));
  };
  s.onerror = () => { window.LeafSentry = stub; };
  document.head.appendChild(s);
})();
