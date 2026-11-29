'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const BottomNav: React.FC = () => {
  const pathname = usePathname();

  const isToday = pathname === '/' || pathname === '/today';
  const isSquad = pathname === '/squad';
  const isProgress = pathname === '/progress';

  return (
    <nav
      aria-label="Bottom Navigation"
      className="fixed bottom-0 left-0 right-0 z-50 flex justify-center bg-transparent pointer-events-none"
    >
      <div className="w-full max-w-mobile h-nav bg-white border-t border-card-border flex items-center justify-around px-6 pointer-events-auto shadow-[0_-2px_10px_rgba(15,27,45,0.02)]">
        {/* Today Tab */}
        <Link
          href="/"
          className={`flex flex-col items-center justify-center min-h-touch min-w-[64px] transition-colors focus-visible:ring-2 focus-visible:ring-accent rounded-xl ${
            isToday ? 'text-accent' : 'text-ink-muted hover:text-ink'
          }`}
          aria-current={isToday ? 'page' : undefined}
          aria-label="Today tab"
        >
          {/* Circular check icon matching design screenshot */}
          <div className="flex items-center justify-center w-6 h-6 mb-1">
            <svg
              className={`w-5 h-5 ${isToday ? 'stroke-accent' : 'stroke-ink-muted'}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="9" />
              <polyline points="9 12 11 14 15 10" />
            </svg>
          </div>
          <span className={`text-[12px] ${isToday ? 'font-semibold' : 'font-medium'}`}>
            Today
          </span>
        </Link>

        {/* Squad Tab */}
        <Link
          href="/squad"
          className={`flex flex-col items-center justify-center min-h-touch min-w-[64px] transition-colors focus-visible:ring-2 focus-visible:ring-accent rounded-xl ${
            isSquad ? 'text-accent' : 'text-ink-muted hover:text-ink'
          }`}
          aria-current={isSquad ? 'page' : undefined}
          aria-label="Squad tab"
        >
          <div className="flex items-center justify-center w-6 h-6 mb-1">
            <svg
              className={`w-5 h-5 ${isSquad ? 'stroke-accent' : 'stroke-ink-muted'}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </div>
          <span className={`text-[12px] ${isSquad ? 'font-semibold' : 'font-medium'}`}>
            Squad
          </span>
        </Link>

        {/* Progress Tab */}
        <Link
          href="/progress"
          className={`flex flex-col items-center justify-center min-h-touch min-w-[64px] transition-colors focus-visible:ring-2 focus-visible:ring-accent rounded-xl ${
            isProgress ? 'text-accent' : 'text-ink-muted hover:text-ink'
          }`}
          aria-current={isProgress ? 'page' : undefined}
          aria-label="Progress tab"
        >
          <div className="flex items-center justify-center w-6 h-6 mb-1">
            <svg
              className={`w-5 h-5 ${isProgress ? 'stroke-accent' : 'stroke-ink-muted'}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="3" y="3" width="7" height="7" rx="2" />
              <rect x="14" y="3" width="7" height="7" rx="2" />
              <rect x="14" y="14" width="7" height="7" rx="2" />
              <rect x="3" y="14" width="7" height="7" rx="2" />
            </svg>
          </div>
          <span className={`text-[12px] ${isProgress ? 'font-semibold' : 'font-medium'}`}>
            Progress
          </span>
        </Link>
      </div>
    </nav>
  );
};
