import type { SimulationSnapshot } from '../types/game';

export const isFinalStage = (code?: string) => code === 'FINAL' || code === 'HISTORICAL_FINAL';

export function roundLabel(code: string | undefined, label: string) {
  return code === 'THIRD' ? 'Third-place match' : label;
}

export function squadStageLabel(stage: string) {
  if (stage === 'qualifying') return 'Qualifying';
  if (stage === 'main') return 'Main tournament';
  if (stage === 'finals') return 'Final tournament';
  return undefined;
}

export function campaignGroups(snapshot: SimulationSnapshot) {
  const groups: Array<{ label: string; steps: SimulationSnapshot['campaignSteps'] }> = [];
  for (const step of snapshot.campaignSteps) {
    if (step.phase === 'knockout' && /^(group stage|league phase) complete$/i.test(step.label)) continue;
    // Older World Cup snapshots labeled the third-place fixture as a group match.
    const thirdPlace = !snapshot.season && (snapshot.competition === 'worldcup' || snapshot.competition === 'copa') && step.phase === 'knockout' &&
      /^(group stage|third[ -]place(?: match)?)$/i.test(step.label);
    const final = step.phase === 'final' || /^championship final$/i.test(step.label);
    const label = thirdPlace ? 'Third place' : final ? 'Final' : step.phase === 'knockout'
      ? 'Knockout stage' : snapshot.season ? 'League season' : snapshot.competition === 'ucl' ? 'League phase' : 'Group stage';
    const group = groups.at(-1);
    const item = thirdPlace ? { ...step, label: 'Third-place match' } : step;
    if (group?.label === label) group.steps.push(item);
    else groups.push({ label, steps: [item] });
  }
  return groups;
}
