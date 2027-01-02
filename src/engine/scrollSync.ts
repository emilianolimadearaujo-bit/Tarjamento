export interface AnchorPair {
  sourceTop: number;
  targetTop: number;
}

/**
 * Computes the exact target scrollTop corresponding to `sourceScrollTop`
 * using piecewise-linear interpolation between matching block/row anchors.
 *
 * Unlike naive global ratio scaling (`scrollTop / maxScroll`), anchor-based
 * interpolation guarantees that even if upper and lower sections have unequal
 * redaction density, the visible top line in the source pane maps directly
 * to its exact twin line in the target pane.
 */
export function computeAnchorSyncedScrollTop(
  sourceScrollTop: number,
  sourceMaxScroll: number,
  targetMaxScroll: number,
  anchors: AnchorPair[]
): number {
  if (sourceMaxScroll <= 0 || targetMaxScroll <= 0) return 0;
  const clampedSource = Math.max(0, Math.min(sourceMaxScroll, sourceScrollTop));

  if (anchors.length === 0) {
    return (clampedSource / sourceMaxScroll) * targetMaxScroll;
  }

  // Ensure monotonic boundary anchors at the very top (0 -> 0) and bottom (max -> max)
  const points: AnchorPair[] = [{ sourceTop: 0, targetTop: 0 }];
  for (const a of anchors) {
    const prev = points[points.length - 1];
    if (a.sourceTop > prev.sourceTop && a.targetTop >= prev.targetTop) {
      points.push(a);
    }
  }
  const last = points[points.length - 1];
  if (last.sourceTop < sourceMaxScroll) {
    points.push({ sourceTop: sourceMaxScroll, targetTop: targetMaxScroll });
  }

  // Find segment [p0, p1] containing clampedSource
  let segIdx = points.length - 2;
  for (let i = 0; i < points.length - 1; i++) {
    if (clampedSource >= points[i].sourceTop && clampedSource <= points[i + 1].sourceTop) {
      segIdx = i;
      break;
    }
  }

  const p0 = points[Math.max(0, segIdx)];
  const p1 = points[Math.min(points.length - 1, segIdx + 1)];
  const span = p1.sourceTop - p0.sourceTop;
  const t = span > 0 ? (clampedSource - p0.sourceTop) / span : 0;
  const mapped = p0.targetTop + t * (p1.targetTop - p0.targetTop);

  return Math.max(0, Math.min(targetMaxScroll, mapped));
}

/**
 * Given a list of matching block/row heights from Original and Proposta,
 * returns the equalized target height (in integer px) for each pair so both
 * panes stay 1:1 vertically aligned across every paragraph and table row.
 */
export function computeEqualizedHeights(
  origHeights: number[],
  redactedHeights: number[]
): number[] {
  const len = Math.min(origHeights.length, redactedHeights.length);
  const result = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    const h = Math.max(origHeights[i] || 0, redactedHeights[i] || 0);
    result[i] = Math.ceil(h);
  }
  return result;
}
