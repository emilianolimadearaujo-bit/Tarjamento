import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  EyeOff,
  FileWarning,
  Info,
  MousePointerClick,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  SquareDashedMousePointer,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  LEGAL_REDACTION_CATALOG,
  SHORT_PDF_LEGAL_TAGS,
  UI_LEGAL_NOTICES,
  type LegalRedactionCategory,
} from '../utils/legalRedactionCatalog';
import {
  burnRedactionBoxesOntoCanvas,
  renderPdfPageToCanvas,
  type NormalizedPdfRect,
  type PdfAnalysisResult,
  type PdfRedactionBox,
} from '../utils/memoriaVivaPdfRedactor';
import { parseAndClampPdfPageInput } from '../utils/pdfPageNav';

interface PdfRedactionWorkspaceProps {
  analysis: PdfAnalysisResult;
  boxes: PdfRedactionBox[];
  sidebarOpen: boolean;
  dpi: number;
  preserveInstitutionalPhones: boolean;
  scrubMetadata: boolean;
  auxDiscenteNamesText: string;
  auxDocenteNamesText: string;
  reanalyzing: boolean;
  onChangeDpi: (dpi: number) => void;
  onTogglePreserveInstitutionalPhones: (preserve: boolean) => void;
  onToggleScrubMetadata: (scrub: boolean) => void;
  onChangeAuxDiscenteNamesText: (text: string) => void;
  onChangeAuxDocenteNamesText: (text: string) => void;
  onReanalyzeWithLists: () => void;
  onToggleBox: (boxId: string) => void;
  onToggleAllBoxes: (approved: boolean) => void;
  onAddManualBox: (pageIndex: number, rect: NormalizedPdfRect, category: LegalRedactionCategory) => void;
  onRemoveManualBox: (boxId: string) => void;
}

type PdfSidebarTab = 'occurrences' | 'rules';
type PdfPreviewMode = 'annotated' | 'burned';

const MANUAL_CATEGORY_OPTIONS: Array<{ id: LegalRedactionCategory; label: string }> = [
  { id: 'DISCENTE_IDENTITY', label: 'Identidade Discente' },
  { id: 'PRIVATE_CONTACT', label: 'Contato Privado' },
  { id: 'SENSITIVE_DOCUMENT_ID', label: 'Dado Cadastral' },
  { id: 'DISCENTE_INDIRECT_ID', label: 'ID Indireto' },
];

