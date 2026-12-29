import React from 'react';

interface LogoMarkProps {
  className?: string;
}

/**
 * Slender paired audio-wave + document mark symbolizing a call recording
 * sitting cleanly beside its PDF transcript.
 */
export const LogoMark: React.FC<LogoMarkProps> = ({ className = 'w-7 h-7' }) => {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="9" fill="#0F766E" />
      <line x1="9.5" y1="15" x2="9.5" y2="21" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="13.5" y1="11.5" x2="13.5" y2="24.5" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="17.5" y1="16" x2="17.5" y2="20" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="20.75" y1="11.5" x2="20.75" y2="24.5" stroke="#99F6E4" strokeOpacity="0.6" strokeWidth="1" strokeLinecap="round" />
      <line x1="23.5" y1="13.5" x2="27.5" y2="13.5" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
      <line x1="23.5" y1="18" x2="27.5" y2="18" stroke="#CCFBF1" strokeWidth="1.7" strokeLinecap="round" />
      <line x1="23.5" y1="22.5" x2="26" y2="22.5" stroke="#CCFBF1" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
};
