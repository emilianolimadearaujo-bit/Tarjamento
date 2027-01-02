import { useRef, useState, type ComponentProps } from 'react';
import type { PdfExportModal } from '../components/PdfExportModal';
import type { PdfRedactionWorkspace } from '../components/PdfRedactionWorkspace';
import {
  LEGAL_REDACTION_CATALOG,
  SHORT_PDF_LEGAL_TAGS,
  type LegalRedactionCategory,
} from '../utils/legalRedactionCatalog';
import {
  analyzePdfDocument,
  redactMemoriaVivaPdf,
  type NormalizedPdfRect,
  type PdfAnalysisResult,
  type PdfRedactionBox,
  type PdfRedactionDetailedResult,
} from '../utils/memoriaVivaPdfRedactor';
import type { RedactionProfile } from '../utils/memoriaVivaXlsxRedactor';
import { triggerDownload } from './useOfficeRedactionFlow';
import { auditPdfBinaryArtifact } from '../utils/pdfBinaryAudit';

export interface UsePdfRedactionFlowOptions {
  memoriaVivaProfile: RedactionProfile;
  preserveInstitutionalPhones: boolean;
  scrubMetadata: boolean;
  auxDiscenteNamesText: string;
  auxDocenteNamesText: string;
  parsedAuxDiscenteNames: string[];
  parsedAuxDocenteNames: string[];
  setAuxDiscenteNamesText: (text: string) => void;
  setAuxDocenteNamesText: (text: string) => void;
  setLoading: (loading: boolean) => void;
  setErrorMessage: (message: string | null) => void;
  setStatusNotice: (message: string | null) => void;
  clearOtherFlows: () => void;
}

