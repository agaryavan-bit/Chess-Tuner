import { useState } from 'react';
import { BOT_CATEGORY_META, type ChessBotProfile } from '../data/chessBots';

interface BotAvatarProps {
  bot: ChessBotProfile;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'w-9 h-9 rounded-[12px]',
  md: 'w-12 h-12 rounded-[16px]',
  lg: 'w-16 h-16 rounded-[20px]',
};

/**
 * Fallback inline SVG glyph used only if a category portrait fails to load.
 */
function renderBotGlyph(botId: string, accent: string) {
  switch (botId) {
    case 'rookie':
      return (
        <g fill="none" stroke={accent} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="24" cy="16" r="5" fill={accent} fillOpacity="0.22" />
          <path d="M18 35h12l-2.5-9.5a5.5 5.5 0 0 0-7 0L18 35Z" fill={accent} fillOpacity="0.14" />
          <path d="M15 37h18" />
        </g>
      );
    case 'learner':
      return (
        <g fill="none" stroke={accent} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
          <path d="M24 11l11 4.5v8.5c0 6.5-4.7 11.2-11 13.5-6.3-2.3-11-7-11-13.5v-8.5L24 11Z" fill={accent} fillOpacity="0.15" />
          <circle cx="24" cy="21" r="3.2" fill={accent} fillOpacity="0.4" />
          <path d="M19 29c1.2-2.6 8.8-2.6 10 0" />
        </g>
      );
    case 'casual':
      return (
        <g fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="24" cy="24" r="11" fill={accent} fillOpacity="0.12" />
          <path d="M18 28c1-5 4.2-9 7.8-10.5l2.7 3.2-2.2 2.3 3.2 5H18Z" fill={accent} fillOpacity="0.28" />
          <circle cx="32.5" cy="15.5" r="2" fill={accent} />
        </g>
      );
    case 'challenger':
      return (
        <g fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M16 14h4v3h4v-3h4v3h4v-3h0v6l-2 2 1.5 13h-15L18 22l-2-2v-6Z" fill={accent} fillOpacity="0.18" />
          <path d="M14 36.5h20" />
          <path d="M24 23v6" />
        </g>
      );
    case 'tactician':
      return (
        <g fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M24 11l6.5 9.5L26 30h-4l-4.5-9.5L24 11Z" fill={accent} fillOpacity="0.22" />
          <path d="M21 17l6 6" />
          <path d="M15 35.5h18" />
          <circle cx="24" cy="10.5" r="1.8" fill={accent} />
          <path d="M12 24h3M33 24h3" opacity="0.65" />
        </g>
      );
    case 'strategist':
      return (
        <g fill="none" stroke={accent} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <polygon points="24,10 35,17 35,31 24,38 13,31 13,17" fill={accent} fillOpacity="0.14" />
          <polygon points="24,16 30,20 30,28 24,32 18,28 18,20" fill={accent} fillOpacity="0.26" />
          <circle cx="24" cy="24" r="2.2" fill={accent} />
        </g>
      );
    case 'aggressor':
      return (
        <g fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M13 33l6-17 5 8 5-13 6 22H13Z" fill={accent} fillOpacity="0.22" />
          <path d="M14 36.5h20" />
          <path d="M24 11l2.5 5-2.5 2.5-2.5-2.5L24 11Z" fill={accent} />
        </g>
      );
    case 'expert':
      return (
        <g fill="none" stroke={accent} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 33l2-15 8 6 8-6 2 15H14Z" fill={accent} fillOpacity="0.2" />
          <path d="M24 10l3.2 8.5L24 22l-3.2-3.5L24 10Z" fill={accent} fillOpacity="0.34" />
          <circle cx="15" cy="14.5" r="1.7" fill={accent} />
          <circle cx="33" cy="14.5" r="1.7" fill={accent} />
          <path d="M14 36.5h20" />
        </g>
      );
    case 'master':
      return (
        <g fill="none" stroke={accent} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M24 9v7M20.5 12.5h7" />
          <path d="M15 34c0-9 3-15 9-17 6 2 9 8 9 17H15Z" fill={accent} fillOpacity="0.2" />
          <path d="M12.5 34.5c2.2-6 5-10 11.5-10s9.3 4 11.5 10" opacity="0.55" />
          <path d="M14 37.5h20" />
        </g>
      );
    case 'grandmaster':
    default:
      return (
        <g fill="none" stroke={accent} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="24" cy="24" r="15" opacity="0.32" strokeDasharray="3 3" />
          <path d="M24 8.5v6M21 11.5h6" />
          <path d="M15 33l1.5-11 7.5 4 7.5-4L33 33H15Z" fill={accent} fillOpacity="0.28" />
          <path d="M14 36.5h20" />
          <circle cx="24" cy="21" r="2.2" fill={accent} />
        </g>
      );
  }
}

export function BotAvatar({ bot, size = 'md', className = '' }: BotAvatarProps) {
  const category = BOT_CATEGORY_META[bot.difficulty];
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      className={`relative shrink-0 overflow-hidden flex items-center justify-center bg-[#08090d] ${SIZE_CLASSES[size]} ${className}`}
      style={{
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.22), 0 0 0 1.5px ${bot.accentHex}66, 0 8px 22px -10px rgba(0,0,0,0.9)`,
      }}
      aria-hidden="true"
    >
      {!imgFailed ? (
        <img
          src={category.avatarSrc}
          alt={`${bot.difficulty} bot portrait`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover scale-[1.08]"
        />
      ) : (
        <svg viewBox="0 0 48 48" className="w-[86%] h-[86%]">
          {renderBotGlyph(bot.id, bot.accentHex)}
        </svg>
      )}
      <span
        className="pointer-events-none absolute inset-0 rounded-[inherit]"
        style={{
          boxShadow: `inset 0 0 0 1px ${bot.accentHex}44, inset 0 10px 18px -12px rgba(255,255,255,0.28)`,
        }}
      />
    </div>
  );
}
