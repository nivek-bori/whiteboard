export interface AirMotion {
  position: number;
  target: number;
  phase: 'idle' | 'wheel' | 'selection' | 'spin';
  spin?: { direction: -1 | 1; elapsed: number; from: number };
  segment?: { start: number; velocity: number; elapsed: number; duration: number };
}

const wheelLagSeconds = .059;
const wheelEpsilon = .002;
const wheelMaxSpeed = 13.2;
const spinStartSpeed = 8;
const spinMaxSpeed = 24;
const spinRampSeconds = .6;
const radiusWiden = .14;
const arcScale = .92;

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
export const boundIndex = (index: number, count: number) => clamp(index, 0, Math.max(0, count - 1));

export function smoothstep(value: number) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function stillAir(index: number): AirMotion {
  return { position: index, target: index, phase: 'idle' };
}

export function selectedAirIndex(motion: AirMotion) {
  return Math.round(motion.phase === 'selection' ? motion.target : motion.position);
}

function sampleSegment({ start, velocity, elapsed, duration }: NonNullable<AirMotion['segment']>, target: number) {
  const progress = elapsed / duration;
  const distance = target - start;
  const carried = velocity * duration;
  const cubic = 10 * distance - 6 * carried;
  const quartic = 8 * carried - 15 * distance;
  const quintic = 6 * distance - 3 * carried;
  return {
    position: start + progress * (carried + progress ** 2 * (cubic + progress * (quartic + progress * quintic))),
    velocity: (carried + progress ** 2 * (3 * cubic + progress * (4 * quartic + progress * 5 * quintic))) / duration,
  };
}

export function aimAir(motion: AirMotion, index: number): AirMotion {
  if (motion.phase === 'selection' && motion.target === index) return motion;
  const start = motion.position;
  if (start === index) return stillAir(index);
  const velocity = motion.segment ? sampleSegment(motion.segment, motion.target).velocity : 0;
  const shortest = (2 / 1.2) * .22;
  const eased = (2 / 1.2) * clamp(.22 + .18 * Math.abs(index - start), .22, 1.35);
  const withoutOvershoot = velocity * (index - start) > 0 ? 2.5 * (index - start) / velocity : Infinity;
  const duration = Math.max(shortest, Math.min(eased, withoutOvershoot));
  return { position: start, target: index, phase: 'selection', segment: { start, velocity, elapsed: 0, duration } };
}

export function spinAir(motion: AirMotion, direction: -1 | 1): AirMotion {
  if (motion.spin?.direction === direction) return motion;
  const from = selectedAirIndex(motion);
  return { position: motion.position, target: motion.position, phase: 'spin', spin: { direction, elapsed: 0, from } };
}

export function spinStopIndex(motion: AirMotion) {
  const { direction, from } = motion.spin!;
  return direction > 0 ? Math.max(from, Math.round(motion.position)) : Math.min(from, Math.round(motion.position));
}

export function wheelAir(motion: AirMotion, delta: number, count: number, instant = false): AirMotion {
  const start = boundIndex(motion.position, count);
  const origin = motion.phase === 'selection' ? start : motion.target;
  const target = boundIndex(origin + delta, count);
  const position = instant ? target : start;
  const phase = position === target ? 'idle' : 'wheel';
  if (motion.position === position && motion.target === target && motion.phase === phase) return motion;
  return phase === 'idle' ? stillAir(target) : { position, target, phase };
}

/** Integrate a speed-capped exponential follow without frame-size-dependent clipping. */
function followWheel(position: number, target: number, seconds: number) {
  const tau = wheelLagSeconds;
  const speed = wheelMaxSpeed;
  const distance = Math.abs(target - position);
  const linearTime = Math.min(seconds, Math.max(0, distance - speed * tau) / speed);
  const remaining = (distance - speed * linearTime) * Math.exp(-(seconds - linearTime) / tau);
  return target - Math.sign(target - position) * remaining;
}

