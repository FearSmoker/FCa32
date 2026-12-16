// Card attribute minus OVR by primary position, from players with recorded appearances
// in the World Cup, Champions League and the five domestic archives. Wide pairs are pooled.
const baseline = {
  CAM: [-1, 3, -5, 3, -10, -4],
  CB: [0, -5, -19, -8, 4, 5],
  CF: [5, -3, 6, 4, -21, 0],
  CM: [0, 5, -4, 3, -3, -1],
  CDM: [-1, 3, -7, 3, -7, -1],
  GK: [-15, -12, -33, -20, -23, -4],
  LB: [1, -4, -15, -5, 4, 4],
  LM: [2, 2, -5, 2, -13, -5],
  LW: [5, -3, 4, 4, -22, -1],
  LWB: [4, -7, -18, -4, -5, -2],
  ST: [4, -5, 4, 3, -26, -1],
};
for (const position of ['B','M','W','WB']) baseline['R' + position] = baseline['L' + position];

const attributes = ['pace', 'passing', 'shooting', 'dribbling', 'defending', 'physicality'];
const midfield = ['CDM', 'CM', 'CAM'];
const forward = ['CF', 'ST', 'LW', 'RW'];
const outlet = [...forward, 'LM', 'RM'];
const wide = ['LB', 'RB', 'LWB', 'RWB', 'LM', 'RM', 'LW', 'RW'];
const back = ['CB', 'RB', 'LB', 'RWB', 'LWB', 'CDM'];
const group = (positions, mix, weight) => ({
  positions: new Set(positions),
  weights: Object.entries(mix).map(([attribute, share]) => [attributes.indexOf(attribute), share]),
  weight,
});

const midfieldPassing = group(midfield, { passing: .75, dribbling: .25 }, 3);
const forwardCombination = group([...forward, 'CAM'], { passing: .50, dribbling: .35, shooting: .15 }, 1);
const runInBehind = group(outlet, { pace: .65, dribbling: .20, shooting: .15 }, 3);
const firstPass = group(midfield, { passing: .65, defending: .25, physicality: .10 }, 1);
const aerialTarget = group(['ST', 'CF', 'CAM'], { physicality: .65, shooting: .35 }, 2);
const distribution = group(back, { passing: .75, dribbling: .25 }, 2);
const defending = group(back, { defending: .70, physicality: .30 }, 3);
const recovering = group(back, { defending: .5, pace: .35, physicality: .15 }, 2);
const pressing = group([...forward, ...midfield, 'LM', 'RM'], { pace: .30, defending: .40, physicality: .30 }, 3);
const widePlay = group(wide, { pace: .40, passing: .35, dribbling: .25 }, 3);
const wingBacks = group(['RB','LB','RWB','LWB'], { pace: .50, physicality: .25, passing: .25 }, 3);
const invertedBacks = group(['RB','LB','RWB','LWB'], { passing: .55, dribbling: .30, defending: .15 }, 3);
const centralForward = group(['CF','ST'], { passing: .60, dribbling: .40 }, 4);
const advancedMidfielder = group(['CAM'], { passing: .60, dribbling: .40 }, 4);
const insideRunners = group(['LW','RW','LM','RM'], { pace: .60, shooting: .40 }, 2);
const finishing = group(outlet, { shooting: .60, pace: .25, dribbling: .15 }, 3);
const delivery = group([...midfield, ...wide], { passing: .85, dribbling: .15 }, 2);
const aerialDefence = group(['CB','ST','CF'], { physicality: .70, shooting: .15, defending: .15 }, 3);
const combinations = [midfieldPassing, forwardCombination];
const counter = [runInBehind, firstPass];
const highPress = [pressing, recovering];
const possession = [midfieldPassing, distribution];

const playstyleAttributes = {
  ultraLowBlock: [defending, firstPass],
  catenaccio: [defending, runInBehind],
  lowBlock: [defending, firstPass],
  longBallCounter: [...counter, aerialTarget],
  adaptiveMidBlock: [defending, firstPass, forwardCombination],
  shortBallCounter: counter,
  wideBuildUp: [widePlay, midfieldPassing],
  tikiTaka: combinations,
  verticalPossession: [midfieldPassing, runInBehind],
  wingPlay: [widePlay, aerialTarget],
  highLine: [recovering, pressing],
  gegenpress: highPress,
  allOutAttack: [finishing, runInBehind],
  counterPressing: highPress,
  deepPlaymakerBuildUp: possession,
  directLongBall: [aerialTarget, distribution, runInBehind],
  falseNineBuildUp: [centralForward, insideRunners, forwardCombination],
  fastCombination: combinations,
  fluidAttacking: [forwardCombination, insideRunners, midfieldPassing],
  highPressing: highPress,
  invertedFullBacks: [invertedBacks, widePlay, midfieldPassing],
  manMarkingSystem: [defending, pressing],
  offsideTrap: [recovering, distribution],
  overlappingFullBacks: [wingBacks, widePlay, aerialTarget],
  passAndMove: combinations,
  physicalPressing: [pressing, recovering, aerialDefence],
  positionalPlay: possession,
  possessionBased: possession,
  pragmaticDefense: [defending, firstPass],
  pushAndRun: [runInBehind, forwardCombination],
  setPieceDominance: [aerialDefence, delivery],
  shortBuildUp: [distribution, midfieldPassing],
  sweeperBuildUp: [distribution, recovering],
  totalFootball: [midfieldPassing, forwardCombination, pressing],
  verticalTikiTaka: [midfieldPassing, forwardCombination, runInBehind],
  verticalTransition: counter,
  zonaMista: [defending, widePlay, firstPass],
  zonalPressing: [pressing, defending],
};

