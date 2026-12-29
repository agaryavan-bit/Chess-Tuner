import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import { AuthScreen } from './components/AuthScreen';
import { BotGameScreen } from './components/BotGameScreen';
import { ChessboardScreen } from './components/ChessboardScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  buildReviewHistoryFromMatchMoves,
  buildReviewHistoryFromPgn,
  GameReviewScreen,
  type GameReviewPayload,
} from './components/GameReviewScreen';
import { MultiplayerGameScreen } from './components/MultiplayerGameScreen';
import { MultiplayerReplayScreen } from './components/MultiplayerReplayScreen';
import { OpeningLessonScreen } from './components/OpeningLessonScreen';
import { PlayBotsScreen, type StartBotGameConfig } from './components/PlayBotsScreen';
import { PlayOnlineScreen } from './components/PlayOnlineScreen';
import { SpectatorScreen } from './components/SpectatorScreen';
import { WhiteOpeningsScreen } from './components/WhiteOpeningsScreen';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { BLACK_OPENINGS } from './data/blackOpenings';
import type { OpeningDefinition } from './data/openings.types';
import { WHITE_OPENINGS } from './data/whiteOpenings';
import {
  fetchAllLessonProgress,
  type LessonProgressRecord,
} from './lib/lessonProgress';
import type { CompletedMatchSummary, PublicMatchSnapshot } from './lib/mpTypes';

type AppView =
  | 'board'
  | 'white-openings'
  | 'black-openings'
  | 'lesson'
  | 'bots'
  | 'bot-game'
  | 'game-review'
  | 'online'
  | 'mp-game'
  | 'mp-spectate'
  | 'mp-replay';

function readInitialJoinCode(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('join')?.trim().toUpperCase();
    return code && code.length >= 4 && code.length <= 10 ? code : null;
  } catch {
    return null;
  }
}

