import { useId } from 'react';

export function StadiumFloodlights() {
  const id = useId();
  return (
    <div className="stadium-floodlights" aria-hidden="true">
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none">
        <defs>
          <linearGradient id={`${id}-beam`} x1="0" x2="0" y1="11" y2="194" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="var(--floodlight-air-top)" />
            <stop offset=".26" stopColor="var(--floodlight-air-mid)" />
            <stop offset=".66" stopColor="var(--floodlight-air-low)" stopOpacity=".82" />
            <stop offset="1" stopColor="var(--floodlight-air-low)" stopOpacity="0" />
          </linearGradient>
          <filter id={`${id}-feather`} x="-.25" y="-.1" width="1.5" height="1.2" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation="9 1.7" />
          </filter>
          <path id={`${id}-cone`} d="M248 11H252Q309 66 430 183Q333 209 212 183Q251 70 248 11Z" />
        </defs>
        <g fill={`url(#${id}-beam)`} filter={`url(#${id}-feather)`}>
          <use href={`#${id}-cone`} />
          <use href={`#${id}-cone`} transform="translate(1000 0) scale(-1 1)" />
        </g>
      </svg>
      <span className="stadium-floodlight-fixture" />
      <span className="stadium-floodlight-fixture" />
    </div>
  );
}
