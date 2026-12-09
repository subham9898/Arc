import React from 'react';
import Link from 'next/link';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  actionText?: string;
  actionHref?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actionText,
  actionHref,
  onAction,
}) => {
  return (
    <div className="bg-white rounded-card border border-card-border p-6 shadow-sm text-center">
      <div className="w-12 h-12 rounded-2xl bg-accent-tint flex items-center justify-center mx-auto mb-4 text-accent">
        {icon || (
          <svg
            className="w-6 h-6 stroke-current"
            viewBox="0 0 24 24"
            fill="none"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <polyline points="9 12 11 14 15 10" />
          </svg>
        )}
      </div>

      <h2 className="font-heading font-bold text-lg text-ink">
        {title}
      </h2>
      {description && (
        <p className="mt-2 text-sm text-ink-muted leading-relaxed max-w-[280px] mx-auto">
          {description}
        </p>
      )}

      {actionText && (
        <div className="mt-5">
          {actionHref ? (
            <Link
              href={actionHref}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-[12px] bg-accent text-white font-semibold text-sm hover:bg-accent-hover transition-colors min-h-touch"
            >
              {actionText}
            </Link>
          ) : (
            <button
              type="button"
              onClick={onAction}
              className="inline-flex items-center justify-center px-4 py-2.5 rounded-[12px] bg-accent text-white font-semibold text-sm hover:bg-accent-hover transition-colors min-h-touch"
            >
              {actionText}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
