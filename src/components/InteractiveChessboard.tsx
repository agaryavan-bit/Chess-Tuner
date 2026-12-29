import {
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, X } from 'lucide-react';
import { ChessPiece, type PieceCode } from './ChessPieces';

export interface MoveFeedback {
  type: 'correct' | 'incorrect';
  square: Square;
  fromSquare?: Square;
}

export interface EngineArrow {
  from: Square;
  to: Square;
  tone?: 'best' | 'alt' | 'hint';
}

export interface ClassificationBadgeOverlay {
  square: Square;
  symbol: string;
  bgHex: string;
  label: string;
}

export interface InteractiveChessboardProps {
  /** Current position FEN string controlled by the parent view. */
  fen: string;
  /** Called whenever a user attempts a legal move. */
  onMoveAttempt: (move: Move) => void;
  /** Board perspective ('w' puts White at bottom, 'b' puts Black at bottom). */
  orientation?: 'w' | 'b';
  /** Allow moving only 'w', only 'b', 'both', or 'none'. */
  interactiveSide?: 'w' | 'b' | 'both' | 'none';
  /** Highlight last played move squares. */
  lastMove?: { from: Square; to: Square } | null;
  /** Optional square highlighted as the recommended target square in lesson mode. */
  hintSquare?: Square | null;
  /** Optional square highlighted as the source piece square in lesson mode. */
  hintFromSquare?: Square | null;
  /** Optional Stockfish recommended move square highlights. */
  engineHighlight?: { from: Square; to: Square; tone?: 'best' | 'alt' | 'hint' } | null;
  /** Optional Stockfish recommended move SVG arrow overlay. */
  engineArrow?: EngineArrow | null;
  /** Optional check/incorrect floating tick/cross badge on a square. */
  feedback?: MoveFeedback | null;
  /** Optional Chess.com-style move classification badge (!!, !, ★, !?, ??, etc.) during Game Review. */
  classificationBadge?: ClassificationBadgeOverlay | null;
  /** Custom sizing class matching surrounding Liquid Glass layout. */
  sizeClassName?: string;
}

const WHITE_FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const WHITE_RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;
const PROMOTION_PIECES: PieceSymbol[] = ['q', 'r', 'b', 'n'];

interface PendingPromotion {
  from: Square;
  to: Square;
  color: 'w' | 'b';
}

interface DragState {
  piece: PieceCode;
  from: Square;
  clientX: number;
  clientY: number;
  hasMoved: boolean;
}

function getPieceCode(color: 'w' | 'b', type: PieceSymbol): PieceCode {
  return `${color}${type.toUpperCase()}` as PieceCode;
}

function squareToGridPercent(
  square: Square,
  orientation: 'w' | 'b',
): { x: number; y: number } {
  const fileIndex = WHITE_FILES.indexOf(square[0] as (typeof WHITE_FILES)[number]);
  const rankNum = Number(square[1]); // 1..8
  const col = orientation === 'w' ? fileIndex : 7 - fileIndex;
  const row = orientation === 'w' ? 8 - rankNum : rankNum - 1;
  return {
    x: (col + 0.5) * 12.5,
    y: (row + 0.5) * 12.5,
  };
}

