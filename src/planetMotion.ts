import type { PlanetAction } from "./planetInput";

type Vector = [number, number, number];
export type Basis = [Vector, Vector, Vector];
type Launch = Extract<PlanetAction, { type: "rocket" }>;
type Edge = Extract<PlanetAction, { type: "light" }>["edge"];
type Glow = { intensity: number; at: number };
type Lens = {
  target: number; track: number; position: number; held: number; at: number;
  rate: number; ramps: { at: number; change: number }[];
};
type Flash = { button: "left" | "right"; at: number; from: [number, number] };

export type Planet = {
  basis: Basis;
  spin: Vector;
  spinAt: number;
  x: number;
  y: number;
  drag: { dx: number; dy: number; at: number; held: boolean } | null;
  scale: number;
  star: { x: number; y: number; until: number };
  flash: Flash | null;
  lens: Lens;
  lights: Map<Edge, Glow>;
  rockets: (Launch & { at: number })[];
};

// Positions are fractions of each axis. The envelope of a swimming clione,
// including its open wings and antennae, is measured in field heights.
export const radius = .234;
export const maxZoom = 2;
export const flashTime = 390;
export const flightTime = 760;
const zoomSteps = 12;
const stepTime = 110;
const rampTime = 84;
// A sum of fractional frames can straddle an exact step by a few ulps.
const stepTolerance = 1e-9;
const clearance = radius + .02;
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
const newLens = (): Lens => ({
  target: 0, track: 0, position: 0, held: 0, at: 0, rate: 0, ramps: [],
});

// Rotate the swimmer's three local axes about a screen-space axis. X points
// right, Y down and Z towards the user; a positive Z turn is clockwise.
function turn(basis: Basis, x: number, y: number, z: number): Basis {
  const angle = Math.hypot(x, y, z);
  if (!angle) return basis;
  const c = Math.cos(angle), s = Math.sin(angle) / angle;
  const rotate = ([i, j, k]: Vector): Vector => {
    const t = (1 - c) * (x * i + y * j + z * k) / (angle * angle);
    return [i * c + (y * k - z * j) * s + x * t, j * c + (z * i - x * k) * s + y * t,
      k * c + (x * j - y * i) * s + z * t];
  };
  return [rotate(basis[0]), rotate(basis[1]), rotate(basis[2])];
}

export function createPlanet(): Planet {
  const initial = turn([[1, 0, 0], [0, 1, 0], [0, 0, 1]], -.10, 0, 0);
  return {
    basis: turn(initial, 0, 0, .10), spin: [0, 0, 0], spinAt: 0,
    x: .5, y: .5, drag: null, scale: 1, star: { x: .28, y: .34, until: 0 },
    flash: null, lens: newLens(), lights: new Map(), rockets: [],
  };
}

export function planetCenter({ x, y, scale }: Planet, aspect = 1) {
  const vertical = radius * scale + .012;
  const horizontal = Math.min(.5, vertical / aspect);
  return { x: clamp(x, horizontal, 1 - horizontal), y: clamp(y, vertical, 1 - vertical) };
}

// Move freely back towards the centre. Outward movement approaches the
// boundary exponentially, independently of how often the input is sampled.
function pan(position: number, delta: number, span: number) {
  const margin = Math.max(.01, .5 - clearance / span);
  const sign = Math.sign(delta);
  const offset = (position - .5) * sign;
  const outward = Math.abs(delta) + Math.min(0, offset);
  if (outward <= 0) return position + delta;
  return .5 + sign * (margin - (margin - Math.max(0, offset)) * Math.exp(-outward / margin));
}

function centerPlanet(p: Planet) {
  p.drag = null;
  p.x = p.y = .5;
}

