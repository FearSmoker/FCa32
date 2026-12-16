// A shape offers different passing lanes, outlets and cover independently of
// the cards assigned to it. Score these gaps around a neutral modern XI.
const signed = value => Math.max(-1, Math.min(1, value));
const shapes = new WeakMap();

function formationFeatures(slots) {
  if (shapes.has(slots)) return shapes.get(slots);
  const outfield = slots.slice(1);
  const count = predicate => outfield.filter(predicate).length;
  const defenders = count(({pos}) => ['CB','LB','RB','LWB','RWB'].includes(pos));
  const deepMidfield = count(({pos,y}) => pos === 'CDM' || pos === 'CM' && y <= 53);
  const linkedMidfield = count(({x,y}) => x >= 24 && x <= 76 && y >= 37 && y <= 69);
  const outlets = count(({y}) => y >= 59);
  const targets = count(({pos}) => pos === 'ST' || pos === 'CF');
  const flank = outfield.filter(({x}) => x <= 25 || x >= 75);
  const lanes = [flank.filter(({x}) => x <= 25), flank.filter(({x}) => x >= 75)];
  const width = lanes.filter(lane => lane.some(({y}) => y >= 45)).length;
  const overlap = lanes.filter(lane => lane.some(({y}) => y < 45) && lane.some(({y}) => y >= 45)).length;
  const cover = signed((defenders + 0.65 * deepMidfield - 4.8) / 2);
  const features = {
    links: signed((linkedMidfield - 3) / 2),
    pivot: signed((deepMidfield - 1.5) / 1.5),
    width: width - 1,
    overlap: overlap - 1,
    depth: signed((outlets - 2) / 2),
    target: signed(targets - 1),
    cover,
    press: signed((count(({y}) => y >= 51) - 4) / 2) * .7 + .3 * cover,
    backLine: signed((defenders - 3.5) / 1.5),
  };
  shapes.set(slots, features);
  return features;
}

const requirements = {
  ultraLowBlock: { cover:.70, backLine:.30 },
  catenaccio: { cover:.65, target:.20, pivot:.15 },
  lowBlock: { cover:.65, backLine:.25, target:.10 },
  longBallCounter: { target:.42, depth:.28, cover:.30 },
  adaptiveMidBlock: { cover:.40, links:.40, depth:.20 },
  shortBallCounter: { links:.40, depth:.35, pivot:.25 },
  wideBuildUp: { width:.55, overlap:.30, pivot:.15 },
  tikiTaka: { links:.65, pivot:.25, width:.10 },
  verticalPossession: { links:.45, depth:.35, pivot:.20 },
  wingPlay: { width:.62, overlap:.23, target:.15 },
  highLine: { cover:.35, backLine:.30, press:.35 },
  gegenpress: { press:.55, links:.27, cover:.18 },
  allOutAttack: { depth:.55, width:.25, press:.20 },
  counterPressing: { press:.45, links:.35, cover:.20 },
  deepPlaymakerBuildUp: { pivot:.55, links:.30, width:.15 },
  directLongBall: { target:.55, depth:.30, cover:.15 },
  falseNineBuildUp: { links:.40, depth:.30, width:.30 },
  fastCombination: { links:.60, depth:.30, pivot:.10 },
  fluidAttacking: { links:.35, depth:.35, width:.30 },
  highPressing: { press:.65, cover:.20, backLine:.15 },
  invertedFullBacks: { backLine:.35, width:.35, pivot:.30 },
  manMarkingSystem: { cover:.60, backLine:.25, depth:.15 },
  offsideTrap: { backLine:.55, cover:.25, press:.20 },
  overlappingFullBacks: { overlap:.55, width:.28, cover:.17 },
  passAndMove: { links:.55, width:.22, depth:.23 },
  physicalPressing: { press:.45, target:.25, cover:.30 },
  positionalPlay: { links:.45, width:.40, pivot:.15 },
  possessionBased: { links:.50, pivot:.35, width:.15 },
  pragmaticDefense: { cover:.75, target:.25 },
  pushAndRun: { depth:.45, links:.40, width:.15 },
  setPieceDominance: { target:.45, backLine:.40, width:.15 },
  shortBuildUp: { pivot:.45, links:.35, cover:.20 },
  sweeperBuildUp: { cover:.50, pivot:.30, links:.20 },
  totalFootball: { links:.38, width:.30, press:.32 },
  verticalTikiTaka: { links:.45, depth:.35, pivot:.20 },
  verticalTransition: { depth:.45, target:.25, pivot:.30 },
  zonaMista: { cover:.50, backLine:.25, width:.25 },
  zonalPressing: { cover:.35, links:.35, press:.30 },
};

export function formationSuitability(slots, style) {
  const features = formationFeatures(slots);
  return Object.entries(requirements[style]).reduce((fit, [feature, weight]) => fit + features[feature] * weight, 0);
}
