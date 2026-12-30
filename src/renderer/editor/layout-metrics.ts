export type LayoutMetric = {
  kind: 'preparation' | 'route' | 'route-index' | 'crossing' | 'fragment' | 'tick' | 'publication' | 'acceptance' | 'durability';
  ms: number;
  count: number;
};

export type LayoutMetrics = {
  samples: LayoutMetric[];
  written: number;
};

type MetricsWindow = Window & {
  __whiteboardMeasureLayout?: boolean;
  __whiteboardLayoutMetrics?: LayoutMetrics;
};

export const layoutMetricCapacity = 2048;

export function layoutMetrics(): LayoutMetrics | undefined {
  if (typeof window === 'undefined') return;
  const host = window as MetricsWindow;
  if (host.__whiteboardMeasureLayout !== true) return;
  return host.__whiteboardLayoutMetrics ??= { samples: [], written: 0 };
}

export function recordLayoutMetric(store: LayoutMetrics, kind: LayoutMetric['kind'], ms: number, count = 1): void {
  store.samples[store.written++ % layoutMetricCapacity] = { kind, ms, count };
}
