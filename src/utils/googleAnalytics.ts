/**
 * Google tag for public (signed-out) pages only.
 *
 * VITE_GOOGLE_TAG_ID accepts either:
 *   - a GA4 measurement ID (G-XXXXXXX): loads gtag.js and sends page views, or
 *   - a Tag Manager container ID (GTM-XXXXXXX): loads gtm.js and pushes a
 *     `rtoiq_page_view` dataLayer event. In GTM, fire the GA4 tag on a Custom
 *     Event trigger named `rtoiq_page_view` (not "All Pages" / History Change).
 * Anything else, or unset, keeps tracking off.
 *
 * - The script is not loaded until the first public page view, so a merchant
 *   who arrives already signed in never loads it.
 * - Inside the merchant workspace nothing is sent: GA4 is switched off with
 *   `ga-disable-<ID>`; for GTM no events are pushed and Consent Mode
 *   analytics/ad storage are set to denied.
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

export type GoogleTag = { kind: 'ga4' | 'gtm'; id: string };

const GA4_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/;
const GTM_ID_PATTERN = /^GTM-[A-Z0-9]{4,20}$/;

export function getGoogleTag(
  raw: unknown = import.meta.env.VITE_GOOGLE_TAG_ID ?? import.meta.env.VITE_GA_MEASUREMENT_ID
): GoogleTag | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().toUpperCase();
  if (GA4_ID_PATTERN.test(id)) return { kind: 'ga4', id };
  if (GTM_ID_PATTERN.test(id)) return { kind: 'gtm', id };
  return null;
}

let loadedId: string | null = null;

function ensureGtag(): Gtag {
  window.dataLayer = window.dataLayer || [];
  if (!window.gtag) {
    window.gtag = function gtag() {
      // gtag.js / gtm.js expect the `arguments` object itself, not an array.
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
  }
  return window.gtag;
}

function ensureLoaded(tag: GoogleTag): void {
  if (loadedId === tag.id || typeof document === 'undefined') return;
  const gtag = ensureGtag();
  const script = document.createElement('script');
  script.async = true;
  if (tag.kind === 'ga4') {
    gtag('js', new Date());
    gtag('config', tag.id, {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tag.id)}`;
  } else {
    gtag('consent', 'default', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
    window.dataLayer!.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tag.id)}`;
  }
  document.head.appendChild(script);
  loadedId = tag.id;
}

/**
 * Call on every view change. `isPublicPage` must be false for any signed-in
 * or workspace screen; then nothing is sent.
 */
export function trackPublicPageView(isPublicPage: boolean, path: string, tag = getGoogleTag()): void {
  if (!tag || typeof window === 'undefined') return;

  if (tag.kind === 'ga4') {
    window[`ga-disable-${tag.id}`] = !isPublicPage;
    if (!isPublicPage) return;
    ensureLoaded(tag);
    window.gtag?.('event', 'page_view', {
      page_path: path,
      page_location: window.location.origin + path,
      page_title: document.title,
    });
    return;
  }

  // GTM
  if (!isPublicPage) {
    if (loadedId === tag.id) ensureGtag()('consent', 'update', { analytics_storage: 'denied' });
    return;
  }
  const wasLoaded = loadedId === tag.id;
  ensureLoaded(tag);
  if (wasLoaded) ensureGtag()('consent', 'update', { analytics_storage: 'granted' });
  window.dataLayer!.push({
    event: 'rtoiq_page_view',
    page_path: path,
    page_location: window.location.origin + path,
    page_title: document.title,
  });
}