function AuthenticatedWorkspace() {
  const { user } = useAuth();
  const [pendingJoinCode, setPendingJoinCode] = useState<string | null>(() => readInitialJoinCode());
  const [view, setView] = useState<AppView>(() => (readInitialJoinCode() ? 'online' : 'board'));
  const [selectedOpening, setSelectedOpening] = useState<OpeningDefinition | null>(null);
  const [activeBotConfig, setActiveBotConfig] = useState<StartBotGameConfig | null>(null);
  const [activeReviewPayload, setActiveReviewPayload] = useState<GameReviewPayload | null>(null);
  const [reviewBackTarget, setReviewBackTarget] = useState<'bots' | 'online' | 'mp-replay'>('bots');
  const [activeMpMatchId, setActiveMpMatchId] = useState<string | null>(null);
  const [activeMpSnapshot, setActiveMpSnapshot] = useState<PublicMatchSnapshot | null>(null);
  const [spectateMatchId, setSpectateMatchId] = useState<string | null>(null);
  const [replayMatch, setReplayMatch] = useState<CompletedMatchSummary | null>(null);
  const [replayPlayerColor, setReplayPlayerColor] = useState<'w' | 'b'>('w');
  const [progressMap, setProgressMap] = useState<Record<string, LessonProgressRecord>>({});

  const clearJoinCodeFromUrl = useCallback(() => {
    setPendingJoinCode(null);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('join')) {
        url.searchParams.delete('join');
        window.history.replaceState(null, '', `${url.pathname}${url.search}`);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!user?.uid) return;
    let active = true;
    fetchAllLessonProgress()
      .then((records) => {
        if (active) {
          setProgressMap(records);
        }
      })
      .catch((error) => {
        console.error('Could not load saved opening progress:', error);
      });
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const handleProgressUpdated = useCallback(
    (params: {
      openingId: string;
      variationId: string;
      completed: boolean;
      bestStep: number;
      totalSteps: number;
    }) => {
      if (!user?.uid) return;
      setProgressMap((prev) => ({
        ...prev,
        [params.openingId]: {
          userId: user.uid,
          openingId: params.openingId,
          variationId: params.variationId,
          completed: params.completed,
          bestStep: params.bestStep,
          totalSteps: params.totalSteps,
        },
      }));
    },
    [user?.uid],
  );

  return (
    <AnimatePresence mode="wait" initial={false}>
      {view === 'board' && (
        <motion.div
          key="workspace-board"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <ChessboardScreen
            onSelectWhite={() => setView('white-openings')}
            onSelectBlack={() => setView('black-openings')}
            onPlayBots={() => setView('bots')}
            onPlayOnline={() => setView('online')}
          />
        </motion.div>
      )}

      {view === 'white-openings' && (
        <motion.div
          key="workspace-white-openings"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <WhiteOpeningsScreen
            openings={WHITE_OPENINGS}
            side="white"
            progressMap={progressMap}
            onBack={() => setView('board')}
            onSelectOpening={(opening) => {
              setSelectedOpening(opening);
              setView('lesson');
            }}
          />
        </motion.div>
      )}

      {view === 'black-openings' && (
        <motion.div
          key="workspace-black-openings"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <WhiteOpeningsScreen
            openings={BLACK_OPENINGS}
            side="black"
            progressMap={progressMap}
            onBack={() => setView('board')}
            onSelectOpening={(opening) => {
              setSelectedOpening(opening);
              setView('lesson');
            }}
          />
        </motion.div>
      )}

      {view === 'bots' && (
        <motion.div
          key="workspace-bots"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <PlayBotsScreen
            onBack={() => setView('board')}
            onStartGame={(config) => {
              if (config.savedGame) {
                const sg = config.savedGame;
                setActiveReviewPayload({
                  bot: config.bot,
                  playerColor: sg.playerColor,
                  timeControlSec: sg.timeControlSec,
                  outcome: sg.result,
                  reason: sg.reason,
                  durationSec: sg.durationSec,
                  headline:
                    sg.result === 'win'
                      ? `You beat ${config.bot.name}`
                      : sg.result === 'loss'
                        ? `${config.bot.name} won`
                        : 'Game drawn',
                  history: buildReviewHistoryFromPgn(sg.pgn),
                  savedGame: sg,
                });
                setReviewBackTarget('bots');
                setView('game-review');
                return;
              }
              setActiveBotConfig(config);
              setView('bot-game');
            }}
          />
        </motion.div>
      )}

      {view === 'bot-game' && activeBotConfig && (
        <motion.div
          key={`workspace-bot-game-${activeBotConfig.bot.id}-${activeBotConfig.savedGame?.gameId ?? 'live'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <BotGameScreen
            bot={activeBotConfig.bot}
            playerColor={activeBotConfig.playerColor}
            timeControlSec={activeBotConfig.timeControlSec}
            initialSavedGame={activeBotConfig.savedGame}
            onBackToBots={() => setView('bots')}
            onOpenReview={(payload) => {
              setActiveReviewPayload(payload);
              setReviewBackTarget('bots');
              setView('game-review');
            }}
          />
        </motion.div>
      )}

      {view === 'game-review' && activeReviewPayload && (
        <motion.div
          key={
            'isOnline' in activeReviewPayload
              ? `workspace-game-review-online-${activeReviewPayload.matchId}`
              : `workspace-game-review-${activeReviewPayload.bot.id}-${activeReviewPayload.history.length}-${activeReviewPayload.durationSec}`
          }
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <GameReviewScreen
            payload={activeReviewPayload}
            backLabel={
              reviewBackTarget === 'mp-replay'
                ? 'Back to Replay'
                : reviewBackTarget === 'online'
                  ? 'Back to Play Online'
                  : 'Back to Bots'
            }
            onBackToBots={() => setView(reviewBackTarget)}
            onRematch={
              'isOnline' in activeReviewPayload
                ? undefined
                : () => {
                    setActiveBotConfig({
                      bot: activeReviewPayload.bot,
                      playerColor: activeReviewPayload.playerColor,
                      timeControlSec: activeReviewPayload.timeControlSec,
                    });
                    setView('bot-game');
                  }
            }
          />
        </motion.div>
      )}

      {view === 'lesson' && selectedOpening && (
        <motion.div
          key={`workspace-lesson-${selectedOpening.id}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <OpeningLessonScreen
            opening={selectedOpening}
            initialCompleted={Boolean(progressMap[selectedOpening.id]?.completed)}
            onBackToOpenings={() =>
              setView(selectedOpening.side === 'black' ? 'black-openings' : 'white-openings')
            }
            onProgressUpdated={handleProgressUpdated}
          />
        </motion.div>
      )}

      {view === 'online' && (
        <motion.div
          key="workspace-online"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <PlayOnlineScreen
            initialJoinCode={pendingJoinCode}
            onClearInitialJoinCode={clearJoinCodeFromUrl}
            onBack={() => setView('board')}
            onOpenBotHistory={() => setView('bots')}
            onOpenMatch={(matchId, snap) => {
              setActiveMpMatchId(matchId);
              setActiveMpSnapshot(snap ?? null);
              setView('mp-game');
            }}
            onSpectateMatch={(matchId) => {
              setSpectateMatchId(matchId);
              setView('mp-spectate');
            }}
            onReplayMatch={(match, color) => {
              setReplayMatch(match);
              setReplayPlayerColor(color ?? 'w');
              setView('mp-replay');
            }}
            onReviewMatch={(match, color) => {
              const opp = color === 'w' ? match.black : match.white;
              const me = color === 'w' ? match.white : match.black;
              const outcome: 'win' | 'loss' | 'draw' =
                match.winner === 'draw' ? 'draw' : match.winner === color ? 'win' : 'loss';
              setActiveReviewPayload({
                isOnline: true,
                matchId: match.matchId,
                opponent: {
                  name: opp.username,
                  rating: opp.ratingBefore,
                  avatarId: opp.avatarId,
                },
                playerColor: color,
                timeControlLabel: match.timeControlLabel,
                outcome,
                reason: match.endReason,
                durationSec: 0,
                headline:
                  outcome === 'win'
                    ? `You beat ${opp.username}`
                    : outcome === 'loss'
                      ? `${opp.username} won`
                      : 'Game drawn',
                history: buildReviewHistoryFromMatchMoves(match.moves),
                ratingDelta: {
                  before: me.ratingBefore,
                  after: me.ratingAfter,
                  delta: me.ratingDelta,
                },
              });
              setReviewBackTarget('online');
              setView('game-review');
            }}
          />
        </motion.div>
      )}

      {view === 'mp-game' && activeMpMatchId && (
        <motion.div
          key={`workspace-mp-game-${activeMpMatchId}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <MultiplayerGameScreen
            matchId={activeMpMatchId}
            initialSnapshot={activeMpSnapshot}
            onBackToHub={() => setView('online')}
            onOpenMatch={(nextId, snap) => {
              setActiveMpMatchId(nextId);
              setActiveMpSnapshot(snap ?? null);
              setView('mp-game');
            }}
            onOpenReview={(payload) => {
              setActiveReviewPayload(payload);
              setReviewBackTarget('online');
              setView('game-review');
            }}
          />
        </motion.div>
      )}

      {view === 'mp-spectate' && spectateMatchId && (
        <motion.div
          key={`workspace-mp-spectate-${spectateMatchId}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <SpectatorScreen
            matchId={spectateMatchId}
            onBack={() => setView('online')}
          />
        </motion.div>
      )}

      {view === 'mp-replay' && replayMatch && (
        <motion.div
          key={`workspace-mp-replay-${replayMatch.matchId}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          <MultiplayerReplayScreen
            match={replayMatch}
            playerColor={replayPlayerColor}
            onBack={() => setView('online')}
            onOpenReview={(payload) => {
              setActiveReviewPayload(payload);
              setReviewBackTarget('mp-replay');
              setView('game-review');
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function AppRouter() {
  const { user, authReady, isEnteringApp } = useAuth();

  if (!authReady) {
    return <div className="fixed inset-0 bg-[#070709]" />;
  }

  const isAuthenticatedScreenVisible = Boolean(user) && !isEnteringApp;

  return (
    <div className="relative min-h-screen w-full bg-[#070709]">
      <AnimatePresence mode="wait" initial={false}>
        {isAuthenticatedScreenVisible ? (
          <motion.div
            key="authenticated-workspace"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
            className="min-h-screen w-full bg-[#070709]"
          >
            <AuthenticatedWorkspace />
          </motion.div>
        ) : (
          <motion.div
            key="auth-screen"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
          >
            <AuthScreen />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <AuthProvider>
          <AppRouter />
        </AuthProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
