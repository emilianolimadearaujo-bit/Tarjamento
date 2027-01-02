import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAnchorSyncedScrollTop,
  computeEqualizedHeights,
} from './scrollSync';

test('computeAnchorSyncedScrollTop maps asymmetric upper/lower sections without midpoint drift', () => {
  // Suppose Original has 3 tall redacted blocks at the top (0, 300, 600, 900)
  // while Proposta collapsed them (0, 100, 200, 300), and lower section matches 1:1 (+400 each).
  const anchors = [
    { sourceTop: 0, targetTop: 0 },
    { sourceTop: 300, targetTop: 100 },
    { sourceTop: 600, targetTop: 200 },
    { sourceTop: 900, targetTop: 300 },
    { sourceTop: 1300, targetTop: 700 },
  ];

  // Exactly on anchor 3 (sourceTop = 900) MUST map to targetTop = 300 (naive ratio would give 484!)
  assert.equal(computeAnchorSyncedScrollTop(900, 1300, 700, anchors), 300);

  // Halfway between anchor 1 (300->100) and anchor 2 (600->200) MUST map to 150
  assert.equal(computeAnchorSyncedScrollTop(450, 1300, 700, anchors), 150);

  // Halfway into the bottom 1:1 section (900->300 to 1300->700) MUST map to 500
  assert.equal(computeAnchorSyncedScrollTop(1100, 1300, 700, anchors), 500);
});

test('computeAnchorSyncedScrollTop handles boundaries and empty anchors safely', () => {
  assert.equal(computeAnchorSyncedScrollTop(0, 1000, 800, []), 0);
  assert.equal(computeAnchorSyncedScrollTop(500, 1000, 800, []), 400);
  assert.equal(computeAnchorSyncedScrollTop(1000, 1000, 800, []), 800);
  assert.equal(computeAnchorSyncedScrollTop(200, 0, 800, []), 0);
});

test('computeEqualizedHeights picks ceiling max height for every matching block/row pair', () => {
  assert.deepEqual(
    computeEqualizedHeights([68.2, 24, 51.4], [24, 48.7, 34]),
    [69, 49, 52]
  );
});
