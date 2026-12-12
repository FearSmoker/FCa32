import { Check, X } from 'lucide-react';
import { getCupChallenge } from '../config/brand';
import type { TournamentSticker } from '../types/game';

export function CupChallengeBadge({ sticker }: { sticker: TournamentSticker }) {
  const challenge = getCupChallenge(sticker);
  if (!challenge) return null;

  const Icon = challenge.passed ? Check : X;
  return <div className="sticker-challenge">
    <span>{challenge.target} Challenge</span>
    <strong><Icon size={15} aria-hidden="true" /> {challenge.passed ? 'Passed' : 'Failed'}</strong>
  </div>;
}
