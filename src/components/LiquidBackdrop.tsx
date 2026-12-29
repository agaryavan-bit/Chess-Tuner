import { useState } from 'react';

const BACKDROP_SRC = '/src/assets/images/liquid_obsidian_backdrop_1798111227740.jpg';

export function LiquidBackdrop() {
  const [backdropFailed, setBackdropFailed] = useState(false);

  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 80% 60% at 50% 0%, rgba(148, 163, 184, 0.12) 0%, transparent 65%), radial-gradient(ellipse 70% 55% at 85% 90%, rgba(203, 213, 225, 0.08) 0%, transparent 60%), #070709',
        }}
      />
      {!backdropFailed && (
        <img
          src={BACKDROP_SRC}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setBackdropFailed(true)}
          className="absolute inset-0 w-full h-full object-cover opacity-80 scale-[1.03]"
        />
      )}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(7, 7, 9, 0.25) 0%, rgba(7, 7, 9, 0.68) 72%, rgba(5, 5, 7, 0.92) 100%)',
        }}
      />
    </div>
  );
}
