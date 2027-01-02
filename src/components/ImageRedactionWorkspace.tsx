import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  MousePointerClick,
  ScanText,
  ShieldCheck,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildSanitizedImageFileName,
  burnImageRedactionsToCanvas,
  countImageBoxesBySource,
  IMAGE_EXIF_REMOVAL_ATTESTATION,
  IMAGE_REDACTION_CATEGORIES,
  IMAGE_REDACTION_CATEGORY_LIST,
  normalizeImageRect,
  rectToPixelBounds,
  runLocalOcrOnImageSession,
  type ImageOcrProgress,
  type ImageRedactionBox,
  type ImageRedactionCategory,
  type ImageRedactionVisualMode,
  type ImageRotationDirection,
  type ImageSessionInfo,
  type NormalizedImageRect,
} from '../utils/memoriaVivaImageRedactor';
import type { RedactionProfile } from '../utils/memoriaVivaXlsxRedactor';

interface ImageRedactionWorkspaceProps {
  session: ImageSessionInfo;
  boxes: ImageRedactionBox[];
  canUndo: boolean;
  sidebarOpen: boolean;
  profile: RedactionProfile;
  auxDiscenteNamesText: string;
  auxDocenteNamesText: string;
  parsedAuxDiscenteNames: string[];
  parsedAuxDocenteNames: string[];
  onChangeAuxDiscenteNamesText: (text: string) => void;
  onAddBox: (
    rect: NormalizedImageRect,
    category: ImageRedactionCategory,
    visualMode: ImageRedactionVisualMode,
    showLegend: boolean
  ) => void;
  onAddOcrBoxes: (ocrBoxes: ImageRedactionBox[]) => void;
  onUpdateBox: (
    boxId: string,
    patch: Partial<Pick<ImageRedactionBox, 'rect' | 'category' | 'visualMode' | 'showLegend'>>
  ) => void;
  onDeleteBox: (boxId: string) => void;
  onUndo: () => void;
  onClearAll: () => void;
  onRotateImage: (direction: ImageRotationDirection) => Promise<void>;
  onOpenExport: () => void;
}

type PreviewMode = 'edit' | 'burned';
type ZoomMode = 'fit' | 'manual';
type ResizeHandle = 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface ActiveTransform {
  boxId: string;
  handle: ResizeHandle;
  startClientX: number;
  startClientY: number;
  startRect: NormalizedImageRect;
  stageWidth: number;
  stageHeight: number;
}

interface OcrFeedbackBanner {
  tone: 'success' | 'info' | 'warning';
  message: string;
}

const MIN_NORM_SIZE = 0.008;

function applyBoxTransform(
  start: NormalizedImageRect,
  handle: ResizeHandle,
  dx: number,
  dy: number
): NormalizedImageRect {
  if (handle === 'move') {
    const nextX = Math.max(0, Math.min(1 - start.width, start.x + dx));
    const nextY = Math.max(0, Math.min(1 - start.height, start.y + dy));
    return normalizeImageRect({
      x: nextX,
      y: nextY,
      width: start.width,
      height: start.height,
    });
  }

  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (handle.includes('w')) {
    left = Math.max(0, Math.min(right - MIN_NORM_SIZE, start.x + dx));
  }
  if (handle.includes('e')) {
    right = Math.min(1, Math.max(left + MIN_NORM_SIZE, start.x + start.width + dx));
  }
  if (handle.includes('n')) {
    top = Math.max(0, Math.min(bottom - MIN_NORM_SIZE, start.y + dy));
  }
  if (handle.includes('s')) {
    bottom = Math.min(1, Math.max(top + MIN_NORM_SIZE, start.y + start.height + dy));
  }

  return normalizeImageRect({
    x: left,
    y: top,
    width: Math.max(MIN_NORM_SIZE, right - left),
    height: Math.max(MIN_NORM_SIZE, bottom - top),
  });
}

const RESIZE_HANDLES: Array<{
  handle: Exclude<ResizeHandle, 'move'>;
  positionClass: string;
  cursorClass: string;
  label: string;
}> = [
  { handle: 'nw', positionClass: '-top-1.5 -left-1.5', cursorClass: 'cursor-nwse-resize', label: 'Redimensionar canto superior esquerdo' },
  { handle: 'n', positionClass: '-top-1.5 left-1/2 -translate-x-1/2', cursorClass: 'cursor-ns-resize', label: 'Redimensionar borda superior' },
  { handle: 'ne', positionClass: '-top-1.5 -right-1.5', cursorClass: 'cursor-nesw-resize', label: 'Redimensionar canto superior direito' },
  { handle: 'e', positionClass: 'top-1/2 -right-1.5 -translate-y-1/2', cursorClass: 'cursor-ew-resize', label: 'Redimensionar borda direita' },
  { handle: 'se', positionClass: '-bottom-1.5 -right-1.5', cursorClass: 'cursor-nwse-resize', label: 'Redimensionar canto inferior direito' },
  { handle: 's', positionClass: '-bottom-1.5 left-1/2 -translate-x-1/2', cursorClass: 'cursor-ns-resize', label: 'Redimensionar borda inferior' },
  { handle: 'sw', positionClass: '-bottom-1.5 -left-1.5', cursorClass: 'cursor-nesw-resize', label: 'Redimensionar canto inferior esquerdo' },
  { handle: 'w', positionClass: 'top-1/2 -left-1.5 -translate-y-1/2', cursorClass: 'cursor-ew-resize', label: 'Redimensionar borda esquerda' },
];

