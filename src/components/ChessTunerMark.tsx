export function ChessTunerMark({ className = 'w-11 h-11' }: { className?: string }) {
  return (
    <div
      className={`${className} relative flex items-center justify-center rounded-[14px] shrink-0`}
      style={{
        background:
          'linear-gradient(155deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.04) 55%, rgba(255,255,255,0.02) 100%)',
        boxShadow:
          'inset 0 1px 0 rgba(255,255,255,0.34), inset 0 0 0 1px rgba(255,255,255,0.14), 0 8px 20px -6px rgba(0,0,0,0.65)',
      }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-6 h-6"
      >
        <defs>
          <linearGradient id="ct-mark-stroke" x1="6" y1="4" x2="22" y2="24" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="55%" stopColor="#D7DCE6" />
            <stop offset="100%" stopColor="#8E96A6" />
          </linearGradient>
        </defs>
        {/* Minimalist tuning-fork chess king/spire mark */}
        <path
          d="M14 4.25V8.5"
          stroke="url(#ct-mark-stroke)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M11.85 6.25H16.15"
          stroke="url(#ct-mark-stroke)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M8.5 11.2C8.5 9.95 9.5 9 10.75 9H17.25C18.5 9 19.5 9.95 19.5 11.2C19.5 13.75 17.55 15.8 17.05 19.25H10.95C10.45 15.8 8.5 13.75 8.5 11.2Z"
          stroke="url(#ct-mark-stroke)"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M9 22.5H19"
          stroke="url(#ct-mark-stroke)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M10.95 19.25L9.75 22.5M17.05 19.25L18.25 22.5"
          stroke="url(#ct-mark-stroke)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}
