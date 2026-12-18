import { useId } from 'react';

export function StadiumFloodlights() {
  const id = useId();
  return (
    <div
      aria-hidden="true"
      className="stadium-floodlights"
    >
      {/* Frame the lamps and beams as an overlay over the rear of the pitch. */}
      <svg
        viewBox="0 158 1440 542"
        preserveAspectRatio="none"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          {/* Left Volumetric Light Cone Gradient */}
          <linearGradient
            id={`${id}-left-beam-grad`}
            x1="440"
            y1="218"
            x2="515"
            y2="680"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--floodlight-beam-top)" stopOpacity="0.43" />
            <stop offset="35%" stopColor="var(--floodlight-beam-mid)" stopOpacity="0.25" />
            <stop offset="68%" stopColor="var(--floodlight-beam-base)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--floodlight-beam-base)" stopOpacity="0" />
          </linearGradient>

          {/* Right Volumetric Light Cone Gradient */}
          <linearGradient
            id={`${id}-right-beam-grad`}
            x1="1000"
            y1="218"
            x2="925"
            y2="680"
            href={`#${id}-left-beam-grad`}
          />

          {/* Bright Lamp Fixture Halo Radial Glow */}
          <radialGradient id={`${id}-lamp-halo-grad`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--floodlight-core)" />
            <stop offset="28%" stopColor="var(--floodlight-halo)" stopOpacity="0.77" />
            <stop offset="58%" stopColor="var(--floodlight-halo)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--floodlight-halo)" stopOpacity="0" />
          </radialGradient>

          {/* Soft Feathered Blur for Volumetric Air Diffusion */}
          <filter id={`${id}-beam-soft-blur`} x="-15%" y="-15%" width="130%" height="130%">
            <feGaussianBlur stdDeviation="7" />
          </filter>

          {/* Outer Lamp Bloom Filter */}
          <filter id={`${id}-lamp-bloom`} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="8" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* LEFT FLOODLIGHT BEAM CONE (Casts downward & slightly inward) */}
        <g className="stadium-beam-left">
          <polygon
            points="426,220 456,220 696,650 328,650"
            fill={`url(#${id}-left-beam-grad)`}
            filter={`url(#${id}-beam-soft-blur)`}
          />
          {/* Focused Inner Core Shaft */}
          <polygon
            points="434,220 448,220 594,540 388,540"
            fill={`url(#${id}-left-beam-grad)`}
            opacity="0.55"
            filter={`url(#${id}-beam-soft-blur)`}
          />
        </g>

        {/* RIGHT FLOODLIGHT BEAM CONE (Symmetrical mirror) */}
        <g className="stadium-beam-right">
          <polygon
            points="984,220 1014,220 1112,650 744,650"
            fill={`url(#${id}-right-beam-grad)`}
            filter={`url(#${id}-beam-soft-blur)`}
          />
          {/* Focused Inner Core Shaft */}
          <polygon
            points="992,220 1006,220 1052,540 846,540"
            fill={`url(#${id}-right-beam-grad)`}
            opacity="0.55"
            filter={`url(#${id}-beam-soft-blur)`}
          />
        </g>

        {/* Left lamp and bloom */}
        <g className="stadium-lamp-pulse">
          <ellipse cx="441" cy="218" rx="64" ry="44" fill={`url(#${id}-lamp-halo-grad)`} />
          <rect
            x="423"
            y="211"
            width="36"
            height="14"
            rx="7"
            fill="var(--floodlight-halo)"
            filter={`url(#${id}-lamp-bloom)`}
          />
          <rect x="427" y="213.5" width="28" height="9" rx="4.5" fill="var(--floodlight-core)" />
        </g>

        {/* Right lamp and bloom */}
        <g className="stadium-lamp-pulse-delayed">
          <ellipse cx="999" cy="218" rx="64" ry="44" fill={`url(#${id}-lamp-halo-grad)`} />
          <rect
            x="981"
            y="211"
            width="36"
            height="14"
            rx="7"
            fill="var(--floodlight-halo)"
            filter={`url(#${id}-lamp-bloom)`}
          />
          <rect x="985" y="213.5" width="28" height="9" rx="4.5" fill="var(--floodlight-core)" />
        </g>
      </svg>
    </div>
  );
}