export function ImageRedactionWorkspace({
  session,
  boxes,
  canUndo,
  sidebarOpen,
  profile,
  auxDiscenteNamesText,
  parsedAuxDiscenteNames,
  parsedAuxDocenteNames,
  onChangeAuxDiscenteNamesText,
  onAddBox,
  onAddOcrBoxes,
  onUpdateBox,
  onDeleteBox,
  onUndo,
  onClearAll,
  onRotateImage,
  onOpenExport,
}: ImageRedactionWorkspaceProps) {
  const [activeCategory, setActiveCategory] = useState<ImageRedactionCategory>('MINOR_IMAGE');
  const [activeVisualMode, setActiveVisualMode] = useState<ImageRedactionVisualMode>('opaque');
  const [activeShowLegend, setActiveShowLegend] = useState<boolean>(true);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('edit');
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit');
  const [manualZoom, setManualZoom] = useState<number>(1);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 900, h: 620 });

  // Estado de rotação e OCR 100% local
  const [rotating, setRotating] = useState(false);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<ImageOcrProgress | null>(null);
  const [ocrBanner, setOcrBanner] = useState<OcrFeedbackBanner | null>(null);

  // Estado de desenho por arraste (nova tarja)
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  // Estado de redimensionamento/movimentação de tarja selecionada
  const [activeTransform, setActiveTransform] = useState<ActiveTransform | null>(null);
  const [liveTransformRect, setLiveTransformRect] = useState<NormalizedImageRect | null>(null);

  const stageViewportRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const burnedCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Limpar aviso de OCR ao trocar de arquivo de imagem
  useEffect(() => {
    setOcrBanner(null);
    setOcrProgress(null);
  }, [session.originalSha256]);

  // Medir container para cálculo fiel de "Ajustar à tela"
  useEffect(() => {
    const el = stageViewportRef.current;
    if (!el) return;
    const measure = () => {
      setStageSize({
        w: Math.max(240, el.clientWidth - 40),
        h: Math.max(220, el.clientHeight - 40),
      });
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [sidebarOpen]);

  // Limpar seleção se a caixa selecionada for removida
  useEffect(() => {
    if (selectedBoxId && !boxes.some((b) => b.id === selectedBoxId)) {
      setSelectedBoxId(null);
    }
  }, [boxes, selectedBoxId]);

  // Atalhos de teclado: Ctrl+Z (Desfazer) e Delete/Backspace (Excluir tarja selecionada)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isEditable) return;

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (canUndo) {
          e.preventDefault();
          onUndo();
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedBoxId) {
        e.preventDefault();
        onDeleteBox(selectedBoxId);
        setSelectedBoxId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canUndo, onUndo, selectedBoxId, onDeleteBox]);

  const fitScale = useMemo(() => {
    const sw = stageSize.w / Math.max(1, session.widthPx);
    const sh = stageSize.h / Math.max(1, session.heightPx);
    return Math.max(0.1, Math.min(1, sw, sh));
  }, [stageSize.w, stageSize.h, session.widthPx, session.heightPx]);

  const effectiveScale = zoomMode === 'fit' ? fitScale : manualZoom;
  const displayWidth = Math.max(1, Math.round(session.widthPx * effectiveScale));
  const displayHeight = Math.max(1, Math.round(session.heightPx * effectiveScale));

  const sourceCounts = useMemo(() => countImageBoxesBySource(boxes), [boxes]);

  // Renderizar prévia queimada em <canvas> quando previewMode === 'burned'
  useEffect(() => {
    if (previewMode !== 'burned') return;
    const canvas = burnedCanvasRef.current;
    if (!canvas) return;
    let cancelled = false;

    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled) return;
      const previewScale = Math.min(1, 1800 / Math.max(session.widthPx, session.heightPx));
      const cw = Math.max(1, Math.round(session.widthPx * previewScale));
      const ch = Math.max(1, Math.round(session.heightPx * previewScale));
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, cw, ch);
      burnImageRedactionsToCanvas(ctx, cw, ch, boxes);
    };
    img.src = session.previewObjectUrl;

    return () => {
      cancelled = true;
    };
  }, [previewMode, session.previewObjectUrl, session.widthPx, session.heightPx, boxes]);

  const selectedBox = useMemo(
    () => boxes.find((b) => b.id === selectedBoxId) ?? null,
    [boxes, selectedBoxId]
  );

  const sanitizedPreviewName = useMemo(
    () =>
      buildSanitizedImageFileName(session.fileName, profile, session.outputFormat, {
        discenteNames: parsedAuxDiscenteNames,
        preservedDocenteNames: parsedAuxDocenteNames,
      }),
    [session.fileName, session.outputFormat, profile, parsedAuxDiscenteNames, parsedAuxDocenteNames]
  );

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
    if (e.button !== 0 || previewMode === 'burned' || rotating || ocrRunning) return;
    if ((e.target as HTMLElement).closest('[data-img-box-control="true"]')) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    setSelectedBoxId(null);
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

    const minPxW = width * session.widthPx;
    const minPxH = height * session.heightPx;
    if (minPxW >= 6 && minPxH >= 6 && width >= 0.004 && height >= 0.004) {
      const effectiveLegend =
        activeVisualMode === 'opaque' &&
        IMAGE_REDACTION_CATEGORIES[activeCategory].supportsLegend &&
        activeShowLegend;
      onAddBox({ x, y, width, height }, activeCategory, activeVisualMode, effectiveLegend);
    }
  };

  // Início de redimensionamento ou movimentação de uma tarja existente
  const startBoxTransform = (
    e: ReactPointerEvent<HTMLElement>,
    box: ImageRedactionBox,
    handle: ResizeHandle
  ) => {
    if (e.button !== 0 || previewMode === 'burned' || rotating || ocrRunning) return;
    e.stopPropagation();
    const el = overlayRef.current;
    if (!el) return;
    const bounds = el.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;

    setSelectedBoxId(box.id);
    setActiveCategory(box.category);
    setActiveVisualMode(box.visualMode);
    if (IMAGE_REDACTION_CATEGORIES[box.category].supportsLegend) {
      setActiveShowLegend(box.showLegend);
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveTransform({
      boxId: box.id,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect: box.rect,
      stageWidth: bounds.width,
      stageHeight: bounds.height,
    });
    setLiveTransformRect(box.rect);
  };

  const handleBoxTransformMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (!activeTransform) return;
    e.stopPropagation();
    const dx = (e.clientX - activeTransform.startClientX) / activeTransform.stageWidth;
    const dy = (e.clientY - activeTransform.startClientY) / activeTransform.stageHeight;
    const nextRect = applyBoxTransform(
      activeTransform.startRect,
      activeTransform.handle,
      dx,
      dy
    );
    setLiveTransformRect(nextRect);
  };

  const handleBoxTransformEnd = (e: ReactPointerEvent<HTMLElement>) => {
    if (!activeTransform) return;
    e.stopPropagation();
    const { boxId, startRect } = activeTransform;
    const finalRect = liveTransformRect;
    setActiveTransform(null);
    setLiveTransformRect(null);

    if (
      finalRect &&
      (Math.abs(finalRect.x - startRect.x) > 0.0005 ||
        Math.abs(finalRect.y - startRect.y) > 0.0005 ||
        Math.abs(finalRect.width - startRect.width) > 0.0005 ||
        Math.abs(finalRect.height - startRect.height) > 0.0005)
    ) {
      onUpdateBox(boxId, { rect: finalRect });
    }
  };

  const handleRotateClick = async (direction: ImageRotationDirection) => {
    if (rotating || ocrRunning) return;
    setRotating(true);
    try {
      await onRotateImage(direction);
      setOcrBanner(null);
    } finally {
      setRotating(false);
    }
  };

  const handleRunLocalOcr = async () => {
    if (ocrRunning || rotating) return;
    setOcrRunning(true);
    setOcrBanner(null);
    setPreviewMode('edit');
    setOcrProgress({
      status: 'initializing',
      label: 'Iniciando OCR 100% local (português)...',
      progress: 0.05,
    });

    try {
      const result = await runLocalOcrOnImageSession(session, {
        defaultVisualMode: activeVisualMode,
        defaultShowLegend: activeShowLegend,
        onProgress: (info) => setOcrProgress(info),
      });

      if (result.boxes.length === 0) {
        setOcrBanner({
          tone: 'info',
          message:
            'Nenhum texto sensível detectado automaticamente — use o tarjamento manual sobre rostos ou dados visíveis.',
        });
      } else {
        onAddOcrBoxes(result.boxes);
        setSelectedBoxId(result.boxes[0].id);
        const colNote =
          result.detectedColumns.length > 0
            ? ` (colunas sensíveis: ${result.detectedColumns.join(', ')})`
            : '';
        setOcrBanner({
          tone: 'success',
          message: `OCR Local detectou ${result.boxes.length} área(s) sensível(is)${colNote}. Revise, redimensione ou exclua falsos positivos antes de aplicar o tarjamento irreversível.`,
        });
      }
    } catch {
      setOcrBanner({
        tone: 'warning',
        message:
          'Não foi possível carregar o modelo OCR local (verifique a conexão inicial para cache do idioma português ou continue no modo offline) — o tarjamento manual permanece 100% funcional.',
      });
    } finally {
      setOcrRunning(false);
      setOcrProgress(null);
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

  const handleZoomStep = (delta: number) => {
    const base = zoomMode === 'fit' ? fitScale : manualZoom;
    const next = Math.max(0.2, Math.min(4, Number((base + delta).toFixed(2))));
    setZoomMode('manual');
    setManualZoom(next);
  };

  const activeCategorySpec = IMAGE_REDACTION_CATEGORIES[activeCategory];

  return (
    <div
      className={`h-full grid grid-cols-1 gap-4 min-h-0 ${
        sidebarOpen ? 'lg:grid-cols-[360px_minmax(0,1fr)]' : 'lg:grid-cols-1'
      }`}
    >
      {/* Left Archival Tool & Marked Areas Panel */}
      {sidebarOpen && (
        <aside
          aria-label="Controles de tarjamento irreversível de imagem"
          className="h-full min-h-0 flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#E2DACB] overflow-hidden"
        >
          {/* Counter & Native Specs Header */}
          <div className="px-4 py-3 border-b border-[#EAE3D6] bg-[#F5F1E9] shrink-0 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#1E2421]">
                Tarjamento visual irreversível
              </h2>
              <span
                data-testid="image-redaction-count"
                className="text-xs font-mono font-semibold text-[#1E4635] tabular-nums"
              >
                {boxes.length} {boxes.length === 1 ? 'área marcada' : 'áreas marcadas'}
              </span>
            </div>
            <div
              data-testid="image-native-dimensions"
              className="text-[11px] font-mono text-[#5B554C] tabular-nums flex flex-wrap items-center justify-between gap-1"
            >
              <span>
                {session.widthPx} × {session.heightPx} px (nativo) · .{session.sourceFormat} → .
                {session.outputFormat}
                {session.rotationDegrees ? ` · ${session.rotationDegrees}°` : ''}
              </span>
              {boxes.length > 0 && (
                <span className="text-[10.5px] text-[#1C4034]">
                  {sourceCounts.ocrCount} OCR · {sourceCounts.manualCount} manual
                </span>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto doc-scroll p-3.5 space-y-4 text-xs">
            {/* Tool Configuration for Next / Selected Box */}
            <section aria-label="Configuração da próxima tarja" className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="image-redaction-category"
                  className="block font-semibold text-[#1E2421]"
                >
                  Categoria e fundamentação legal
                </label>
                <select
                  id="image-redaction-category"
                  value={activeCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value as ImageRedactionCategory;
                    setActiveCategory(nextCat);
                    if (selectedBox) {
                      onUpdateBox(selectedBox.id, {
                        category: nextCat,
                        showLegend:
                          selectedBox.visualMode === 'opaque' &&
                          IMAGE_REDACTION_CATEGORIES[nextCat].supportsLegend
                            ? activeShowLegend
                            : false,
                      });
                    }
                  }}
                  className="w-full rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-2 text-xs text-[#1E2421] focus:outline-none focus:border-[#1E4635] cursor-pointer"
                >
                  {IMAGE_REDACTION_CATEGORY_LIST.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Visual Mode Segmented Control */}
              <div className="space-y-1.5">
                <span className="block font-semibold text-[#1E2421]">
                  Modo visual da área marcada
                </span>
                <div
                  role="group"
                  aria-label="Modo visual de tarjamento"
                  className="grid grid-cols-2 gap-1 rounded-xl bg-[#EAE4D7] p-1"
                >
                  <button
                    type="button"
                    aria-pressed={activeVisualMode === 'opaque'}
                    onClick={() => {
                      setActiveVisualMode('opaque');
                      if (selectedBox) {
                        onUpdateBox(selectedBox.id, {
                          visualMode: 'opaque',
                          showLegend:
                            IMAGE_REDACTION_CATEGORIES[selectedBox.category].supportsLegend &&
                            activeShowLegend,
                        });
                      }
                    }}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      activeVisualMode === 'opaque'
                        ? 'bg-[#FAF8F4] text-[#1E2421] shadow-xs'
                        : 'text-[#635D54] hover:text-[#1E2421]'
                    }`}
                  >
                    Tarja Opaca
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeVisualMode === 'pixelate'}
                    onClick={() => {
                      setActiveVisualMode('pixelate');
                      if (selectedBox) {
                        onUpdateBox(selectedBox.id, {
                          visualMode: 'pixelate',
                          showLegend: false,
                        });
                      }
                    }}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      activeVisualMode === 'pixelate'
                        ? 'bg-[#FAF8F4] text-[#1E2421] shadow-xs'
                        : 'text-[#635D54] hover:text-[#1E2421]'
                    }`}
                  >
                    Pixelização
                  </button>
                </div>
                <p className="text-[11px] text-[#5B554C] leading-snug">
                  {activeVisualMode === 'opaque'
                    ? 'Tarja Opaca Preta/Ardósia (padrão arquivístico recomendado).'
                    : 'Pixelização Irreversível em mosaico grosso por média de blocos.'}
                </p>
              </div>

              {/* Optional Normative Legend Checkbox */}
              {activeVisualMode === 'opaque' && activeCategorySpec.supportsLegend && (
                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={activeShowLegend}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setActiveShowLegend(next);
                      if (selectedBox && selectedBox.visualMode === 'opaque') {
                        onUpdateBox(selectedBox.id, { showLegend: next });
                      }
                    }}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#1E4635] shrink-0 cursor-pointer"
                  />
                  <span className="text-[11.5px] leading-snug text-[#26231F]">
                    Exibir legenda normativa dentro da tarja (ocultada automaticamente em áreas
                    pequenas)
                  </span>
                </label>
              )}
            </section>

            {/* Unified Editable Marked Areas List (OCR Local + Manual) */}
            <section
              aria-label="Lista de áreas marcadas para tarjamento"
              className="pt-3 border-t border-[#EAE3D6] space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-[#1E2421]">
                  Áreas tarjadas ({boxes.length})
                </h3>
                {boxes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setSelectedBoxId(null);
                    }}
                    className="text-[11px] font-medium text-[#8A2F1F] hover:underline cursor-pointer"
                  >
                    Limpar todas
                  </button>
                )}
              </div>

              {boxes.length === 0 ? (
                <div className="rounded-xl bg-[#F5F1E9] border border-[#E6DFD2] p-3 text-[11.5px] text-[#5B554C] leading-relaxed">
                  Use <strong>Detectar Dados Sensíveis (OCR Local)</strong> para documentos
                  escaneados ou arraste diretamente sobre a imagem para tarjar rostos, assinaturas
                  ou dados visíveis.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto doc-scroll pr-0.5">
                  {boxes.map((box, index) => {
                    const spec = IMAGE_REDACTION_CATEGORIES[box.category];
                    const px = rectToPixelBounds(box.rect, session.widthPx, session.heightPx);
                    const isSelected = box.id === selectedBoxId;
                    const isOcr = box.source === 'ocr';
                    return (
                      <div
                        key={box.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          setSelectedBoxId(box.id);
                          setActiveCategory(box.category);
                          setActiveVisualMode(box.visualMode);
                          if (spec.supportsLegend) setActiveShowLegend(box.showLegend);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedBoxId(box.id);
                          }
                        }}
                        className={`rounded-xl border px-2.5 py-2 transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-[#EEF4F0] border-[#1E4635]/60'
                            : 'bg-[#FAF8F4] border-[#EAE3D6] hover:border-[#CFC6B6]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#1E2421]">
                              <span className="font-mono text-[#1E4635] shrink-0">
                                #{index + 1}
                              </span>
                              <span className="truncate">{spec.shortLabel}</span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] font-mono text-[#5B554C]">
                              <span
                                className={
                                  isOcr
                                    ? 'font-sans font-semibold text-[#1E4635]'
                                    : 'font-sans font-medium text-[#6B645A]'
                                }
                              >
                                {isOcr ? 'OCR Local' : 'Manual'}
                              </span>
                              <span>·</span>
                              <span>
                                {box.visualMode === 'pixelate' ? 'Pixelização' : 'Tarja opaca'}
                              </span>
                              <span>·</span>
                              <span>
                                {px.width}×{px.height} px
                              </span>
                            </div>
                            {isOcr && box.ocrReason && (
                              <div className="mt-0.5 text-[10px] text-[#4A534E] truncate">
                                {box.ocrReason}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-label={`Excluir tarja #${index + 1}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteBox(box.id);
                              if (selectedBoxId === box.id) setSelectedBoxId(null);
                            }}
                            className="p-1 rounded-md text-[#8A2F1F] hover:bg-[#F5E0DA] shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Optional Civil Name Sanitizer for Exported Filename */}
            <section
              aria-label="Sanitização do nome do arquivo exportado"
              className="pt-3 border-t border-[#EAE3D6] space-y-2"
            >
              <label
                htmlFor="image-filename-discentes"
                className="block font-semibold text-[#1E2421]"
              >
                Remover nome civil do nome do arquivo (opcional)
              </label>
              <textarea
                id="image-filename-discentes"
                rows={2}
                value={auxDiscenteNamesText}
                onChange={(e) => onChangeAuxDiscenteNamesText(e.target.value)}
                placeholder="Ex.: Maria Clara Silva (1 nome por linha)"
                className="w-full rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1.5 text-xs text-[#1E2421] placeholder:text-[#968E80] focus:outline-none focus:border-[#1E4635] resize-y"
              />
              <div className="rounded-lg bg-[#F5F1E9] border border-[#E2DACB] px-2.5 py-1.5 text-[10.5px] font-mono text-[#4A534E] leading-relaxed">
                <span className="text-[#6B645A] block text-[10px] font-sans">
                  Arquivo de saída:
                </span>
                <span className="text-[#1E4635] font-medium break-all">{sanitizedPreviewName}</span>
              </div>
            </section>

            {/* EXIF/GPS Sanitization Guarantee */}
            <div className="rounded-xl bg-[#EAF1EC] border border-[#C5DAD0] p-3 space-y-1 text-[11px] leading-relaxed text-[#1C4034]">
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Higienização integral de metadados
              </div>
              <p>
                {IMAGE_EXIF_REMOVAL_ATTESTATION} via HTML5 Canvas em resolução nativa (OCR WASM
                100% local, sem envio a servidores externos).
              </p>
            </div>
          </div>
        </aside>
      )}

      {/* Main Interactive Image Stage */}
      <section
        aria-label="Editor visual de tarjamento irreversível de imagem"
        className="h-full min-h-0 flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#E2DACB] overflow-hidden"
      >
        {/* Top Editor Control Bar */}
        <div className="px-4 py-2 border-b border-[#EAE3D6] bg-[#F5F1E9] flex flex-wrap items-center justify-between gap-2 shrink-0">
          {/* Rotation + Local OCR Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              role="group"
              aria-label="Rotação da imagem em resolução nativa"
              className="inline-flex items-center gap-1"
            >
              <button
                type="button"
                aria-label="Girar imagem 90° à esquerda"
                disabled={rotating || ocrRunning}
                onClick={() => void handleRotateClick('ccw')}
                className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1 text-xs font-medium text-[#1E2421] hover:border-[#B9AE9B] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
              >
                ↺ Girar 90°
              </button>
              <button
                type="button"
                aria-label="Girar imagem 90° à direita"
                disabled={rotating || ocrRunning}
                onClick={() => void handleRotateClick('cw')}
                className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1 text-xs font-medium text-[#1E2421] hover:border-[#B9AE9B] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
              >
                ↻ Girar 90°
              </button>
            </div>

            <button
              type="button"
              disabled={ocrRunning || rotating}
              onClick={() => void handleRunLocalOcr()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#EAF1EC] border border-[#BFD5C9] px-2.5 py-1 text-xs font-semibold text-[#1E4635] hover:bg-[#DCE8E0] disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {ocrRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <ScanText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              {ocrRunning ? 'Analisando OCR Local...' : 'Detectar Dados Sensíveis (OCR Local)'}
            </button>
          </div>

          {/* Zoom, View Mode, Undo & Primary Apply CTA */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center gap-0.5 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-1 py-0.5">
              <button
                type="button"
                aria-label="Reduzir zoom da imagem"
                onClick={() => handleZoomStep(-0.2)}
                className="p-1 text-[#635D54] hover:text-[#1E2421] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="px-1 text-[11px] font-mono tabular-nums text-[#4F4A42] min-w-[40px] text-center">
                {Math.round(effectiveScale * 100)}%
              </span>
              <button
                type="button"
                aria-label="Aumentar zoom da imagem"
                onClick={() => handleZoomStep(0.2)}
                className="p-1 text-[#635D54] hover:text-[#1E2421] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              aria-pressed={zoomMode === 'fit'}
              onClick={() => setZoomMode('fit')}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                zoomMode === 'fit'
                  ? 'bg-[#EAF1EC] border-[#BFD5C9] text-[#1C4034]'
                  : 'bg-[#FAF8F4] border-[#DDD4C4] text-[#4F4A42] hover:border-[#B9AE9B]'
              }`}
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              Ajustar à tela
            </button>

            <button
              type="button"
              aria-pressed={zoomMode === 'manual' && Math.abs(manualZoom - 1) < 0.01}
              onClick={() => {
                setZoomMode('manual');
                setManualZoom(1);
              }}
              className={`rounded-lg border px-2 py-1 text-xs font-mono tabular-nums font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                zoomMode === 'manual' && Math.abs(manualZoom - 1) < 0.01
                  ? 'bg-[#EAF1EC] border-[#BFD5C9] text-[#1C4034]'
                  : 'bg-[#FAF8F4] border-[#DDD4C4] text-[#4F4A42] hover:border-[#B9AE9B]'
              }`}
            >
              100%
            </button>

            <div className="inline-flex rounded-lg bg-[#EAE4D7] p-0.5 gap-0.5">
              <button
                type="button"
                aria-pressed={previewMode === 'edit'}
                onClick={() => setPreviewMode('edit')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  previewMode === 'edit'
                    ? 'bg-[#FAF8F4] text-[#1E2421] shadow-xs'
                    : 'text-[#635D54] hover:text-[#1E2421]'
                }`}
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                Edição
              </button>
              <button
                type="button"
                aria-pressed={previewMode === 'burned'}
                onClick={() => setPreviewMode('burned')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  previewMode === 'burned'
                    ? 'bg-[#FAF8F4] text-[#1E2421] shadow-xs'
                    : 'text-[#635D54] hover:text-[#1E2421]'
                }`}
              >
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                Prévia final
              </button>
            </div>

            <button
              type="button"
              disabled={!canUndo || ocrRunning}
              onClick={onUndo}
              title="Desfazer última ação (Ctrl+Z)"
              className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2 py-1 text-xs font-medium text-[#1E2421] hover:border-[#B9AE9B] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
              Desfazer
            </button>

            {selectedBox && (
              <button
                type="button"
                onClick={() => {
                  onDeleteBox(selectedBox.id);
                  setSelectedBoxId(null);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-[#FBF0ED] border border-[#E8C5BC] px-2 py-1 text-xs font-medium text-[#8A2F1F] hover:bg-[#F5E0DA] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Excluir tarja
              </button>
            )}

            <button
              type="button"
              disabled={boxes.length === 0 || ocrRunning}
              onClick={() => {
                onClearAll();
                setSelectedBoxId(null);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2 py-1 text-xs font-medium text-[#5B554C] hover:text-[#8A2F1F] hover:border-[#D9B6AE] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Limpar tarjas
            </button>

            <button
              type="button"
              disabled={rotating || ocrRunning}
              onClick={onOpenExport}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E4635] text-[#FBF9F4] px-3 py-1 text-xs font-semibold hover:bg-[#163628] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Aplicar Tarjamento Irreversível
            </button>
          </div>
        </div>

        {/* Drawing & OCR Orientation Guidance Strip */}
        <div className="px-4 py-1.5 border-b border-[#EFE9DD] bg-[#FAF8F4] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B554C] shrink-0">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#1C4034]">
            <SquareDashedMousePointer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Modo ativo: {activeCategorySpec.shortLabel} (
            {activeVisualMode === 'pixelate' ? 'Pixelização Irreversível' : 'Tarja Opaca'})
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#635D54]">
            <MousePointerClick className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Para documentos escaneados de lado, gire para a posição de leitura antes de rodar o OCR.
            Arraste para tarjar ou ajuste pelas alças da tarja selecionada.
          </span>
        </div>

        {/* Live Local OCR Progress Bar */}
        {ocrRunning && ocrProgress && (
          <div
            role="status"
            aria-live="polite"
            className="px-4 py-2 border-b border-[#D5E3DA] bg-[#EFF5F1] shrink-0 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-3 text-xs text-[#1C4034]">
              <span className="inline-flex items-center gap-2 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                {ocrProgress.label}
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums">
                {Math.round(ocrProgress.progress * 100)}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#D9E6DE] overflow-hidden">
              <div
                className="h-full bg-[#1E4635] transition-all duration-150"
                style={{ width: `${Math.max(4, Math.round(ocrProgress.progress * 100))}%` }}
              />
            </div>
          </div>
        )}

        {/* Non-blocking OCR Result / Fallback Banner */}
        {!ocrRunning && ocrBanner && (
          <div
            role={ocrBanner.tone === 'warning' ? 'alert' : 'status'}
            className={`px-4 py-2 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
              ocrBanner.tone === 'success'
                ? 'bg-[#EDF4EF] border-[#CBE0D3] text-[#1C4034]'
                : ocrBanner.tone === 'warning'
                  ? 'bg-[#FBF2E6] border-[#E4C7A1] text-[#6B3A08]'
                  : 'bg-[#F5F1E9] border-[#E2DACB] text-[#4F4A42]'
            }`}
          >
            <span className="inline-flex items-center gap-2 leading-snug">
              {ocrBanner.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#1E4635] shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              {ocrBanner.message}
            </span>
            <button
              type="button"
              aria-label="Fechar aviso do OCR local"
              onClick={() => setOcrBanner(null)}
              className="p-0.5 rounded hover:bg-black/5 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Scrollable Archival Lightbox Surface */}
        <div
          ref={stageViewportRef}
          className="flex-1 min-h-0 overflow-auto doc-scroll bg-[#EFEAE0] p-5 flex items-center justify-center"
        >
          <div
            data-testid="image-redaction-stage"
            data-box-count={boxes.length}
            data-preview-mode={previewMode}
            data-rotation={session.rotationDegrees ?? 0}
            className="relative bg-white shadow-md border border-[#D9D0C0] select-none shrink-0"
            style={{
              width: `${displayWidth}px`,
              height: `${displayHeight}px`,
            }}
          >
            {previewMode === 'burned' ? (
              <canvas
                ref={burnedCanvasRef}
                className="block w-full h-full"
                aria-label="Prévia da imagem com tarjamento irreversível aplicado"
              />
            ) : (
              <>
                <img
                  src={session.previewObjectUrl}
                  alt={`Imagem carregada: ${session.fileName}`}
                  draggable={false}
                  className="block w-full h-full object-contain pointer-events-none"
                />

                {/* Interactive Overlay for Box Drawing, Selection, Drag-Move & 8-Handle Resize */}
                <div
                  ref={overlayRef}
                  data-testid="image-redaction-overlay"
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  className="absolute inset-0 cursor-crosshair touch-none"
                >
                  {boxes.map((box, idx) => {
                    const spec = IMAGE_REDACTION_CATEGORIES[box.category];
                    const isSelected = box.id === selectedBoxId;
                    const renderedRect =
                      activeTransform?.boxId === box.id && liveTransformRect
                        ? liveTransformRect
                        : box.rect;
                    const boxDisplayW = renderedRect.width * displayWidth;
                    const boxDisplayH = renderedRect.height * displayHeight;
                    const canFitLegend =
                      box.visualMode === 'opaque' &&
                      box.showLegend &&
                      spec.supportsLegend &&
                      boxDisplayW >= 68 &&
                      boxDisplayH >= 20;

                    return (
                      <div
                        key={box.id}
                        data-img-box-control="true"
                        data-box-id={box.id}
                        style={{
                          left: `${renderedRect.x * 100}%`,
                          top: `${renderedRect.y * 100}%`,
                          width: `${renderedRect.width * 100}%`,
                          height: `${renderedRect.height * 100}%`,
                        }}
                        className="absolute"
                      >
                        <button
                          type="button"
                          aria-label={`Selecionar tarja #${idx + 1} (${spec.shortLabel})`}
                          aria-pressed={isSelected}
                          onPointerDown={(e) => startBoxTransform(e, box, 'move')}
                          onPointerMove={handleBoxTransformMove}
                          onPointerUp={handleBoxTransformEnd}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedBoxId(box.id);
                          }}
                          className={`w-full h-full flex items-center justify-center overflow-hidden rounded-[2px] transition-colors touch-none ${
                            isSelected ? 'cursor-move' : 'cursor-pointer'
                          } ${
                            box.visualMode === 'pixelate'
                              ? isSelected
                                ? 'bg-[#1E4635]/35 border-2 border-[#1E4635] backdrop-blur-[4px]'
                                : 'bg-[#2C3531]/30 border border-dashed border-[#1E2421] backdrop-blur-[3px]'
                              : isSelected
                                ? 'bg-[#151917]/92 border-2 border-[#9A5B25] text-[#F5F2EB]'
                                : box.source === 'ocr'
                                  ? 'bg-[#151917]/86 border border-[#4D7A66] text-[#F5F2EB]'
                                  : 'bg-[#151917]/88 border border-[#3E4843] text-[#F5F2EB]'
                          }`}
                        >
                          {canFitLegend ? (
                            <span className="px-1.5 text-[10px] font-mono font-semibold truncate pointer-events-none">
                              {spec.canvasLegend}
                            </span>
                          ) : box.visualMode === 'pixelate' &&
                            boxDisplayW >= 52 &&
                            boxDisplayH >= 18 ? (
                            <span className="px-1 text-[9.5px] font-mono font-semibold text-[#1E2421] bg-[#FAF8F4]/85 rounded-xs truncate pointer-events-none">
                              Mosaico #{idx + 1}
                            </span>
                          ) : null}
                        </button>

                        {/* 8-Point Resize Handles + Quick Delete when Selected */}
                        {isSelected && (
                          <>
                            {RESIZE_HANDLES.map(({ handle, positionClass, cursorClass, label }) => (
                              <span
                                key={handle}
                                role="slider"
                                tabIndex={-1}
                                aria-label={label}
                                aria-valuenow={Math.round(renderedRect.width * 100)}
                                data-img-box-control="true"
                                data-resize-handle={handle}
                                onPointerDown={(e) => startBoxTransform(e, box, handle)}
                                onPointerMove={handleBoxTransformMove}
                                onPointerUp={handleBoxTransformEnd}
                                className={`absolute ${positionClass} w-3 h-3 rounded-[2px] bg-[#FAF8F4] border-2 border-[#1E4635] shadow-xs touch-none ${cursorClass}`}
                              />
                            ))}

                            <button
                              type="button"
                              data-img-box-control="true"
                              aria-label={`Excluir tarja selecionada #${idx + 1}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteBox(box.id);
                                setSelectedBoxId(null);
                              }}
                              className="absolute -top-7 right-0 w-5 h-5 rounded-md bg-[#8A2F1F] text-[#FAF8F4] flex items-center justify-center shadow-sm hover:bg-[#6E2216] cursor-pointer z-10"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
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
                      className="absolute bg-[#1E4635]/25 border-2 border-[#1E4635] pointer-events-none"
                    />
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
