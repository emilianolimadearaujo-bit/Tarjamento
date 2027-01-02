import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  HelpCircle,
  Highlighter,
  Layers,
  X,
} from 'lucide-react';
import { CATEGORY_META, formatReplacement } from '../engine/detector';
import type { NavScope } from '../engine/findingNav';
import {
  computeAnchorSyncedScrollTop,
  computeEqualizedHeights,
  type AnchorPair,
} from '../engine/scrollSync';
import { computeComfortableScrollTarget } from '../engine/scrollTarget';
import type {
  DocumentBlock,
  Finding,
  ManualRedactionSpan,
  ParagraphBlock,
  ParsedDocument,
  RedactionStyle,
  TableBlock,
} from '../engine/types';

export type MirrorOrientation = 'single' | 'side-by-side' | 'stacked';

interface MirroredDocumentViewProps {
  document: ParsedDocument;
  findings: Finding[];
  redactionStyle: RedactionStyle;
  syncScroll: boolean;
  mirrorOrientation: MirrorOrientation;
  alignSignal: number;
  selectedFindingId: string | null;
  navScope: NavScope;
  navPosition: { index: number; total: number };
  reviewCount: number;
  mobilePane: 'original' | 'redacted';
  onSelectFinding: (id: string) => void;
  onToggleFinding: (id: string) => void;
  onNavScopeChange: (scope: NavScope) => void;
  onStepFinding: (direction: 'next' | 'prev') => void;
  onOpenGuide: () => void;
  onAddManualSpan: (span: Omit<ManualRedactionSpan, 'id'>) => void;
  onRemoveManualSpan: (manualSpanId: string) => void;
  onAddCustomTerm: (term: string) => void;
}

interface PendingSelection {
  text: string;
  unitId: string | null;
  start: number | null;
  end: number | null;
  top: number;
  left: number;
}

const STYLE_LABELS: Record<RedactionStyle, string> = {
  legal: 'Etiqueta jurídica LGPD/LAI',
  bar: 'Tarja escura',
  label: 'Etiqueta normativa',
  pseudonym: 'Pseudônimo',
};

interface AnnotatedTextProps {
  text: string;
  unitFindings: Finding[];
  mode: 'original' | 'redacted';
  redactionStyle: RedactionStyle;
  selectedFindingId: string | null;
  onSelectFinding: (id: string) => void;
  onToggleFinding: (id: string) => void;
}

function AnnotatedText({
  text,
  unitFindings,
  mode,
  redactionStyle,
  selectedFindingId,
  onSelectFinding,
  onToggleFinding,
}: AnnotatedTextProps) {
  if (unitFindings.length === 0) {
    return (
      <span data-seg-start={0} data-seg-end={text.length}>
        {text}
      </span>
    );
  }

  const sorted = [...unitFindings].sort((a, b) => a.start - b.start);
  const parts: Array<
    | { kind: 'plain'; content: string; start: number; end: number; key: string }
    | { kind: 'finding'; finding: Finding; key: string }
  > = [];

  let cursor = 0;
  for (const f of sorted) {
    if (f.start < cursor || f.end > text.length) continue;
    if (f.start > cursor) {
      parts.push({
        kind: 'plain',
        content: text.slice(cursor, f.start),
        start: cursor,
        end: f.start,
        key: `p-${cursor}`,
      });
    }
    parts.push({
      kind: 'finding',
      finding: f,
      key: f.id,
    });
    cursor = f.end;
  }

  if (cursor < text.length) {
    parts.push({
      kind: 'plain',
      content: text.slice(cursor),
      start: cursor,
      end: text.length,
      key: `p-${cursor}`,
    });
  }

  const handleFindingClick = (findingId: string) => {
    // Ignore click if the user just finished dragging a text selection
    const sel = window.getSelection();
    if (sel && sel.toString().trim().length > 0) return;
    onSelectFinding(findingId);
    onToggleFinding(findingId);
  };

  return (
    <>
      {parts.map((part) => {
        if (part.kind === 'plain') {
          return (
            <span
              key={part.key}
              data-seg-start={part.start}
              data-seg-end={part.end}
            >
              {part.content}
            </span>
          );
        }

        const f = part.finding;
        const meta = CATEGORY_META[f.category];
        const isSelected = f.id === selectedFindingId;
        const isUncertain = f.confidence === 'média';
        const attrName = mode === 'original' ? 'data-orig-finding' : 'data-red-finding';

        if (mode === 'original') {
          const baseHighlight = !f.approved
            ? 'bg-transparent border-b-2 border-dotted border-[#A8A092] text-[#635D54] hover:bg-[#ECE7DC]'
            : isUncertain
              ? 'bg-[#F8EED2] text-[#734D0C] border-b-2 border-dashed border-[#C9922E] font-medium hover:bg-[#F3E2B6]'
              : 'bg-[#F7E4DF] text-[#7A2E20] border-b-2 border-[#C96F5B] font-medium hover:bg-[#F1D5CE]';

          const activeClasses = isSelected
            ? '!bg-[#DFECE6] !text-[#163B2F] !border-[#265344] ring-2 ring-[#265344]/85 ring-offset-1 ring-offset-[#FAF8F4] shadow-xs'
            : '';

          return (
            <button
              key={part.key}
              type="button"
              data-seg-start={f.start}
              data-seg-end={f.end}
              data-confidence={f.confidence}
              data-active-finding={isSelected ? 'true' : undefined}
              {...{ [attrName]: f.id }}
              aria-label={
                isUncertain
                  ? `${meta.label} (em dúvida — conferir): ${f.matchedText}`
                  : `${meta.label} (sensível): ${f.matchedText}`
              }
              title={
                isUncertain
                  ? `${meta.label} · Em dúvida — conferir (${f.reason}) — Clique para alternar`
                  : `${meta.label} (${f.normCitation}) — Clique para alternar ocultação`
              }
              onClick={() => handleFindingClick(f.id)}
              className={`inline text-left px-1 rounded-[4px] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#265344] ${baseHighlight} ${activeClasses}`}
            >
              {f.matchedText}
              {f.approved && isUncertain && (
                <sup
                  aria-hidden="true"
                  className={`ml-0.5 text-[9.5px] font-bold select-none ${
                    isSelected ? 'text-[#163B2F]' : 'text-[#8C5B0E]'
                  }`}
                >
                  ?
                </sup>
              )}
            </button>
          );
        }

        // Redacted mirror/preview pane
        if (!f.approved) {
          return (
            <button
              key={part.key}
              type="button"
              data-seg-start={f.start}
              data-seg-end={f.end}
              data-confidence={f.confidence}
              data-active-finding={isSelected ? 'true' : undefined}
              {...{ [attrName]: f.id }}
              title={`${meta.label} mantido visível — Clique para ocultar`}
              onClick={() => handleFindingClick(f.id)}
              className={`inline text-left px-1 rounded-[4px] border-b-2 border-dotted border-[#A8A092] text-[#635D54] hover:bg-[#ECE7DC] transition-colors cursor-pointer ${
                isSelected
                  ? '!bg-[#DFECE6] !text-[#163B2F] !border-[#265344] ring-2 ring-[#265344]/85 ring-offset-1 ring-offset-[#FAF8F4] shadow-xs'
                  : ''
              }`}
            >
              {f.matchedText}
            </button>
          );
        }

        const replacement = formatReplacement(f, redactionStyle);

        if (redactionStyle === 'bar') {
          return (
            <button
              key={part.key}
              type="button"
              data-seg-start={f.start}
              data-seg-end={f.end}
              data-redacted-token="true"
              data-confidence={f.confidence}
              data-active-finding={isSelected ? 'true' : undefined}
              {...{ [attrName]: f.id }}
              aria-label={`Dado ocultado (${meta.label}${isUncertain ? ', em dúvida' : ''}): clique para alternar`}
              title={`Ocultado (${meta.label} · ${isUncertain ? 'Em dúvida — conferir' : f.normCitation}) — Clique para deixar visível`}
              onClick={() => handleFindingClick(f.id)}
              className={`inline-block align-baseline select-none rounded-[4px] px-1 mx-0.5 font-mono text-[0.88em] leading-snug tracking-tighter transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[#265344] text-[#265344] ring-2 ring-[#3C7A65] ring-offset-2 ring-offset-[#FAF8F4] shadow-sm'
                  : isUncertain
                    ? 'bg-[#322F2B] text-[#322F2B] border-b-2 border-[#C9922E] hover:bg-[#265344] hover:text-[#265344]'
                    : 'bg-[#322F2B] text-[#322F2B] hover:bg-[#265344] hover:text-[#265344]'
              }`}
            >
              {replacement}
            </button>
          );
        }

        if (redactionStyle === 'legal') {
          return (
            <button
              key={part.key}
              type="button"
              data-seg-start={f.start}
              data-seg-end={f.end}
              data-redacted-token="true"
              data-confidence={f.confidence}
              data-active-finding={isSelected ? 'true' : undefined}
              {...{ [attrName]: f.id }}
              aria-label={`${replacement} (${meta.label}${isUncertain ? ', em dúvida' : ''})`}
              title={`Ocultado (${meta.label} · ${isUncertain ? 'Em dúvida — conferir' : f.normCitation}) — Clique para deixar visível`}
              onClick={() => handleFindingClick(f.id)}
              className={`inline text-left break-words whitespace-normal rounded-[4px] px-1.5 py-0.5 font-mono text-[11px] leading-snug font-medium border transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-[#265344] text-[#FAF8F4] border-[#1C4034] ring-2 ring-[#3C7A65] ring-offset-1 ring-offset-[#FAF8F4] shadow-sm'
                  : isUncertain
                    ? 'bg-[#F8F0DB] text-[#6B4608] border-[#D6AF66] hover:bg-[#EFE2C0]'
                    : 'bg-[#EAF2EE] text-[#1C4034] border-[#BDD3C7] hover:bg-[#DCE9E2]'
              }`}
            >
              {replacement}
            </button>
          );
        }

        return (
          <button
            key={part.key}
            type="button"
            data-seg-start={f.start}
            data-seg-end={f.end}
            data-redacted-token="true"
            data-confidence={f.confidence}
            data-active-finding={isSelected ? 'true' : undefined}
            {...{ [attrName]: f.id }}
            aria-label={`${replacement} (${meta.label}${isUncertain ? ', em dúvida' : ''})`}
            title={`Ocultado (${meta.label} · ${isUncertain ? 'Em dúvida — conferir' : f.normCitation}) — Clique para deixar visível`}
            onClick={() => handleFindingClick(f.id)}
            className={`inline-block rounded-[4px] px-1.5 mx-0.5 font-mono text-[0.82em] font-medium transition-colors whitespace-nowrap cursor-pointer ${
              isSelected
                ? 'bg-[#265344] text-[#FAF8F4] ring-2 ring-[#3C7A65] ring-offset-2 ring-offset-[#FAF8F4] shadow-sm'
                : isUncertain
                  ? 'bg-[#322F2B] text-[#F8EED2] border-b-2 border-[#C9922E] hover:bg-[#265344] hover:text-[#FAF8F4]'
                  : 'bg-[#322F2B] text-[#FAF8F4] hover:bg-[#265344]'
            }`}
          >
            {replacement}
          </button>
        );
      })}
    </>
  );
}

