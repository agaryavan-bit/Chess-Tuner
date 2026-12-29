import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { AnimatePresence, motion } from 'framer-motion';
import { Globe, RotateCcw, Swords, UserCircle2 } from 'lucide-react';
import { playCaptureSound, playMoveSound } from '../lib/sound';
import { StockfishEngineManager } from '../lib/stockfishEngine';
import { AccountModal } from './AccountModal';
import { EvalBar } from './EvalBar';
import { InteractiveChessboard } from './InteractiveChessboard';
import { LiquidBackdrop } from './LiquidBackdrop';

interface ChessboardScreenProps {
  onSelectWhite: () => void;
  onSelectBlack: () => void;
  onPlayBots: () => void;
  onPlayOnline: () => void;
}

export function ChessboardScreen({
  onSelectWhite,
  onSelectBlack,
  onPlayBots,
  onPlayOnline,
}: ChessboardScreenProps) {
  const [fen, setFen] = useState(() => new Chess().fen());
  const [lastMove, setLastMove] = useState<{ from: Square; to: Square } | null>(null);
  const [moveCount, setMoveCount] = useState(0);
  const [evalCp, setEvalCp] = useState<number | null>(null);
  const [evalMate, setEvalMate] = useState<number | null>(null);
  const [isEvalSearching, setIsEvalSearching] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const evalEngineRef = useRef<StockfishEngineManager | null>(null);

  useEffect(() => {
    const engine = evalEngineRef.current ?? new StockfishEngineManager();
    evalEngineRef.current = engine;
    void engine
      .analyze({
        fen,
        depth: 12,
        moveTimeMs: 450,
        multiPv: 1,
        onUpdate: (result) => {
          if (result.fen !== fen) return;
          setIsEvalSearching(result.isSearching);
          if (result.bestMove) {
            setEvalCp(result.bestMove.scoreCp);
            setEvalMate(result.bestMove.mate);
          } else if (result.error && result.error.includes('Checkmate')) {
            const board = new Chess(fen);
            setEvalCp(null);
            setEvalMate(board.turn() === 'w' ? -0 : 0);
          } else if (result.error && result.error.includes('Draw')) {
            setEvalCp(0);
            setEvalMate(null);
          }
        },
      })
      .catch(() => {
        setIsEvalSearching(false);
      });
  }, [fen]);

  useEffect(() => {
    return () => {
      evalEngineRef.current?.terminate();
      evalEngineRef.current = null;
    };
  }, []);

  const statusText = useMemo(() => {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) {
      const winner = chess.turn() === 'w' ? 'Black' : 'White';
      return `Checkmate · ${winner} wins`;
    }
    if (chess.isStalemate()) {
      return 'Stalemate · Draw';
    }
    if (chess.isDraw()) {
      return 'Draw';
    }
    if (chess.inCheck()) {
      return `Check · ${chess.turn() === 'w' ? 'White' : 'Black'} to move`;
    }
    return null;
  }, [fen]);

  const handleMoveAttempt = (move: Move) => {
    if (move.isCapture()) {
      playCaptureSound();
    } else {
      playMoveSound();
    }
    setFen(move.after);
    setLastMove({ from: move.from, to: move.to });
    setMoveCount((prev) => prev + 1);
  };

  const handleReset = () => {
    setFen(new Chess().fen());
    setLastMove(null);
    setMoveCount(0);
    setEvalCp(null);
    setEvalMate(null);
  };

  return (
    <main className="relative min-h-screen w-full overflow-hidden flex items-center justify-center px-2 sm:px-4 py-2 sm:py-3 bg-[#070709]">
      <LiquidBackdrop />

      <button
        type="button"
        onClick={() => setAccountOpen(true)}
        aria-label="Account settings"
        className="liquid-glass-control fixed top-3 right-3 z-20 h-9 px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-white/80 hover:text-white cursor-pointer"
      >
        <UserCircle2 className="w-4 h-4" aria-hidden="true" />
        <span className="hidden sm:inline">Account</span>
      </button>

      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 flex flex-col items-center w-full max-w-[980px] gap-2.5"
      >
        <div className="flex items-stretch justify-center gap-2 w-full">
          <EvalBar
            scoreCp={evalCp}
            mate={evalMate}
            orientation="w"
            isSearching={isEvalSearching}
          />
          <InteractiveChessboard
            fen={fen}
            onMoveAttempt={handleMoveAttempt}
            interactiveSide="both"
            lastMove={lastMove}
            sizeClassName="w-[min(calc(100vw-46px),900px,calc(100svh-112px))]"
          />
        </div>

        <AnimatePresence initial={false}>
          {(statusText || moveCount > 0) && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
              className="flex items-center justify-between gap-4 w-[min(calc(100vw-16px),936px,calc(100svh-76px))] px-1 -my-0.5"
            >
              <span className="text-[12px] font-medium text-white/70 tabular-nums">
                {statusText ?? `${moveCount} ${moveCount === 1 ? 'ply' : 'plies'} played`}
              </span>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-white/60 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset board
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-[min(calc(100vw-16px),936px,calc(100svh-76px))]">
          <button
            type="button"
            onClick={onSelectWhite}
            className="liquid-glass-btn-white h-10 sm:h-11 rounded-full text-[13px] font-semibold tracking-[0.06em] whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c10]"
          >
            WHITE
          </button>
          <button
            type="button"
            onClick={onSelectBlack}
            className="liquid-glass-btn-black h-10 sm:h-11 rounded-full text-[13px] font-semibold tracking-[0.06em] whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/45 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c10]"
          >
            BLACK
          </button>
          <button
            type="button"
            onClick={onPlayBots}
            className="liquid-glass-control h-10 sm:h-11 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold tracking-[0.06em] text-[#F4F6FA] hover:text-white whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/45 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c10]"
          >
            <Swords className="w-4 h-4 text-sky-200" aria-hidden="true" />
            PLAY BOTS
          </button>
          <button
            type="button"
            onClick={onPlayOnline}
            className="liquid-glass-control h-10 sm:h-11 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold tracking-[0.06em] text-[#F4F6FA] hover:text-white whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0c10]"
          >
            <Globe className="w-4 h-4 text-emerald-300" aria-hidden="true" />
            PLAY ONLINE
          </button>
        </div>
      </motion.div>

      <AnimatePresence>
        {accountOpen && <AccountModal onClose={() => setAccountOpen(false)} />}
      </AnimatePresence>
    </main>
  );
}