// Sample the displacement from the most recent input, not the previous
// frame. While held, the camera drifts gently home. On release the spring
// starts at the same position and inward velocity, then settles in two bounces.
function advanceDrag(p: Planet, now: number, reduced: boolean) {
  const drag = p.drag;
  if (!drag) return false;
  const elapsed = Math.max(0, now - drag.at);
  const pull = 1 / 850;
  let fraction = Math.exp(-elapsed * pull);
  if (!drag.held) {
    if (reduced || elapsed >= 660) {
      centerPlanet(p);
      return false;
    }
    const damping = .0097, frequency = .019;
    const angle = elapsed * frequency;
    fraction = Math.exp(-damping * elapsed) *
      (Math.cos(angle) + (damping - pull) / frequency * Math.sin(angle));
  } else if (Math.max(Math.abs(drag.dx), Math.abs(drag.dy)) * fraction < .0004) {
    centerPlanet(p);
    return false;
  }
  p.x = .5 + drag.dx * fraction;
  p.y = .5 + drag.dy * fraction;
  return true;
}

export const brightness = (glow: Glow, now: number) =>
  glow.intensity * Math.exp(-Math.max(0, now - glow.at) / 280);

// Crossfade from the actual previous light, rather than strobing between
// darkness and full brightness on quick alternating button presses.
export function clickLights(flash: Flash | null, now: number): [number, number] {
  if (!flash) return [0, 0];
  const age = Math.max(0, now - flash.at);
  const fraction = Math.min(1, age / 36);
  const rise = fraction * fraction * (3 - 2 * fraction);
  const fade = Math.max(0, 1 - Math.max(0, age - 36) / (flashTime - 36)) ** 1.7;
  const left = flash.button === "left" ? 1 : 0;
  return [
    (flash.from[0] * (1 - rise) + left * rise) * fade,
    (flash.from[1] * (1 - rise) + (1 - left) * rise) * fade,
  ];
}

function setLensRate(lens: Lens, rate: number, at: number) {
  const change = rate - lens.rate;
  if (!change) return;
  lens.rate = rate;
  const last = lens.ramps.at(-1);
  // Consecutive steps can share a boundary. Don't brake and restart there.
  if (last?.at === at) {
    last.change += change;
    if (!last.change) lens.ramps.pop();
  } else lens.ramps.push({ at, change });
}

// Input adds travel, never speed. A tap, a burst and a hold all move the
// lens at the same log-zoom rate with the same short ramp at either end.
function advanceLens(lens: Lens, now: number, reduced = false) {
  const dt = Math.max(0, now - lens.at);
  const goal = lens.held ? lens.held * zoomSteps : lens.target;
  const distance = goal - lens.track;
  const rate = Math.sign(distance) / stepTime;
  const duration = Math.abs(distance) * stepTime;
  const arrived = dt >= duration || (reduced && !lens.held);
  if (reduced) {
    lens.rate = 0;
    lens.ramps.length = 0;
  } else {
    setLensRate(lens, rate, lens.at);
    if (arrived) setLensRate(lens, 0, lens.at + duration);
  }
  lens.at = now;
  lens.track = arrived ? goal : lens.track + dt * rate;
  if (lens.held * (lens.track - lens.target) > 0) lens.target = lens.track;

  // Integrate a smoothstep velocity ramp (3u² − 2u³) exactly. Once complete
  // its only effect is a half-ramp delay. Overlapping ramps blend reversals
  // smoothly without a frame-dependent loop, overshoot or a lingering tail.
  while (lens.ramps.length && now - lens.ramps[0].at >= rampTime) lens.ramps.shift();
  let position = lens.track - lens.rate * rampTime / 2;
  for (const ramp of lens.ramps) {
    const u = (now - ramp.at) / rampTime;
    position += ramp.change * rampTime / 2 * (1 - u) ** 3 * (1 + u);
  }
  lens.position = position;
  return !arrived || lens.ramps.length > 0;
}

