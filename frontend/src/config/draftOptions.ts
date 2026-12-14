export const MAX_FREE_SQUADS = 30;

export interface DraftEditionRange {
  from: number;
  to: number;
}

export type AiLegTactics = 'locked' | 'editable';
export type CampaignTacticsChoice = 'locked' | 'editable' | 'editable-ai-locked' | 'editable-ai-editable';

export const inDraftEditionRange = (year: number, range?: DraftEditionRange | null) =>
  !range || (year >= range.from && year <= range.to);

export function campaignTacticsSettings(choice: CampaignTacticsChoice) {
  const aiLegTactics = choice === 'editable-ai-locked' ? 'locked'
    : choice === 'editable-ai-editable' ? 'editable' : undefined;
  return { editableTactics: choice !== 'locked', aiLegTactics } as const;
}
