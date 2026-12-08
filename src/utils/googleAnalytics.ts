/**
 * Google Analytics 4 for public (signed-out) pages only.
 *
 * - Off unless VITE_GA_MEASUREMENT_ID is set to a valid GA4 ID (G-XXXXXXX).
 * - The gtag script is not loaded until the first public page view, so a
 *   merchant who arrives already signed in never loads it.
 * - Inside the merchant workspace tracking is switched off with GA's
 *   `ga-disable-<ID>` flag, so no order or risk data screens are tracked.
 * - Automatic page views, Google signals and ad personalisation are off.
 */

type Gtag = (...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}

const GA4_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/;

export function getGaMeasurementId(raw: unknown = import.meta.env.VITE_GA_MEASUREMENT_ID): string | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().toUpperCase();
  return GA4_ID_PATTERN.test(id) ? id : null;
}

let loadedId: string | null = null;

function ensureLoaded(id: string): void {
  if (loadedId === id || typeof window === 'undefined' || typeof document === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // gtag.js expects the `arguments` object itself, not an array.
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', id, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(script);
  loadedId = id;
}

/**
 * Call on every view change. `isPublicPage` must be false for any signed-in
 * or workspace screen; then nothing is sent and GA is disabled.
 */
export function trackPublicPageView(isPublicPage: boolean, path: string, id = getGaMeasurementId()): void {
  if (!id || typeof window === 'undefined') return;
  window[`ga-disable-${id}`] = !isPublicPage;
  if (!isPublicPage) return;
  ensureLoaded(id);
  window.gtag?.('event', 'page_view', {
    page_path: path,
    page_location: window.location.origin + path,
    page_title: document.title,
  });
}