export function applyPlanetAction(p: Planet, action: PlanetAction, now: number, width: number, height = width) {
  if (action.type === "move" || action.type === "pan" || action.type === "scroll") {
    const { dx, dy } = action;
    if (!width || !height || (!dx && !dy) || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (action.type === "move") {
      const inset = .025 * height / width;
      p.star.x = clamp(p.star.x + dx / width, inset, 1 - inset);
      p.star.y = clamp(p.star.y + dy / height, .025, .975);
      p.star.until = now + 74;
    } else if (action.type === "pan") {
      advanceDrag(p, now, false);
      p.x = pan(p.x, dx / width, width / height);
      p.y = pan(p.y, dy / height, 1);
      p.drag = { dx: p.x - .5, dy: p.y - .5, at: now, held: true };
    } else {
      if (!p.spin.some(Boolean)) p.spinAt = now;
      // Only the swimmer turns against the wheel; don't invert gesture outputs.
      p.spin[0] += dy * .006;
      p.spin[1] -= dx * .006;
    }
  } else if (action.type === "pan-end") {
    if (p.drag?.held && advanceDrag(p, now, false)) {
      p.drag = { dx: p.x - .5, dy: p.y - .5, at: now, held: false };
    }
  } else if (action.type === "rotate") {
    if (!p.spin.some(Boolean)) p.spinAt = now;
    p.spin[2] += (action.direction === "cw" ? 1 : -1) * Math.PI / 15;
  } else if (action.type === "click") {
    p.flash = { button: action.button, at: now, from: clickLights(p.flash, now) };
  } else if (action.type === "pinch") {
    const lens = p.lens;
    const direction = action.direction === "in" ? -1 : 1;
    advanceLens(lens, now);
    if (action.phase === "end") {
      if (lens.held === direction) lens.held = 0;
    } else if (action.phase !== "start" || lens.held !== direction) {
      lens.held = action.phase === "start" ? direction : 0;
      // Reverse an active burst without waiting out its unused travel.
      // Don't drop opposite taps until the lens has actually begun moving.
      const reversing = direction * (lens.track - lens.position) < -stepTolerance;
      const pending = direction * (lens.target - lens.position);
      if ((lens.held && pending < -stepTolerance) || (reversing && pending <= -1 + stepTolerance)) {
        lens.target = lens.track;
      }
      lens.target = clamp(lens.target + direction, -zoomSteps, zoomSteps);
    }
  } else if (action.type === "rocket") {
    if (p.rockets.length >= 24) p.rockets.shift();
    p.rockets.push({ ...action, at: now });
  } else if (action.type === "light") {
    const previous = p.lights.get(action.edge);
    const energy = previous ? brightness(previous, now) : 0;
    p.lights.set(action.edge, { at: now, intensity: Math.min(1, energy + .38) });
  } else if (action.type === "release") {
    restPlanet(p);
  }
}

// A held zoom at either stop needs no further motion frames.
export function advancePlanet(p: Planet, now: number, reduced: boolean) {
  let moving = advanceDrag(p, now, reduced);
  if (p.spin.some(Boolean)) {
    const dt = Math.max(6, now - p.spinAt);
    const portion = reduced || Math.hypot(...p.spin) < .001 ? 1 : 1 - Math.exp(-dt / 44);
    const [x, y, z] = p.spin;
    p.basis = turn(p.basis, x * portion, y * portion, z * portion);
    p.spin = [x * (1 - portion), y * (1 - portion), z * (1 - portion)];
    p.spinAt = now;
    moving ||= portion !== 1;
  }
  const zooming = advanceLens(p.lens, now, reduced);
  p.scale = maxZoom ** (p.lens.position / zoomSteps);
  if (p.flash && now - p.flash.at >= flashTime) p.flash = null;
  for (const [edge, glow] of p.lights) if (brightness(glow, now) < .009) p.lights.delete(edge);
  p.rockets = p.rockets.filter(r => now - r.at < (reduced ? 240 : flightTime));
  return moving || zooming || p.star.until > now || !!p.flash || p.lights.size > 0 || p.rockets.length > 0;
}

export function restPlanet(p: Planet) {
  centerPlanet(p);
  p.spin = [0, 0, 0];
  p.scale = 1;
  p.lens = newLens();
  p.flash = null;
  p.star.until = 0;
  p.lights.clear();
  p.rockets = [];
}
