export function MonogramIcon({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <g transform="translate(32 32)">
        <g fill="#D4A857" stroke="#8F6426" strokeWidth="0.9">
          {Array.from({ length: 12 }).map((_, i) => (
            <ellipse
              key={i}
              cx="0"
              cy="-20"
              rx="4.2"
              ry="8.2"
              transform={`rotate(${i * 30})`}
            />
          ))}
        </g>
        <circle r="13.5" fill="#EED084" stroke="#8F6426" strokeWidth="1.4" />
        <ellipse cx="-4.2" cy="-3.1" rx="1.7" ry="2.6" fill="#06142B" />
        <ellipse cx="4.2" cy="-3.1" rx="1.7" ry="2.6" fill="#06142B" />
        <path
          d="M -6.2 2.4 Q 0 9.4 6.2 2.4"
          stroke="#06142B"
          strokeWidth="2.2"
          strokeLinecap="round"
          fill="none"
        />
      </g>
    </svg>
  );
}
