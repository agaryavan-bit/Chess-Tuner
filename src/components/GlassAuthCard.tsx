import { useRef, useState, type MouseEvent, type ReactNode } from 'react';

interface GlassAuthCardProps {
  children: ReactNode;
}

export function GlassAuthCard({ children }: GlassAuthCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [sheenPos, setSheenPos] = useState<{ x: number; y: number; active: boolean }>({
    x: 50,
    y: 0,
    active: false,
  });

  const handleMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    setSheenPos({ x, y, active: true });
  };

  const handleMouseLeave = () => {
    setSheenPos((prev) => ({ ...prev, active: false }));
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="liquid-glass-card relative w-full max-w-[436px] rounded-[30px] p-7 sm:p-9 overflow-hidden"
    >
      {/* Subtle diagonal upper glass reflection */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[30px]"
        style={{
          background:
            'linear-gradient(128deg, rgba(255,255,255,0.11) 0%, rgba(255,255,255,0.025) 26%, rgba(255,255,255,0) 52%)',
        }}
      />

      {/* Pointer-tracking optical specular refraction */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[30px] transition-opacity duration-300"
        style={{
          opacity: sheenPos.active ? 1 : 0,
          background: `radial-gradient(420px circle at ${sheenPos.x}% ${sheenPos.y}%, rgba(255, 255, 255, 0.08), transparent 62%)`,
        }}
      />

      <div className="relative z-10">{children}</div>
    </div>
  );
}
