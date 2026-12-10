import React, { useEffect, useState } from 'react';
import { Laptop, Smartphone, Download, CheckCircle2 } from 'lucide-react';
import { RtoiqLogo } from './RtoiqLogo';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type Platform = 'android' | 'ios' | 'desktop';

function detectPlatform(): Platform {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && 'ontouchend' in document)) return 'ios';
  return 'desktop';
}

function isInstalled(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true)
  );
}

const STEPS: Record<Platform, { title: string; Icon: typeof Smartphone; steps: string[] }> = {
  android: {
    title: 'Android',
    Icon: Smartphone,
    steps: ['Open this page in Chrome.', 'Tap "Install RTOIQ" below, or the menu (⋮) → "Install app".', 'Open RTOIQ from your home screen.'],
  },
  ios: {
    title: 'iPhone and iPad',
    Icon: Smartphone,
    steps: ['Open this page in Safari.', 'Tap the Share button.', 'Tap "Add to Home Screen", then "Add".'],
  },
  desktop: {
    title: 'Windows and Mac',
    Icon: Laptop,
    steps: ['Open this page in Chrome or Edge.', 'Click "Install RTOIQ" below, or the install icon in the address bar.', 'RTOIQ opens in its own window and appears in your apps.'],
  },
};

/** /get-app: one place to install RTOIQ on any device. */
export const GetAppPage: React.FC<{ onOpenApp: () => void }> = ({ onOpenApp }) => {
  const [platform] = useState<Platform>(detectPlatform);
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(isInstalled);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice.outcome === 'accepted') setInstalled(true);
    setPrompt(null);
  };

  const order: Platform[] = [platform, ...(['android', 'ios', 'desktop'] as Platform[]).filter((p) => p !== platform)];

  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="h-16 border-b border-border">
        <div className="max-w-3xl mx-auto h-full px-6 flex items-center justify-between">
          <a href="/" aria-label="RTOIQ home">
            <RtoiqLogo variant="full" className="h-6 w-auto" />
          </a>
          <button
            type="button"
            onClick={onOpenApp}
            className="h-10 px-4 rounded-md bg-primary text-primary-fg text-sm font-medium cursor-pointer"
          >
            Open in browser
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-10 space-y-8">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold">Get the RTOIQ app</h1>
          <p className="text-sm text-fg-muted max-w-xl">
            One app for phone and computer. It installs from your browser in a few seconds, updates itself, and works the
            same as the website. Free during the beta, no card needed.
          </p>
        </div>

        <section className="border border-border bg-surface rounded-xl p-5 flex flex-wrap items-center gap-4">
          {installed ? (
            <p className="flex items-center gap-2 text-sm font-medium">
              <CheckCircle2 className="w-5 h-5 text-primary" aria-hidden="true" /> RTOIQ is installed on this device.
            </p>
          ) : prompt ? (
            <button
              type="button"
              onClick={install}
              className="inline-flex items-center gap-2 h-11 px-5 rounded-md bg-primary text-primary-fg text-sm font-semibold cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" /> Install RTOIQ
            </button>
          ) : (
            <p className="text-sm text-fg-muted">
              {platform === 'ios'
                ? 'On iPhone, install from Safari\'s Share menu (steps below).'
                : 'Your browser will show the install option once the page has loaded, or use the steps below.'}
            </p>
          )}
          <button type="button" onClick={onOpenApp} className="text-sm font-medium text-primary hover:underline cursor-pointer">
            Or keep using it in the browser
          </button>
        </section>

        <ol className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {order.map((p) => {
            const { title, Icon, steps } = STEPS[p];
            return (
              <li key={p} className={`border rounded-xl p-5 bg-surface ${p === platform ? 'border-primary' : 'border-border'}`}>
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Icon className="w-4 h-4 text-fg-subtle" aria-hidden="true" /> {title}
                  {p === platform && <span className="text-[11px] font-normal text-fg-subtle">this device</span>}
                </h2>
                <ol className="mt-3 space-y-2 text-sm text-fg-muted list-decimal pl-4">
                  {steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </li>
            );
          })}
        </ol>

        <p className="text-xs text-fg-subtle">
          Your order data stays in your account. The app does not store order files on your phone beyond what the website
          already keeps in your browser.
        </p>
      </main>
    </div>
  );
};
