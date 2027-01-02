import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterNavigableFindings,
  getFindingPosition,
  stepFindingId,
} from './findingNav';
import type { Finding } from './types';

function makeFinding(id: string, confidence: 'alta' | 'média'): Finding {
  return {
    id,
    unitId: `p-${id}`,
    sectionId: 's1',
    sectionTitle: 'Seção 1',
    category: 'cpf',
    matchedText: `valor-${id}`,
    start: 0,
    end: 5,
    contextSnippet: `valor-${id}`,
    normCitation: 'LGPD Art. 5º, I',
    reason: 'Teste',
    confidence,
    approved: true,
    pseudonymTag: `[CPF-${id}]`,
  };
}

test('filterNavigableFindings filters between all items and uncertain (média) items', () => {
  const list = [
    makeFinding('1', 'alta'),
    makeFinding('2', 'média'),
    makeFinding('3', 'alta'),
    makeFinding('4', 'média'),
  ];

  assert.deepEqual(
    filterNavigableFindings(list, 'all').map((f) => f.id),
    ['1', '2', '3', '4']
  );
  assert.deepEqual(
    filterNavigableFindings(list, 'review').map((f) => f.id),
    ['2', '4']
  );
});

test('stepFindingId wraps forward and backward cleanly like Ctrl+F', () => {
  const list = [
    makeFinding('a', 'alta'),
    makeFinding('b', 'média'),
    makeFinding('c', 'alta'),
  ];

  assert.equal(stepFindingId(list, null, 'next'), 'a');
  assert.equal(stepFindingId(list, null, 'prev'), 'c');
  assert.equal(stepFindingId(list, 'a', 'next'), 'b');
  assert.equal(stepFindingId(list, 'c', 'next'), 'a');
  assert.equal(stepFindingId(list, 'a', 'prev'), 'c');
  assert.equal(stepFindingId(list, 'b', 'prev'), 'a');
  assert.equal(stepFindingId(list, 'missing', 'next'), 'a');
  assert.equal(stepFindingId([], 'a', 'next'), null);
});

test('getFindingPosition returns accurate 1-based position and total count', () => {
  const list = [makeFinding('x', 'alta'), makeFinding('y', 'média')];
  assert.deepEqual(getFindingPosition(list, 'x'), { index: 1, total: 2 });
  assert.deepEqual(getFindingPosition(list, 'y'), { index: 2, total: 2 });
  assert.deepEqual(getFindingPosition(list, 'z'), { index: 0, total: 2 });
  assert.deepEqual(getFindingPosition([], null), { index: 0, total: 0 });
});