export function stepAir(motion: AirMotion, seconds: number, count: number): AirMotion {
  const target = boundIndex(motion.target, count);
  const position = boundIndex(motion.position, count);
  if (target !== motion.target || position !== motion.position) {
    return stillAir(motion.phase === 'selection' ? target : position);
  }
  const dt = Math.max(0, seconds);
  if (motion.spin) {
    const { direction, from } = motion.spin;
    const elapsed = motion.spin.elapsed + dt;
    const speed = spinStartSpeed + (spinMaxSpeed - spinStartSpeed) * Math.min(1, elapsed / spinRampSeconds);
    const next = position + direction * speed * Math.min(dt, .05);
    if (next <= 0 || next >= count - 1) return stillAir(boundIndex(next, count));
    return { position: next, target: next, phase: 'spin', spin: { direction, elapsed, from } };
  }
  if (motion.phase === 'wheel') {
    const next = followWheel(position, target, dt);
    if (Math.abs(target - next) <= wheelEpsilon) return stillAir(target);
    return { ...motion, position: next };
  }
  const { segment } = motion;
  if (segment) {
    const elapsed = segment.elapsed + dt;
    if (elapsed < segment.duration) {
      const advanced = { ...segment, elapsed };
      return { ...motion, position: boundIndex(sampleSegment(advanced, target).position, count), segment: advanced };
    }
    return stillAir(target);
  }
  return motion;
}

export function airEmphasis(position: number, index: number) {
  return smoothstep(1 - Math.abs(index - position) / .92);
}

export function airArc(width: number, height: number) {
  const compact = height < 610;
  const toolsTop = compact ? 36 : clamp(height * .065, 38, 68);
  const footerBottom = compact ? 10 : clamp(height * .045, 17, 42);
  const top = toolsTop + (compact ? 78 : 106);
  const trackHeight = Math.max(1, height - top - footerBottom - (compact ? 39 : 50));
  const slots = clamp(Math.floor(trackHeight / 29), 3, 7);
  const half = (slots - 1) / 2;
  const edge = half + .5;
  const fullChord = Math.min(trackHeight / 2, 370) * arcScale;
  const fullReach = Math.min(fullChord * .68, 245 * arcScale);
  const reach = Math.min(Math.max(1, width) * .28 * arcScale, fullReach);
  const radius = (fullChord ** 2 + fullReach ** 2) / (2 * fullReach) * (1 + radiusWiden * (1 - reach / fullReach));
  const chord = Math.min(fullChord, Math.sqrt(reach * (2 * radius - reach)));
  const angle = 2 * Math.atan(reach / chord);
  function point(offset: number) {
    const theta = clamp(offset, -edge, edge) * angle / edge;
    return { x: Math.max(0, reach - radius * (1 - Math.cos(theta))), y: trackHeight / 2 + radius * Math.sin(theta) };
  }
  const start = { x: 0, y: trackHeight / 2 - chord };
  const end = { x: 0, y: trackHeight / 2 + chord };
  const center = point(0);
  const left = clamp(width * .05, 16, 52);
  const rowWidth = Math.min(640, width * .43);
  const toolsWidth = Math.max(0, Math.min(430, width - left - clamp(width * .03, 16, 40)));
  return {
    slots, half, point, start, end, center, toolsTop, footerBottom, top, trackHeight, left, rowWidth, radius, toolsWidth,
    fade: toolsWidth / 2,
    confirmFrom: Math.max(left, center.x) + rowWidth + clamp(width * .027, 12, 32),
    // Preserve hit area by using some of the old 10% clearance between rows.
    rowHeight: Math.min(92, (point(edge).y - point(edge - 1).y) * (.9 / arcScale)),
    path: `M ${start.x} ${start.y} A ${radius} ${radius} 0 0 1 ${end.x} ${end.y}`,
  };
}

export function visibleAirRows(position: number, count: number, slots: number) {
  const half = (slots - 1) / 2;
  const first = Math.round(position - half);
  const start = Math.max(0, first);
  const end = Math.min(count, first + slots);
  return Array.from({ length: Math.max(0, end - start) }, (_, item) => {
    const index = start + item;
    const offset = index - position;
    return { index, offset, opacity: smoothstep(1 - 2 * (Math.abs(offset) - half)) };
  });
}
