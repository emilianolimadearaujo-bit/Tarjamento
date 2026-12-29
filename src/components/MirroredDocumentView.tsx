import { useEffect, useRef, useState } from 'react';
import { Highlighter, Layers, X } from 'lucide-react';
import { CATEGORY_META, formatReplacement } from '../engine/detector';
import type {
  DocumentBlock,
  Finding,
  ManualRedactionSpan,
  ParagraphBlock,
  ParsedDocument,
  RedactionStyle,
  TableBlock,
} from '../engine/types';

interface MirroredDocumentViewProps {
  document: ParsedDocument;
  findings: Finding[];
  redactionStyle: RedactionStyle;
  syncScroll: boolean;
  selectedFindingId: string | null;
  mobilePane: 'original' | 'redacted';
  onSelectFinding: (id: string) => void;
  onToggleFinding: (id: string) => void;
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
  bar: 'Tarja visual preta',
  label: 'Etiqueta normativa',
  pseudonym: 'Pseudonimização referencial',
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
        const attrName = mode === 'original' ? 'data-orig-finding' : 'data-red-finding';

        if (mode === 'original') {
          return (
            <button
              key={part.key}
              type="button"
              data-seg-start={f.start}
              data-seg-end={f.end}
              {...{ [attrName]: f.id }}
              title={`${meta.label} (${f.normCitation}) — Clique para alternar tarjamento`}
              onClick={() => handleFindingClick(f.id)}
              className={`inline text-left px-0.5 border-b-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#1E3A8A] ${
                f.approved
                  ? `${meta.tintClass} ${meta.borderClass} ${meta.textClass}`
                  : 'bg-transparent border-dashed border-[#A8A29E] text-[#57534E]'
              } ${isSelected ? 'ring-2 ring-[#1E3A8A] ring-offset-1' : ''}`}
            >
              {f.matchedText}
            </button>
          );
        }

