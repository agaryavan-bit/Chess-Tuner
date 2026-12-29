import { useMemo } from 'react';
import { Chess, type PieceSymbol } from 'chess.js';
import { ChessPiece, type PieceCode } from './ChessPieces';

interface MiniChessboardPreviewProps {
  fen: string;
  className?: string;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

export function MiniChessboardPreview({ fen, className = 'w-20 h-20' }: MiniChessboardPreviewProps) {
  const squares = useMemo(() => {
    const chess = new Chess();
    try {
      chess.load(fen);
    } catch {
      // fallback starting pos
    }
    const board = chess.board();
    const out: { key: string; isLight: boolean; piece: PieceCode | null }[] = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        const rankNum = 8 - r;
        const isLight = (c + rankNum) % 2 === 0;
        out.push({
          key: `${FILES[c]}${rankNum}`,
          isLight,
          piece: p ? (`${p.color}${(p.type as PieceSymbol).toUpperCase()}` as PieceCode) : null,
        });
      }
    }
    return out;
  }, [fen]);

  return (
    <div
      className={`shrink-0 grid grid-cols-8 grid-rows-8 rounded-[10px] overflow-hidden ring-1 ring-white/15 bg-black/50 ${className}`}
      aria-hidden="true"
    >
      {squares.map((sq) => (
        <div
          key={sq.key}
          className="flex items-center justify-center"
          style={{
            backgroundColor: sq.isLight ? 'rgba(216, 222, 232, 0.56)' : 'rgba(18, 20, 26, 0.78)',
          }}
        >
          {sq.piece && <ChessPiece piece={sq.piece} className="w-[88%] h-[88%]" />}
        </div>
      ))}
    </div>
  );
}
