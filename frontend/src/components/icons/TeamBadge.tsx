import { isNationalCup } from '../../config/brand';
import React from 'react';
import { TEAM_PALETTES } from '../../config/brand';
import type { CompetitionCode } from '../../types/game';

interface TeamBadgeProps {
  teamCode: string;
  countryCode?: string;
  competition?: CompetitionCode;
  size?: number;
}

const FLAG_STRIPES: Record<string, { dir: 'h' | 'v'; colors: [string, string, string] }> = {
  ARG: { dir: 'h', colors: ['#75AADB', '#FFFFFF', '#75AADB'] },
  BRA: { dir: 'v', colors: ['#009C3B', '#FFDF00', '#002776'] },
  HUN: { dir: 'h', colors: ['#CD2A3E', '#FFFFFF', '#436F4D'] },
  FRA: { dir: 'v', colors: ['#002395', '#FFFFFF', '#ED2939'] },
  DEU: { dir: 'h', colors: ['#111111', '#DD0000', '#FFCE00'] },
  GER: { dir: 'h', colors: ['#111111', '#DD0000', '#FFCE00'] },
  ITA: { dir: 'v', colors: ['#009246', '#FFFFFF', '#CE2B37'] },
  ESP: { dir: 'h', colors: ['#AA151B', '#F1BF00', '#AA151B'] },
  NLD: { dir: 'h', colors: ['#AE1C28', '#FFFFFF', '#21468B'] },
  ENG: { dir: 'h', colors: ['#FFFFFF', '#CF081F', '#FFFFFF'] },
  HRV: { dir: 'h', colors: ['#FF0000', '#FFFFFF', '#171796'] },
  MAR: { dir: 'h', colors: ['#C1272D', '#006233', '#C1272D'] },
};

function hashPalette(code: string) {
  let hash = 0;
  for (let i = 0; i < code.length; i += 1) {
    hash = (hash * 31 + code.charCodeAt(i)) % 360;
  }
  return {
    primary: `hsl(${hash} 68% 42%)`,
    secondary: `hsl(${(hash + 35) % 360} 55% 24%)`,
    text: '#FFFFFF',
  };
}

export const TeamBadge: React.FC<TeamBadgeProps> = ({
  teamCode,
  countryCode,
  competition = 'ucl',
  size = 24,
}) => {
  const code = (teamCode || 'FC').slice(0, 4).toUpperCase();
  const cCode = (countryCode || code).toUpperCase();
  const flag = FLAG_STRIPES[cCode] ?? FLAG_STRIPES[code];

  if (isNationalCup(competition) && flag) {
    return (
      <svg
        width={size}
        height={Math.round(size * 0.72)}
        viewBox="0 0 28 20"
        aria-hidden="true"
        style={{ borderRadius: '3px', border: '1px solid rgba(0,0,0,0.2)', flexShrink: 0 }}
      >
        {flag.dir === 'h' ? (
          <>
            <rect width="28" height="6.7" y="0" fill={flag.colors[0]} />
            <rect width="28" height="6.7" y="6.65" fill={flag.colors[1]} />
            <rect width="28" height="6.7" y="13.3" fill={flag.colors[2]} />
          </>
        ) : (
          <>
            <rect width="9.4" height="20" x="0" fill={flag.colors[0]} />
            <rect width="9.4" height="20" x="9.3" fill={flag.colors[1]} />
            <rect width="9.4" height="20" x="18.6" fill={flag.colors[2]} />
          </>
        )}
      </svg>
    );
  }

  const palette = TEAM_PALETTES[code] ?? TEAM_PALETTES[cCode] ?? hashPalette(code);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path
        d="M14 2 L24 5.5 V13.5 C24 19.8 19.6 24.4 14 26 C8.4 24.4 4 19.8 4 13.5 V5.5 Z"
        fill={palette.primary}
        stroke={palette.secondary}
        strokeWidth="2"
      />
      <path d="M14 3.5 L22.5 6.4 V13.5 C22.5 18.8 18.8 22.8 14 24.3 Z" fill={palette.secondary} fillOpacity="0.22" />
      <text
        x="14"
        y="16.5"
        textAnchor="middle"
        fontSize={code.length > 3 ? '6.5' : '7.5'}
        fontWeight="800"
        fontFamily="var(--font-display)"
        fill={palette.text}
      >
        {code.slice(0, 3)}
      </text>
    </svg>
  );
};
