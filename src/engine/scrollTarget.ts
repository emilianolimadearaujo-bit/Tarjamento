/**
 * Pure ergonomic scroll-target math for guided finding navigation (Anterior / Próximo).
 *
 * Guarantees two anti-disorientation invariants:
 * 1. If the target finding is already comfortably visible inside the safe reading
 *    band (16%..74% vertically, 8%..88% horizontally), do NOT jolt the viewport.
 * 2. If the target finding is outside the safe band, compute the exact scroll
 *    position that places it at the ergonomic upper-third focal line (~32% from
 *    the top, centered horizontally), strictly clamped to [0, maxScroll].
 */

export interface ScrollAxisInput {
  /** Current container scroll offset (scrollTop or scrollLeft) */
  currentScroll: number;
  /** Visible container dimension (clientHeight or clientWidth) */
  viewportSize: number;
  /** Total scrollable content dimension (scrollHeight or scrollWidth) */
  contentSize: number;
  /** Element start relative to container's visible top/left edge (elRect.top - containerRect.top) */
  elementRelativeStart: number;
  /** Element dimension (elRect.height or elRect.width) */
  elementSize: number;
  /** Desired focal ratio from start when scrolling is needed (default 0.32 for Y, 0.5 for X) */
  focalRatio?: number;
  /** Minimum comfortable margin ratio from start (default 0.16) */
  safeStartRatio?: number;
  /** Maximum comfortable margin ratio from start for element end (default 0.74) */
  safeEndRatio?: number;
}

export interface ScrollAxisDecision {
  shouldScroll: boolean;
  targetScroll: number;
  /** Absolute scroll offset even if already visible (useful when syncing a paired pane) */
  focalScroll: number;
}

export function computeComfortableScrollTarget(
  input: ScrollAxisInput
): ScrollAxisDecision {
  const {
    currentScroll,
    viewportSize,
    contentSize,
    elementRelativeStart,
    elementSize,
    focalRatio = 0.32,
    safeStartRatio = 0.16,
    safeEndRatio = 0.74,
  } = input;

  const maxScroll = Math.max(0, contentSize - viewportSize);
  if (maxScroll <= 1 || viewportSize <= 0) {
    return { shouldScroll: false, targetScroll: 0, focalScroll: 0 };
  }

  const elementAbsoluteStart = currentScroll + elementRelativeStart;
  const desiredAnchor =
    viewportSize * focalRatio - Math.min(elementSize, viewportSize * 0.4) / 2;
  const focalScroll = Math.round(
    Math.max(0, Math.min(maxScroll, elementAbsoluteStart - desiredAnchor))
  );

  const safeTop = viewportSize * safeStartRatio;
  const safeBottom = viewportSize * safeEndRatio;
  const elementRelativeEnd = elementRelativeStart + elementSize;

  // Already comfortably visible inside the ergonomic reading zone?
  const fitsInsideSafeBand =
    elementRelativeStart >= safeTop &&
    (elementSize > safeBottom - safeTop
      ? elementRelativeStart <= safeBottom * 0.65
      : elementRelativeEnd <= safeBottom);

  if (fitsInsideSafeBand) {
    return {
      shouldScroll: false,
      targetScroll: Math.round(currentScroll),
      focalScroll,
    };
  }

  return {
    shouldScroll: Math.abs(focalScroll - currentScroll) > 4,
    targetScroll: focalScroll,
    focalScroll,
  };
}
