import {
  Castle,
  Compass,
  Crown,
  Diamond,
  Moon,
  Shield,
  Sparkles,
  Swords,
} from 'lucide-react';
import type { AvatarId } from '../lib/mpTypes';

interface PlayerAvatarProps {
  avatarId: AvatarId;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-6 h-6 rounded-lg',
  sm: 'w-8 h-8 rounded-xl',
  md: 'w-10 h-10 rounded-[13px]',
  lg: 'w-14 h-14 rounded-[18px]',
};

const ICON_SIZE = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-7 h-7',
};

const STYLES: Record<AvatarId, { bg: string; iconColor: string; Icon: typeof Crown; label: string }> = {
  obsidian: {
    bg: 'bg-gradient-to-br from-slate-700/80 via-zinc-900/90 to-black ring-white/20',
    iconColor: 'text-slate-100',
    Icon: Shield,
    label: 'Obsidian',
  },
  silver: {
    bg: 'bg-gradient-to-br from-slate-200/35 via-slate-500/25 to-slate-900/80 ring-white/30',
    iconColor: 'text-white',
    Icon: Sparkles,
    label: 'Silver',
  },
  crown: {
    bg: 'bg-gradient-to-br from-amber-300/25 via-stone-700/60 to-zinc-950/90 ring-amber-200/30',
    iconColor: 'text-amber-200',
    Icon: Crown,
    label: 'Crown',
  },
  knight: {
    bg: 'bg-gradient-to-br from-sky-300/25 via-slate-700/60 to-zinc-950/90 ring-sky-200/30',
    iconColor: 'text-sky-200',
    Icon: Swords,
    label: 'Blades',
  },
  compass: {
    bg: 'bg-gradient-to-br from-emerald-300/22 via-slate-700/60 to-zinc-950/90 ring-emerald-200/28',
    iconColor: 'text-emerald-200',
    Icon: Compass,
    label: 'Compass',
  },
  prism: {
    bg: 'bg-gradient-to-br from-indigo-300/25 via-slate-800/65 to-zinc-950/90 ring-indigo-200/30',
    iconColor: 'text-indigo-200',
    Icon: Diamond,
    label: 'Prism',
  },
  eclipse: {
    bg: 'bg-gradient-to-br from-zinc-300/25 via-zinc-800/80 to-black ring-white/25',
    iconColor: 'text-zinc-100',
    Icon: Moon,
    label: 'Eclipse',
  },
  rook: {
    bg: 'bg-gradient-to-br from-slate-300/28 via-slate-700/55 to-black ring-white/25',
    iconColor: 'text-slate-100',
    Icon: Castle,
    label: 'Fortress',
  },
};

export function PlayerAvatar({ avatarId, size = 'md', className = '' }: PlayerAvatarProps) {
  const meta = STYLES[avatarId] ?? STYLES.obsidian;
  const Icon = meta.Icon;
  return (
    <div
      aria-label={`${meta.label} avatar`}
      className={`shrink-0 inline-flex items-center justify-center ring-1 ring-inset shadow-md backdrop-blur-md ${SIZE_MAP[size]} ${meta.bg} ${className}`}
    >
      <Icon className={`${ICON_SIZE[size]} ${meta.iconColor}`} strokeWidth={1.8} aria-hidden="true" />
    </div>
  );
}

export function getAvatarLabel(avatarId: AvatarId): string {
  return (STYLES[avatarId] ?? STYLES.obsidian).label;
}
