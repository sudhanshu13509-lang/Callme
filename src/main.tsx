import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6 text-center gap-4">
          <p className="text-sm text-[#A1A1AA] max-w-sm">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="min-h-[40px] px-5 rounded-lg bg-[#0F766E] text-white text-xs font-medium cursor-pointer"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

interface EarlyInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __callscribeInstallPrompt?: EarlyInstallPromptEvent | null;
    __callscribeInstalled?: boolean;
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  window.__callscribeInstallPrompt = e as EarlyInstallPromptEvent;
  window.dispatchEvent(new Event('callscribe:installready'));
});

window.addEventListener('appinstalled', () => {
  window.__callscribeInstallPrompt = null;
  window.__callscribeInstalled = true;
  window.dispatchEvent(new Event('callscribe:installed'));
});

if (import.meta.env.PROD) {
  try {
    registerSW({
      immediate: true,
      onRegisterError: () => {
        // Ignore registration restrictions inside embedded frames
      },
    });
  } catch {
    // Ignore
  }
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => {
      for (const reg of regs) {
        void reg.unregister();
      }
    })
    .catch(() => {});
  if (typeof caches !== 'undefined') {
    caches
      .keys()
      .then((keys) => {
        for (const key of keys) {
          if (key.includes('workbox') || key.includes('vite-pwa')) {
            void caches.delete(key);
          }
        }
      })
      .catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
