import React, { useId } from 'react';

interface RtoiqLogoProps {
  variant?: 'full' | 'mark';
  className?: string;
}

/**
 * Resolution-independent vector brand mark and wordmark for RTOIQ.
 * Transparent background with automatic light/dark wordmark contrast.
 */
export const RtoiqLogo: React.FC<RtoiqLogoProps> = ({
  variant = 'full',
  className = 'h-7 w-auto',
}) => {
  const gradId = useId().replace(/:/g, '');
  const ribbonGradId = `rtoiq-ribbon-${gradId}`;
  const tailGradId = `rtoiq-tail-${gradId}`;

  const mark = (
    <g>
      <defs>
        <linearGradient id={ribbonGradId} x1="6" y1="7" x2="48" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00C85B" />
          <stop offset="55%" stopColor="#00A65A" />
          <stop offset="100%" stopColor="#008E50" />
        </linearGradient>
        <linearGradient id={tailGradId} x1="230" y1="39" x2="256" y2="57" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00BD5B" />
          <stop offset="100%" stopColor="#009653" />
        </linearGradient>
      </defs>

      {/* Upper curved green R-ribbon */}
      <path
        d="M 7.5 7
           L 33 7
           A 17 17 0 1 1 33 41
           L 28.2 41
           Q 26.2 41 24.9 39.5
           L 17.9 31.4
           Q 16.9 30 18.8 30
           L 32 30
           A 6 6 0 1 0 32 18
           L 16.4 18
           Q 14.5 18 13.2 16.5
           L 6.5 8.7
           Q 5.6 7 7.5 7 Z"
        fill={`url(#${ribbonGradId})`}
      />

      {/* Lower solid green rounded base triangle */}
      <path
        d="M 16.2 35.4
           Q 18 32.8 20.1 35.3
           L 35.6 53.5
           Q 37.2 55.5 34.6 55.5
           L 6.4 55.5
           Q 3.8 55.5 5.2 53.2 Z"
        fill="#009655"
      />
    </g>
  );

  if (variant === 'mark') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 56 62"
        fill="none"
        role="img"
        aria-label="RTOIQ"
        className={className}
      >
        {mark}
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 264 62"
      fill="none"
      role="img"
      aria-label="RTOIQ"
      className={className}
    >
      {mark}

      {/* Wordmark R T O I Q */}
      <g className="fill-[#0D1821] dark:fill-[#F8FAFC]">
        {/* R */}
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M 65 9
             L 86.5 9
             C 95.8 9 101.8 14.3 101.8 22.3
             C 101.8 28.4 98.3 32.8 92.3 34.6
             L 103.5 55
             L 93.7 55
             L 83.4 35.8
             L 73.6 35.8
             L 73.6 55
             L 65 55 Z
             M 73.6 16.5
             L 73.6 28.3
             L 85.8 28.3
             C 90.6 28.3 93.2 26 93.2 22.4
             C 93.2 18.8 90.6 16.5 85.8 16.5 Z"
        />

        {/* T */}
        <path d="M 105.5 9 L 139.5 9 L 139.5 16.8 L 126.8 16.8 L 126.8 55 L 118.2 55 L 118.2 16.8 L 105.5 16.8 Z" />

        {/* O */}
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M 164.5 8.2
             C 178.1 8.2 188 18.4 188 32
             C 188 45.6 178.1 55.8 164.5 55.8
             C 150.9 55.8 141 45.6 141 32
             C 141 18.4 150.9 8.2 164.5 8.2 Z
             M 164.5 16.3
             C 155.8 16.3 149.8 23.1 149.8 32
             C 149.8 40.9 155.8 47.7 164.5 47.7
             C 173.2 47.7 179.2 40.9 179.2 32
             C 179.2 23.1 173.2 16.3 164.5 16.3 Z"
        />

        {/* I */}
        <path d="M 195.5 9 L 204.2 9 L 204.2 55 L 195.5 55 Z" />

        {/* Q body */}
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M 235 8.2
             C 248.6 8.2 258.5 18.4 258.5 32
             C 258.5 45.6 248.6 55.8 235 55.8
             C 221.4 55.8 211.5 45.6 211.5 32
             C 211.5 18.4 221.4 8.2 235 8.2 Z
             M 235 16.3
             C 226.3 16.3 220.3 23.1 220.3 32
             C 220.3 40.9 226.3 47.7 235 47.7
             C 243.7 47.7 249.7 40.9 249.7 32
             C 249.7 23.1 243.7 16.3 235 16.3 Z"
        />
      </g>

      {/* Emerald diagonal Q accent tail */}
      <path
        d="M 230.2 39.2
           L 240.8 39.2
           L 257.6 56.5
           L 247 56.5 Z"
        fill={`url(#${tailGradId})`}
      />
    </svg>
  );
};