export function InteractiveChessboard({
  fen,
  onMoveAttempt,
  orientation = 'w',
  interactiveSide = 'both',
  lastMove = null,
  hintSquare = null,
  hintFromSquare = null,
  engineHighlight = null,
  engineArrow = null,
  feedback = null,
  classificationBadge = null,
  sizeClassName = 'w-[min(calc(100vw-46px),820px,calc(100svh-140px))]',
}: InteractiveChessboardProps) {
  const boardRef = useRef<HTMLDivElement>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<PendingPromotion | null>(null);
  const [hoverSquare, setHoverSquare] = useState<Square | null>(null);

  const files = useMemo(
    () => (orientation === 'w' ? [...WHITE_FILES] : [...WHITE_FILES].reverse()),
    [orientation],
  );
  const ranks = useMemo(
    () => (orientation === 'w' ? [...WHITE_RANKS] : [...WHITE_RANKS].reverse()),
    [orientation],
  );

  const chess = useMemo(() => {
    const instance = new Chess();
    instance.load(fen);
    return instance;
  }, [fen]);

  const activeTurn = chess.turn();

  const canMoveSide = (color: 'w' | 'b') => {
    if (interactiveSide === 'none') return false;
    if (interactiveSide === 'both') return color === activeTurn;
    return color === interactiveSide && color === activeTurn;
  };

  const activeOrigin = dragState?.from ?? selectedSquare;
  const legalMovesForOrigin = useMemo(() => {
    if (!activeOrigin) return [];
    const piece = chess.get(activeOrigin);
    if (!piece || !canMoveSide(piece.color)) return [];
    return chess.moves({ square: activeOrigin, verbose: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrigin, chess, interactiveSide, activeTurn]);

  const legalTargetMap = useMemo(() => {
    const map = new Map<Square, Move[]>();
    for (const move of legalMovesForOrigin) {
      const existing = map.get(move.to);
      if (existing) {
        existing.push(move);
      } else {
        map.set(move.to, [move]);
      }
    }
    return map;
  }, [legalMovesForOrigin]);

  const checkedKingSquare = useMemo<Square | null>(() => {
    if (!chess.inCheck()) return null;
    const board = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const piece = board[r][c];
        if (piece && piece.type === 'k' && piece.color === activeTurn) {
          return `${WHITE_FILES[c]}${WHITE_RANKS[r]}` as Square;
        }
      }
    }
    return null;
  }, [chess, activeTurn]);

  const tryExecuteMove = (from: Square, to: Square, promotion?: PieceSymbol) => {
    const candidates = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to);
    if (candidates.length === 0) return false;

    const needsPromotion = candidates.some((m) => Boolean(m.promotion));
    if (needsPromotion && !promotion) {
      const piece = chess.get(from);
      if (piece) {
        setPendingPromotion({ from, to, color: piece.color });
      }
      return true;
    }

    const copy = new Chess(fen);
    const result = copy.move({ from, to, promotion: needsPromotion ? promotion : undefined });
    if (!result) return false;

    setSelectedSquare(null);
    setPendingPromotion(null);
    onMoveAttempt(result);
    return true;
  };

  const getSquareAtPoint = (clientX: number, clientY: number): Square | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x >= rect.width || y >= rect.height) return null;

    const col = Math.min(7, Math.max(0, Math.floor((x / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor((y / rect.height) * 8)));
    return `${files[col]}${ranks[row]}` as Square;
  };

  const handleSquarePointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    square: Square,
  ) => {
    if (pendingPromotion || interactiveSide === 'none') return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;

    const piece = chess.get(square);

    if (selectedSquare && legalTargetMap.has(square)) {
      event.preventDefault();
      tryExecuteMove(selectedSquare, square);
      return;
    }

    if (piece && canMoveSide(piece.color)) {
      event.preventDefault();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
      setSelectedSquare(square);
      setHoverSquare(square);
      setDragState({
        piece: getPieceCode(piece.color, piece.type),
        from: square,
        clientX: event.clientX,
        clientY: event.clientY,
        hasMoved: false,
      });
    } else {
      setSelectedSquare(null);
    }
  };

  const handleBoardPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragState) return;
    const origin = pointerDownPosRef.current;
    const distance = origin
      ? Math.hypot(event.clientX - origin.x, event.clientY - origin.y)
      : 0;
    const over = getSquareAtPoint(event.clientX, event.clientY);
    setHoverSquare(over);
    setDragState((prev) =>
      prev
        ? {
            ...prev,
            clientX: event.clientX,
            clientY: event.clientY,
            hasMoved: prev.hasMoved || distance > 6,
          }
        : null,
    );
  };

  const handleBoardPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragState) return;
    const dropSquare = getSquareAtPoint(event.clientX, event.clientY);
    const { from, hasMoved } = dragState;

    setDragState(null);
    setHoverSquare(null);
    pointerDownPosRef.current = null;

    if (hasMoved && dropSquare && dropSquare !== from) {
      const executed = tryExecuteMove(from, dropSquare);
      if (!executed) {
        setSelectedSquare(null);
      }
    }
  };

  const handleBoardPointerCancel = () => {
    setDragState(null);
    setHoverSquare(null);
    pointerDownPosRef.current = null;
  };

  // Compute SVG arrow endpoints in percentage coordinates (0–100 viewBox).
  const arrowCoords = useMemo(() => {
    if (!engineArrow) return null;
    const start = squareToGridPercent(engineArrow.from, orientation);
    const end = squareToGridPercent(engineArrow.to, orientation);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) return null;
    // Shorten slightly at tip so the arrowhead lands cleanly on the target square center.
    const shorten = 3.2;
    return {
      x1: start.x,
      y1: start.y,
      x2: end.x - (dx / len) * shorten,
      y2: end.y - (dy / len) * shorten,
      tone: engineArrow.tone ?? 'best',
    };
  }, [engineArrow, orientation]);

  return (
    <div
      className={`liquid-glass-board-frame relative ${sizeClassName} aspect-square p-1 sm:p-1.5 rounded-[14px] touch-none`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[14px]"
        style={{
          background:
            'linear-gradient(135deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.02) 28%, rgba(255,255,255,0) 56%)',
        }}
      />

      <div
        ref={boardRef}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={handleBoardPointerUp}
        onPointerCancel={handleBoardPointerCancel}
        role="application"
        aria-label="Interactive 8 by 8 chessboard"
        className="relative z-10 grid grid-cols-8 grid-rows-8 w-full h-full rounded-[10px] overflow-hidden select-none"
        style={{
          boxShadow:
            'inset 0 0 0 1px rgba(255, 255, 255, 0.14), 0 10px 28px rgba(0, 0, 0, 0.55)',
        }}
      >
        {ranks.map((rank, rowIndex) =>
          files.map((file, colIndex) => {
            const square = `${file}${rank}` as Square;
            const piece = chess.get(square);
            const isLight =
              (WHITE_FILES.indexOf(file) + Number(rank)) % 2 === 0;
            const isSelected = selectedSquare === square;
            const isLastMoveSquare = lastMove?.from === square || lastMove?.to === square;
            const isTarget = legalTargetMap.has(square);
            const isCaptureTarget =
              isTarget &&
              (Boolean(piece) || legalTargetMap.get(square)?.some((m) => m.isEnPassant()));
            const isChecked = checkedKingSquare === square;
            const isHintDestination = hintSquare === square;
            const isHintOrigin = hintFromSquare === square;
            const isEngineFrom = engineHighlight?.from === square;
            const isEngineTo = engineHighlight?.to === square;
            const isEngineAlt = engineHighlight?.tone === 'alt';
            const isEngineHint = engineHighlight?.tone === 'hint';
            const isDragOrigin = dragState?.hasMoved && dragState.from === square;
            const isHoverTarget = Boolean(dragState?.hasMoved && hoverSquare === square && isTarget);
            const isFeedbackSquare = feedback?.square === square;
            const isFeedbackFrom = feedback?.fromSquare === square;
            const isBadgeSquare = classificationBadge?.square === square;
            const isMovable = Boolean(piece && canMoveSide(piece.color));

            return (
              <button
                key={square}
                type="button"
                data-square={square}
                onPointerDown={(e) => handleSquarePointerDown(e, square)}
                aria-label={
                  piece
                    ? `${square} ${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}`
                    : `${square} empty`
                }
                className={`relative flex items-center justify-center p-0 border-0 outline-none focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60 ${
                  isMovable || isTarget ? 'cursor-pointer' : 'cursor-default'
                }`}
                style={{
                  backgroundColor: isLight
                    ? 'rgba(216, 222, 232, 0.56)'
                    : 'rgba(18, 20, 26, 0.74)',
                }}
              >
                {isLastMoveSquare && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: isLight
                        ? 'rgba(255, 255, 255, 0.28)'
                        : 'rgba(203, 213, 225, 0.22)',
                    }}
                  />
                )}

                {(isEngineFrom || isEngineTo) && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: isEngineHint
                        ? isEngineTo
                          ? 'rgba(16, 185, 129, 0.30)'
                          : 'rgba(16, 185, 129, 0.18)'
                        : isEngineAlt
                          ? 'rgba(148, 163, 184, 0.28)'
                          : isEngineTo
                            ? 'rgba(56, 189, 248, 0.26)'
                            : 'rgba(56, 189, 248, 0.16)',
                      boxShadow: isEngineTo
                        ? isEngineHint
                          ? 'inset 0 0 0 2.5px rgba(110, 231, 183, 0.85)'
                          : isEngineAlt
                            ? 'inset 0 0 0 2px rgba(203, 213, 225, 0.6)'
                            : 'inset 0 0 0 2px rgba(125, 211, 252, 0.72)'
                        : undefined,
                    }}
                  />
                )}

                {isHintOrigin && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: 'rgba(110, 231, 183, 0.16)',
                      boxShadow: 'inset 0 0 0 1.5px rgba(110, 231, 183, 0.45)',
                    }}
                  />
                )}

                {isHintDestination && (
                  <motion.span
                    aria-hidden="true"
                    initial={{ opacity: 0.55 }}
                    animate={{ opacity: [0.55, 0.95, 0.55] }}
                    transition={{ duration: 2.1, repeat: Infinity, ease: 'easeInOut' }}
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: 'rgba(16, 185, 129, 0.26)',
                      boxShadow: 'inset 0 0 0 2px rgba(110, 231, 183, 0.78)',
                    }}
                  />
                )}

                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      backgroundColor: 'rgba(241, 245, 249, 0.26)',
                      boxShadow: 'inset 0 0 0 2px rgba(255, 255, 255, 0.72)',
                    }}
                  />
                )}

                {isHoverTarget && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      boxShadow: 'inset 0 0 0 3px rgba(255, 255, 255, 0.65)',
                    }}
                  />
                )}

                {isChecked && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background:
                        'radial-gradient(circle, rgba(244, 63, 94, 0.58) 0%, rgba(225, 29, 72, 0.22) 65%, transparent 100%)',
                    }}
                  />
                )}

                {(isFeedbackSquare || isFeedbackFrom) && feedback && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 transition-opacity duration-150"
                    style={{
                      backgroundColor:
                        feedback.type === 'correct'
                          ? 'rgba(16, 185, 129, 0.34)'
                          : 'rgba(244, 63, 94, 0.38)',
                      boxShadow:
                        feedback.type === 'correct'
                          ? 'inset 0 0 0 2px rgba(110, 231, 183, 0.85)'
                          : 'inset 0 0 0 2px rgba(253, 164, 175, 0.85)',
                    }}
                  />
                )}

                {colIndex === 0 && (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute top-0.5 left-1 text-[9.5px] sm:text-[10px] font-medium leading-none tabular-nums ${
                      isLight ? 'text-[#0c0e13]/70' : 'text-white/50'
                    }`}
                  >
                    {rank}
                  </span>
                )}

                {rowIndex === 7 && (
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute bottom-0.5 right-1 text-[9.5px] sm:text-[10px] font-medium leading-none ${
                      isLight ? 'text-[#0c0e13]/70' : 'text-white/50'
                    }`}
                  >
                    {file}
                  </span>
                )}

                {piece && (
                  <div
                    className={`relative z-10 w-[84%] h-[84%] flex items-center justify-center transition-transform duration-150 ${
                      isDragOrigin ? 'opacity-25 scale-90' : 'opacity-100'
                    } ${isSelected && !isDragOrigin ? 'scale-[1.06]' : ''}`}
                  >
                    <ChessPiece
                      piece={getPieceCode(piece.color, piece.type)}
                      className="w-full h-full"
                    />
                  </div>
                )}

                {isTarget && !isCaptureTarget && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 w-[28%] h-[28%] rounded-full"
                    style={{
                      backgroundColor: isLight
                        ? 'rgba(15, 18, 25, 0.34)'
                        : 'rgba(241, 245, 249, 0.38)',
                    }}
                  />
                )}

                {isCaptureTarget && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 w-[86%] h-[86%] rounded-full"
                    style={{
                      boxShadow: isLight
                        ? 'inset 0 0 0 3.5px rgba(15, 18, 25, 0.36)'
                        : 'inset 0 0 0 3.5px rgba(241, 245, 249, 0.44)',
                    }}
                  />
                )}

                <AnimatePresence>
                  {isFeedbackSquare && feedback && (
                    <motion.span
                      key={`${feedback.type}-${feedback.square}`}
                      initial={{ opacity: 0, scale: 0.45 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.6 }}
                      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                      aria-hidden="true"
                      className={`pointer-events-none absolute -top-1 -right-1 z-30 w-6 h-6 rounded-full flex items-center justify-center shadow-lg ${
                        feedback.type === 'correct'
                          ? 'bg-emerald-500 text-white'
                          : 'bg-rose-500 text-white'
                      }`}
                      style={{
                        boxShadow:
                          feedback.type === 'correct'
                            ? '0 0 0 2px rgba(7, 7, 9, 0.65), 0 4px 12px rgba(16, 185, 129, 0.5)'
                            : '0 0 0 2px rgba(7, 7, 9, 0.65), 0 4px 12px rgba(244, 63, 94, 0.5)',
                      }}
                    >
                      {feedback.type === 'correct' ? (
                        <Check className="w-3.5 h-3.5" strokeWidth={3} />
                      ) : (
                        <X className="w-3.5 h-3.5" strokeWidth={3} />
                      )}
                    </motion.span>
                  )}
                </AnimatePresence>
                <AnimatePresence>
                  {isBadgeSquare && classificationBadge && (
                    <motion.span
                      key={`${classificationBadge.label}-${classificationBadge.square}`}
                      initial={{ opacity: 0, scale: 0.4 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.55 }}
                      transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                      title={classificationBadge.label}
                      aria-label={classificationBadge.label}
                      className="pointer-events-none absolute top-0.5 right-0.5 z-30 min-w-[22px] h-[22px] px-1 rounded-full flex items-center justify-center text-[10.5px] font-extrabold leading-none text-white shadow-lg"
                      style={{
                        backgroundColor: classificationBadge.bgHex,
                        boxShadow: '0 0 0 2px rgba(7, 7, 9, 0.72), 0 4px 12px rgba(0,0,0,0.45)',
                      }}
                    >
                      {classificationBadge.symbol}
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
            );
          }),
        )}

        {/* Crisp SVG overlay arrow for Stockfish 19 recommendation or Hint */}
        {arrowCoords && (
          <svg
            viewBox="0 0 100 100"
            className="pointer-events-none absolute inset-0 z-20 w-full h-full"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="sf-arrow-best"
                viewBox="0 0 10 10"
                refX="5"
                refY="5"
                markerWidth="3.6"
                markerHeight="3.6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(125, 211, 252, 0.92)" />
              </marker>
              <marker
                id="sf-arrow-alt"
                viewBox="0 0 10 10"
                refX="5"
                refY="5"
                markerWidth="3.4"
                markerHeight="3.4"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(226, 232, 240, 0.8)" />
              </marker>
              <marker
                id="sf-arrow-hint"
                viewBox="0 0 10 10"
                refX="5"
                refY="5"
                markerWidth="3.8"
                markerHeight="3.8"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(52, 211, 153, 0.95)" />
              </marker>
            </defs>
            <line
              x1={arrowCoords.x1}
              y1={arrowCoords.y1}
              x2={arrowCoords.x2}
              y2={arrowCoords.y2}
              stroke={
                arrowCoords.tone === 'hint'
                  ? 'rgba(52, 211, 153, 0.9)'
                  : arrowCoords.tone === 'alt'
                    ? 'rgba(226, 232, 240, 0.72)'
                    : 'rgba(125, 211, 252, 0.86)'
              }
              strokeWidth={arrowCoords.tone === 'hint' ? '2.5' : '2.2'}
              strokeLinecap="round"
              markerEnd={
                arrowCoords.tone === 'hint'
                  ? 'url(#sf-arrow-hint)'
                  : arrowCoords.tone === 'alt'
                    ? 'url(#sf-arrow-alt)'
                    : 'url(#sf-arrow-best)'
              }
            />
          </svg>
        )}
      </div>

      {dragState?.hasMoved && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 w-14 h-14 -translate-x-1/2 -translate-y-1/2"
          style={{
            left: dragState.clientX,
            top: dragState.clientY,
          }}
        >
          <ChessPiece piece={dragState.piece} className="w-full h-full" />
        </div>
      )}

      <AnimatePresence>
        {pendingPromotion && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-40 rounded-[14px] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setPendingPromotion(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="liquid-glass-card rounded-[22px] p-4 flex flex-col items-center gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-[13px] font-medium text-white/80">Promote pawn</span>
              <div className="flex items-center gap-2">
                {PROMOTION_PIECES.map((promo) => (
                  <button
                    key={promo}
                    type="button"
                    aria-label={`Promote to ${promo}`}
                    onClick={() =>
                      tryExecuteMove(pendingPromotion.from, pendingPromotion.to, promo)
                    }
                    className="liquid-glass-control w-14 h-14 rounded-[14px] flex items-center justify-center p-1.5 cursor-pointer"
                  >
                    <ChessPiece piece={getPieceCode(pendingPromotion.color, promo)} className="w-full h-full" />
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
