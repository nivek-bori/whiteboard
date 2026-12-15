export interface AirMotion {
  position: number;
  velocity: number;
  target: number;
  phase: 'idle' | 'wheel' | 'inertia' | 'snap' | 'selection';
  wheelAt: number;
}

export const wheelQuietMs = 90;
const maxSpeed = 8;
const deceleration = 25;

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
export const boundIndex = (index: number, count: number) => clamp(index, 0, Math.max(0, count - 1));

export function smoothstep(value: number) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function stillAir(index: number): AirMotion {
  return { position: index, target: index, velocity: 0, phase: 'idle', wheelAt: -Infinity };
}

export function selectedAirIndex(motion: AirMotion) {
  return Math.round(motion.phase === 'selection' ? motion.target : motion.position);
}

export function aimAir(motion: AirMotion, index: number): AirMotion {
  return { ...motion, target: index, phase: 'selection' };
}

export function wheelAir(motion: AirMotion, delta: number, count: number, now: number): AirMotion {
  const start = motion.phase === 'wheel' ? motion.target : motion.position;
  const ahead = clamp(start + delta, motion.position - 4, motion.position + 4);
  const target = boundIndex(ahead, count);
  if (motion.phase === 'idle' && target === motion.position) return motion;
  return { ...motion, target, phase: 'wheel', wheelAt: now };
}

function boundedStep(motion: AirMotion, position: number, velocity: number, count: number): AirMotion {
  const bounded = boundIndex(position, count);
  const outward = (bounded === 0 && velocity < 0) || (bounded === count - 1 && velocity > 0);
  return { ...motion, position: bounded, velocity: outward ? 0 : velocity };
}

export function stepAir(motion: AirMotion, seconds: number, now: number, count: number): AirMotion {
  if (motion.phase === 'idle') return motion;
  const elapsed = clamp(seconds, 0, .064);

  if (motion.phase === 'wheel' && now - motion.wheelAt >= wheelQuietMs) {
    const { position, target, velocity } = motion;
    const direction = Math.sign(velocity);
    const projected = position + direction * velocity ** 2 / (2 * deceleration);
    const coast = direction * (projected - target) > 0 ? projected : target;
    const stop = boundIndex(Math.round(coast), count);
    const distance = direction * (stop - position);
    motion = { ...motion, target: stop, phase: distance > .18 && Math.abs(velocity) > 1.1 ? 'inertia' : 'snap' };
  }

  if (motion.phase === 'inertia') {
    const speed = Math.abs(motion.velocity);
    const direction = Math.sign(motion.velocity);
    const time = Math.min(elapsed, speed / deceleration);
    const travel = speed * time - deceleration * time * time / 2;
    if (travel < direction * (motion.target - motion.position) - .12 && speed > 1.1) {
      return boundedStep(motion, motion.position + direction * travel, direction * (speed - deceleration * time), count);
    }
    motion = { ...motion, phase: 'snap' };
  }

  // Analytic critically damped spring. The velocity cap limits travel after large inputs.
  const damping = motion.phase === 'wheel' ? 18 : 14;
  const distance = motion.position - motion.target;
  const speedLimit = damping * Math.abs(distance);
  const speed = !distance || Math.sign(motion.velocity) === Math.sign(distance)
    ? motion.velocity : clamp(motion.velocity, -speedLimit, speedLimit);
  const impulse = speed + damping * distance;
  const decay = Math.exp(-damping * elapsed);
  const next = motion.target + (distance + impulse * elapsed) * decay;
  const travel = clamp(next - motion.position, -maxSpeed * elapsed, maxSpeed * elapsed);
  const velocity = clamp((speed - damping * impulse * elapsed) * decay, -maxSpeed, maxSpeed);
  const result = boundedStep(motion, motion.position + travel, velocity, count);
  if (result.phase !== 'wheel' && Math.abs(result.position - result.target) < .002 && Math.abs(result.velocity) < .035) {
    return stillAir(result.target);
  }
  return result;
}

export function airEmphasis(position: number, velocity: number, index: number) {
  const proximity = smoothstep(1 - Math.abs(index - position) / .92);
  return proximity * (1 - .94 * smoothstep(Math.abs(velocity) / 2.6));
}

export function airArc(width: number, height: number) {
  const compact = height < 610;
  const toolsTop = compact ? 36 : clamp(height * .065, 38, 68);
  const footerBottom = compact ? 10 : clamp(height * .045, 17, 42);
  const top = toolsTop + (compact ? 78 : 106);
  const trackHeight = Math.max(1, height - top - footerBottom - (compact ? 39 : 50));
  const slots = clamp(Math.floor(trackHeight / 29), 3, 7);
  const pitch = Math.min(105, trackHeight / (slots + .35));
  const half = (slots - 1) / 2;
  const span = pitch * (slots - 1);
  const angle = Math.PI / 5.2;
  const edge = half + .5;
  const edgeCosine = Math.cos(edge * angle / half);
  // An ellipse keeps the row pitch independent of the curve's horizontal reach.
  const radiusY = span / (2 * Math.sin(angle));
  const radiusX = Math.min(width * .19, 330) / (1 - edgeCosine);
  function point(offset: number) {
    const theta = offset * angle / half;
    return { x: radiusX * (Math.cos(theta) - edgeCosine), y: trackHeight / 2 + radiusY * Math.sin(theta) };
  }
  const start = point(-edge);
  const end = point(edge);
  const center = point(0);
  const left = clamp(width * .05, 16, 52);
  const rowWidth = Math.min(640, width * .43);
  return {
    slots, half, point, start, end, center, toolsTop, footerBottom, top, trackHeight, left, rowWidth,
    confirmFrom: Math.max(left, center.x) + rowWidth + clamp(width * .027, 12, 32),
    rowHeight: pitch * .88,
    path: `M ${start.x} ${start.y} A ${radiusX} ${radiusY} 0 0 1 ${end.x} ${end.y}`,
  };
}

export function visibleAirRows(position: number, count: number, slots: number) {
  const size = Math.min(count, slots);
  const half = (size - 1) / 2;
  const leading = clamp(position - half, 0, count - size);
  const first = Math.round(leading);
  return Array.from({ length: size }, (_, item) => {
    const index = first + item;
    const offset = index - leading - half;
    return { index, offset, opacity: smoothstep(1 - 2 * (Math.abs(offset) - half)) };
  });
}