/**
 * Resolves a DOM text node + offset inside a [data-unit-id] element back to its exact
 * character index in the underlying document unit string.
 */
function resolveOffsetInUnit(
  node: Node,
  offset: number,
  isEnd: boolean
): number | null {
  const el =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;
  if (!el) return null;

  let segEl = el.closest('[data-seg-start]') as HTMLElement | null;

  // Handle element-level range boundaries (e.g. triple-click or selecting from element edges)
  if (!segEl && node.nodeType === Node.ELEMENT_NODE) {
    const childNodes = Array.from(node.childNodes);
    if (childNodes.length > 0) {
      const targetIdx = isEnd
        ? Math.max(0, Math.min(offset - 1, childNodes.length - 1))
        : Math.min(offset, childNodes.length - 1);
      const candidate = childNodes[targetIdx];
      if (candidate && candidate.nodeType === Node.ELEMENT_NODE) {
        const candEl = candidate as HTMLElement;
        segEl = (
          candEl.matches('[data-seg-start]')
            ? candEl
            : candEl.querySelector('[data-seg-start]')
        ) as HTMLElement | null;
      }
    }
    if (!segEl) {
      const allSegs = el.querySelectorAll<HTMLElement>('[data-seg-start]');
      if (allSegs.length > 0) {
        segEl = isEnd ? allSegs[allSegs.length - 1] : allSegs[0];
      }
    }
    if (segEl) {
      const segStart = Number(segEl.dataset.segStart);
      const segEnd = Number(segEl.dataset.segEnd);
      if (Number.isNaN(segStart) || Number.isNaN(segEnd)) return null;
      if (!isEnd && offset >= node.childNodes.length) return segEnd;
      if (isEnd && offset === 0) return segStart;
      return isEnd ? segEnd : segStart;
    }
  }

  if (!segEl) return null;

  const segStart = Number(segEl.dataset.segStart);
  const segEnd = Number(segEl.dataset.segEnd);
  if (Number.isNaN(segStart) || Number.isNaN(segEnd)) return null;

  if (segEl.dataset.redactedToken === 'true') {
    return isEnd ? segEnd : segStart;
  }

  if (node.nodeType === Node.TEXT_NODE) {
    return Math.min(segEnd, segStart + offset);
  }

  return isEnd ? segEnd : segStart;
}

function renderParagraphBlock(
  block: ParagraphBlock,
  findingsByUnit: Map<string, Finding[]>,
  mode: 'original' | 'redacted',
  redactionStyle: RedactionStyle,
  selectedFindingId: string | null,
  readingSize: 'normal' | 'large',
  onSelectFinding: (id: string) => void,
  onToggleFinding: (id: string) => void
) {
  const unitFindings = findingsByUnit.get(block.id) ?? [];
  const hasSelectedFinding =
    !!selectedFindingId && unitFindings.some((f) => f.id === selectedFindingId);

  const content = (
    <AnnotatedText
      text={block.text}
      unitFindings={unitFindings}
      mode={mode}
      redactionStyle={redactionStyle}
      selectedFindingId={selectedFindingId}
      onSelectFinding={onSelectFinding}
      onToggleFinding={onToggleFinding}
    />
  );

  const isAllBold =
    block.runs && block.runs.length > 0 && block.runs.every((r) => r.style?.bold);

  const activeBandClass = hasSelectedFinding
    ? 'bg-[#F0EAE0] rounded-lg -mx-3 px-3 py-1.5 transition-colors'
    : 'transition-colors';

  if (block.headingLevel === 1) {
    return (
      <h3
        key={block.id}
        data-unit-id={block.id}
        data-sync-unit={block.id}
        data-active-block={hasSelectedFinding ? 'true' : undefined}
        className={`font-serif text-lg sm:text-xl font-medium text-[#221F1B] leading-snug tracking-tight pt-1 pb-2.5 border-b border-[#EAE3D6] ${activeBandClass}`}
      >
        {content}
      </h3>
    );
  }

  if (block.headingLevel === 2) {
    return (
      <h4
        key={block.id}
        data-unit-id={block.id}
        data-sync-unit={block.id}
        data-active-block={hasSelectedFinding ? 'true' : undefined}
        className={`font-serif text-base font-medium text-[#221F1B] leading-snug pt-3 ${activeBandClass}`}
      >
        {content}
      </h4>
    );
  }

  if (block.headingLevel === 3) {
    return (
      <h5
        key={block.id}
        data-unit-id={block.id}
        data-sync-unit={block.id}
        data-active-block={hasSelectedFinding ? 'true' : undefined}
        className={`text-sm font-semibold text-[#26231F] leading-snug pt-2 ${activeBandClass}`}
      >
        {content}
      </h5>
    );
  }

  return (
    <p
      key={block.id}
      data-unit-id={block.id}
      data-sync-unit={block.id}
      data-active-block={hasSelectedFinding ? 'true' : undefined}
      className={`${
        readingSize === 'large'
          ? 'text-[17px] leading-[1.88]'
          : 'text-[15px] leading-[1.82]'
      } text-[#2B2823] ${isAllBold ? 'font-semibold' : ''} ${
        block.listItem
          ? 'pl-4 relative before:content-["•"] before:absolute before:left-1 before:text-[#857E73]'
          : ''
      } ${activeBandClass}`}
    >
      {content}
    </p>
  );
}

