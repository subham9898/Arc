import React from 'react';
import { getAvatarTone } from '@/lib/avatarUtils';

interface AvatarProps {
  avatarUrl?: string | null;
  name?: string | null;
  seed?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  highlight?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-xs',
  sm: 'w-9 h-9 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-14 h-14 text-lg',
  xl: 'w-20 h-20 text-2xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  avatarUrl,
  name,
  seed,
  size = 'md',
  highlight = false,
  className = '',
}) => {
  const cleanName = (name || 'M').trim();
  const initial = (cleanName[0] || 'M').toUpperCase();
  const tone = getAvatarTone(seed || cleanName);
  const sizeCls = SIZE_CLASSES[size];

  if (avatarUrl) {
    return (
      <div
        className={`${sizeCls} rounded-full overflow-hidden shrink-0 ring-2 ${
          highlight ? 'ring-accent' : 'ring-white'
        } shadow-xs bg-slate-100 ${className}`}
      >
        <img
          src={avatarUrl}
          alt={cleanName}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeCls} rounded-full flex items-center justify-center font-heading font-bold shrink-0 ring-2 ${
        highlight
          ? 'bg-accent text-white ring-accent/30'
          : `${tone.bg} ${tone.text} ring-white`
      } shadow-2xs select-none ${className}`}
    >
      {initial}
    </div>
  );
};