export function usePdfRedactionFlow({
  memoriaVivaProfile,
  preserveInstitutionalPhones,
  scrubMetadata,
  auxDiscenteNamesText,
  auxDocenteNamesText,
  parsedAuxDiscenteNames,
  parsedAuxDocenteNames,
  setAuxDiscenteNamesText,
  setAuxDocenteNamesText,
  setLoading,
  setErrorMessage,
  setStatusNotice,
  clearOtherFlows,
}: UsePdfRedactionFlowOptions) {
  // Isolated PDF irreversible redaction state
  const [pdfSession, setPdfSession] = useState<PdfAnalysisResult | null>(null);
  const [pdfBoxes, setPdfBoxes] = useState<PdfRedactionBox[]>([]);
  const [pdfDpi, setPdfDpi] = useState<number>(200);
  const [pdfReanalyzing, setPdfReanalyzing] = useState<boolean>(false);
  const [pdfExportModalOpen, setPdfExportModalOpen] = useState<boolean>(false);
  const [pdfVerifying, setPdfVerifying] = useState<boolean>(false);
  const [pdfProgress, setPdfProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [pdfExportResult, setPdfExportResult] =
    useState<PdfRedactionDetailedResult | null>(null);
  const [pdfExportError, setPdfExportError] = useState<string | null>(null);

  const pdfExportRunIdRef = useRef<number>(0);

  const clearPdfFlow = () => {
    setPdfSession(null);
    setPdfBoxes([]);
    setPdfExportModalOpen(false);
    setPdfExportResult(null);
    setPdfExportError(null);
  };

  // Step 1 of PDF export: open mandatory human review modal BEFORE burning
  const handleOpenPdfExport = () => {
    if (!pdfSession) return;
    pdfExportRunIdRef.current++;
    setPdfVerifying(false);
    setPdfExportError(null);
    setPdfExportResult(null);
    setPdfProgress(null);
    setPdfExportModalOpen(true);
  };

  // Step 2 of PDF export: triggered explicitly when researcher clicks "Gerar PDF Tarjado"
  const handleRunPdfBurn = () => {
    if (!pdfSession) return;
    if (!pdfSession.hasTextLayer) {
      const approvedBoxes = pdfBoxes.filter((b) => b.approved);
      const pagesWithBox = new Set(approvedBoxes.map((b) => b.pageIndex));
      const missingPages: number[] = [];
      for (let i = 0; i < pdfSession.pageCount; i++) {
        if (!pagesWithBox.has(i)) missingPages.push(i + 1);
      }
      if (missingPages.length > 0) {
        setPdfExportError(
          `PDF sem camada de texto (digitalizado). Para exportar, e necessario ao menos uma tarja aprovada em cada pagina. Paginas sem tarja: ${missingPages.join(', ')}.`
        );
        return;
      }
    }
    const runId = ++pdfExportRunIdRef.current;
    const plannedRasterPages = new Set(
      pdfBoxes.filter((b) => b.approved).map((b) => b.pageIndex)
    ).size;
    setPdfVerifying(true);
    setPdfExportError(null);
    setPdfExportResult(null);
    setPdfProgress({ current: 1, total: Math.max(1, plannedRasterPages) });

    void (async () => {
      try {
        const res = await redactMemoriaVivaPdf(pdfSession.originalBytes, pdfSession.fileName, {
          profile: memoriaVivaProfile,
          dpi: pdfDpi,
          discenteNames: parsedAuxDiscenteNames,
          preservedDocenteNames: parsedAuxDocenteNames,
          preserveInstitutionalPhones,
          scrubMetadata,
          boxes: pdfBoxes,
          onProgress: (current, total) => {
            if (pdfExportRunIdRef.current === runId) {
              setPdfProgress({ current, total });
            }
          },
        });
        if (pdfExportRunIdRef.current !== runId) return;
        setPdfExportResult(res);
      } catch (err) {
        if (pdfExportRunIdRef.current !== runId) return;
        setPdfExportError(
          err instanceof Error
            ? err.message
            : 'Falha ao gerar e auditar o PDF com tarjamento irreversível.'
        );
      } finally {
        if (pdfExportRunIdRef.current === runId) {
          setPdfVerifying(false);
          setPdfProgress(null);
        }
      }
    })();
  };

  const loadPdfFile = async (bytes: Uint8Array, fileName: string) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const analysis = await analyzePdfDocument(bytes, fileName, {
        profile: memoriaVivaProfile,
        discenteNames: parsedAuxDiscenteNames,
        preservedDocenteNames: parsedAuxDocenteNames,
        preserveInstitutionalPhones,
      });
      clearOtherFlows();
      setPdfSession(analysis);
      setPdfBoxes(analysis.boxes);
      setPdfExportResult(null);
      setPdfExportError(null);
      setPdfExportModalOpen(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o arquivo PDF selecionado.'
      );
    } finally {
      setLoading(false);
    }
  };

  const reanalyzePdfWithOptions = async (overrides?: {
    nextProfile?: RedactionProfile;
    nextPreserveInstitutionalPhones?: boolean;
  }) => {
    if (!pdfSession) return;
    setPdfReanalyzing(true);
    try {
      const fresh = await analyzePdfDocument(pdfSession.originalBytes, pdfSession.fileName, {
        profile: overrides?.nextProfile ?? memoriaVivaProfile,
        discenteNames: parsedAuxDiscenteNames,
        preservedDocenteNames: parsedAuxDocenteNames,
        preserveInstitutionalPhones:
          overrides?.nextPreserveInstitutionalPhones ?? preserveInstitutionalPhones,
      });
      const keptManualBoxes = pdfBoxes.filter((b) => b.manual);
      setPdfSession(fresh);
      setPdfBoxes([...fresh.boxes, ...keptManualBoxes]);
      setStatusNotice(
        `PDF reanalisado: ${fresh.boxes.length} ocorrência(s) automática(s) + ${keptManualBoxes.length} caixa(s) manual(is).`
      );
      window.setTimeout(() => setStatusNotice(null), 4000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Erro ao reanalisar o PDF com as listas auxiliares.'
      );
    } finally {
      setPdfReanalyzing(false);
    }
  };

  const handleTogglePdfBox = (boxId: string) => {
    setPdfBoxes((prev) =>
      prev.map((b) => (b.id === boxId ? { ...b, approved: !b.approved } : b))
    );
  };

  const handleToggleAllPdfBoxes = (approved: boolean) => {
    setPdfBoxes((prev) => prev.map((b) => ({ ...b, approved })));
  };

  const handleAddManualPdfBox = (
    pageIndex: number,
    rect: NormalizedPdfRect,
    category: LegalRedactionCategory
  ) => {
    const id = `pdf-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setPdfBoxes((prev) => [
      ...prev,
      {
        id,
        pageIndex,
        rect,
        matchedText: 'Área tarjada manualmente',
        category,
        shortTag: SHORT_PDF_LEGAL_TAGS[category],
        legalTag: LEGAL_REDACTION_CATALOG[category].cellTag,
        reason: 'Caixa de tarja manual desenhada pelo pesquisador',
        confidence: 'alta',
        approved: true,
        manual: true,
      },
    ]);
  };

  const handleRemoveManualPdfBox = (boxId: string) => {
    setPdfBoxes((prev) => prev.filter((b) => b.id !== boxId));
  };

  const handleResetPdfExportResult = () => {
    pdfExportRunIdRef.current++;
    setPdfExportResult(null);
    setPdfExportError(null);
    setPdfVerifying(false);
  };

  const handleClosePdfExportModal = () => {
    pdfExportRunIdRef.current++;
    setPdfExportModalOpen(false);
    setPdfVerifying(false);
  };

  const handleDownloadPdf = async () => {
    if (!pdfExportResult || !pdfExportResult.audit.passed) return;
    setPdfExportError(null);
    try {
      const audit = await auditPdfBinaryArtifact(pdfExportResult.bytes, { allowZeroText: true, discenteNames: parsedAuxDiscenteNames });
      if (!audit.passed) {
        const sample = audit.leaks
          .slice(0, 3)
          .map((l) => `${l.kind}${l.page ? ` (pág. ${l.page})` : ''}: ${l.sample}`)
          .join(' | ');
        setPdfExportError(
          `Auditoria binária do PDF falhou (${audit.leaks.length} vazamento(s)): ${sample}. Exportação bloqueada.`
        );
        return;
      }
    } catch (err) {
      setPdfExportError(
        err instanceof Error ? err.message : 'Falha na auditoria binária do PDF.'
      );
      return;
    }
    triggerDownload(
      pdfExportResult.bytes,
      pdfExportResult.suggestedFileName,
      'application/pdf'
    );
    setPdfExportModalOpen(false);
    setStatusNotice(
      `PDF seletivo "${pdfExportResult.suggestedFileName}" auditado e exportado com sucesso.`
    );
    window.setTimeout(() => setStatusNotice(null), 5000);
  };

  const handleDownloadPdfAuditJson = () => {
    if (!pdfExportResult) return;
    const jsonBase = pdfExportResult.suggestedFileName.replace(/\.pdf$/i, '');
    triggerDownload(
      JSON.stringify(
        {
          outputType:
            'PDF com tarjamento visual seletivo irreversível (páginas tarjadas rasterizadas sem camada textual; demais páginas vetoriais com Ctrl+F)',
          archivalNote:
            'Validar conformidade PDF/A-2b (veraPDF/Ghostscript) antes do depósito final no DSpace.',
          fileName: pdfExportResult.suggestedFileName,
          originalSha256: pdfExportResult.originalSha256,
          dpiUsed: pdfExportResult.dpiUsed,
          pagesRasterized: pdfExportResult.pagesRasterized,
          pagesPreservedVector: pdfExportResult.pagesPreservedVector,
          audit: pdfExportResult.audit,
        },
        null,
        2
      ),
      `${jsonBase}_auditoria_lgpd.json`,
      'application/json;charset=utf-8'
    );
  };

  const getWorkspaceProps = (ui: {
    sidebarOpen: boolean;
    onTogglePreserveInstitutionalPhones: (next: boolean) => void;
    onToggleScrubMetadata: (next: boolean) => void;
  }): ComponentProps<typeof PdfRedactionWorkspace> | null => {
    if (!pdfSession) return null;
    return {
      analysis: pdfSession,
      boxes: pdfBoxes,
      sidebarOpen: ui.sidebarOpen,
      dpi: pdfDpi,
      preserveInstitutionalPhones,
      scrubMetadata,
      auxDiscenteNamesText,
      auxDocenteNamesText,
      reanalyzing: pdfReanalyzing,
      onChangeDpi: setPdfDpi,
      onTogglePreserveInstitutionalPhones: ui.onTogglePreserveInstitutionalPhones,
      onToggleScrubMetadata: ui.onToggleScrubMetadata,
      onChangeAuxDiscenteNamesText: setAuxDiscenteNamesText,
      onChangeAuxDocenteNamesText: setAuxDocenteNamesText,
      onReanalyzeWithLists: () => void reanalyzePdfWithOptions(),
      onToggleBox: handleTogglePdfBox,
      onToggleAllBoxes: handleToggleAllPdfBoxes,
      onAddManualBox: handleAddManualPdfBox,
      onRemoveManualBox: handleRemoveManualPdfBox,
    };
  };

  const getExportModalProps = (): ComponentProps<typeof PdfExportModal> | null => {
    if (!pdfSession) return null;
    return {
      open: pdfExportModalOpen,
      fileName: pdfSession.fileName,
      pageCount: pdfSession.pageCount,
      boxes: pdfBoxes,
      dpi: pdfDpi,
      profile: memoriaVivaProfile,
      verifying: pdfVerifying,
      progress: pdfProgress,
      result: pdfExportResult,
      error: pdfExportError,
      onToggleBox: handleTogglePdfBox,
      onToggleAllBoxes: handleToggleAllPdfBoxes,
      onStartBurn: handleRunPdfBurn,
      onResetResult: handleResetPdfExportResult,
      onClose: handleClosePdfExportModal,
      onDownloadPdf: handleDownloadPdf,
      onDownloadAuditJson: handleDownloadPdfAuditJson,
    };
  };

  return {
    pdfSession,
    pdfBoxes,
    pdfDpi,
    setPdfDpi,
    pdfReanalyzing,
    pdfExportModalOpen,
    pdfVerifying,
    pdfProgress,
    pdfExportResult,
    pdfExportError,
    clearPdfFlow,
    loadPdfFile,
    reanalyzePdfWithOptions,
    handleOpenPdfExport,
    handleRunPdfBurn,
    handleTogglePdfBox,
    handleToggleAllPdfBoxes,
    handleAddManualPdfBox,
    handleRemoveManualPdfBox,
    handleResetPdfExportResult,
    handleClosePdfExportModal,
    handleDownloadPdf,
    handleDownloadPdfAuditJson,
    getWorkspaceProps,
    getExportModalProps,
  };
}
