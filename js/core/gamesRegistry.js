/**
 * Centralized Rehabilitation Exergame Registry
 *
 * Plugin Contract for Follow-Up Game Modules:
 * Each module at `modulePath` should default-export (or export `createGame`) a factory:
 *   export default function createGame({ game, audio, poseEngine, homography, shell }) {
 *     return {
 *       init(ctx, width, height) {},
 *       update(dt, playerState, shell) {},
 *       render(ctx, width, height, playerState, shell) {},
 *       onResize(width, height) {},
 *       destroy() {}
 *     };
 *   }
 * Flip `status: 'ready'` once the module file is implemented.
 */

export const GAMES_REGISTRY = [
  // Floor Games (surface: 'floor')
  {
    id: 'cardio-dash',
    title: 'Neon Cardio Dash',
    surface: 'floor',
    audiences: ['kids', 'adults'],
    rehabGoal: 'Cardio agility, lateral stepping, squats, lunges, jumping jacks on neon railway tracks.',
    description:
      'High-contrast 3-lane floor railway projection where lateral steps switch tracks, squats duck under laser bars, and lunges or jumping jacks trigger speed boosts.',
    trackedBodyParts: ['Left & Right Feet (Floor Map)', 'Hip Squat Depth', 'Ankle Jump Lift'],
    status: 'ready',
    accentColor: 'cyan',
    modulePath: '/js/games/cardioDash.js',
  },
  {
    id: 'stepping-stones',
    title: 'Neon Stepping Stones',
    surface: 'floor',
    audiences: ['elders', 'adults', 'kids'],
    rehabGoal: 'Safe stepping, stride symmetry, single-leg balance holds.',
    description:
      'Illuminated target stepping pads appear sequentially across the 1.55m x 0.87m mat, rewarding deliberate foot placement and calibrated single-leg balance holds.',
    trackedBodyParts: ['Left & Right Feet (Floor Map)', 'Left & Right Foot Lift Ratios'],
    status: 'coming_soon',
    accentColor: 'lime',
    modulePath: '/js/games/stepping-stones.js',
  },
  {
    id: 'glow-stomp',
    title: 'Glow-Stomp Reflex',
    surface: 'floor',
    audiences: ['kids', 'adults', 'elders'],
    rehabGoal: 'Reactive stepping, fall prevention, go/no-go cognitive inhibition.',
    description:
      'Fast-reacting floor targets flash in go (cyan/lime) and no-go (red) colors to train rapid protective stepping while inhibiting unwanted foot strikes.',
    trackedBodyParts: ['Left & Right Feet (Floor Map)', 'Foot Lift Velocity'],
    status: 'coming_soon',
    accentColor: 'gold',
    modulePath: '/js/games/glow-stomp.js',
  },
  {
    id: 'floor-piano',
    title: 'Neon Floor Piano',
    surface: 'floor',
    audiences: ['elders', 'kids', 'adults'],
    rehabGoal: 'Rhythmic auditory gait cueing and bilateral lateral stepping.',
    description:
      'Full-width glowing synthesizer keys projected across the mat play harmonic notes on every heel-to-toe step, supporting rhythmic gait pacing and weight transfer.',
    trackedBodyParts: ['Left & Right Feet (Floor Map)', 'Body Center Sway'],
    status: 'coming_soon',
    accentColor: 'magenta',
    modulePath: '/js/games/floor-piano.js',
  },
  {
    id: 'trail-hop',
    title: 'Dual-Task Trail Hop',
    surface: 'floor',
    audiences: ['elders', 'kids', 'adults'],
    rehabGoal: 'Cognitive-motor dual-tasking (math/number/color floor grid).',
    description:
      'Interactive numbered and color-coded floor tiles challenge players to solve prompts by stepping onto matching tiles in sequence while maintaining balance.',
    trackedBodyParts: ['Left & Right Feet (Floor Map)', 'Body Center Stability'],
    status: 'coming_soon',
    accentColor: 'cyan',
    modulePath: '/js/games/trail-hop.js',
  },
  {
    id: 'laser-sweeper',
    title: 'Laser Grid Sweeper',
    surface: 'floor',
    audiences: ['kids', 'adults', 'elders'],
    rehabGoal: 'Anticipatory postural adjustments and obstacle negotiation.',
    description:
      'Slow-sweeping neon floor beams travel across the mat, cueing timely foot lifts, step-overs, or lateral shifts to clear each pass safely.',
    trackedBodyParts: ['Left & Right Foot Lift Ratios', 'Floor Foot Position', 'Jump Lift Ratio'],
    status: 'coming_soon',
    accentColor: 'gold',
    modulePath: '/js/games/laser-sweeper.js',
  },
  {
    id: 'tightrope-sway',
    title: 'Tightrope Sway',
    surface: 'floor',
    audiences: ['elders', 'adults'],
    rehabGoal: 'Mediolateral weight shifting and center-of-pressure balance control.',
    description:
      'A glowing balance beam projects down the mat center as lateral wind cues guide controlled side-to-side weight shifts without losing stance alignment.',
    trackedBodyParts: ['Body Center (Floor Map)', 'Shoulders & Hip Alignment'],
    status: 'coming_soon',
    accentColor: 'lime',
    modulePath: '/js/games/tightrope-sway.js',
  },
  {
    id: 'ripple-pond',
    title: 'Bioluminescent Ripple Pond',
    surface: 'floor',
    audiences: ['elders', 'kids'],
    rehabGoal: 'Gentle anxiety-free multidirectional stepping and sensory warm-up.',
    description:
      'Calm neon water ripples bloom softly beneath each footstep as glowing koi glide toward calm movements, ideal for low-stress warm-ups and sensory engagement.',
    trackedBodyParts: ['Left & Right Feet (Floor Map)', 'Body Center'],
    status: 'coming_soon',
    accentColor: 'cyan',
    modulePath: '/js/games/ripple-pond.js',
  },

  // Screen / Wall Games (surface: 'screen')
  {
    id: 'constellation-reach',
    title: 'Neon Constellation Reach',
    surface: 'screen',
    audiences: ['elders', 'adults', 'kids'],
    rehabGoal: 'Calibrated upper-limb active ROM arcs and crossing the midline.',
    description:
      'Star nodes arranged along shoulder-calibrated range-of-motion arcs invite smooth reaching with either hand to trace luminous constellations across the midline.',
    trackedBodyParts: ['Left & Right Wrists', 'Shoulder Width Calibration', 'Torso Alignment'],
    status: 'coming_soon',
    accentColor: 'cyan',
    modulePath: '/js/games/constellation-reach.js',
  },
  {
    id: 'bubble-pop',
    title: 'Bilateral Bubble & Meteor Pop',
    surface: 'screen',
    audiences: ['kids', 'elders', 'adults'],
    rehabGoal: 'Hand-eye coordination, shoulder endurance, two-hand integration.',
    description:
      'Color-coded neon orbs drift across upper, middle, and cross-body zones, encouraging rhythmic left, right, and simultaneous two-hand catches.',
    trackedBodyParts: ['Left & Right Wrists', 'Shoulder Elevation'],
    status: 'coming_soon',
    accentColor: 'magenta',
    modulePath: '/js/games/bubble-pop.js',
  },
  {
    id: 'silhouette-gates',
    title: 'Neon Silhouette Gates',
    surface: 'screen',
    audiences: ['kids', 'adults', 'elders'],
    rehabGoal: 'Core stability, trunk leans, seated/standing postural alignment.',
    description:
      'Approaching neon posture frames prompt controlled trunk leans, overhead reaches, and symmetrical holds adaptable for seated or standing therapy.',
    trackedBodyParts: ['Shoulders', 'Hips', 'Wrists', 'Squat Depth Ratio'],
    status: 'coming_soon',
    accentColor: 'gold',
    modulePath: '/js/games/silhouette-gates.js',
  },
  {
    id: 'shield-pong',
    title: 'Energy Shield Pong',
    surface: 'screen',
    audiences: ['adults', 'elders', 'kids'],
    rehabGoal: 'Continuous smooth tracking, arm sweep, or seated lateral trunk sway.',
    description:
      'Steer a glowing energy deflector paddle using smooth wrist sweeps or seated trunk shifts to rebound neon pulses at graded speeds.',
    trackedBodyParts: ['Left & Right Wrists', 'Mid-Shoulder Center'],
    status: 'coming_soon',
    accentColor: 'lime',
    modulePath: '/js/games/shield-pong.js',
  },
  {
    id: 'mirror-trace',
    title: 'Symmetrical Mirror Trace',
    surface: 'screen',
    audiences: ['elders', 'adults', 'kids'],
    rehabGoal: 'Movement smoothness, tremor steadiness, bilateral symmetry.',
    description:
      'Guide twin left and right light cursors along mirrored geometric paths on the wall projection, measuring bilateral timing and path steadiness.',
    trackedBodyParts: ['Left & Right Wrists', 'Shoulder Symmetry'],
    status: 'coming_soon',
    accentColor: 'cyan',
    modulePath: '/js/games/mirror-trace.js',
  },
  {
    id: 'perimeter-goalie',
    title: 'Perimeter Goalie',
    surface: 'screen',
    audiences: ['kids', 'adults', 'elders'],
    rehabGoal: 'Multi-directional reaching, peripheral scanning, reaction time.',
    description:
      'Defend a 180-degree neon arc around the body by reaching out with either hand or stepping laterally to intercept incoming targets.',
    trackedBodyParts: ['Left & Right Wrists', 'Shoulders', 'Ankles'],
    status: 'coming_soon',
    accentColor: 'magenta',
    modulePath: '/js/games/perimeter-goalie.js',
  },
  {
    id: 'color-sort-simon',
    title: 'Color Sort & Simon Sequence',
    surface: 'screen',
    audiences: ['elders', 'adults', 'kids'],
    rehabGoal: 'Working memory, visual-spatial attention, crossing the midline.',
    description:
      'Four high-contrast corner quadrants illuminate in progressive sequences that players repeat by reaching across their visual field.',
    trackedBodyParts: ['Left & Right Wrists', 'Nose / Head Orientation'],
    status: 'coming_soon',
    accentColor: 'gold',
    modulePath: '/js/games/color-sort-simon.js',
  },
];

export function filterGames({ surface = 'all', audience = 'all' } = {}) {
  return GAMES_REGISTRY.filter((game) => {
    const matchesSurface = surface === 'all' || game.surface === surface;
    const matchesAudience = audience === 'all' || game.audiences.includes(audience);
    return matchesSurface && matchesAudience;
  });
}

export function getGameById(id) {
  return GAMES_REGISTRY.find((game) => game.id === id) || null;
}

export function formatSurfaceLabel(surface) {
  return surface === 'floor' ? 'Floor Mat (1.55m × 0.87m)' : 'Screen / Wall';
}

export function formatAudienceList(audiences) {
  const labels = {
    kids: 'Kids',
    adults: 'Adults',
    elders: 'Elders',
  };
  return audiences.map((a) => labels[a] || a).join(' · ');
}
