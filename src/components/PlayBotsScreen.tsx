import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Clock, History, Play, Shuffle, X } from 'lucide-react';
import {
  BOT_CATEGORIES_ORDER,
  BOT_CATEGORY_META,
  BOT_TIME_CONTROLS,
  CHESS_BOTS,
  getBotById,
  type BotDifficultyTier,
  type ChessBotProfile,
} from '../data/chessBots';
import { fetchUserBotGames, type SavedBotGame } from '../lib/botGames';
import { BotAvatar } from './BotAvatar';
import { LiquidBackdrop } from './LiquidBackdrop';

export type PlayerColorChoice = 'w' | 'b' | 'random';

export interface StartBotGameConfig {
  bot: ChessBotProfile;
  playerColor: 'w' | 'b';
  timeControlSec: number;
  savedGame?: SavedBotGame;
}

interface PlayBotsScreenProps {
  onBack: () => void;
  onStartGame: (config: StartBotGameConfig) => void;
}

type DifficultyFilter = 'All' | BotDifficultyTier;
type ActiveTab = 'opponents' | 'history';

const DIFFICULTY_FILTERS: DifficultyFilter[] = [
  'All',
  'Beginner',
  'Novice',
  'Intermediate',
  'Advanced',
  'Master',
];

function formatTimeControlLabel(seconds: number): string {
  if (seconds <= 0) return 'Unlimited';
  return `${Math.round(seconds / 60)} min`;
}

