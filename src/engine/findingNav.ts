import type { Finding } from './types';

export type NavScope = 'all' | 'review';

/**
 * Returns findings eligible for sequential Ctrl+F-style review navigation
 * in document reading order.
 */
export function filterNavigableFindings(
  findings: Finding[],
  scope: NavScope
): Finding[] {
  if (scope === 'review') {
    return findings.filter((f) => f.confidence === 'média');
  }
  return findings;
}

/**
 * Steps forward or backward through the navigable findings list with wrap-around,
 * matching standard Windows Ctrl+F navigation semantics.
 */
export function stepFindingId(
  navList: Finding[],
  currentId: string | null,
  direction: 'next' | 'prev'
): string | null {
  if (navList.length === 0) return null;

  const currentIndex = currentId
    ? navList.findIndex((f) => f.id === currentId)
    : -1;

  if (currentIndex === -1) {
    return direction === 'next'
      ? navList[0].id
      : navList[navList.length - 1].id;
  }

  const nextIndex =
    direction === 'next'
      ? (currentIndex + 1) % navList.length
      : (currentIndex - 1 + navList.length) % navList.length;

  return navList[nextIndex].id;
}

/**
 * Returns 1-based position of currentId within navList (0 if absent).
 */
export function getFindingPosition(
  navList: Finding[],
  currentId: string | null
): { index: number; total: number } {
  const total = navList.length;
  if (total === 0 || !currentId) {
    return { index: 0, total };
  }
  const idx = navList.findIndex((f) => f.id === currentId);
  return { index: idx >= 0 ? idx + 1 : 0, total };
}
