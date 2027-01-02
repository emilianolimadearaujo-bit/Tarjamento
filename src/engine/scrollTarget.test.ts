import test from 'node:test';
import assert from 'node:assert/strict';
import { computeComfortableScrollTarget } from './scrollTarget';

test('keeps scroll steady when target finding is already in comfortable reading zone', () => {
  const decision = computeComfortableScrollTarget({
    currentScroll: 200,
    viewportSize: 600,
    contentSize: 2400,
    elementRelativeStart: 220, // 36.7% from top — comfortably in view
    elementSize: 28,
  });

  assert.equal(decision.shouldScroll, false);
  assert.equal(decision.targetScroll, 200);
});

test('scrolls smoothly to upper-third (~32%) when target finding is below the viewport', () => {
  const decision = computeComfortableScrollTarget({
    currentScroll: 0,
    viewportSize: 600,
    contentSize: 2400,
    elementRelativeStart: 920, // below the 600px fold
    elementSize: 24,
  });

  assert.equal(decision.shouldScroll, true);
  // elementAbsoluteStart = 920; desiredAnchor = 600*0.32 - 12 = 180; target = 740
  assert.equal(decision.targetScroll, 740);
  // Verify rendered relative position after scroll is cleanly inside 16%..74% (96..444)
  const newRelativeTop = 920 - decision.targetScroll;
  assert.ok(newRelativeTop >= 96 && newRelativeTop + 24 <= 444);
});

test('scrolls smoothly into view when target finding is above the viewport and clamps at 0', () => {
  const decision = computeComfortableScrollTarget({
    currentScroll: 500,
    viewportSize: 600,
    contentSize: 2400,
    elementRelativeStart: -450, // absolute top = 50px
    elementSize: 24,
  });

  assert.equal(decision.shouldScroll, true);
  assert.equal(decision.targetScroll, 0);
});

test('clamps targetScroll to maxScroll for findings near the bottom of the document', () => {
  const decision = computeComfortableScrollTarget({
    currentScroll: 100,
    viewportSize: 600,
    contentSize: 1200, // maxScroll = 600
    elementRelativeStart: 1050, // absolute top = 1150
    elementSize: 24,
  });

  assert.equal(decision.shouldScroll, true);
  assert.equal(decision.targetScroll, 600);
});

test('horizontal centering brings wide-table cell safely into view without overflowing', () => {
  const decision = computeComfortableScrollTarget({
    currentScroll: 0,
    viewportSize: 500,
    contentSize: 1400,
    elementRelativeStart: 760,
    elementSize: 120,
    focalRatio: 0.45,
    safeStartRatio: 0.08,
    safeEndRatio: 0.88,
  });

  assert.equal(decision.shouldScroll, true);
  assert.ok(decision.targetScroll > 0 && decision.targetScroll <= 900);
  const newRelLeft = 760 - decision.targetScroll;
  assert.ok(newRelLeft >= 40 && newRelLeft + 120 <= 440);
});