function formatDateShort(ms?: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export function PlayBotsScreen({ onBack, onStartGame }: PlayBotsScreenProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>('opponents');
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>('All');
  const [setupBot, setSetupBot] = useState<ChessBotProfile | null>(null);
  const [colorChoice, setColorChoice] = useState<PlayerColorChoice>('w');
  const [timeControlSec, setTimeControlSec] = useState<number>(300);

  const [savedGames, setSavedGames] = useState<SavedBotGame[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab !== 'history') return;
    let active = true;
    setLoadingHistory(true);
    setHistoryError(null);
    fetchUserBotGames(25)
      .then((list) => {
        if (active) setSavedGames(list);
      })
      .catch(() => {
        if (active) setHistoryError('Could not load saved games right now.');
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab]);

  const groupedCategories = useMemo(() => {
    const tiers = difficultyFilter === 'All' ? BOT_CATEGORIES_ORDER : [difficultyFilter];
    return tiers
      .map((tier) => ({
        meta: BOT_CATEGORY_META[tier],
        bots: CHESS_BOTS.filter((b) => b.difficulty === tier),
      }))
      .filter((group) => group.bots.length > 0);
  }, [difficultyFilter]);

  const handleLaunchGame = () => {
    if (!setupBot) return;
    const resolvedColor: 'w' | 'b' =
      colorChoice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : colorChoice;
    onStartGame({
      bot: setupBot,
      playerColor: resolvedColor,
      timeControlSec,
    });
    setSetupBot(null);
  };

  const handleOpenSavedReview = (game: SavedBotGame) => {
    const matchedBot = getBotById(game.botId) ?? CHESS_BOTS[0];
    onStartGame({
      bot: matchedBot,
      playerColor: game.playerColor,
      timeControlSec: game.timeControlSec,
      savedGame: game,
    });
  };

  return (
    <main className="relative min-h-screen w-full overflow-y-auto overflow-x-hidden bg-[#070709] px-5 sm:px-8 py-8 sm:py-10">
      <LiquidBackdrop />

      <div className="relative z-10 mx-auto w-full max-w-[1180px] space-y-7">
        {/* Header */}
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-5">
          <div className="space-y-3">
            <button
              type="button"
              onClick={onBack}
              className="liquid-glass-control inline-flex items-center gap-2 h-9 px-3.5 rounded-full text-[13px] font-medium text-white/80 hover:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              Back
            </button>

            <div>
              <h1 className="text-[clamp(1.75rem,3vw,2.45rem)] font-semibold tracking-[-0.03em] text-[#F6F8FC] leading-tight">
                Play Bots
              </h1>
              <p className="mt-1.5 text-[14px] text-white/55">
                10 Stockfish 19 opponents · 5 distinct categories · Exact ratings
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Play Bots section"
            className="liquid-glass-track inline-flex items-center gap-1 p-1 rounded-full self-start sm:self-end"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'opponents'}
              onClick={() => setActiveTab('opponents')}
              className={`relative z-10 h-9 px-4 rounded-full text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === 'opponents' ? 'text-white' : 'text-white/55 hover:text-white/85'
              }`}
            >
              {activeTab === 'opponents' && (
                <motion.span
                  layoutId="bots-primary-tab"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                />
              )}
              Opponents
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={() => setActiveTab('history')}
              className={`relative z-10 h-9 px-4 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === 'history' ? 'text-white' : 'text-white/55 hover:text-white/85'
              }`}
            >
              {activeTab === 'history' && (
                <motion.span
                  layoutId="bots-primary-tab"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                />
              )}
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              Saved Games
            </button>
          </div>
        </header>

        {activeTab === 'opponents' ? (
          <>
            {/* Difficulty filter tabs */}
            <div
              role="tablist"
              aria-label="Filter bots by difficulty"
              className="liquid-glass-track inline-flex items-center gap-1 p-1 rounded-full overflow-x-auto max-w-full"
            >
              {DIFFICULTY_FILTERS.map((tier) => {
                const isActive = difficultyFilter === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setDifficultyFilter(tier)}
                    className={`relative z-10 h-8 px-3.5 rounded-full text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive ? 'text-white' : 'text-white/52 hover:text-white/85'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="bot-tier-filter"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                      />
                    )}
                    {tier}
                  </button>
                );
              })}
            </div>

            {/* Categorized Bot Showcase */}
            <div className="space-y-8">
              {groupedCategories.map(({ meta, bots }) => (
                <section key={meta.tier} className="space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-1">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className="relative w-12 h-12 rounded-[15px] overflow-hidden shrink-0 bg-[#08090d]"
                        style={{
                          boxShadow: `0 0 0 1.5px ${meta.accentHex}66, 0 8px 20px -10px rgba(0,0,0,0.9)`,
                        }}
                      >
                        <img
                          src={meta.avatarSrc}
                          alt={`${meta.tier} category avatar`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover scale-[1.08]"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                          <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#F6F8FC]">
                            {meta.tier}
                          </h2>
                          <span
                            className="text-[12.5px] font-medium"
                            style={{ color: meta.accentHex }}
                          >
                            {meta.personalityTitle}
                          </span>
                          <span className="text-[12.5px] font-semibold text-white/55 tabular-nums">
                            {meta.ratingRangeLabel}
                          </span>
                        </div>
                        <p className="text-[13px] text-white/58 leading-snug mt-0.5">
                          {meta.personalitySummary}
                        </p>
                      </div>
                    </div>

                    <p className="text-[12px] text-white/45 sm:text-right whitespace-nowrap shrink-0">
                      {meta.traits.join(' · ')}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {bots.map((bot, idx) => (
                      <motion.article
                        key={bot.id}
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: 0.28,
                          delay: Math.min(idx * 0.04, 0.2),
                          ease: [0.16, 1, 0.3, 1],
                        }}
                        className="liquid-glass-tile rounded-[22px] p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="flex items-start gap-4">
                          <BotAvatar bot={bot} size="lg" />
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-baseline justify-between gap-3">
                              <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-[#F6F8FC] truncate">
                                {bot.name}
                              </h3>
                              <span className="text-[15px] font-semibold text-white tabular-nums shrink-0">
                                {bot.targetRating}
                              </span>
                            </div>

                            <p className="text-[12.5px] text-white/55">
                              {bot.personalityLabel}
                            </p>

                            <p className="text-[13px] leading-relaxed text-white/72">
                              {bot.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                          <span className="text-[12px] text-white/50 tabular-nums">
                            Rating {bot.targetRating}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSetupBot(bot)}
                            className="liquid-glass-cta h-9 px-5 rounded-full inline-flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                            Play
                          </button>
                        </div>
                      </motion.article>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </>
        ) : (
          /* Saved Games Tab */
          <section className="space-y-4">
            {loadingHistory ? (
              <div className="liquid-glass-card rounded-[24px] p-10 text-center text-[14px] text-white/55">
                Loading your saved games…
              </div>
            ) : historyError ? (
              <div className="liquid-glass-card rounded-[24px] p-8 text-center text-[14px] text-rose-200/85">
                {historyError}
              </div>
            ) : savedGames.length === 0 ? (
              <div className="liquid-glass-card rounded-[24px] p-10 text-center space-y-2">
                <p className="text-[15px] font-medium text-[#F4F6FA]">No saved games yet</p>
                <p className="text-[13px] text-white/55">
                  Finish a game against any bot and it will appear here for future review.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {savedGames.map((game) => {
                  const matchedBot = getBotById(game.botId) ?? CHESS_BOTS[0];
                  const outcomeLabel =
                    game.result === 'win'
                      ? 'Win'
                      : game.result === 'loss'
                        ? 'Loss'
                        : 'Draw';
                  const outcomeClass =
                    game.result === 'win'
                      ? 'text-emerald-300'
                      : game.result === 'loss'
                        ? 'text-rose-300'
                        : 'text-white/75';
                  return (
                    <div
                      key={game.gameId}
                      className="liquid-glass-tile rounded-[18px] px-4 py-3.5 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <BotAvatar bot={matchedBot} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[14px] font-semibold text-[#F6F8FC] truncate">
                            <span>vs {game.botName}</span>
                            <span className="text-white/55 font-medium tabular-nums">
                              {game.botTargetRating}
                            </span>
                          </div>
                          <p className="text-[12.5px] text-white/55 tabular-nums truncate">
                            <span className={`font-semibold ${outcomeClass}`}>{outcomeLabel}</span>
                            {' · '}
                            {game.reason} · {game.playerColor === 'w' ? 'White' : 'Black'} ·{' '}
                            {game.totalMoves} moves · {formatTimeControlLabel(game.timeControlSec)}
                            {game.createdAtMs ? ` · ${formatDateShort(game.createdAtMs)}` : ''}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleOpenSavedReview(game)}
                        className="liquid-glass-control h-9 px-4 rounded-full text-[12.5px] font-medium text-white/88 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Review
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Pre-Game Setup Modal */}
      <AnimatePresence>
        {setupBot && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex items-center justify-center p-4"
            onClick={() => setSetupBot(null)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={`Start game against ${setupBot.name}`}
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-card relative w-full max-w-[440px] rounded-[28px] p-6 space-y-6"
            >
              <button
                type="button"
                onClick={() => setSetupBot(null)}
                aria-label="Close setup"
                className="liquid-glass-control absolute top-4 right-4 w-8 h-8 rounded-full flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>

              <div className="space-y-3 pr-8">
                <div className="flex items-center gap-4">
                  <BotAvatar bot={setupBot} size="lg" />
                  <div>
                    <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-[#F6F8FC]">
                      {setupBot.name}
                    </h2>
                    <p className="text-[13px] text-white/70 tabular-nums font-medium">
                      {setupBot.targetRating} · {setupBot.difficulty}
                    </p>
                    <p
                      className="text-[12px] mt-0.5 font-medium"
                      style={{ color: BOT_CATEGORY_META[setupBot.difficulty].accentHex }}
                    >
                      {BOT_CATEGORY_META[setupBot.difficulty].personalityTitle} · {setupBot.personalityLabel}
                    </p>
                  </div>
                </div>
                <p className="text-[12.5px] italic text-white/55 leading-relaxed">
                  {BOT_CATEGORY_META[setupBot.difficulty].tagline}
                </p>
              </div>

              {/* Play As Selector */}
              <div className="space-y-2.5">
                <p className="text-[12.5px] font-medium text-white/65">Play as</p>
                <div className="liquid-glass-track grid grid-cols-3 gap-1 p-1 rounded-full">
                  {(
                    [
                      { value: 'w', label: 'White' },
                      { value: 'b', label: 'Black' },
                      { value: 'random', label: 'Random' },
                    ] as const
                  ).map((opt) => {
                    const active = colorChoice === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setColorChoice(opt.value)}
                        className={`relative z-10 h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                          active ? 'text-white' : 'text-white/55 hover:text-white/85'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="bot-color-thumb"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="liquid-glass-thumb absolute inset-0 rounded-full -z-10"
                          />
                        )}
                        {opt.value === 'random' && (
                          <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Time Control Selector */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-white/65">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  Time control
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {BOT_TIME_CONTROLS.map((tc) => {
                    const active = timeControlSec === tc.seconds;
                    return (
                      <button
                        key={tc.seconds}
                        type="button"
                        onClick={() => setTimeControlSec(tc.seconds)}
                        className={`h-11 px-2 rounded-[14px] flex flex-col items-center justify-center transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-[#090a0d] font-semibold'
                            : 'liquid-glass-control text-white/82 hover:text-white'
                        }`}
                      >
                        <span className="text-[13px] leading-tight tabular-nums whitespace-nowrap">
                          {tc.label}
                        </span>
                        <span
                          className={`text-[10.5px] leading-tight ${
                            active ? 'text-[#090a0d]/65' : 'text-white/45'
                          }`}
                        >
                          {tc.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={handleLaunchGame}
                className="liquid-glass-cta w-full h-12 rounded-full inline-flex items-center justify-center gap-2 text-[14px] font-semibold cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                Start Game
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