        // Redacted mirror pane
        if (!f.approved) {
          return (
            <button
              key={part.key}
              type="button"
              data-seg-start={f.start}
              data-seg-end={f.end}
              {...{ [attrName]: f.id }}
              title={`${meta.label} mantido — Clique para aplicar tarja`}
              onClick={() => handleFindingClick(f.id)}
              className={`inline text-left px-0.5 border-b border-dotted border-[#A8A29E] text-[#44403C] hover:bg-[#F5F2EB] transition-colors cursor-pointer ${
                isSelected ? 'ring-2 ring-[#1E3A8A] ring-offset-1' : ''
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
              {...{ [attrName]: f.id }}
              aria-label={`Dado tarjado (${meta.label}): clique para alternar`}
              title={`Tarjado (${meta.label} · ${f.normCitation}) — Clique para restaurar`}
              onClick={() => handleFindingClick(f.id)}
              className={`inline-block align-baseline bg-[#111827] text-[#111827] select-none px-1 mx-0.5 font-mono text-[0.88em] leading-snug tracking-tighter hover:bg-[#1E3A8A] hover:text-[#1E3A8A] transition-colors cursor-pointer ${
                isSelected ? 'ring-2 ring-[#1E3A8A] ring-offset-1' : ''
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
            {...{ [attrName]: f.id }}
            aria-label={`${replacement} (${meta.label})`}
            title={`Tarjado (${meta.label} · ${f.normCitation}) — Clique para restaurar`}
            onClick={() => handleFindingClick(f.id)}
            className={`inline-block px-1.5 mx-0.5 font-mono text-[0.82em] font-medium bg-[#1C1917] text-[#FAFAF9] hover:bg-[#1E3A8A] transition-colors whitespace-nowrap cursor-pointer ${
              isSelected ? 'ring-2 ring-[#1E3A8A] ring-offset-1' : ''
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

  // For redacted replacement tokens (where rendered length differs from original text length),
  // snap cleanly to the original segment boundary.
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
  onSelectFinding: (id: string) => void,
  onToggleFinding: (id: string) => void
) {
  const unitFindings = findingsByUnit.get(block.id) ?? [];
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

  if (block.headingLevel === 1) {
    return (
      <h3
        key={block.id}
        data-unit-id={block.id}
        className="font-serif text-lg sm:text-xl font-semibold text-[#1C1917] leading-snug tracking-tight pt-1 pb-2 border-b border-[#EAE5DC]"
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
        className="font-serif text-base font-semibold text-[#1C1917] leading-snug pt-3"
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
        className="text-sm font-semibold text-[#292524] leading-snug pt-2"
      >
        {content}
      </h5>
    );
  }

  return (
    <p
      key={block.id}
      data-unit-id={block.id}
      className={`text-[13.5px] leading-[1.7] text-[#292524] ${
        isAllBold ? 'font-semibold' : ''
      } ${block.listItem ? 'pl-4 relative before:content-["•"] before:absolute before:left-1 before:text-[#78716C]' : ''}`}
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
  onSelectFinding: (id: string) => void,
  onToggleFinding: (id: string) => void
) {
  return (
    <div
      key={block.id}
      className="my-3 overflow-x-auto border border-[#DDD6CA] bg-white"
    >
      <table className="w-full text-left border-collapse text-xs">
        <tbody>
          {block.rows.map((row, rIdx) => (
            <tr
              key={`${block.id}-r-${rIdx}`}
              className={
                rIdx === 0
                  ? 'bg-[#F5F2EB] border-b border-[#DDD6CA] font-semibold text-[#1C1917]'
                  : 'border-b border-[#EFECE4] last:border-b-0 hover:bg-[#FAF8F4]'
              }
            >
              {row.map((cell) => {
                const Tag = cell.isHeader ? 'th' : 'td';
                const unitFindings = findingsByUnit.get(cell.id) ?? [];
                return (
                  <Tag
                    key={cell.id}
                    data-unit-id={cell.id}
                    className={`py-2 px-2.5 align-top border-r border-[#EFECE4] last:border-r-0 ${
                      cell.isHeader ? 'whitespace-nowrap' : 'text-[#292524] font-normal'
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
          ))}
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
  selectedFindingId,
  mobilePane,
  onSelectFinding,
  onToggleFinding,
  onAddManualSpan,
  onRemoveManualSpan,
  onAddCustomTerm,
}: MirroredDocumentViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef<'left' | 'right' | null>(null);
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(
    null
  );

  const findingsByUnit = new Map<string, Finding[]>();
  for (const f of findings) {
    const list = findingsByUnit.get(f.unitId) ?? [];
    list.push(f);
    findingsByUnit.set(f.unitId, list);
  }

  const approvedCount = findings.filter((f) => f.approved).length;
  const selectedFinding = findings.find((f) => f.id === selectedFindingId) ?? null;

  useEffect(() => {
    setPendingSelection(null);
  }, [doc.fileName]);

  useEffect(() => {
    if (!selectedFindingId) return;
    const origEl = leftScrollRef.current?.querySelector(
      `[data-orig-finding="${selectedFindingId}"]`
    );
    const redEl = rightScrollRef.current?.querySelector(
      `[data-red-finding="${selectedFindingId}"]`
    );
    origEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    redEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [selectedFindingId]);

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
        // Trim leading/trailing whitespace from the exact span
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
      // Triple-clicking a paragraph often places range.endContainer at offset 0 of the next block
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

  const handleScroll = (source: 'left' | 'right') => {
    if (pendingSelection) setPendingSelection(null);
    if (!syncScroll) return;
    if (syncingRef.current && syncingRef.current !== source) return;

    const from = source === 'left' ? leftScrollRef.current : rightScrollRef.current;
    const to = source === 'left' ? rightScrollRef.current : leftScrollRef.current;
    if (!from || !to) return;

    syncingRef.current = source;
    const maxFrom = from.scrollHeight - from.clientHeight;
    const maxTo = to.scrollHeight - to.clientHeight;
    if (maxFrom > 0 && maxTo > 0) {
      to.scrollTop = (from.scrollTop / maxFrom) * maxTo;
    } else {
      to.scrollTop = from.scrollTop;
    }

    window.requestAnimationFrame(() => {
      syncingRef.current = null;
    });
  };

  const renderDocumentBody = (mode: 'original' | 'redacted') => (
    <div className="space-y-6">
      {doc.sections.map((section, sIdx) => (
        <article
          key={section.id}
          className="bg-white border border-[#E2DDD4] p-6 sm:p-8 shadow-[0_1px_2px_rgba(28,25,23,0.03)]"
        >
          {(doc.sections.length > 1 || doc.format === 'pptx' || doc.format === 'xlsx') && (
            <div className="mb-4 pb-2 border-b border-[#EAE5DC] flex items-center justify-between text-[11px] font-mono text-[#57534E]">
              <span>{section.title}</span>
              <span className="tabular-nums">
                {sIdx + 1}/{doc.sections.length}
              </span>
            </div>
          )}

          <div className="space-y-3.5">
            {section.blocks.map((block: DocumentBlock) =>
              block.kind === 'paragraph'
                ? renderParagraphBlock(
                    block,
                    findingsByUnit,
                    mode,
                    redactionStyle,
                    selectedFindingId,
                    onSelectFinding,
                    onToggleFinding
                  )
                : renderTableBlock(
                    block,
                    findingsByUnit,
                    mode,
                    redactionStyle,
                    selectedFindingId,
                    onSelectFinding,
                    onToggleFinding
                  )
            )}
          </div>
        </article>
      ))}
    </div>
  );

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col h-full min-h-0 bg-white border border-[#E2DDD4]"
    >
      {/* Floating Selection-to-Redact Action Bar */}
      {pendingSelection && (
        <div
          role="toolbar"
          aria-label="Tarjar trecho selecionado"
          style={{ top: `${pendingSelection.top}px`, left: `${pendingSelection.left}px` }}
          onMouseDown={(e) => e.preventDefault()}
          className="absolute z-30 flex items-center gap-1.5 bg-[#1C1917] text-white px-2.5 py-1.5 shadow-lg border border-[#3F3A36] max-w-[92%]"
        >
          <span
            title={pendingSelection.text}
            className="text-[11px] font-mono text-[#E7E5E4] max-w-[140px] truncate px-1"
          >
            &ldquo;{pendingSelection.text}&rdquo;
          </span>

          {pendingSelection.unitId && (
            <button
              type="button"
              onClick={handleApplyManualSpan}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-[#1E3A8A] hover:bg-[#2563EB] text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <Highlighter className="w-3 h-3" aria-hidden="true" />
              Tarjar trecho
            </button>
          )}

          <button
            type="button"
            onClick={handleApplyAllOccurrences}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white/15 hover:bg-white/25 text-white transition-colors whitespace-nowrap cursor-pointer"
          >
            <Layers className="w-3 h-3" aria-hidden="true" />
            Tarjar todas
          </button>

          <button
            type="button"
            aria-label="Cancelar seleção"
            onClick={clearSelectionUi}
            className="p-1 text-[#A8A29E] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div
        onMouseUp={inspectSelection}
        onKeyUp={inspectSelection}
        className="flex-1 grid grid-cols-1 lg:grid-cols-2 lg:divide-x divide-[#E2DDD4] min-h-0"
      >
        {/* Original Document Pane */}
        <section
          aria-label="Documento original"
          data-testid="pane-original"
          className={`flex-col min-h-0 ${
            mobilePane === 'original' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="px-4 py-3 border-b border-[#E2DDD4] bg-[#FAF8F4] flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-xs font-semibold text-[#1C1917] uppercase tracking-[0.08em]">
                Documento original
              </h2>
              <div className="mt-0.5 text-[11px] text-[#57534E] truncate font-mono">
                {doc.fileName} · {doc.format.toUpperCase()}
              </div>
            </div>
            <span className="hidden sm:inline text-[11px] text-[#57534E] whitespace-nowrap shrink-0">
              Selecione qualquer texto para tarjar
            </span>
          </div>

          <div
            ref={leftScrollRef}
            onScroll={() => handleScroll('left')}
            className="flex-1 overflow-y-auto p-4 sm:p-5 bg-[#F5F2EB]/60 min-h-0"
          >
            {renderDocumentBody('original')}
          </div>
        </section>

        {/* Proposed Redaction Mirror Pane */}
        <section
          aria-label="Proposta de tarjamento"
          data-testid="pane-redacted"
          className={`flex-col min-h-0 ${
            mobilePane === 'redacted' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="px-4 py-3 border-b border-[#E2DDD4] bg-[#FAF8F4] flex items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-xs font-semibold text-[#1E3A8A] uppercase tracking-[0.08em]">
                Proposta de tarjamento
              </h2>
              <div className="mt-0.5 text-[11px] text-[#57534E] truncate">
                {STYLE_LABELS[redactionStyle]} ·{' '}
                <span className="font-mono tabular-nums">
                  {approvedCount} tarjado{approvedCount === 1 ? '' : 's'}
                </span>
              </div>
            </div>
            <span className="hidden sm:inline text-[11px] text-[#57534E] whitespace-nowrap shrink-0">
              Clique na tarja ou selecione texto
            </span>
          </div>

          <div
            ref={rightScrollRef}
            onScroll={() => handleScroll('right')}
            className="flex-1 overflow-y-auto p-4 sm:p-5 bg-[#F5F2EB]/60 min-h-0"
          >
            {renderDocumentBody('redacted')}
          </div>
        </section>
      </div>

      {/* Contextual Inspector Bar for Selected Finding */}
      {selectedFinding && (
        <div
          aria-label="Detalhes da ocorrência selecionada"
          className="px-4 py-2.5 border-t border-[#E2DDD4] bg-[#FAF8F4] flex flex-wrap items-center justify-between gap-3 text-xs shrink-0"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-semibold text-[#1C1917]">
              {CATEGORY_META[selectedFinding.category].label}
            </span>
            <span aria-hidden="true" className="text-[#A8A29E]">
              ·
            </span>
            <span className="text-[#57534E]">{selectedFinding.normCitation}</span>
            <span aria-hidden="true" className="text-[#A8A29E]">
              ·
            </span>
            <span className="text-[#57534E] truncate">{selectedFinding.reason}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {selectedFinding.manualSpanId && (
              <button
                type="button"
                onClick={() => onRemoveManualSpan(selectedFinding.manualSpanId!)}
                className="px-2.5 py-1 text-xs font-medium bg-white text-red-800 border border-red-300 hover:bg-red-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Remover tarja manual
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleFinding(selectedFinding.id)}
              className="px-3 py-1 text-xs font-medium bg-[#1C1917] text-white hover:bg-[#1E3A8A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {selectedFinding.approved ? 'Manter original' : 'Aplicar tarja'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
