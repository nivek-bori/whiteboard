import { airEmphasis, boundIndex, selectedAirIndex, smoothstep, type airArc, type AirMotion } from './air-motion';

export interface AirPresentation {
  start: number;
  end: number;
  activeIndex: number;
  moving: boolean;
}

export function airPresentation(motion: AirMotion, count: number, slots: number): AirPresentation {
  const first = Math.round(motion.position - (slots - 1) / 2);
  return {
    start: Math.max(0, first),
    end: Math.min(count, first + slots),
    activeIndex: count ? boundIndex(selectedAirIndex(motion), count) : -1,
    moving: motion.phase !== 'idle',
  };
}

export function sameAirPresentation(a: AirPresentation, b: AirPresentation) {
  return a.start === b.start && a.end === b.end && a.activeIndex === b.activeIndex && a.moving === b.moving;
}

export function airRowGeometry(position: number, index: number, arc: ReturnType<typeof airArc>) {
  const offset = index - position;
  const { x, y } = arc.point(offset);
  const opacity = smoothstep(1 - 2 * (Math.abs(offset) - arc.half));
  return { x, y, opacity, emphasis: airEmphasis(position, index), interactive: opacity > .3 };
}

export function keepsAirMotion(
  motion: AirMotion,
  previous: readonly { key: string }[],
  next: readonly { key: string }[],
) {
  const sameAt = (index: number) => previous[index]?.key === next[index]?.key;
  return sameAt(Math.floor(motion.position)) && sameAt(Math.ceil(motion.position)) &&
    sameAt(Math.floor(motion.target)) && sameAt(Math.ceil(motion.target));
}
