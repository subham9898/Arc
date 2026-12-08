import React from 'react';

interface LogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
}

export const Logo: React.FC<LogoProps> = ({ size = 'md', showText = true }) => {
  const boxSizes = {
    sm: 'w-8 h-8 rounded-[10px]',
    md: 'w-11 h-11 rounded-[14px]',
    lg: 'w-14 h-14 rounded-[18px]',
  };

  const iconSizes = {
    sm: 'w-4 h-4',
    md: 'w-6 h-6',
    lg: 'w-7 h-7',
  };

  const textSizes = {
    sm: 'text-xl',
    md: 'text-2xl',
    lg: 'text-3xl',
  };

  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`${boxSizes[size]} bg-gradient-to-br from-[#2F68F2] to-[#1D47B8] flex items-center justify-center shadow-[0_6px_16px_-4px_rgba(35,88,216,0.45)] ring-1 ring-white/25 select-none transition-transform active:scale-95`}
      >
        <svg
          className={`${iconSizes[size]} text-white drop-shadow-xs`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </div>
      {showText && (
        <span
          className={`font-heading font-bold ${textSizes[size]} text-ink tracking-tight`}
        >
          Arc
        </span>
      )}
    </div>
  );
};