export function PdfRedactionWorkspace({
  analysis,
  boxes,
  sidebarOpen,
  dpi,
  preserveInstitutionalPhones,
  scrubMetadata,
  auxDiscenteNamesText,
  auxDocenteNamesText,
  reanalyzing,
  onChangeDpi,
  onTogglePreserveInstitutionalPhones,
  onToggleScrubMetadata,
  onChangeAuxDiscenteNamesText,
  onChangeAuxDocenteNamesText,
  onReanalyzeWithLists,
  onToggleBox,
  onToggleAllBoxes,
  onAddManualBox,
  onRemoveManualBox,
}: PdfRedactionWorkspaceProps) {
  const [sidebarTab, setSidebarTab] = useState<PdfSidebarTab>('occurrences');
  const [currentPage, setCurrentPage] = useState<number>(0);
  const [pageInput, setPageInput] = useState<string>('1');
  const [zoom, setZoom] = useState<number>(1.25);
  const [previewMode, setPreviewMode] = useState<PdfPreviewMode>('annotated');
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(boxes[0]?.id ?? null);
  const [manualCategory, setManualCategory] = useState<LegalRedactionCategory>('DISCENTE_IDENTITY');
  const [renderingPage, setRenderingPage] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  // Estado de desenho manual de caixa de tarja por arraste
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const discenteFileInputRef = useRef<HTMLInputElement | null>(null);
  const docenteFileInputRef = useRef<HTMLInputElement | null>(null);

  // Garantir página válida se trocar de PDF
  useEffect(() => {
    if (currentPage >= analysis.pageCount) {
      setCurrentPage(0);
    }
  }, [analysis.pageCount, currentPage]);

  // Manter o campo numérico sempre sincronizado com a página atual
  useEffect(() => {
    setPageInput(String(currentPage + 1));
  }, [currentPage]);

  const commitPageJump = (rawValue: string) => {
    const target = parseAndClampPdfPageInput(rawValue, analysis.pageCount, currentPage);
    setCurrentPage(target);
    setPageInput(String(target + 1));
  };

  const pageBoxes = useMemo(
    () => boxes.filter((b) => b.pageIndex === currentPage),
    [boxes, currentPage]
  );

  const approvedCount = useMemo(() => boxes.filter((b) => b.approved).length, [boxes]);
  const manualCount = useMemo(() => boxes.filter((b) => b.manual).length, [boxes]);
  const rasterizedPageCount = useMemo(() => {
    const pages = new Set<number>();
    for (const b of boxes) {
      if (b.approved) pages.add(b.pageIndex);
    }
    return pages.size;
  }, [boxes]);
  const vectorPreservedPageCount = Math.max(0, analysis.pageCount - rasterizedPageCount);

  // Renderizar página atual em canvas dedicado (evita colisão do pdf.js em saltos rápidos de página)
  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;

    setRenderingPage(true);
    setRenderError(null);

    (async () => {
      try {
        const offscreen = document.createElement('canvas');
        const dims = await renderPdfPageToCanvas(
          analysis.originalBytes,
          currentPage,
          offscreen,
          zoom
        );
        if (cancelled) return;
        const target = canvasRef.current;
        if (!target) return;
        target.width = offscreen.width;
        target.height = offscreen.height;
        const ctx = target.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, target.width, target.height);
          ctx.drawImage(offscreen, 0, 0);
          if (previewMode === 'burned') {
            burnRedactionBoxesOntoCanvas(ctx, dims.widthPx, dims.heightPx, pageBoxes);
          }
        }
        setCanvasDims({ w: dims.widthPx, h: dims.heightPx });
      } catch (err) {
        if (cancelled) return;
        setRenderError(
          err instanceof Error ? err.message : 'Falha ao renderizar a página do PDF.'
        );
      } finally {
        if (!cancelled) setRenderingPage(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [analysis.originalBytes, currentPage, zoom, previewMode, pageBoxes]);

  const getNormalizedPoint = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = overlayRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Ignorar se clicou diretamente em um botão/caixa existente
    if ((e.target as HTMLElement).closest('[data-pdf-box-btn="true"]')) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragOrigin(pt);
    setDragCurrent(pt);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOrigin) return;
    const pt = getNormalizedPoint(e);
    if (pt) setDragCurrent(pt);
  };

  const handlePointerUp = () => {
    if (!dragOrigin || !dragCurrent) {
      setDragOrigin(null);
      setDragCurrent(null);
      return;
    }
    const x = Math.min(dragOrigin.x, dragCurrent.x);
    const y = Math.min(dragOrigin.y, dragCurrent.y);
    const width = Math.abs(dragCurrent.x - dragOrigin.x);
    const height = Math.abs(dragCurrent.y - dragOrigin.y);
    setDragOrigin(null);
    setDragCurrent(null);

    if (width >= 0.015 && height >= 0.01) {
      onAddManualBox(currentPage, { x, y, width, height }, manualCategory);
    }
  };

  const draftRect =
    dragOrigin && dragCurrent
      ? {
          x: Math.min(dragOrigin.x, dragCurrent.x),
          y: Math.min(dragOrigin.y, dragCurrent.y),
          width: Math.abs(dragCurrent.x - dragOrigin.x),
          height: Math.abs(dragCurrent.y - dragOrigin.y),
        }
      : null;

  const handleLoadListFile = async (
    file: File | undefined,
    setter: (next: string) => void,
    currentVal: string
  ) => {
    if (!file) return;
    const text = await file.text();
    const merged = currentVal.trim() ? `${currentVal.trim()}\n${text.trim()}` : text.trim();
    setter(merged);
  };

  const pageMeta = analysis.pages[currentPage];

  return (
    <div
      className={`h-full grid grid-cols-1 gap-4 min-h-0 ${
        sidebarOpen ? 'lg:grid-cols-[348px_minmax(0,1fr)]' : 'lg:grid-cols-1'
      }`}
    >
      {/* Left Audit & Auxiliary Lists Panel */}
      {sidebarOpen && (
        <aside
          aria-label="Painel de ocorrências e listas do PDF"
          className="h-full min-h-0 flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#E2DACB] overflow-hidden"
        >
          <div className="p-2.5 border-b border-[#EAE3D6] bg-[#F5F1E9] shrink-0">
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#EAE4D7] p-1">
              <button
                type="button"
                aria-pressed={sidebarTab === 'occurrences'}
                onClick={() => setSidebarTab('occurrences')}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  sidebarTab === 'occurrences'
                    ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                    : 'text-[#635D54] hover:text-[#221F1B]'
                }`}
              >
                Ocorrências ({boxes.length})
              </button>
              <button
                type="button"
                aria-pressed={sidebarTab === 'rules'}
                onClick={() => setSidebarTab('rules')}
                className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  sidebarTab === 'rules'
                    ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                    : 'text-[#635D54] hover:text-[#221F1B]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                Listas e Regras
              </button>
            </div>

            <div className="mt-2 px-1 space-y-1 text-[11px] text-[#635D54]">
              <div className="flex items-center justify-between">
                <span>
                  <strong className="font-semibold text-[#1C4034]">{approvedCount}</strong> marcadas ·{' '}
                  <strong className="font-semibold text-[#221F1B]">{boxes.length - approvedCount}</strong> desmarcadas
                </span>
                {manualCount > 0 && (
                  <span className="font-mono text-[#265344]">{manualCount} manual(is)</span>
                )}
              </div>
              <div className="text-[10.5px] font-mono text-[#4F4A42]">
                {rasterizedPageCount} pág. tarjada(s) · {vectorPreservedPageCount} pág. vetorial(is) (Ctrl+F)
              </div>
            </div>
          </div>

          {sidebarTab === 'occurrences' ? (
            <div className="flex-1 min-h-0 flex flex-col">
              <div className="px-3 py-2 border-b border-[#EFE9DD] flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onToggleAllBoxes(true)}
                  className="flex-1 rounded-lg bg-[#265344] text-[#FAF8F4] py-1.5 text-[11px] font-medium hover:bg-[#1C4034] transition-colors cursor-pointer"
                >
                  Marcar todas
                </button>
                <button
                  type="button"
                  onClick={() => onToggleAllBoxes(false)}
                  className="flex-1 rounded-lg bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] py-1.5 text-[11px] font-medium hover:bg-[#F5F1E9] transition-colors cursor-pointer"
                >
                  Desmarcar todas
                </button>
              </div>

              {boxes.length > 0 && (
                <div className="px-3 py-1.5 border-b border-[#EFE9DD] bg-[#F5F1E9]/80 grid grid-cols-[20px_42px_92px_minmax(0,1fr)] gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#635D54] shrink-0">
                  <span aria-hidden="true" />
                  <span>Página</span>
                  <span>Categoria</span>
                  <span>Trecho detectado</span>
                </div>
              )}

              <div className="flex-1 overflow-y-auto doc-scroll p-2 space-y-1.5">
                {boxes.length === 0 ? (
                  <div className="rounded-xl bg-[#F5F1E9] border border-[#E6DFD1] p-4 text-xs leading-relaxed text-[#5B554C] space-y-2">
                    <p className="font-medium text-[#221F1B]">
                      {analysis.hasTextLayer
                        ? 'Nenhuma ocorrência automática detectada com as regras atuais.'
                        : 'PDF digitalizado (somente imagem — sem camada de texto selecionável).'}
                    </p>
                    <p>
                      Você pode desenhar caixas de tarja manual diretamente sobre a página à direita ou
                      colar nomes de discentes na aba <strong>Listas e Regras</strong>.
                    </p>
                  </div>
                ) : (
                  boxes.map((box) => {
                    const selected = selectedBoxId === box.id;
                    const categoryLabel = box.manual
                      ? 'Tarja manual'
                      : LEGAL_REDACTION_CATALOG[box.category].shortLabel;
                    return (
                      <div
                        key={box.id}
                        onClick={() => {
                          setSelectedBoxId(box.id);
                          setCurrentPage(box.pageIndex);
                        }}
                        className={`rounded-xl border px-2.5 py-2 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#EEF4F0] border-[#265344]/50'
                            : box.approved
                              ? 'bg-[#FAF8F4] border-[#EAE3D6] hover:border-[#CFC6B6]'
                              : 'bg-[#F5F1E9]/70 border-[#EAE3D6] opacity-75 hover:opacity-100'
                        }`}
                      >
                        <div className="grid grid-cols-[20px_42px_92px_minmax(0,1fr)] gap-1.5 items-start">
                          <input
                            type="checkbox"
                            aria-label={`Tarjar ocorrência da página ${box.pageIndex + 1}: ${box.matchedText}`}
                            checked={box.approved}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => onToggleBox(box.id)}
                            className="mt-0.5 h-3.5 w-3.5 accent-[#265344] cursor-pointer"
                          />
                          <span className="font-mono text-[11px] font-semibold text-[#265344] tabular-nums">
                            P.{box.pageIndex + 1}
                          </span>
                          <span className="text-[11px] font-medium text-[#5B554C] leading-snug break-words">
                            {categoryLabel}
                          </span>
                          <div className="min-w-0">
                            <div
                              className={`text-xs font-semibold break-words leading-snug ${
                                box.approved ? 'text-[#221F1B]' : 'text-[#787166] line-through'
                              }`}
                            >
                              {box.manual
                                ? `Área manual (${Math.round(box.rect.width * 100)}% × ${Math.round(box.rect.height * 100)}%)`
                                : box.matchedText}
                            </div>
                            <div className="mt-0.5 flex items-center justify-between gap-2">
                              <span className="text-[10px] font-mono text-[#1C4034] truncate">
                                {box.approved ? box.shortTag : 'Desmarcado (visível)'}
                              </span>
                              {box.manual && (
                                <button
                                  type="button"
                                  aria-label="Remover tarja manual"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onRemoveManualBox(box.id);
                                  }}
                                  className="inline-flex items-center gap-0.5 text-[10px] text-[#8A2F1F] hover:underline shrink-0 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                                  Remover
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto doc-scroll p-3.5 space-y-4 text-xs">
              {/* Auxiliary Discente Name List */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="pdf-aux-discentes"
                    className="font-semibold text-[#221F1B]"
                  >
                    Lista auxiliar de nomes discentes (1 por linha)
                  </label>
                  <button
                    type="button"
                    onClick={() => discenteFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#265344] hover:underline cursor-pointer"
                  >
                    <Upload className="w-3 h-3" aria-hidden="true" />
                    Carregar .txt
                  </button>
                  <input
                    ref={discenteFileInputRef}
                    type="file"
                    accept=".txt,.csv"
                    className="hidden"
                    onChange={(e) => {
                      void handleLoadListFile(
                        e.target.files?.[0],
                        onChangeAuxDiscenteNamesText,
                        auxDiscenteNamesText
                      );
                      e.target.value = '';
                    }}
                  />
                </div>
                <textarea
                  id="pdf-aux-discentes"
                  rows={4}
                  value={auxDiscenteNamesText}
                  onChange={(e) => onChangeAuxDiscenteNamesText(e.target.value)}
                  placeholder={'Ex.:\nJosé Antônio da Conceição\nPatrícia Almeida Rezende'}
                  className="w-full rounded-xl bg-[#FAF8F4] border border-[#DDD4C4] px-3 py-2 text-xs text-[#221F1B] placeholder:text-[#968E80] focus:outline-none focus:border-[#265344] resize-y"
                />
              </div>

              {/* Auxiliary Docente Preserved List */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="pdf-aux-docentes"
                    className="font-semibold text-[#221F1B]"
                  >
                    Nomes institucionais/docentes a preservar (1 por linha)
                  </label>
                  <button
                    type="button"
                    onClick={() => docenteFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#265344] hover:underline cursor-pointer"
                  >
                    <Upload className="w-3 h-3" aria-hidden="true" />
                    Carregar .txt
                  </button>
                  <input
                    ref={docenteFileInputRef}
                    type="file"
                    accept=".txt,.csv"
                    className="hidden"
                    onChange={(e) => {
                      void handleLoadListFile(
                        e.target.files?.[0],
                        onChangeAuxDocenteNamesText,
                        auxDocenteNamesText
                      );
                      e.target.value = '';
                    }}
                  />
                </div>
                <textarea
                  id="pdf-aux-docentes"
                  rows={3}
                  value={auxDocenteNamesText}
                  onChange={(e) => onChangeAuxDocenteNamesText(e.target.value)}
                  placeholder={'Ex.:\nNilma Lino Gomes\nRodrigo Ednilson de Jesus'}
                  className="w-full rounded-xl bg-[#FAF8F4] border border-[#DDD4C4] px-3 py-2 text-xs text-[#221F1B] placeholder:text-[#968E80] focus:outline-none focus:border-[#265344] resize-y"
                />
              </div>

              <button
                type="button"
                disabled={reanalyzing}
                onClick={onReanalyzeWithLists}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#265344] text-[#FAF8F4] px-3 py-2 text-xs font-medium hover:bg-[#1C4034] disabled:opacity-55 transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${reanalyzing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {reanalyzing ? 'Reanalisando PDF...' : 'Aplicar listas no PDF'}
              </button>

              {/* DPI & Options */}
              <div className="pt-3 border-t border-[#EAE3D6] space-y-3">
                <div className="space-y-1.5">
                  <span className="font-semibold text-[#221F1B] block">
                    Resolução da queima visual irreversível
                  </span>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#ECE7DC] p-1">
                    {[200, 250, 300].map((val) => (
                      <button
                        key={val}
                        type="button"
                        aria-pressed={dpi === val}
                        onClick={() => onChangeDpi(val)}
                        className={`py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                          dpi === val
                            ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                            : 'text-[#635D54] hover:text-[#221F1B]'
                        }`}
                      >
                        {val} DPI
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={preserveInstitutionalPhones}
                    onChange={(e) => onTogglePreserveInstitutionalPhones(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer"
                  />
                  <span className="leading-snug text-[#26231F]">
                    <span className="font-medium block">
                      Preservar telefones institucionais públicos
                    </span>
                    <span className="text-[#635D54] block mt-0.5 text-[11px]">
                      Mantém telefones precedidos por rótulo institucional explícito (ex.: SME/UFMG).
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={scrubMetadata}
                    onChange={(e) => onToggleScrubMetadata(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer"
                  />
                  <span className="leading-snug text-[#26231F]">
                    <span className="font-medium block">
                      Limpar metadados e remover links/anotações
                    </span>
                    <span className="text-[#635D54] block mt-0.5 text-[11px]">
                      Zera Author/Creator/Producer/XMP e elimina todos os objetos /Annots e mailto:.
                    </span>
                  </span>
                </label>
              </div>

              {/* Transparency Notice */}
              <div className="rounded-xl bg-[#F2ECE0] border border-[#DDD4C4] p-3 space-y-1.5 text-[11px] leading-relaxed text-[#4F4A42]">
                <div className="font-semibold text-[#1C4034] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {UI_LEGAL_NOTICES.pdfIrreversibleOutputLabel}
                </div>
                <p>{UI_LEGAL_NOTICES.pdfArchivalNota}</p>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Main Interactive PDF Stage */}
      <section
        aria-label="Mesa de revisão e tarjamento irreversível de PDF"
        className="h-full min-h-0 flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#E2DACB] overflow-hidden"
      >
        {/* Top Control Strip */}
        <div className="px-4 py-2.5 border-b border-[#EAE3D6] bg-[#F5F1E9] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          {/* Page Pagination with Extremity Shortcuts & Direct Page Jump */}
          <nav
            aria-label="Navegação de páginas do PDF"
            className="flex flex-wrap items-center gap-1"
          >
            <button
              type="button"
              aria-label="Primeira página"
              title="Primeira página"
              disabled={currentPage <= 0}
              onClick={() => setCurrentPage(0)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2 py-1 text-xs font-medium text-[#221F1B] hover:border-[#B9AE9B] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ChevronsLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">Primeira</span>
            </button>
            <button
              type="button"
              aria-label="Página anterior"
              title="Página anterior"
              disabled={currentPage <= 0}
              onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2 py-1 text-xs font-medium text-[#221F1B] hover:border-[#B9AE9B] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Anterior</span>
            </button>

            <div className="inline-flex items-center gap-1 px-1.5 text-xs text-[#4F4A42]">
              <label htmlFor="pdf-page-jump-input" className="whitespace-nowrap">
                Página
              </label>
              <input
                id="pdf-page-jump-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={analysis.pageCount}
                value={pageInput}
                aria-label="Número da página"
                onChange={(e) => setPageInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitPageJump(pageInput);
                  } else if (e.key === 'Escape') {
                    setPageInput(String(currentPage + 1));
                    (e.currentTarget as HTMLInputElement).blur();
                  }
                }}
                onBlur={() => commitPageJump(pageInput)}
                className="w-14 rounded-md bg-[#FAF8F4] border border-[#DDD4C4] px-1.5 py-0.5 text-center font-mono text-xs tabular-nums text-[#221F1B] focus:outline-none focus:border-[#265344]"
              />
              <span className="font-mono tabular-nums whitespace-nowrap">
                de {analysis.pageCount}
              </span>
              <button
                type="button"
                aria-label="Ir para a página digitada"
                onMouseDown={(e) => {
                  // Evita blur concorrente antes do clique explícito em "Ir"
                  e.preventDefault();
                }}
                onClick={() => commitPageJump(pageInput)}
                className="rounded-md bg-[#EAF1EC] border border-[#BFD5C9] px-2 py-0.5 text-[11px] font-semibold text-[#1C4034] hover:bg-[#DCE8E0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Ir
              </button>
            </div>

            <button
              type="button"
              aria-label="Próxima página"
              title="Próxima página"
              disabled={currentPage >= analysis.pageCount - 1}
              onClick={() => setCurrentPage((p) => Math.min(analysis.pageCount - 1, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2 py-1 text-xs font-medium text-[#221F1B] hover:border-[#B9AE9B] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="hidden sm:inline">Próxima</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Última página"
              title="Última página"
              disabled={currentPage >= analysis.pageCount - 1}
              onClick={() => setCurrentPage(Math.max(0, analysis.pageCount - 1))}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2 py-1 text-xs font-medium text-[#221F1B] hover:border-[#B9AE9B] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="hidden xl:inline">Última</span>
              <ChevronsRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </nav>

          {/* Preview Mode & Manual Box Category */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-[#EAE4D7] p-0.5 gap-0.5">
              <button
                type="button"
                aria-pressed={previewMode === 'annotated'}
                onClick={() => setPreviewMode('annotated')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  previewMode === 'annotated'
                    ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                    : 'text-[#635D54] hover:text-[#221F1B]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                Marcações
              </button>
              <button
                type="button"
                aria-pressed={previewMode === 'burned'}
                onClick={() => setPreviewMode('burned')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  previewMode === 'burned'
                    ? 'bg-[#FAF8F4] text-[#1C4034] shadow-xs'
                    : 'text-[#635D54] hover:text-[#221F1B]'
                }`}
              >
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                Prévia tarjada
              </button>
            </div>

            <div className="flex items-center gap-1.5 text-xs">
              <SquareDashedMousePointer className="w-3.5 h-3.5 text-[#265344]" aria-hidden="true" />
              <label htmlFor="pdf-manual-cat" className="text-[#635D54] hidden sm:inline">
                Caixa manual:
              </label>
              <select
                id="pdf-manual-cat"
                value={manualCategory}
                onChange={(e) => setManualCategory(e.target.value as LegalRedactionCategory)}
                className="rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2 py-1 text-xs text-[#221F1B] cursor-pointer"
              >
                {MANUAL_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-1.5 py-0.5">
              <button
                type="button"
                aria-label="Reduzir zoom"
                onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.2).toFixed(2)))}
                className="p-1 text-[#635D54] hover:text-[#221F1B] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="text-[11px] font-mono tabular-nums text-[#4F4A42] min-w-[40px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Aumentar zoom"
                onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.2).toFixed(2)))}
                className="p-1 text-[#635D54] hover:text-[#221F1B] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Technical Transparency & Drawing Hint Strip */}
        <div className="px-4 py-2 border-b border-[#EFE9DD] bg-[#FAF8F4] flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#5B554C] shrink-0">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#1C4034]">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {UI_LEGAL_NOTICES.pdfIrreversibleOutputLabel}
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#635D54]">
            <MousePointerClick className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Arraste sobre a página para desenhar uma tarja manual · Clique em uma marcação para alternar
          </span>
        </div>

        {/* Scrolled Paper Canvas Surface */}
        <div className="flex-1 min-h-0 overflow-auto doc-scroll bg-[#EFEAE0] p-5 flex flex-col items-center gap-4">
          {!analysis.hasTextLayer && (
            <div className="w-full max-w-3xl rounded-xl bg-[#FBF2E6] border border-[#DEB98A] px-3.5 py-2 text-xs text-[#7A440A] flex items-center gap-2">
              <FileWarning className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Este PDF não possui camada textual extraível (imagem digitalizada). Desenhe caixas de
                tarja manual sobre os dados sensíveis antes de exportar.
              </span>
            </div>
          )}

          {renderError ? (
            <div className="rounded-xl bg-[#FBF0ED] border border-[#E8C5BC] px-4 py-3 text-xs text-[#7A2E20]">
              {renderError}
            </div>
          ) : (
            <div
              className="relative bg-white shadow-md border border-[#D9D0C0] select-none"
              style={{
                width: canvasDims.w > 0 ? `${canvasDims.w}px` : undefined,
                height: canvasDims.h > 0 ? `${canvasDims.h}px` : undefined,
              }}
            >
              <canvas ref={canvasRef} className="block" />

              {/* Interactive Overlay for Box Toggling & Manual Drag Drawing */}
              <div
                ref={overlayRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="absolute inset-0 cursor-crosshair"
              >
                {previewMode === 'annotated' &&
                  pageBoxes.map((box) => {
                    const isSelected = selectedBoxId === box.id;
                    return (
                      <button
                        key={box.id}
                        type="button"
                        data-pdf-box-btn="true"
                        title={`${box.manual ? 'Tarja manual' : box.matchedText} — clique para ${
                          box.approved ? 'deixar visível' : 'ocultar'
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedBoxId(box.id);
                          onToggleBox(box.id);
                        }}
                        style={{
                          left: `${box.rect.x * 100}%`,
                          top: `${box.rect.y * 100}%`,
                          width: `${box.rect.width * 100}%`,
                          height: `${box.rect.height * 100}%`,
                        }}
                        className={`absolute flex items-center justify-center overflow-hidden rounded-[2px] transition-all cursor-pointer ${
                          box.approved
                            ? isSelected
                              ? 'bg-[#171A18]/85 border-2 border-[#265344] text-[#F4F0E8]'
                              : 'bg-[#171A18]/78 border border-[#44524A] text-[#F4F0E8]'
                            : 'bg-[#FAF8F4]/35 border border-dashed border-[#8A2F1F] text-[#8A2F1F]'
                        }`}
                      >
                        <span className="px-1 text-[9px] font-mono font-semibold truncate pointer-events-none">
                          {box.approved
                            ? box.shortTag || SHORT_PDF_LEGAL_TAGS[box.category]
                            : 'Visível'}
                        </span>
                      </button>
                    );
                  })}

                {draftRect && (
                  <div
                    style={{
                      left: `${draftRect.x * 100}%`,
                      top: `${draftRect.y * 100}%`,
                      width: `${draftRect.width * 100}%`,
                      height: `${draftRect.height * 100}%`,
                    }}
                    className="absolute bg-[#265344]/25 border-2 border-[#265344] pointer-events-none"
                  />
                )}
              </div>

              {renderingPage && (
                <div className="absolute inset-0 bg-[#FAF8F4]/60 flex items-center justify-center text-xs font-medium text-[#221F1B]">
                  Renderizando página {currentPage + 1}...
                </div>
              )}
            </div>
          )}

          {/* Archival DSpace Preservation Footer Note */}
          <div className="w-full max-w-3xl rounded-xl bg-[#FAF8F4] border border-[#E2DACB] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#5B554C] flex items-start gap-2">
            <Info className="w-4 h-4 text-[#265344] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <span>{UI_LEGAL_NOTICES.pdfArchivalNota}</span>
              {pageMeta && pageMeta.linkAnnotationsCount > 0 && (
                <span className="block mt-1 font-mono text-[11px] text-[#4F4A42]">
                  Links clicáveis detectados nesta página: {pageMeta.linkAnnotationsCount} (todos
                  serão removidos na reconstrução irreversível).
                </span>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