function renderTableBlock(
  block: TableBlock,
  findingsByUnit: Map<string, Finding[]>,
  mode: 'original' | 'redacted',
  redactionStyle: RedactionStyle,
  selectedFindingId: string | null,
  readingSize: 'normal' | 'large',
  onSelectFinding: (id: string) => void,
  onToggleFinding: (id: string) => void,
  onTableScroll: (mode: 'original' | 'redacted', tableId: string, el: HTMLDivElement) => void
) {
  const maxCols = block.rows.reduce((acc, r) => Math.max(acc, r.length), 0);
  const isWideTable = maxCols >= 4;

  return (
    <div
      key={block.id}
      data-table-scroll={block.id}
      onScroll={(e) => onTableScroll(mode, block.id, e.currentTarget)}
      className="my-4 overflow-x-auto doc-scroll rounded-xl border border-[#E2DACB] bg-[#FAF8F4]"
    >
      <table
        className={`text-left border-collapse ${
          readingSize === 'large' ? 'text-[13.5px]' : 'text-xs'
        } ${isWideTable ? 'min-w-full w-max' : 'w-full'}`}
      >
        <tbody>
          {block.rows.map((row, rIdx) => {
            const rowHasSelected =
              !!selectedFindingId &&
              row.some((cell) =>
                (findingsByUnit.get(cell.id) ?? []).some(
                  (f) => f.id === selectedFindingId
                )
              );

            return (
              <tr
                key={`${block.id}-r-${rIdx}`}
                data-sync-unit={`${block.id}-r-${rIdx}`}
                data-active-block={rowHasSelected ? 'true' : undefined}
                className={
                  rowHasSelected
                    ? 'bg-[#EFE9DC] border-b border-[#DDD4C4]'
                    : rIdx === 0
                      ? 'bg-[#F2ECE0] border-b border-[#E2DACB] font-semibold text-[#221F1B]'
                      : 'border-b border-[#ECE6DA] last:border-b-0 hover:bg-[#F5F1E9]'
                }
              >
                {row.map((cell) => {
                  const Tag = cell.isHeader ? 'th' : 'td';
                  const unitFindings = findingsByUnit.get(cell.id) ?? [];
                  return (
                    <Tag
                      key={cell.id}
                      data-unit-id={cell.id}
                      className={`py-2.5 px-3 align-top border-r border-[#ECE6DA] last:border-r-0 ${
                        isWideTable ? 'min-w-[130px] max-w-[320px]' : ''
                      } ${
                        cell.isHeader
                          ? 'whitespace-nowrap'
                          : 'text-[#2B2823] font-normal'
                      }`}
                    >
                      <AnnotatedText
                        text={cell.text || '—'}
                        unitFindings={unitFindings}
                        mode={mode}
                        redactionStyle={redactionStyle}
                        selectedFindingId={selectedFindingId}
                        onSelectFinding={onSelectFinding}
                        onToggleFinding={onToggleFinding}
                      />
                    </Tag>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function MirroredDocumentView({
  document: doc,
  findings,
  redactionStyle,
  syncScroll,
  mirrorOrientation,
  alignSignal,
  selectedFindingId,
  navScope,
  navPosition,
  reviewCount,
  mobilePane,
  onSelectFinding,
  onToggleFinding,
  onNavScopeChange,
  onStepFinding,
  onOpenGuide,
  onAddManualSpan,
  onRemoveManualSpan,
  onAddCustomTerm,
}: MirroredDocumentViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef<'left' | 'right' | 'bar' | null>(null);
  const syncLockTimerRef = useRef<number | null>(null);
  const anchorsRef = useRef<AnchorPair[]>([]);
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(
    null
  );
  const [singlePreviewMode, setSinglePreviewMode] = useState<'original' | 'redacted'>(
    'original'
  );
  const [readingSize, setReadingSize] = useState<'normal' | 'large'>('normal');

  // Synchronized scrollbar state (right-edge vertical rail & bottom-only horizontal bar)
  const [verticalPct, setVerticalPct] = useState<number>(0);
  const [horizontalPct, setHorizontalPct] = useState<number>(0);
  const [verticalThumbRatio, setVerticalThumbRatio] = useState<number>(1);
  const [horizontalThumbRatio, setHorizontalThumbRatio] = useState<number>(1);
  const [canScrollY, setCanScrollY] = useState<boolean>(false);
  const [canScrollX, setCanScrollX] = useState<boolean>(false);

  const vTrackRef = useRef<HTMLDivElement>(null);
  const hTrackRef = useRef<HTMLDivElement>(null);
  const vDragOffsetRef = useRef<number | null>(null);
  const hDragOffsetRef = useRef<number | null>(null);

  const findingsByUnit = new Map<string, Finding[]>();
  let approvedBitmap = '';
  for (const f of findings) {
    const list = findingsByUnit.get(f.unitId) ?? [];
    list.push(f);
    findingsByUnit.set(f.unitId, list);
    approvedBitmap += f.approved ? '1' : '0';
  }

  const approvedCount = findings.filter((f) => f.approved).length;
  const selectedFinding = findings.find((f) => f.id === selectedFindingId) ?? null;

  const getAllHorizontalTargets = useCallback((): HTMLElement[] => {
    const targets: HTMLElement[] = [];
    const panes = [leftScrollRef.current, rightScrollRef.current];
    for (const pane of panes) {
      if (!pane) continue;
      if (pane.scrollWidth - pane.clientWidth > 2) {
        targets.push(pane);
      }
      const tables = pane.querySelectorAll<HTMLElement>('[data-table-scroll]');
      tables.forEach((tbl) => {
        if (tbl.scrollWidth - tbl.clientWidth > 2) {
          targets.push(tbl);
        }
      });
    }
    return targets;
  }, []);

  const refreshScrollMetrics = useCallback(() => {
    const left = leftScrollRef.current;
    const right = rightScrollRef.current;

    const maxYLeft = left ? Math.max(0, left.scrollHeight - left.clientHeight) : 0;
    const maxYRight = right ? Math.max(0, right.scrollHeight - right.clientHeight) : 0;
    const maxY = Math.max(maxYLeft, maxYRight);
    setCanScrollY(maxY > 4);
    if (maxY > 4) {
      const refPane = maxYLeft >= maxYRight ? left : right;
      const refMax = Math.max(1, maxY);
      setVerticalPct(Math.round(((refPane?.scrollTop ?? 0) / refMax) * 100));
      if (refPane && refPane.scrollHeight > 0) {
        setVerticalThumbRatio(
          Math.max(0.12, Math.min(1, refPane.clientHeight / refPane.scrollHeight))
        );
      }
    } else {
      setVerticalPct(0);
      setVerticalThumbRatio(1);
    }

    const hTargets = getAllHorizontalTargets();
    setCanScrollX(hTargets.length > 0);
    if (hTargets.length > 0) {
      const first = hTargets[0];
      const maxX = Math.max(1, first.scrollWidth - first.clientWidth);
      setHorizontalPct(Math.round((first.scrollLeft / maxX) * 100));
      if (first.scrollWidth > 0) {
        setHorizontalThumbRatio(
          Math.max(0.12, Math.min(1, first.clientWidth / first.scrollWidth))
        );
      }
    } else {
      setHorizontalPct(0);
      setHorizontalThumbRatio(1);
    }
  }, [getAllHorizontalTargets]);

  /**
   * Equalizes the rendered height of every matching paragraph and table row
   * across Original and Proposta so both panes maintain exact 1:1 vertical
   * line alignment regardless of redaction style or document length, then
   * refreshes the anchor map used for anchor-based scroll interpolation.
   */
  const syncBlockHeights = useCallback(() => {
    const left = leftScrollRef.current;
    const right = rightScrollRef.current;
    if (!left || !right || left.clientWidth === 0 || right.clientWidth === 0) {
      // Clear any leftover equalized heights when in single-sheet mode
      if (left) {
        left.querySelectorAll<HTMLElement>('[data-sync-unit]').forEach((el) => {
          el.style.minHeight = '';
          el.style.height = '';
        });
      }
      anchorsRef.current = [];
      return;
    }

    const leftUnits = Array.from(left.querySelectorAll<HTMLElement>('[data-sync-unit]'));
    const rightMap = new Map<string, HTMLElement>();
    right.querySelectorAll<HTMLElement>('[data-sync-unit]').forEach((el) => {
      const key = el.dataset.syncUnit;
      if (key) rightMap.set(key, el);
    });

    const pairs: Array<{ l: HTMLElement; r: HTMLElement; isRow: boolean }> = [];
    for (const l of leftUnits) {
      const key = l.dataset.syncUnit;
      if (!key) continue;
      const r = rightMap.get(key);
      if (r) {
        pairs.push({ l, r, isRow: l.tagName === 'TR' });
      }
    }

    // Pass 1: Clear previous height constraints so natural heights can be measured cleanly
    for (const { l, r, isRow } of pairs) {
      if (isRow) {
        l.style.height = '';
        r.style.height = '';
      } else {
        l.style.minHeight = '';
        r.style.minHeight = '';
      }
    }

    // Pass 2: Batched read of natural heights (avoids layout thrashing)
    const origHeights = pairs.map(({ l }) => l.getBoundingClientRect().height);
    const redHeights = pairs.map(({ r }) => r.getBoundingClientRect().height);
    const targetHeights = computeEqualizedHeights(origHeights, redHeights);

    // Pass 3: Batched write of equalized heights to both panes
    for (let i = 0; i < pairs.length; i++) {
      const h = targetHeights[i];
      if (h <= 0) continue;
      const { l, r, isRow } = pairs[i];
      if (isRow) {
        l.style.height = `${h}px`;
        r.style.height = `${h}px`;
      } else {
        l.style.minHeight = `${h}px`;
        r.style.minHeight = `${h}px`;
      }
    }

    // Pass 4: Build cached anchor coordinates relative to each pane's scroll origin
    const leftRect = left.getBoundingClientRect();
    const rightRect = right.getBoundingClientRect();
    const leftOrigin = leftRect.top - left.scrollTop;
    const rightOrigin = rightRect.top - right.scrollTop;

    const anchors: AnchorPair[] = [];
    for (const { l, r } of pairs) {
      anchors.push({
        sourceTop: l.getBoundingClientRect().top - leftOrigin,
        targetTop: r.getBoundingClientRect().top - rightOrigin,
      });
    }
    anchorsRef.current = anchors;
  }, []);

  /**
   * 1-click manual line-pairing tool: re-equalizes all block/row heights and
   * snaps Proposta directly onto the exact visible line/row of Original
   * (plus mirrors horizontal scroll across wide tables).
   */
  const alignLinesNow = useCallback(() => {
    const left = leftScrollRef.current;
    const right = rightScrollRef.current;
    if (!left || !right) return;

    syncBlockHeights();

    syncingRef.current = 'bar';
    const maxYLeft = Math.max(0, left.scrollHeight - left.clientHeight);
    const maxYRight = Math.max(0, right.scrollHeight - right.clientHeight);
    right.scrollTop = computeAnchorSyncedScrollTop(
      left.scrollTop,
      maxYLeft,
      maxYRight,
      anchorsRef.current
    );

    const maxXLeft = Math.max(0, left.scrollWidth - left.clientWidth);
    const maxXRight = Math.max(0, right.scrollWidth - right.clientWidth);
    if (maxXLeft > 0 && maxXRight > 0) {
      right.scrollLeft = (left.scrollLeft / maxXLeft) * maxXRight;
    } else {
      right.scrollLeft = left.scrollLeft;
    }

    // Also mirror every wide table's horizontal offset from Original -> Proposta
    left.querySelectorAll<HTMLDivElement>('[data-table-scroll]').forEach((lt) => {
      const id = lt.dataset.tableScroll;
      if (!id) return;
      const rt = right.querySelector<HTMLDivElement>(`[data-table-scroll="${id}"]`);
      if (!rt) return;
      const maxL = Math.max(0, lt.scrollWidth - lt.clientWidth);
      const maxR = Math.max(0, rt.scrollWidth - rt.clientWidth);
      if (maxL > 0 && maxR > 0) {
        rt.scrollLeft = (lt.scrollLeft / maxL) * maxR;
      } else {
        rt.scrollLeft = lt.scrollLeft;
      }
    });

    refreshScrollMetrics();
    window.requestAnimationFrame(() => {
      if (syncingRef.current === 'bar') syncingRef.current = null;
    });
  }, [refreshScrollMetrics, syncBlockHeights]);

  useEffect(() => {
    setPendingSelection(null);
    if (leftScrollRef.current) {
      leftScrollRef.current.scrollTop = 0;
      leftScrollRef.current.scrollLeft = 0;
    }
    if (rightScrollRef.current) {
      rightScrollRef.current.scrollTop = 0;
      rightScrollRef.current.scrollLeft = 0;
    }
    const raf = window.requestAnimationFrame(() => {
      syncBlockHeights();
      refreshScrollMetrics();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [doc.fileName, refreshScrollMetrics, syncBlockHeights]);

  useEffect(() => {
    const syncAll = () => {
      syncBlockHeights();
      refreshScrollMetrics();
    };
    const raf = window.requestAnimationFrame(syncAll);
    const observer = new ResizeObserver(syncAll);
    if (leftScrollRef.current) observer.observe(leftScrollRef.current);
    if (rightScrollRef.current) observer.observe(rightScrollRef.current);
    document.fonts?.ready.then(syncAll);
    return () => {
      window.cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [
    mirrorOrientation,
    singlePreviewMode,
    readingSize,
    redactionStyle,
    mobilePane,
    doc.sections.length,
    approvedBitmap,
    refreshScrollMetrics,
    syncBlockHeights,
  ]);

  useEffect(() => {
    if (alignSignal > 0) {
      alignLinesNow();
    }
  }, [alignSignal, alignLinesNow]);

  useEffect(() => {
    return () => {
      if (syncLockTimerRef.current !== null) {
        window.clearTimeout(syncLockTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!selectedFindingId) return;
    const left = leftScrollRef.current;
    const right = rightScrollRef.current;

    const findElInPane = (pane: HTMLDivElement | null, attr: 'orig' | 'red') => {
      if (!pane) return null;
      return (
        pane.querySelector<HTMLElement>(`[data-${attr}-finding="${selectedFindingId}"]`) ??
        pane.querySelector<HTMLElement>(`[data-orig-finding="${selectedFindingId}"], [data-red-finding="${selectedFindingId}"]`)
      );
    };

    const origEl = findElInPane(left, 'orig');
    const redEl = findElInPane(right, 'red');

    const alignAxisHorizontal = (
      el: HTMLElement | null,
      container: HTMLDivElement | null
    ) => {
      if (!el || !container) return;
      const tbl = el.closest('[data-table-scroll]') as HTMLElement | null;
      const target = tbl ?? container;
      if (target.scrollWidth <= target.clientWidth + 2) return;
      const tRect = target.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const decision = computeComfortableScrollTarget({
        currentScroll: target.scrollLeft,
        viewportSize: target.clientWidth,
        contentSize: target.scrollWidth,
        elementRelativeStart: eRect.left - tRect.left,
        elementSize: eRect.width,
        focalRatio: 0.45,
        safeStartRatio: 0.08,
        safeEndRatio: 0.88,
      });
      if (decision.shouldScroll) {
        target.scrollTo({ left: decision.targetScroll, behavior: 'smooth' });
      }
    };

    // Hold scroll-sync lock cleanly until smooth scroll settles so panes never bounce back
    syncingRef.current = 'bar';
    if (syncLockTimerRef.current !== null) {
      window.clearTimeout(syncLockTimerRef.current);
    }

    const leftVisible = !!left && left.clientHeight > 0 && !!origEl;
    const rightVisible = !!right && right.clientHeight > 0 && !!redEl;

    const scrollPaneToElement = (
      pane: HTMLDivElement,
      el: HTMLElement,
      forceFocal: boolean
    ) => {
      const pRect = pane.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const decision = computeComfortableScrollTarget({
        currentScroll: pane.scrollTop,
        viewportSize: pane.clientHeight,
        contentSize: pane.scrollHeight,
        elementRelativeStart: eRect.top - pRect.top,
        elementSize: eRect.height,
        focalRatio: 0.32,
        safeStartRatio: 0.16,
        safeEndRatio: 0.74,
      });

      const targetTop = forceFocal ? decision.focalScroll : decision.targetScroll;
      const shouldMove = forceFocal
        ? Math.abs(targetTop - pane.scrollTop) > 4
        : decision.shouldScroll;

      if (shouldMove) {
        const distance = Math.abs(targetTop - pane.scrollTop);
        pane.scrollTo({
          top: targetTop,
          behavior: distance < pane.clientHeight * 2.2 ? 'smooth' : 'auto',
        });
      }
      return shouldMove;
    };

    if (leftVisible && left && origEl) {
      const movedLeft = scrollPaneToElement(left, origEl, false);
      alignAxisHorizontal(origEl, left);

      if (rightVisible && right && redEl) {
        // Position right directly onto redEl (never guessing via stale anchors)
        scrollPaneToElement(right, redEl, movedLeft);
        alignAxisHorizontal(redEl, right);
      }
    } else if (rightVisible && right && redEl) {
      scrollPaneToElement(right, redEl, false);
      alignAxisHorizontal(redEl, right);
    }

    refreshScrollMetrics();
    syncLockTimerRef.current = window.setTimeout(() => {
      if (syncingRef.current === 'bar') syncingRef.current = null;
      refreshScrollMetrics();
    }, 380);
  }, [selectedFindingId, mirrorOrientation, singlePreviewMode, refreshScrollMetrics]);

  const inspectSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPendingSelection(null);
      return;
    }

    const rawSelected = sel.toString();
    const trimmed = rawSelected.trim();
    if (trimmed.length < 2) {
      setPendingSelection(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const root = containerRef.current;
    if (!root || !root.contains(range.commonAncestorContainer)) {
      setPendingSelection(null);
      return;
    }

    const startEl =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement)
        : range.startContainer.parentElement;
    const endEl =
      range.endContainer.nodeType === Node.ELEMENT_NODE
        ? (range.endContainer as HTMLElement)
        : range.endContainer.parentElement;

    const startUnitEl = startEl?.closest('[data-unit-id]') as HTMLElement | null;
    const endUnitEl = endEl?.closest('[data-unit-id]') as HTMLElement | null;

    let unitId: string | null = null;
    let start: number | null = null;
    let end: number | null = null;

    if (
      startUnitEl &&
      endUnitEl &&
      startUnitEl.dataset.unitId &&
      startUnitEl.dataset.unitId === endUnitEl.dataset.unitId
    ) {
      const sOff = resolveOffsetInUnit(range.startContainer, range.startOffset, false);
      const eOff = resolveOffsetInUnit(range.endContainer, range.endOffset, true);
      if (sOff !== null && eOff !== null && eOff > sOff) {
        const leadingWs = rawSelected.length - rawSelected.trimStart().length;
        const trailingWs = rawSelected.length - rawSelected.trimEnd().length;
        const adjStart = sOff + leadingWs;
        const adjEnd = eOff - trailingWs;
        if (adjEnd > adjStart) {
          unitId = startUnitEl.dataset.unitId;
          start = adjStart;
          end = adjEnd;
        }
      }
    } else if (
      startUnitEl &&
      startUnitEl.dataset.unitId &&
      startUnitEl !== endUnitEl &&
      range.endOffset === 0
    ) {
      const sOff = resolveOffsetInUnit(range.startContainer, range.startOffset, false);
      const segs = startUnitEl.querySelectorAll<HTMLElement>('[data-seg-start]');
      const lastSeg = segs.length > 0 ? segs[segs.length - 1] : null;
      const eOff = lastSeg ? Number(lastSeg.dataset.segEnd) : null;
      if (sOff !== null && eOff !== null && !Number.isNaN(eOff) && eOff > sOff) {
        const leadingWs = rawSelected.length - rawSelected.trimStart().length;
        const adjStart = sOff + leadingWs;
        const adjEnd = eOff;
        if (adjEnd > adjStart) {
          unitId = startUnitEl.dataset.unitId;
          start = adjStart;
          end = adjEnd;
        }
      }
    }

    const rect = range.getBoundingClientRect();
    const containerRect = root.getBoundingClientRect();

    const relTop = Math.max(10, rect.top - containerRect.top - 48);
    const relLeft = Math.min(
      Math.max(12, rect.left - containerRect.left + rect.width / 2 - 170),
      Math.max(12, containerRect.width - 360)
    );

    setPendingSelection({
      text: trimmed,
      unitId,
      start,
      end,
      top: relTop,
      left: relLeft,
    });
  };

  const clearSelectionUi = () => {
    setPendingSelection(null);
    window.getSelection()?.removeAllRanges();
  };

  const handleApplyManualSpan = () => {
    if (!pendingSelection) return;
    if (
      pendingSelection.unitId &&
      pendingSelection.start !== null &&
      pendingSelection.end !== null
    ) {
      onAddManualSpan({
        unitId: pendingSelection.unitId,
        start: pendingSelection.start,
        end: pendingSelection.end,
        text: pendingSelection.text,
        category: 'custom',
      });
    } else {
      onAddCustomTerm(pendingSelection.text);
    }
    clearSelectionUi();
  };

  const handleApplyAllOccurrences = () => {
    if (!pendingSelection) return;
    onAddCustomTerm(pendingSelection.text);
    clearSelectionUi();
  };

  // Synchronized 2D pane scroll (vertical + horizontal)
  const handlePaneScroll = (source: 'left' | 'right') => {
    if (pendingSelection) setPendingSelection(null);
    if (syncingRef.current === 'bar') return;

    const from = source === 'left' ? leftScrollRef.current : rightScrollRef.current;
    const to = source === 'left' ? rightScrollRef.current : leftScrollRef.current;
    if (!from) return;

    const maxYFrom = Math.max(0, from.scrollHeight - from.clientHeight);
    if (maxYFrom > 0) {
      setVerticalPct(Math.round((from.scrollTop / maxYFrom) * 100));
    }

    const maxXFrom = Math.max(0, from.scrollWidth - from.clientWidth);
    if (maxXFrom > 0) {
      setHorizontalPct(Math.round((from.scrollLeft / maxXFrom) * 100));
    }

    if (!syncScroll || !to) return;
    if (syncingRef.current && syncingRef.current !== source) return;

    syncingRef.current = source;

    const maxYTo = Math.max(0, to.scrollHeight - to.clientHeight);
    const directedAnchors =
      source === 'left'
        ? anchorsRef.current
        : anchorsRef.current.map((a) => ({
            sourceTop: a.targetTop,
            targetTop: a.sourceTop,
          }));
    to.scrollTop = computeAnchorSyncedScrollTop(
      from.scrollTop,
      maxYFrom,
      maxYTo,
      directedAnchors
    );

    const maxXTo = Math.max(0, to.scrollWidth - to.clientWidth);
    if (maxXFrom > 0 && maxXTo > 0) {
      to.scrollLeft = (from.scrollLeft / maxXFrom) * maxXTo;
    } else {
      to.scrollLeft = from.scrollLeft;
    }

    window.requestAnimationFrame(() => {
      if (syncingRef.current === source) syncingRef.current = null;
    });
  };

  // Synchronized horizontal scroll for matching wide tables across panes
  const handleTableScroll = (
    mode: 'original' | 'redacted',
    tableId: string,
    el: HTMLDivElement
  ) => {
    if (pendingSelection) setPendingSelection(null);
    if (syncingRef.current === 'bar') return;

    const maxXFrom = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxXFrom > 0) {
      setHorizontalPct(Math.round((el.scrollLeft / maxXFrom) * 100));
      if (!canScrollX) setCanScrollX(true);
    }

    if (!syncScroll) return;
    const sourceKey = mode === 'original' ? 'left' : 'right';
    if (syncingRef.current && syncingRef.current !== sourceKey) return;

    const targetPane = mode === 'original' ? rightScrollRef.current : leftScrollRef.current;
    const mirrorTable = targetPane?.querySelector<HTMLDivElement>(
      `[data-table-scroll="${tableId}"]`
    );
    if (!mirrorTable) return;

    syncingRef.current = sourceKey;
    const maxXTo = Math.max(0, mirrorTable.scrollWidth - mirrorTable.clientWidth);
    if (maxXFrom > 0 && maxXTo > 0) {
      mirrorTable.scrollLeft = (el.scrollLeft / maxXFrom) * maxXTo;
    } else {
      mirrorTable.scrollLeft = el.scrollLeft;
    }

    window.requestAnimationFrame(() => {
      if (syncingRef.current === sourceKey) syncingRef.current = null;
    });
  };

  // Right-edge rail: vertical scrub & step controls (anchor-synced across both panes)
  const applyVerticalPercent = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, pct));
    setVerticalPct(clamped);
    syncingRef.current = 'bar';
    const left = leftScrollRef.current;
    const right = rightScrollRef.current;
    if (left) {
      const maxYLeft = Math.max(0, left.scrollHeight - left.clientHeight);
      const nextLeftTop = (clamped / 100) * maxYLeft;
      left.scrollTop = nextLeftTop;
      if (right) {
        const maxYRight = Math.max(0, right.scrollHeight - right.clientHeight);
        right.scrollTop = computeAnchorSyncedScrollTop(
          nextLeftTop,
          maxYLeft,
          maxYRight,
          anchorsRef.current
        );
      }
    } else if (right) {
      const maxYRight = Math.max(0, right.scrollHeight - right.clientHeight);
      right.scrollTop = (clamped / 100) * maxYRight;
    }
    window.requestAnimationFrame(() => {
      if (syncingRef.current === 'bar') syncingRef.current = null;
    });
  };

  const nudgeVertical = (deltaPx: number) => {
    const refPane = leftScrollRef.current ?? rightScrollRef.current;
    if (!refPane) return;
    const maxY = Math.max(1, refPane.scrollHeight - refPane.clientHeight);
    const nextPct = ((refPane.scrollTop + deltaPx) / maxY) * 100;
    applyVerticalPercent(Math.round(nextPct));
  };

  // Bottom bar: horizontal scrub & step controls (mirrors panes + wide tables)
  const applyHorizontalPercent = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, pct));
    setHorizontalPct(clamped);
    syncingRef.current = 'bar';
    const targets = getAllHorizontalTargets();
    for (const target of targets) {
      const maxX = Math.max(0, target.scrollWidth - target.clientWidth);
      target.scrollLeft = (clamped / 100) * maxX;
    }
    window.requestAnimationFrame(() => {
      if (syncingRef.current === 'bar') syncingRef.current = null;
    });
  };

  const nudgeHorizontal = (deltaPx: number) => {
    const targets = getAllHorizontalTargets();
    if (targets.length === 0) return;
    const first = targets[0];
    const maxX = Math.max(1, first.scrollWidth - first.clientWidth);
    const nextPct = ((first.scrollLeft + deltaPx) / maxX) * 100;
    applyHorizontalPercent(Math.round(nextPct));
  };

  const vThumbPct = Math.max(16, Math.min(100, Math.round(verticalThumbRatio * 100)));
  const hThumbPct = Math.max(12, Math.min(100, Math.round(horizontalThumbRatio * 100)));

  // Pointer drag handlers for genuine vertical right-edge rail
  const updateVerticalFromClientY = (clientY: number, dragOffset: number | null) => {
    const track = vTrackRef.current;
    if (!track || !canScrollY) return;
    const rect = track.getBoundingClientRect();
    const thumbPx = rect.height * (vThumbPct / 100);
    const travel = Math.max(1, rect.height - thumbPx);
    const topPos =
      dragOffset !== null
        ? clientY - rect.top - dragOffset
        : clientY - rect.top - thumbPx / 2;
    const ratio = Math.max(0, Math.min(1, topPos / travel));
    applyVerticalPercent(Math.round(ratio * 100));
  };

  // Pointer drag handlers for genuine horizontal bottom bar
  const updateHorizontalFromClientX = (clientX: number, dragOffset: number | null) => {
    const track = hTrackRef.current;
    if (!track || !canScrollX) return;
    const rect = track.getBoundingClientRect();
    const thumbPx = rect.width * (hThumbPct / 100);
    const travel = Math.max(1, rect.width - thumbPx);
    const leftPos =
      dragOffset !== null
        ? clientX - rect.left - dragOffset
        : clientX - rect.left - thumbPx / 2;
    const ratio = Math.max(0, Math.min(1, leftPos / travel));
    applyHorizontalPercent(Math.round(ratio * 100));
  };

  const renderDocumentBody = (mode: 'original' | 'redacted', isSingleSheet = false) => (
    <div className={isSingleSheet ? 'space-y-6 max-w-[780px] mx-auto' : 'space-y-6'}>
      {doc.sections.map((section, sIdx) => (
        <article
          key={section.id}
          className={`rounded-2xl bg-[#FAF8F4] border border-[#E2DACB] shadow-[0_1px_3px_rgba(38,35,31,0.03)] ${
            isSingleSheet ? 'p-7 sm:p-11' : 'p-6 sm:p-8'
          }`}
        >
          {(doc.sections.length > 1 || doc.format === 'pptx' || doc.format === 'xlsx') && (
            <div className="mb-5 pb-2.5 border-b border-[#EAE3D6] flex items-center justify-between text-xs font-mono text-[#635D54]">
              <span>{section.title}</span>
              <span className="tabular-nums">
                {sIdx + 1}/{doc.sections.length}
              </span>
            </div>
          )}

          <div className="space-y-4">
            {section.blocks.map((block: DocumentBlock) =>
              block.kind === 'paragraph'
                ? renderParagraphBlock(
                    block,
                    findingsByUnit,
                    mode,
                    redactionStyle,
                    selectedFindingId,
                    readingSize,
                    onSelectFinding,
                    onToggleFinding
                  )
                : renderTableBlock(
                    block,
                    findingsByUnit,
                    mode,
                    redactionStyle,
                    selectedFindingId,
                    readingSize,
                    onSelectFinding,
                    onToggleFinding,
                    handleTableScroll
                  )
            )}
          </div>
        </article>
      ))}
    </div>
  );

  const isSingleView = mirrorOrientation === 'single';

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col h-full min-h-0 rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#E2DACB]"
    >
      {/* Floating Selection-to-Redact Action Bar */}
      {pendingSelection && (
        <div
          role="toolbar"
          aria-label="Tarjar trecho selecionado"
          style={{ top: `${pendingSelection.top}px`, left: `${pendingSelection.left}px` }}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute z-30 flex items-center gap-1.5 rounded-xl bg-[#26231F] text-[#FAF8F4] px-3 py-1.5 shadow-lg border border-[#3E3933] max-w-[92%]"
        >
          <span
            title={pendingSelection.text}
            className="text-[11px] font-mono text-[#EAE3D6] max-w-[140px] truncate px-1"
          >
            &ldquo;{pendingSelection.text}&rdquo;
          </span>

          {pendingSelection.unitId && (
            <button
              type="button"
              onClick={handleApplyManualSpan}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium bg-[#265344] hover:bg-[#316856] text-[#FAF8F4] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Highlighter className="w-3 h-3" aria-hidden="true" />
              Ocultar trecho
            </button>
          )}

          <button
            type="button"
            onClick={handleApplyAllOccurrences}
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium bg-white/12 hover:bg-white/20 text-[#FAF8F4] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Layers className="w-3 h-3" aria-hidden="true" />
            Ocultar todas
          </button>

          <button
            type="button"
            aria-label="Cancelar seleção"
            onClick={clearSelectionUi}
            className="p-1 text-[#A8A092] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Unified Guided Review Ribbon: Navigation + Active Decision + Reading Comfort */}
      <div
        role="region"
        aria-label="Revisão guiada e controles de leitura"
        className="px-4 py-2.5 border-b border-[#EAE3D6] bg-[#F5F1E9] flex flex-wrap items-center justify-between gap-3 shrink-0"
      >
        {/* Left: Step-by-step Navigator */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={navPosition.total === 0}
              aria-label="Voltar ao dado anterior"
              title="Voltar ao dado anterior (Shift+F3 ou Alt+↑)"
              onClick={() => onStepFinding('prev')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] hover:border-[#265344] hover:text-[#265344] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              Anterior
            </button>

            <span
              data-testid="nav-counter"
              className="text-xs font-mono tabular-nums text-[#4E4840] px-2 min-w-[54px] text-center whitespace-nowrap"
            >
              {navPosition.index} / {navPosition.total}
            </span>

            <button
              type="button"
              disabled={navPosition.total === 0}
              aria-label="Próximo dado para checagem"
              title="Próximo dado para checagem (F3 ou Alt+↓)"
              onClick={() => onStepFinding('next')}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium bg-[#265344] text-[#FAF8F4] border border-[#265344] hover:bg-[#1C4034] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Próximo
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {reviewCount > 0 && (
            <button
              type="button"
              aria-pressed={navScope === 'review'}
              title="Percorrer apenas os trechos marcados em dúvida para checagem humana"
              onClick={() =>
                onNavScopeChange(navScope === 'review' ? 'all' : 'review')
              }
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                navScope === 'review'
                  ? 'bg-[#F8EED2] text-[#734D0C] border-[#D9B66C]'
                  : 'bg-[#FAF8F4] text-[#8C5B0E] border-[#E2DACB] hover:border-[#C9922E]'
              }`}
            >
              Só dúvidas ({reviewCount})
            </button>
          )}
        </div>

        {/* Center: Clear Active Finding Decision (right where the auditor is already looking) */}
        {selectedFinding && (
          <div
            aria-label="Decisão sobre o dado selecionado"
            className="flex flex-wrap items-center gap-2 min-w-0 flex-1 justify-center"
          >
            <div className="flex items-center gap-1.5 min-w-0 text-xs text-[#4E4840]">
              <span className="font-semibold text-[#221F1B] whitespace-nowrap">
                {CATEGORY_META[selectedFinding.category].shortTag}
              </span>
              <span aria-hidden="true" className="text-[#C5BBA8]">·</span>
              <span
                title={selectedFinding.matchedText}
                className="font-mono text-[#221F1B] truncate max-w-[180px]"
              >
                &ldquo;{selectedFinding.matchedText}&rdquo;
              </span>
              {selectedFinding.confidence === 'média' && (
                <span className="text-[#8C5B0E] font-medium whitespace-nowrap">
                  (conferir)
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {selectedFinding.manualSpanId && (
                <button
                  type="button"
                  onClick={() => onRemoveManualSpan(selectedFinding.manualSpanId!)}
                  className="rounded-lg px-2 py-1 text-xs font-medium bg-[#FAF8F4] text-[#7A2E20] border border-[#E4C2B9] hover:bg-[#F7E4DF] transition-colors whitespace-nowrap cursor-pointer"
                >
                  Remover
                </button>
              )}
              <button
                type="button"
                onClick={() => onToggleFinding(selectedFinding.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                  selectedFinding.approved
                    ? 'bg-[#FAF8F4] text-[#26231F] border-[#D4CAB7] hover:border-[#265344] hover:text-[#265344]'
                    : 'bg-[#265344] text-[#FAF8F4] border-[#265344] hover:bg-[#1C4034]'
                }`}
              >
                {selectedFinding.approved ? (
                  <>
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Deixar visível
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                    Ocultar dado
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Right: Font Comfort + Subtle Legend + Guide */}
        <div className="flex items-center gap-3 text-[11.5px] text-[#635D54] shrink-0">
          <div
            role="group"
            aria-label="Tamanho da letra para conforto visual"
            className="inline-flex rounded-lg bg-[#ECE7DC] p-0.5 gap-0.5"
          >
            <button
              type="button"
              aria-pressed={readingSize === 'normal'}
              title="Tamanho de leitura padrão"
              onClick={() => setReadingSize('normal')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                readingSize === 'normal'
                  ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                  : 'text-[#635D54] hover:text-[#221F1B]'
              }`}
            >
              A
            </button>
            <button
              type="button"
              aria-pressed={readingSize === 'large'}
              title="Aumentar tamanho da letra para reduzir cansaço visual"
              onClick={() => setReadingSize('large')}
              className={`px-2 py-0.5 rounded-md text-[12.5px] font-semibold transition-colors cursor-pointer ${
                readingSize === 'large'
                  ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                  : 'text-[#635D54] hover:text-[#221F1B]'
              }`}
            >
              A+
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenGuide}
            className="inline-flex items-center gap-1 text-[#265344] hover:underline font-medium whitespace-nowrap cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
            Legenda
          </button>
        </div>
      </div>

      {/* Document Reading Area (Single-Sheet Guided Mode OR Mirrored Split Mode) */}
      <div className="flex-1 flex min-h-0 min-w-0">
        {isSingleView ? (
          <section
            aria-label="Folha de leitura única"
            data-testid="pane-single"
            onMouseUp={inspectSelection}
            onKeyUp={inspectSelection}
            className="flex-1 flex flex-col min-h-0 min-w-0"
          >
            <div className="px-5 py-2 border-b border-[#EAE3D6] bg-[#FAF8F4] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  role="group"
                  aria-label="Alternar entre texto original destacado e prévia tarjada"
                  className="inline-flex rounded-lg bg-[#ECE7DC] p-0.5 gap-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={singlePreviewMode === 'original'}
                    onClick={() => setSinglePreviewMode('original')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      singlePreviewMode === 'original'
                        ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                        : 'text-[#635D54] hover:text-[#221F1B]'
                    }`}
                  >
                    Texto original destacado
                  </button>
                  <button
                    type="button"
                    aria-pressed={singlePreviewMode === 'redacted'}
                    onClick={() => setSinglePreviewMode('redacted')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      singlePreviewMode === 'redacted'
                        ? 'bg-[#FAF8F4] text-[#265344] shadow-xs'
                        : 'text-[#635D54] hover:text-[#221F1B]'
                    }`}
                  >
                    <Check className="w-3 h-3" aria-hidden="true" />
                    Prévia tarjada ({approvedCount})
                  </button>
                </div>
              </div>

              <div className="hidden sm:flex items-center gap-3 text-[11.5px] text-[#787166]">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5 bg-[#F7E4DF] border-b-2 border-[#C96F5B] rounded-[2px]"
                    aria-hidden="true"
                  />
                  Sensível
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5 bg-[#F8EED2] border-b-2 border-dashed border-[#C9922E] rounded-[2px]"
                    aria-hidden="true"
                  />
                  Conferir
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block w-2.5 h-2.5 bg-[#FAF8F4] border border-[#DDD4C4] border-b-2 border-b-[#A8A092] border-dotted rounded-[2px]"
                    aria-hidden="true"
                  />
                  Visível
                </span>
                <span aria-hidden="true" className="text-[#D4CAB7]">·</span>
                <span>Clique no trecho para alternar ou selecione para tarjar</span>
              </div>
            </div>

            <div
              ref={leftScrollRef}
              onScroll={() => refreshScrollMetrics()}
              className="flex-1 overflow-auto doc-scroll px-5 sm:px-8 py-6 bg-[#EFEAE0] min-h-0"
            >
              {renderDocumentBody(singlePreviewMode, true)}
            </div>
          </section>
        ) : (
          <>
            <div
              onMouseUp={inspectSelection}
              onKeyUp={inspectSelection}
              data-mirror-orientation={mirrorOrientation}
              className={`flex-1 grid grid-cols-1 divide-[#E2DACB] min-h-0 min-w-0 ${
                mirrorOrientation === 'stacked'
                  ? 'lg:grid-rows-2 lg:divide-y'
                  : 'lg:grid-cols-2 lg:divide-x'
              }`}
            >
              {/* Original Document Pane */}
              <section
                aria-label="Documento original"
                data-testid="pane-original"
                className={`flex-col min-h-0 min-w-0 ${
                  mobilePane === 'original' ? 'flex' : 'hidden lg:flex'
                }`}
              >
                <div className="px-4 py-2 border-b border-[#EAE3D6] bg-[#FAF8F4] flex items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0 flex items-baseline gap-2">
                    <h2 className="text-xs font-semibold text-[#221F1B] whitespace-nowrap">
                      Documento original
                    </h2>
                    <span className="text-[11px] text-[#787166] truncate font-mono">
                      {doc.fileName}
                    </span>
                  </div>
                  <span className="hidden sm:inline text-[11px] text-[#787166] whitespace-nowrap shrink-0">
                    Selecione texto para ocultar
                  </span>
                </div>

                <div
                  ref={leftScrollRef}
                  onScroll={() => handlePaneScroll('left')}
                  className="flex-1 overflow-auto doc-scroll p-4 sm:p-5 bg-[#EFEAE0] min-h-0"
                >
                  {renderDocumentBody('original')}
                </div>
              </section>

              {/* Proposed Redaction Mirror Pane */}
              <section
                aria-label="Proposta de tarjamento"
                data-testid="pane-redacted"
                className={`flex-col min-h-0 min-w-0 ${
                  mobilePane === 'redacted' ? 'flex' : 'hidden lg:flex'
                }`}
              >
                <div className="px-4 py-2 border-b border-[#EAE3D6] bg-[#FAF8F4] flex items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0 flex items-baseline gap-2">
                    <h2 className="text-xs font-semibold text-[#265344] whitespace-nowrap">
                      Proposta de tarjamento
                    </h2>
                    <span className="text-[11px] text-[#787166] truncate">
                      {STYLE_LABELS[redactionStyle]} ·{' '}
                      <span className="font-mono tabular-nums">
                        {approvedCount} {approvedCount === 1 ? 'ocultado' : 'ocultados'}
                      </span>
                    </span>
                  </div>
                  <span className="hidden sm:inline text-[11px] text-[#787166] whitespace-nowrap shrink-0">
                    Clique na tarja para alternar
                  </span>
                </div>

                <div
                  ref={rightScrollRef}
                  onScroll={() => handlePaneScroll('right')}
                  className="flex-1 overflow-auto doc-scroll p-4 sm:p-5 bg-[#EFEAE0] min-h-0"
                >
                  {renderDocumentBody('redacted')}
                </div>
              </section>
            </div>

            {/* Right-Edge Vertical Synchronized Scrollbar Rail (only in mirrored modes) */}
            {canScrollY && (
              <div
                aria-label="Barra lateral de rolagem vertical sincronizada"
                className="w-7 border-l border-[#E2DACB] bg-[#F5F1E9] flex flex-col items-center py-1 select-none shrink-0"
              >
                <button
                  type="button"
                  aria-label="Rolar para cima"
                  onClick={() => nudgeVertical(-220)}
                  className="p-1 rounded text-[#635D54] hover:text-[#221F1B] hover:bg-[#EAE3D6] transition-colors cursor-pointer"
                >
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                </button>

                <div
                  ref={vTrackRef}
                  role="scrollbar"
                  tabIndex={0}
                  aria-label="Barra de rolagem vertical sincronizada"
                  aria-orientation="vertical"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={verticalPct}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
                      e.preventDefault();
                      nudgeVertical(e.key === 'PageDown' ? 420 : 120);
                    } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
                      e.preventDefault();
                      nudgeVertical(e.key === 'PageUp' ? -420 : -120);
                    } else if (e.key === 'Home') {
                      e.preventDefault();
                      applyVerticalPercent(0);
                    } else if (e.key === 'End') {
                      e.preventDefault();
                      applyVerticalPercent(100);
                    }
                  }}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const thumbEl = e.currentTarget.firstElementChild as HTMLElement | null;
                    if (thumbEl && thumbEl.contains(e.target as Node)) {
                      vDragOffsetRef.current = e.clientY - thumbEl.getBoundingClientRect().top;
                    } else {
                      vDragOffsetRef.current = null;
                      updateVerticalFromClientY(e.clientY, null);
                    }
                  }}
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    updateVerticalFromClientY(e.clientY, vDragOffsetRef.current);
                  }}
                  onPointerUp={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    vDragOffsetRef.current = null;
                  }}
                  className="relative flex-1 w-2.5 my-1 rounded-full bg-[#E5DDD0] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#265344]"
                >
                  <div
                    style={{
                      height: `${vThumbPct}%`,
                      top: `${(verticalPct / 100) * (100 - vThumbPct)}%`,
                    }}
                    className="absolute inset-x-0 rounded-full bg-[#265344]/50 hover:bg-[#265344]/75 transition-colors"
                  />
                </div>

                <button
                  type="button"
                  aria-label="Rolar para baixo"
                  onClick={() => nudgeVertical(220)}
                  className="p-1 rounded text-[#635D54] hover:text-[#221F1B] hover:bg-[#EAE3D6] transition-colors cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Synchronized Horizontal Scrollbar (shown only when content overflows horizontally in mirrored modes) */}
      {!isSingleView && canScrollX && (
        <div
          aria-label="Barra inferior de rolagem horizontal sincronizada"
          className="h-7 px-1 border-t border-[#E2DACB] bg-[#F5F1E9] flex items-center gap-1 select-none shrink-0"
        >
          <button
            type="button"
            aria-label="Rolar para a esquerda"
            onClick={() => nudgeHorizontal(-180)}
            className="p-1 rounded text-[#635D54] hover:text-[#221F1B] hover:bg-[#EAE3D6] transition-colors shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <div
            ref={hTrackRef}
            role="scrollbar"
            tabIndex={0}
            aria-label="Barra de rolagem horizontal sincronizada"
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={horizontalPct}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                nudgeHorizontal(140);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                nudgeHorizontal(-140);
              } else if (e.key === 'Home') {
                e.preventDefault();
                applyHorizontalPercent(0);
              } else if (e.key === 'End') {
                e.preventDefault();
                applyHorizontalPercent(100);
              }
            }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              const thumbEl = e.currentTarget.firstElementChild as HTMLElement | null;
              if (thumbEl && thumbEl.contains(e.target as Node)) {
                hDragOffsetRef.current = e.clientX - thumbEl.getBoundingClientRect().left;
              } else {
                hDragOffsetRef.current = null;
                updateHorizontalFromClientX(e.clientX, null);
              }
            }}
            onPointerMove={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              updateHorizontalFromClientX(e.clientX, hDragOffsetRef.current);
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
              hDragOffsetRef.current = null;
            }}
            className="relative flex-1 h-2.5 mx-1 rounded-full bg-[#E5DDD0] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#265344]"
          >
            <div
              style={{
                width: `${hThumbPct}%`,
                left: `${(horizontalPct / 100) * (100 - hThumbPct)}%`,
              }}
              className="absolute inset-y-0 rounded-full bg-[#265344]/50 hover:bg-[#265344]/75 transition-colors"
            />
          </div>

          <button
            type="button"
            aria-label="Rolar para a direita"
            onClick={() => nudgeHorizontal(180)}
            className="p-1 rounded text-[#635D54] hover:text-[#221F1B] hover:bg-[#EAE3D6] transition-colors shrink-0 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
