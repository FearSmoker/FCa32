export const MAX_FREE_SQUADS = 30;

export interface DraftEditionRange {
  from: number;
  to: number;
}

export type AiLegTactics = 'locked' | 'editable';
export type AiTacticsSource = 'historical';
export type CampaignTacticsChoice = 'locked' | 'editable' | 'editable-ai-locked' | 'editable-ai-editable'
  | 'locked-historical' | 'editable-historical-locked' | 'editable-historical-editable';

export const inDraftEditionRange = (year: number, range?: DraftEditionRange | null) =>
  !range || (year >= range.from && year <= range.to);

export function campaignTacticsSettings(choice: CampaignTacticsChoice) {
  const historical = choice.includes('historical');
  const editableTactics = choice !== 'locked' && choice !== 'locked-historical';
  const aiLegTactics = choice.endsWith('-locked') ? 'locked'
    : choice.endsWith('-editable') ? 'editable' : undefined;
  return { editableTactics, aiLegTactics, aiTacticsSource: historical ? 'historical' : undefined } as const;
}