const centreBacks = group(['CB'], { defending: .65, pace: .25, physicality: .10 }, 3);
const screen = group(['CDM','CM'], { defending: .55, physicality: .25, passing: .20 }, 2);
const deepPassing = group(['CB','CDM','CM'], { passing: .80, dribbling: .20 }, 3);
const counterOutlet = group(forward, { pace: .55, shooting: .35, dribbling: .10 }, 3);
const individualDuels = group(back, { defending: .50, physicality: .35, pace: .15 }, 3);
const pressForwards = group([...forward,'CAM','RM','LM'], { pace: .40, physicality: .40, defending: .20 }, 3);
const pressMidfield = group(midfield, { pace: .25, defending: .45, physicality: .30 }, 2);
const flankCover = group(['LB','RB','LWB','RWB','LM','RM'], { pace: .45, defending: .45, physicality: .10 }, 2);
const wingThreat = group(['LW','RW','LM','RM'], { pace: .45, dribbling: .35, passing: .20 }, 3);
const sweeperPassing = group(['CB'], { passing: .70, dribbling: .20, defending: .10 }, 4);
const supportRuns = group(['CM','CAM',...outlet], { pace: .45, passing: .35, dribbling: .20 }, 2);

// Keep the original profiles for saved matches. These refinements distinguish
// styles in the same family by where and how they win the ball or progress it.
const contextualProfiles = {
  ...playstyleAttributes,
  ultraLowBlock: [centreBacks, screen, flankCover],
  catenaccio: [individualDuels, screen, counterOutlet],
  lowBlock: [defending, flankCover, firstPass],
  longBallCounter: [counterOutlet, deepPassing, aerialTarget],
  adaptiveMidBlock: [screen, firstPass, forwardCombination],
  shortBallCounter: [runInBehind, firstPass, forwardCombination],
  wideBuildUp: [widePlay, deepPassing],
  wingPlay: [wingThreat, wingBacks, aerialTarget],
  highLine: [centreBacks, recovering, pressMidfield],
  allOutAttack: [finishing, supportRuns, insideRunners],
  counterPressing: [pressMidfield, pressForwards, forwardCombination],
  deepPlaymakerBuildUp: [deepPassing, midfieldPassing],
  directLongBall: [aerialTarget, deepPassing, counterOutlet, screen],
  fastCombination: [forwardCombination, midfieldPassing, supportRuns],
  highPressing: [pressForwards, pressMidfield, centreBacks],
  invertedFullBacks: [invertedBacks, screen, wingThreat],
  manMarkingSystem: [individualDuels, pressMidfield],
  offsideTrap: [centreBacks, recovering],
  overlappingFullBacks: [wingBacks, wingThreat, aerialTarget],
  passAndMove: [midfieldPassing, supportRuns],
  physicalPressing: [individualDuels, pressForwards, aerialDefence],
  positionalPlay: [midfieldPassing, distribution, wingThreat],
  pragmaticDefense: [defending, screen, aerialDefence],
  pushAndRun: [supportRuns, runInBehind, forwardCombination],
  shortBuildUp: [distribution, deepPassing, midfieldPassing],
  sweeperBuildUp: [sweeperPassing, recovering, firstPass],
  totalFootball: [supportRuns, forwardCombination, pressMidfield, distribution],
  verticalTransition: [counterOutlet, firstPass, pressMidfield],
  zonaMista: [individualDuels, flankCover, deepPassing],
  zonalPressing: [pressMidfield, pressForwards, screen],
};

// Keep most of the comparison relative to a player's OVR, while rewarding an
// excellent passer's absolute quality when two players are equally specialized.
function relativeAttributes(player) {
  const reference = baseline[player.pos[0]];
  const rating = 80 + 0.65 * (player.ovr - 80);
  return attributes.map((attribute, index) => {
    const value = player[attribute];
    return Number.isFinite(value) ? value - rating - (reference?.[index] ?? 0) : 0;
  });
}

export function squadAttributeFit(players, slots, suitability) {
  const outfield = players.slice(1).map((player, index) => ({
    position: slots[index + 1].pos,
    relative: relativeAttributes(player),
    suitability: suitability?.[index + 1] ?? 1,
  }));
  const calculated = new Map();
  function score(profile) {
    if (calculated.has(profile)) return calculated.get(profile);
    let total = 0, count = 0;
    for (const { position, relative, suitability } of outfield) {
      if (!profile.positions.has(position)) continue;
      for (const [index, share] of profile.weights) {
        const value = relative[index];
        total += (value > 0 ? value * suitability : value) * share;
      }
      count++;
    }
    const average = count ? total / count : 0;
    calculated.set(profile, average);
    return average;
  }
  const hasCentralForward = outfield.some(({position}) => centralForward.positions.has(position));
  function weightedFit(profiles) {
    let total = 0, weight = 0;
    for (const profile of profiles) {
      const available = profile === centralForward && !hasCentralForward ? advancedMidfielder : profile;
      total += score(available) * available.weight;
      weight += available.weight;
    }
    return Math.max(-1, Math.min(1, total / (weight * 18)));
  }
  const profiles = suitability ? contextualProfiles : playstyleAttributes;
  return {
    fit: playstyle => weightedFit(profiles[playstyle]),
    execution: () => ({
      press: weightedFit([pressForwards, pressMidfield]),
      retention: weightedFit([midfieldPassing, distribution]),
      direct: weightedFit([deepPassing, aerialTarget]),
      counter: weightedFit([counterOutlet, firstPass]),
      width: weightedFit([wingThreat, wingBacks]),
      recover: weightedFit([centreBacks, recovering]),
      flank: weightedFit([flankCover]),
      screen: weightedFit([screen, individualDuels]),
      rotation: weightedFit([forwardCombination, midfieldPassing]),
    }),
  };
}
