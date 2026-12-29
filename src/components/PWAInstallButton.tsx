import React, { useState } from 'react';
import { Check, Copy, Download, ExternalLink, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { copyTextReliable } from '../lib/format';

export const PWAInstallButton: React.FC = () => {
  const { canNativePrompt, isInstalled, isIOS, isAndroid, isInIframe, installUrl, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (canNativePrompt) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    const ok = await copyTextReliable(installUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[#14B8A6]/35 bg-[#0D211F] hover:bg-[#133330] text-xs font-medium text-[#2DD4BF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" strokeWidth={1.6} />
        <span>Install</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-[#0D0D0F] border border-[#26262B] p-5 shadow-2xl space-y-3.5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-medium text-white">Install CallScribe</h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/10 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" strokeWidth={1.6} />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[#A1A1AA]">
              {isInIframe ? (
                <>
                  Open CallScribe directly outside this preview in{' '}
                  <strong className="text-white">Chrome</strong>, then tap{' '}
                  <strong className="text-white">⋮ → Install app</strong> for instant installation.
                </>
              ) : isIOS ? (
                <>
                  Tap <strong className="text-white">Share</strong> in Safari, then choose{' '}
                  <strong className="text-white">Add to Home Screen</strong>.
                </>
              ) : isAndroid ? (
                <>
                  In Chrome, tap <strong className="text-white">⋮</strong> and choose{' '}
                  <strong className="text-white">Install app</strong> (or{' '}
                  <strong className="text-white">Add to Home screen</strong>).
                </>
              ) : (
                <>
                  In Chrome or Edge, click the <strong className="text-white">Install</strong> icon
                  in the address bar or <strong className="text-white">⋮ → Install app</strong>.
                </>
              )}
            </p>

            {installUrl && (
              <input
                type="text"
                readOnly
                value={installUrl}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="Direct CallScribe app URL"
                className="w-full min-h-[34px] px-2.5 rounded-lg bg-black border border-[#222226] text-[11px] font-mono text-[#D4D4D8] focus:outline-none focus:border-[#14B8A6]"
              />
            )}

            <div className="space-y-2">
              {installUrl && isInIframe && (
                <a
                  href={installUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-1.5 min-h-[38px] rounded-lg bg-[#0F766E] text-white text-xs font-medium hover:bg-[#115E59] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} />
                  <span>Open app directly</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className={`w-full inline-flex items-center justify-center gap-1.5 min-h-[38px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  isInIframe
                    ? 'bg-[#141418] border border-[#2C2C32] text-[#E4E4E7] hover:bg-[#1E1E24]'
                    : 'bg-[#0F766E] text-white hover:bg-[#115E59]'
                }`}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#2DD4BF]" />
                    <span>Link copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.6} />
                    <span>Copy link for Chrome</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
