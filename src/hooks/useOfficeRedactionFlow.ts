import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type { AuditSidebar } from '../components/AuditSidebar';
import type { ExportModal } from '../components/ExportModal';
import type {
  MirroredDocumentView,
  MirrorOrientation,
} from '../components/MirroredDocumentView';
import {
  analyzeDocument,
  applyRedactionsToText,
  buildAuditReport,
  NORM_PROFILES,
} from '../engine/detector';
import {
  filterNavigableFindings,
  getFindingPosition,
  stepFindingId,
  type NavScope,
} from '../engine/findingNav';
import {
  exportLegacyDocAsSanitizedPdf,
  type LegacyBinaryInspection,
} from '../engine/legacyOffice';
import {
  buildRedactedFileName,
  exportRedactedDocument,
  getExportFormat,
  getMimeType,
  parseDocumentBytes,
} from '../engine/office';
import type {
  Finding,
  ManualRedactionSpan,
  NormProfileId,
  ParsedDocument,
  RedactionStyle,
  SensitiveCategory,
} from '../engine/types';
import {
  verifyRedactedArtifact,
  type VerificationGateReport,
} from '../engine/verification';
import { normalizeAsciiFilename } from '../utils/legalRedactionCatalog';
import { redactMemoriaVivaCsv } from '../utils/memoriaVivaCsvRedactor';
import { redactMemoriaVivaDocx } from '../utils/memoriaVivaDocxRedactor';
import { parseAuxiliaryNameList } from '../utils/memoriaVivaFileRouter';
import { redactMemoriaVivaOdf } from '../utils/memoriaVivaOdfRedactor';
import { redactMemoriaVivaPptx } from '../utils/memoriaVivaPptxRedactor';
import {
  exportRedactedToPdf,
  type PdfExportMetadata,
} from '../utils/memoriaVivaToPdfExporter';
import {
  redactMemoriaVivaXlsx,
  type RedactionProfile,
} from '../utils/memoriaVivaXlsxRedactor';
import { detectIndividualCadastralForm } from '../utils/wordCadastralRules';
import { auditPdfBinaryArtifact } from '../utils/pdfBinaryAudit';
import { auditOutput } from '../security/outputAudit';

export function triggerDownload(
  bytes: Uint8Array | string,
  fileName: string,
  mime: string
) {
  const blobPart: BlobPart =
    typeof bytes === 'string'
      ? bytes
      : new Uint8Array(bytes).buffer;
  const blob = new Blob([blobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface LegacyBinaryAlertState {
  inspection: LegacyBinaryInspection;
  bytes: Uint8Array;
}

export interface UseOfficeRedactionFlowOptions {
  profileId: NormProfileId;
  memoriaVivaProfile: RedactionProfile;
  redactionStyle: RedactionStyle;
  scrubMetadata: boolean;
  preserveInstitutionalPhones: boolean;
  hideObservationsInPublic: boolean;
  showCredits: boolean;
  normsModalOpen: boolean;
  guideModalOpen: boolean;
  setLoading: (loading: boolean) => void;
  setErrorMessage: (message: string | null) => void;
  setStatusNotice: (message: string | null) => void;
  clearOtherFlows: () => void;
}

export function useOfficeRedactionFlow({
  profileId,
  memoriaVivaProfile,
  redactionStyle,
  scrubMetadata,
  preserveInstitutionalPhones,
  hideObservationsInPublic,
  showCredits,
  normsModalOpen,
  guideModalOpen,
  setLoading,
  setErrorMessage,
  setStatusNotice,
  clearOtherFlows,
}: UseOfficeRedactionFlowOptions) {
  const [doc, setDoc] = useState<ParsedDocument | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<SensitiveCategory | 'all'>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [navScope, setNavScope] = useState<NavScope>('all');
  const [customTerms, setCustomTerms] = useState<string[]>([]);
  const [manualSpans, setManualSpans] = useState<ManualRedactionSpan[]>([]);
  const [mobileTab, setMobileTab] = useState<'original' | 'redacted' | 'audit'>(
    'redacted'
  );
  const [syncScroll, setSyncScroll] = useState<boolean>(true);
  const [mirrorOrientation, setMirrorOrientation] =
    useState<MirrorOrientation>('single');
  const [alignSignal, setAlignSignal] = useState<number>(0);
  const [justAligned, setJustAligned] = useState<boolean>(false);

  const handleAlignLines = () => {
    setAlignSignal((n) => n + 1);
    setJustAligned(true);
    window.setTimeout(() => setJustAligned(false), 1600);
  };

  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [verifyingExport, setVerifyingExport] = useState<boolean>(false);
  const [verificationReport, setVerificationReport] =
    useState<VerificationGateReport | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [verifiedSuggestedFileName, setVerifiedSuggestedFileName] = useState<string | null>(
    null
  );

  // Auxiliary name lists for .docx and .pdf (optional, NFD accent-insensitive)
  const [auxDiscenteNamesText, setAuxDiscenteNamesText] = useState<string>('');
  const [auxDocenteNamesText, setAuxDocenteNamesText] = useState<string>('');

  // Safe guard state for legacy Office 97–2003 OLE2 binary files (.doc, .xls, .ppt)
  const [legacyBinaryAlert, setLegacyBinaryAlert] =
    useState<LegacyBinaryAlertState | null>(null);
  const [legacyExtractingPdf, setLegacyExtractingPdf] = useState<boolean>(false);

  const verifiedBytesRef = useRef<Uint8Array | null>(null);
  const verifiedDiscenteNamesRef = useRef<string[]>([]);

  const parsedAuxDiscenteNames = useMemo(
    () => parseAuxiliaryNameList(auxDiscenteNamesText),
    [auxDiscenteNamesText]
  );
  const parsedAuxDocenteNames = useMemo(
    () => parseAuxiliaryNameList(auxDocenteNamesText),
    [auxDocenteNamesText]
  );

  const reviewCount = useMemo(
    () => findings.filter((f) => f.confidence === 'média').length,
    [findings]
  );

  const cadastralFormInfo = useMemo(() => {
    if (!doc) return null;
    const chunks: string[] = [];
    let totalLen = 0;
    for (const section of doc.sections) {
      for (const block of section.blocks) {
        if (totalLen >= 16000) break;
        if (block.kind === 'paragraph') {
          chunks.push(block.text);
          totalLen += block.text.length;
        } else {
          for (const row of block.rows) {
            const rowTxt = row.map((c) => c.text).join(' ');
            chunks.push(rowTxt);
            totalLen += rowTxt.length;
            if (totalLen >= 16000) break;
          }
        }
      }
      if (totalLen >= 16000) break;
    }
    return detectIndividualCadastralForm(chunks.join('\n'), doc.fileName);
  }, [doc]);

  const effectiveNavScope: NavScope =
    navScope === 'review' && reviewCount === 0 ? 'all' : navScope;

  const navigableFindings = useMemo(
    () => filterNavigableFindings(findings, effectiveNavScope),
    [findings, effectiveNavScope]
  );

  const navPosition = useMemo(
    () => getFindingPosition(navigableFindings, selectedFindingId),
    [navigableFindings, selectedFindingId]
  );

  const handleStepFinding = useCallback(
    (direction: 'next' | 'prev') => {
      setSelectedFindingId((prev) => stepFindingId(navigableFindings, prev, direction) ?? prev);
    },
    [navigableFindings]
  );

  const handleNavScopeChange = useCallback(
    (nextScope: NavScope) => {
      setNavScope(nextScope);
      const nextList = filterNavigableFindings(findings, nextScope);
      if (nextList.length > 0 && !nextList.some((f) => f.id === selectedFindingId)) {
        setSelectedFindingId(nextList[0].id);
      }
    },
    [findings, selectedFindingId]
  );

  useEffect(() => {
    if (!doc || showCredits || exportModalOpen || normsModalOpen || guideModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (e.key === 'F3') {
        e.preventDefault();
        handleStepFinding(e.shiftKey ? 'prev' : 'next');
      } else if (!isEditable && e.altKey && e.key === 'ArrowDown') {
        e.preventDefault();
        handleStepFinding('next');
      } else if (!isEditable && e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        handleStepFinding('prev');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [doc, showCredits, exportModalOpen, normsModalOpen, guideModalOpen, handleStepFinding]);

  // Run automatic post-redaction verification gate whenever ExportModal opens
  useEffect(() => {
    if (!exportModalOpen || !doc) {
      verifiedBytesRef.current = null;
      verifiedDiscenteNamesRef.current = [];
      setVerifiedSuggestedFileName(null);
      return;
    }
    let cancelled = false;
    setVerifyingExport(true);
    setVerificationError(null);
    setVerificationReport(null);
    setVerifiedSuggestedFileName(null);
    verifiedBytesRef.current = null;
    verifiedDiscenteNamesRef.current = [];

    (async () => {
      try {
        const manualApprovedTerms = Array.from(
          new Set([
            ...customTerms,
            ...manualSpans.map((s) => s.text.trim()).filter((t) => t.length >= 2),
          ])
        );

        const buildMappedReport = (
          audit: {
            passed: boolean;
            sha256: string;
            redactedCellsCount: number;
            emptiedSharedStringsCount: number;
            removedHyperlinksCount: number;
            issues: Array<{
              severity: 'error' | 'warning';
              sheet: string;
              cell?: string;
              rule: string;
              message: string;
            }>;
          },
          originalSha256: string,
          outBytes: Uint8Array,
          compressionMethod: 'DEFLATE' | 'STORE' | 'TEXT'
        ): VerificationGateReport => {
          const errCount = audit.issues.filter((i) => i.severity === 'error').length;
          const linkLeakCount = audit.issues.filter(
            (i) => i.rule.includes('MAILTO') || i.rule.includes('URL') || i.rule.includes('HYPERLINK')
          ).length;
          return {
            passed: audit.passed,
            checkedAt: new Date().toISOString(),
            originalSha256,
            redactedSha256: audit.sha256,
            originalBytes: doc.originalBytes.byteLength,
            exportedBytes: outBytes.byteLength,
            sizeRatio: Number(
              (outBytes.byteLength / Math.max(1, doc.originalBytes.byteLength)).toFixed(2)
            ),
            compressionMethod,
            redactedCellsCount: audit.redactedCellsCount,
            emptiedSharedStringsCount: audit.emptiedSharedStringsCount,
            removedHyperlinksCount: audit.removedHyperlinksCount,
            residualPlaintextCount: errCount,
            residualPlaintextLocations: audit.issues
              .filter((i) => i.severity === 'error')
              .slice(0, 6)
              .map((i) => `${i.sheet}${i.cell ? `!${i.cell}` : ''}: ${i.message}`),
            residualHyperlinkCount: linkLeakCount,
            residualHyperlinkRefs: audit.issues
              .filter(
                (i) =>
                  i.rule.includes('MAILTO') || i.rule.includes('URL') || i.rule.includes('HYPERLINK')
              )
              .map((i) => i.sheet),
            metadataClean: !audit.issues.some((i) => i.rule.includes('METADATA_LEAK')),
            uncertainPendingCount: findings.filter((f) => f.confidence === 'média').length,
            approvedCount: findings.filter((f) => f.approved).length,
            totalFindingsCount: findings.length,
            issues: audit.issues,
          };
        };

        // Isolated Word (.docx) module with split <w:t> reconstruction, full XML part scan & blocking audit
        if (doc.format === 'docx') {
          const docxResult = await redactMemoriaVivaDocx(doc.originalBytes, doc.fileName, {
            profile: memoriaVivaProfile,
            redactionMode: redactionStyle === 'bar' ? 'bar' : 'legal',
            discenteNames: parsedAuxDiscenteNames,
            preservedDocenteNames: parsedAuxDocenteNames,
            customTerms: manualApprovedTerms,
            preserveInstitutionalPhones,
            scrubMetadata,
            stripComments: true,
          });
          if (cancelled) return;
          verifiedBytesRef.current = docxResult.bytes;
          verifiedDiscenteNamesRef.current = docxResult.detectedDiscenteNames ?? [];
          setVerifiedSuggestedFileName(docxResult.suggestedFileName);
          setVerificationReport(
            buildMappedReport(docxResult.audit, docxResult.originalSha256, docxResult.bytes, 'DEFLATE')
          );
          return;
        }

        // Isolated PowerPoint (.pptx) in-place module (preserves 100% media, themes, slideMasters, <a:xfrm>)
        if (doc.format === 'pptx') {
          const pptxResult = await redactMemoriaVivaPptx(doc.originalBytes, doc.fileName, {
            profile: memoriaVivaProfile,
            redactionMode: redactionStyle === 'bar' ? 'bar' : 'legal',
            discenteNames: parsedAuxDiscenteNames,
            preservedDocenteNames: parsedAuxDocenteNames,
            customTerms: manualApprovedTerms,
            preserveInstitutionalPhones,
            scrubMetadata,
          });
          if (cancelled) return;
          verifiedBytesRef.current = pptxResult.bytes;
          setVerificationReport(
            buildMappedReport(pptxResult.audit, pptxResult.originalSha256, pptxResult.bytes, 'DEFLATE')
          );
          return;
        }

        // Isolated OpenDocument (.odt, .ods, .odp) in-place module (mimetype first uncompressed, meta.xml clean)
        if (doc.format === 'odt' || doc.format === 'ods' || doc.format === 'odp') {
          const odfResult = await redactMemoriaVivaOdf(doc.originalBytes, doc.fileName, {
            profile: memoriaVivaProfile,
            redactionMode: redactionStyle === 'bar' ? 'bar' : 'legal',
            discenteNames: parsedAuxDiscenteNames,
            preservedDocenteNames: parsedAuxDocenteNames,
            customTerms: manualApprovedTerms,
            preserveInstitutionalPhones,
            hideObservationsInPublic,
            scrubMetadata,
          });
          if (cancelled) return;
          verifiedBytesRef.current = odfResult.bytes;
          setVerificationReport(
            buildMappedReport(odfResult.audit, odfResult.originalSha256, odfResult.bytes, 'DEFLATE')
          );
          return;
        }

        // Isolated CSV/TSV module (delimiter auto-detection + schema/Passada 2 + UTF-8 BOM)
        if (doc.format === 'csv') {
          const csvResult = await redactMemoriaVivaCsv(doc.originalBytes, doc.fileName, {
            profile: memoriaVivaProfile,
            redactionMode: redactionStyle === 'bar' ? 'bar' : 'legal',
            discenteNames: parsedAuxDiscenteNames,
            preservedDocenteNames: parsedAuxDocenteNames,
            customTerms: manualApprovedTerms,
            preserveInstitutionalPhones,
            hideObservationsInPublic,
          });
          if (cancelled) return;
          verifiedBytesRef.current = csvResult.bytes;
          setVerificationReport(
            buildMappedReport(csvResult.audit, csvResult.originalSha256, csvResult.bytes, 'TEXT')
          );
          return;
        }

        // ExcelJS-powered .xlsx pipeline for Memória Viva profiles (100% Excel desktop compatible)
        const hasManuallyUnapproved = findings.some((f) => !f.approved);
        if (
          doc.format === 'xlsx' &&
          (profileId === 'memoria_viva_publico' || profileId === 'memoria_viva_interno') &&
          !hasManuallyUnapproved &&
          (redactionStyle === 'legal' || redactionStyle === 'bar')
        ) {
          const xlsxResult = await redactMemoriaVivaXlsx(doc.originalBytes, doc.fileName, {
            profile: memoriaVivaProfile,
            style: redactionStyle === 'bar' ? 'CLASSIC_MASK' : 'LEGAL_TAG',
            preserveInstitutionalPhones,
            hideObservationsInPublic,
            scrubMetadata,
            customTerms: manualApprovedTerms,
          });
          if (cancelled) return;
          const outBytes =
            xlsxResult.bytes ?? new Uint8Array(await xlsxResult.blob.arrayBuffer());
          verifiedBytesRef.current = outBytes;
          setVerificationReport(
            buildMappedReport(xlsxResult.audit, xlsxResult.originalSha256 ?? '', outBytes, 'DEFLATE')
          );
          return;
        }

        // Other profiles / manual per-finding overrides / other Office & text formats
        const bytes = await exportRedactedDocument(
          doc,
          findings,
          redactionStyle,
          scrubMetadata,
          profileId
        );
        const outputFileName = buildRedactedFileName(doc.fileName, profileId, doc.format);
        const report = await verifyRedactedArtifact(
          doc,
          findings,
          bytes,
          scrubMetadata,
          { preserveInstitutionalPhones, profileId, outputFileName }
        );
        if (cancelled) return;
        verifiedBytesRef.current = bytes;
        setVerificationReport(report);
      } catch (err) {
        if (cancelled) return;
        setVerificationError(
          err instanceof Error
            ? err.message
            : 'Falha ao validar o pacote tarjado antes da exportação.'
        );
      } finally {
        if (!cancelled) setVerifyingExport(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    exportModalOpen,
    doc,
    findings,
    redactionStyle,
    scrubMetadata,
    profileId,
    memoriaVivaProfile,
    preserveInstitutionalPhones,
    hideObservationsInPublic,
    customTerms,
    manualSpans,
    parsedAuxDiscenteNames,
    parsedAuxDocenteNames,
  ]);

  const clearOfficeFlow = () => {
    setDoc(null);
    setFindings([]);
    setCustomTerms([]);
    setManualSpans([]);
    setSelectedCategory('all');
    setSearchQuery('');
    setSelectedFindingId(null);
    setExportModalOpen(false);
  };

  const loadParsedDocument = async (
    bytes: Uint8Array,
    fileName: string,
    targetProfile: NormProfileId
  ) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const parsed = await parseDocumentBytes(bytes, fileName);
      const isDocx = parsed.format === 'docx';
      const detected = analyzeDocument(parsed, targetProfile, [], [], {
        preserveInstitutionalPhones,
        hideObservationsInPublic,
        extraDiscenteNames: isDocx ? parsedAuxDiscenteNames : undefined,
        extraPreservedDocenteNames: isDocx ? parsedAuxDocenteNames : undefined,
      });
      clearOtherFlows();
      setDoc(parsed);
      setFindings(detected);
      setCustomTerms([]);
      setManualSpans([]);
      setSelectedCategory('all');
      setSearchQuery('');
      setNavScope('all');
      setSelectedFindingId(detected[0]?.id ?? null);
      setMobileTab('redacted');
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Não foi possível ler o documento selecionado.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleOptInLegacyDocToDocx = async () => {
    if (!legacyBinaryAlert || !legacyBinaryAlert.inspection.allowSanitizedExtraction) return;
    const { bytes, inspection } = legacyBinaryAlert;
    setLegacyBinaryAlert(null);
    await loadParsedDocument(bytes, inspection.fileName, profileId);
    setStatusNotice(
      `Extração sanitizada de "${inspection.fileName}" carregada para revisão e exportação em .docx limpo.`
    );
    window.setTimeout(() => setStatusNotice(null), 5000);
  };

  const handleOptInLegacyDocToPdf = async () => {
    if (!legacyBinaryAlert || !legacyBinaryAlert.inspection.allowSanitizedExtraction) return;
    const { bytes, inspection } = legacyBinaryAlert;
    setLegacyExtractingPdf(true);
    try {
      const parsed = await parseDocumentBytes(bytes, inspection.fileName);
      const detected = analyzeDocument(parsed, profileId, customTerms, [], {
        preserveInstitutionalPhones,
        hideObservationsInPublic,
        extraDiscenteNames: parsedAuxDiscenteNames,
        extraPreservedDocenteNames: parsedAuxDocenteNames,
      });
      const pdfBytes = await exportLegacyDocAsSanitizedPdf(
        parsed,
        detected,
        redactionStyle,
        scrubMetadata
      );
      const outName = normalizeAsciiFilename(inspection.fileName, memoriaVivaProfile, 'pdf');
      triggerDownload(pdfBytes, outName, 'application/pdf');
      setLegacyBinaryAlert(null);
      setStatusNotice(`Extração sanitizada exportada como "${outName}".`);
      window.setTimeout(() => setStatusNotice(null), 5000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Falha ao gerar o PDF sanitizado a partir do arquivo .doc.'
      );
    } finally {
      setLegacyExtractingPdf(false);
    }
  };

  const reanalyzeForProfile = (nextProfile: NormProfileId) => {
    if (doc) {
      const isDocx = doc.format === 'docx';
      const recomputed = analyzeDocument(doc, nextProfile, customTerms, manualSpans, {
        preserveInstitutionalPhones,
        hideObservationsInPublic,
        extraDiscenteNames: isDocx ? parsedAuxDiscenteNames : undefined,
        extraPreservedDocenteNames: isDocx ? parsedAuxDocenteNames : undefined,
      });
      setFindings(recomputed);
      setSelectedFindingId((prev) =>
        prev && recomputed.some((f) => f.id === prev) ? prev : recomputed[0]?.id ?? null
      );
    } else {
      const defaultCats = new Set(NORM_PROFILES[nextProfile].defaultCategories);
      setFindings((prev) =>
        prev.map((f) => ({ ...f, approved: defaultCats.has(f.category) }))
      );
    }
  };

  const reanalyzeForInstitutionalPhones = (nextPreserve: boolean) => {
    if (!doc) return;
    const isDocx = doc.format === 'docx';
    const recomputed = analyzeDocument(doc, profileId, customTerms, manualSpans, {
      preserveInstitutionalPhones: nextPreserve,
      hideObservationsInPublic,
      extraDiscenteNames: isDocx ? parsedAuxDiscenteNames : undefined,
      extraPreservedDocenteNames: isDocx ? parsedAuxDocenteNames : undefined,
    });
    setFindings(recomputed);
    setSelectedFindingId((prev) =>
      prev && recomputed.some((f) => f.id === prev) ? prev : recomputed[0]?.id ?? null
    );
  };

  const reanalyzeForHideObservations = (nextHide: boolean) => {
    if (!doc) return;
    const isDocx = doc.format === 'docx';
    const recomputed = analyzeDocument(doc, profileId, customTerms, manualSpans, {
      preserveInstitutionalPhones,
      hideObservationsInPublic: nextHide,
      extraDiscenteNames: isDocx ? parsedAuxDiscenteNames : undefined,
      extraPreservedDocenteNames: isDocx ? parsedAuxDocenteNames : undefined,
    });
    setFindings(recomputed);
    setSelectedFindingId((prev) =>
      prev && recomputed.some((f) => f.id === prev) ? prev : recomputed[0]?.id ?? null
    );
  };

  const handleApplyDocxAuxiliaryLists = () => {
    if (
      !doc ||
      (doc.format !== 'docx' &&
        doc.format !== 'pptx' &&
        doc.format !== 'odt' &&
        doc.format !== 'odp')
    ) {
      return;
    }
    const updated = analyzeDocument(doc, profileId, customTerms, manualSpans, {
      preserveInstitutionalPhones,
      hideObservationsInPublic,
      extraDiscenteNames: parsedAuxDiscenteNames,
      extraPreservedDocenteNames: parsedAuxDocenteNames,
    });
    setFindings(updated);
    setSelectedFindingId((prev) =>
      prev && updated.some((f) => f.id === prev) ? prev : updated[0]?.id ?? null
    );
    setStatusNotice(
      `Listas auxiliares aplicadas (${parsedAuxDiscenteNames.length} discentes, ${parsedAuxDocenteNames.length} docentes preservados).`
    );
    window.setTimeout(() => setStatusNotice(null), 4000);
  };

  const handleToggleFinding = (id: string) => {
    setFindings((prev) =>
      prev.map((f) => (f.id === id ? { ...f, approved: !f.approved } : f))
    );
  };

  const handleToggleCategoryAll = (cat: SensitiveCategory, approve: boolean) => {
    setFindings((prev) =>
      prev.map((f) => (f.category === cat ? { ...f, approved: approve } : f))
    );
  };

  const handleToggleAll = (approve: boolean) => {
    setFindings((prev) => prev.map((f) => ({ ...f, approved: approve })));
  };

  const handleSelectFindingFromSidebar = (id: string) => {
    setSelectedFindingId(id);
    if (mobileTab === 'audit') setMobileTab('redacted');
  };

  const recomputeFindings = (
    nextTerms: string[],
    nextManualSpans: ManualRedactionSpan[]
  ): Finding[] => {
    if (!doc) return [];
    const prevDecisions = new Map<string, boolean>();
    for (const f of findings) {
      prevDecisions.set(`${f.unitId}:${f.start}:${f.end}:${f.category}`, f.approved);
    }
    const isDocx = doc.format === 'docx';
    const recomputed = analyzeDocument(doc, profileId, nextTerms, nextManualSpans, {
      preserveInstitutionalPhones,
      hideObservationsInPublic,
      extraDiscenteNames: isDocx ? parsedAuxDiscenteNames : undefined,
      extraPreservedDocenteNames: isDocx ? parsedAuxDocenteNames : undefined,
    }).map((f) => {
      const key = `${f.unitId}:${f.start}:${f.end}:${f.category}`;
      const existing = prevDecisions.get(key);
      return existing !== undefined ? { ...f, approved: existing } : f;
    });
    setFindings(recomputed);
    return recomputed;
  };

  const handleAddManualSpan = (span: Omit<ManualRedactionSpan, 'id'>) => {
    const exists = manualSpans.some(
      (s) => s.unitId === span.unitId && s.start === span.start && s.end === span.end
    );
    if (exists) return;
    const nextSpans: ManualRedactionSpan[] = [
      ...manualSpans,
      { ...span, id: `ms-${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
    ];
    setManualSpans(nextSpans);
    const updated = recomputeFindings(customTerms, nextSpans);
    const created = updated.find(
      (f) => f.unitId === span.unitId && f.start === span.start && f.end === span.end
    );
    if (created) setSelectedFindingId(created.id);
    const snippet =
      span.text.length > 42 ? `${span.text.slice(0, 42)}…` : span.text;
    setStatusNotice(`Trecho "${snippet}" tarjado manualmente.`);
    window.setTimeout(() => setStatusNotice(null), 3500);
  };

  const handleRemoveManualSpan = (manualSpanId: string) => {
    const nextSpans = manualSpans.filter((s) => s.id !== manualSpanId);
    setManualSpans(nextSpans);
    const updated = recomputeFindings(customTerms, nextSpans);
    setSelectedFindingId((prev) =>
      prev && updated.some((f) => f.id === prev) ? prev : updated[0]?.id ?? null
    );
    setStatusNotice('Tarja manual removida.');
    window.setTimeout(() => setStatusNotice(null), 3000);
  };

  const handleAddCustomTerm = (term: string) => {
    const cleaned = term.trim();
    if (cleaned.length < 2) return;
    const alreadyExists = customTerms.some(
      (t) => t.toLowerCase() === cleaned.toLowerCase()
    );
    const nextTerms = alreadyExists ? customTerms : [...customTerms, cleaned];
    if (!alreadyExists) setCustomTerms(nextTerms);
    const updated = recomputeFindings(nextTerms, manualSpans);
    const matchCount = updated.filter(
      (f) => f.category === 'custom' && f.reason.includes(`"${cleaned}"`)
    ).length;
    if (matchCount > 0) {
      setStatusNotice(
        `Tarjado "${cleaned}" (${matchCount} ocorrência${matchCount === 1 ? '' : 's'} no documento).`
      );
    } else {
      setStatusNotice(
        `Termo "${cleaned}" não encontrado no texto. Dica: selecione o trecho diretamente no documento para tarjar.`
      );
    }
    window.setTimeout(() => setStatusNotice(null), 4500);
  };

  const handleRemoveCustomTerm = (term: string) => {
    const nextTerms = customTerms.filter((t) => t !== term);
    setCustomTerms(nextTerms);
    recomputeFindings(nextTerms, manualSpans);
  };

  const handleExportOriginalFormat = async () => {
    if (!doc) return;
    setExporting(true);
    try {
      const redactedBytes =
        verifiedBytesRef.current ??
        (await exportRedactedDocument(
          doc,
          findings,
          redactionStyle,
          scrubMetadata,
          profileId
        ));
      const outName =
        verifiedSuggestedFileName ?? buildRedactedFileName(doc.fileName, profileId, doc.format);

      const effectiveOutFormat = getExportFormat(doc.format);
      const auditableFormats = new Set(['xlsx','docx','pptx','ods','odt','odp','csv','rtf','html','htm','txt','md']);
      if (auditableFormats.has(effectiveOutFormat)) {
        const forbiddenTerms = Array.from(new Set([
          ...customTerms,
          ...manualSpans.map((sp) => sp.text.trim()).filter((t) => t.length >= 2),
          ...(verifiedDiscenteNamesRef.current.length > 0
            ? verifiedDiscenteNamesRef.current
            : parsedAuxDiscenteNames),
          ...parsedAuxDiscenteNames,
        ]));
        const outAudit = await auditOutput({
          bytes: redactedBytes,
          forbidden: forbiddenTerms,
        });
        if (!outAudit.passed) {
          const sample = outAudit.leaks
            .slice(0, 4)
            .map((l) => `${l.kind} (${l.part})`)
            .join(' | ');
          throw new Error(
            `Auditoria independente da saída falhou (${outAudit.leaks.length} vazamento(s)): ${sample}. Exportação bloqueada.`
          );
        }
      }

      triggerDownload(redactedBytes, outName, getMimeType(doc.format, doc.fileName));
      setExportModalOpen(false);
      setStatusNotice(
        `Arquivo "${outName}" auditado e exportado com sucesso.`
      );
      window.setTimeout(() => setStatusNotice(null), 5000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Erro ao gerar o arquivo tarjado.'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleExportCompanionPdf = async (includeAuditCertificatePage: boolean) => {
    if (!doc || !verificationReport?.passed) return;
    const effectiveFormat = getExportFormat(doc.format);
    const supportedPdfSources = new Set<PdfExportMetadata['sourceFormat']>([
      'xlsx',
      'docx',
      'pptx',
      'csv',
      'ods',
      'odt',
      'odp',
    ]);
    if (!supportedPdfSources.has(effectiveFormat as PdfExportMetadata['sourceFormat'])) return;

    setExportingPdf(true);
    try {
      const redactedBytes =
        verifiedBytesRef.current ??
        (await exportRedactedDocument(
          doc,
          findings,
          redactionStyle,
          scrubMetadata,
          profileId
        ));
      const redactedFileName =
        verifiedSuggestedFileName ?? buildRedactedFileName(doc.fileName, profileId, doc.format);
      const pdfRes = await exportRedactedToPdf(redactedBytes, redactedFileName, {
        originalFileName: doc.fileName,
        sourceFormat: effectiveFormat as PdfExportMetadata['sourceFormat'],
        profile: memoriaVivaProfile,
        redactedCellsOrItems: verificationReport.redactedCellsCount,
        sourceRedactedSha256: verificationReport.redactedSha256,
        includeAuditCertificatePage,
        discenteNames:
          verifiedDiscenteNamesRef.current.length > 0
            ? verifiedDiscenteNamesRef.current
            : parsedAuxDiscenteNames,
        preservedDocenteNames: parsedAuxDocenteNames,
      });
      

      const forbiddenTerms = Array.from(
        new Set([
          ...customTerms,
          ...manualSpans.map((sp) => sp.text.trim()).filter((t) => t.length >= 2),
        ])
      );
      const discenteNamesForAudit = Array.from(
        new Set([
          ...(verifiedDiscenteNamesRef.current.length > 0
            ? verifiedDiscenteNamesRef.current
            : parsedAuxDiscenteNames),
          ...parsedAuxDiscenteNames,
        ])
      );
      const pdfBinaryAudit = await auditPdfBinaryArtifact(pdfRes.bytes, {
        forbiddenTerms,
        discenteNames: discenteNamesForAudit,
      });
      if (!pdfBinaryAudit.passed) {
        const sample = pdfBinaryAudit.leaks
          .slice(0, 3)
          .map((l) => `${l.kind}${l.page ? ` (pág. ${l.page})` : ''}: ${l.sample}`)
          .join(' | ');
        throw new Error(
          `Autoauditoria binária do PDF falhou (${pdfBinaryAudit.leaks.length} vazamento(s)): ${sample}. Exportação bloqueada.`
        );
      }

      triggerDownload(pdfRes.bytes, pdfRes.suggestedFileName, 'application/pdf');
      setStatusNotice(
        `Cópia PDF "${pdfRes.suggestedFileName}" (${pdfRes.pageCount} pág., SHA-256 ${pdfRes.sha256.slice(0, 12)}…) exportada com sucesso.`
      );
      window.setTimeout(() => setStatusNotice(null), 5000);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Erro ao gerar a cópia derivada em PDF.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportAuditReport = () => {
    if (!doc) return;
    const report = buildAuditReport(
      doc,
      findings,
      profileId,
      redactionStyle,
      scrubMetadata,
      verificationReport
    );
    const canonicalBase = (
      verifiedSuggestedFileName ?? buildRedactedFileName(doc.fileName, profileId, doc.format)
    ).replace(
      /(?:_tarjado(?:_interno)?|_publico_anonimizado)\.[^.]+$/,
      ''
    );
    triggerDownload(
      JSON.stringify(report, null, 2),
      `${canonicalBase}_auditoria_lgpd.json`,
      'application/json;charset=utf-8'
    );
    setStatusNotice('Relatório de auditoria LGPD exportado em JSON.');
    window.setTimeout(() => setStatusNotice(null), 4000);
  };

  const handleExportPlainText = () => {
    if (!doc) return;
    const findingsByUnit = new Map<string, Finding[]>();
    for (const f of findings) {
      const list = findingsByUnit.get(f.unitId) ?? [];
      list.push(f);
      findingsByUnit.set(f.unitId, list);
    }

    const lines: string[] = [];
    for (const section of doc.sections) {
      if (doc.sections.length > 1) {
        lines.push(`=== ${section.title} ===`);
      }
      for (const block of section.blocks) {
        if (block.kind === 'paragraph') {
          lines.push(
            applyRedactionsToText(
              block.text,
              findingsByUnit.get(block.id) ?? [],
              redactionStyle
            )
          );
        } else {
          for (const row of block.rows) {
            lines.push(
              row
                .map((cell) =>
                  applyRedactionsToText(
                    cell.text,
                    findingsByUnit.get(cell.id) ?? [],
                    redactionStyle
                  )
                )
                .join('\t')
            );
          }
        }
      }
      lines.push('');
    }

    const canonicalBase = (
      verifiedSuggestedFileName ?? buildRedactedFileName(doc.fileName, profileId, doc.format)
    ).replace(
      /(?:_tarjado(?:_interno)?|_publico_anonimizado)\.[^.]+$/,
      ''
    );
    triggerDownload(
      lines.join('\n'),
      `${canonicalBase}_tarjado.txt`,
      'text/plain;charset=utf-8'
    );
    setStatusNotice('Cópia em texto tarjado exportada.');
    window.setTimeout(() => setStatusNotice(null), 4000);
  };

  const getAuditSidebarProps = (ui: {
    hideDiscenteNames: boolean;
    studentRedactionDowngradeWarning: boolean;
    onToggleScrubMetadata: (next: boolean) => void;
    onTogglePreserveInstitutionalPhones: (next: boolean) => void;
    onToggleHideDiscenteNames: (next: boolean) => void;
    onToggleHideObservationsInPublic: (next: boolean) => void;
  }): ComponentProps<typeof AuditSidebar> | null => {
    if (!doc) return null;
    return {
      findings,
      metadata: doc.metadata,
      scrubMetadata,
      preserveInstitutionalPhones,
      hideDiscenteNames: ui.hideDiscenteNames,
      hideObservationsInPublic,
      studentRedactionDowngradeWarning: ui.studentRedactionDowngradeWarning,
      redactionStyle,
      selectedCategory,
      searchQuery,
      selectedFindingId,
      customTerms,
      showAuxiliaryNameLists:
        doc.format === 'docx' ||
        doc.format === 'pptx' ||
        doc.format === 'odt' ||
        doc.format === 'odp',
      auxDiscenteNamesText,
      auxDocenteNamesText,
      onSelectCategory: setSelectedCategory,
      onSearchChange: setSearchQuery,
      onSelectFinding: handleSelectFindingFromSidebar,
      onToggleFinding: handleToggleFinding,
      onToggleCategoryAll: handleToggleCategoryAll,
      onToggleAll: handleToggleAll,
      onToggleScrubMetadata: ui.onToggleScrubMetadata,
      onTogglePreserveInstitutionalPhones: ui.onTogglePreserveInstitutionalPhones,
      onToggleHideDiscenteNames: ui.onToggleHideDiscenteNames,
      onToggleHideObservationsInPublic: ui.onToggleHideObservationsInPublic,
      onAddCustomTerm: handleAddCustomTerm,
      onRemoveCustomTerm: handleRemoveCustomTerm,
      onRemoveManualSpan: handleRemoveManualSpan,
      onChangeAuxDiscenteNamesText: setAuxDiscenteNamesText,
      onChangeAuxDocenteNamesText: setAuxDocenteNamesText,
      onApplyAuxiliaryNameLists: handleApplyDocxAuxiliaryLists,
    };
  };

  const getViewerProps = (
    onOpenGuide: () => void
  ): ComponentProps<typeof MirroredDocumentView> | null => {
    if (!doc) return null;
    return {
      document: doc,
      findings,
      redactionStyle,
      syncScroll,
      mirrorOrientation,
      alignSignal,
      selectedFindingId,
      navScope: effectiveNavScope,
      navPosition,
      reviewCount,
      mobilePane: mobileTab === 'original' ? 'original' : 'redacted',
      onSelectFinding: setSelectedFindingId,
      onToggleFinding: handleToggleFinding,
      onNavScopeChange: handleNavScopeChange,
      onStepFinding: handleStepFinding,
      onOpenGuide,
      onAddManualSpan: handleAddManualSpan,
      onRemoveManualSpan: handleRemoveManualSpan,
      onAddCustomTerm: handleAddCustomTerm,
    };
  };

  const getExportModalProps = (ui: {
    studentRedactionDowngradeWarning: boolean;
  }): ComponentProps<typeof ExportModal> | null => {
    if (!doc) return null;
    return {
      open: exportModalOpen,
      document: doc,
      findings,
      profileId,
      redactionStyle,
      scrubMetadata,
      studentRedactionDowngradeWarning: ui.studentRedactionDowngradeWarning,
      isIndividualCadastralForm: Boolean(cadastralFormInfo?.isCadastralForm),
      exporting,
      exportingPdf,
      supportsPdfExport: ['xlsx', 'docx', 'pptx', 'csv', 'ods', 'odt', 'odp'].includes(
        getExportFormat(doc.format)
      ),
      verifying: verifyingExport,
      verification: verificationReport,
      verificationError,
      suggestedOutputFileName: verifiedSuggestedFileName,
      onClose: () => setExportModalOpen(false),
      onExportOriginalFormat: () => void handleExportOriginalFormat(),
      onExportPdf: (includeCert) => void handleExportCompanionPdf(includeCert),
      onExportAuditReport: handleExportAuditReport,
      onExportPlainText: handleExportPlainText,
    };
  };

  return {
    doc,
    findings,
    selectedCategory,
    setSelectedCategory,
    searchQuery,
    setSearchQuery,
    selectedFindingId,
    setSelectedFindingId,
    customTerms,
    mobileTab,
    setMobileTab,
    syncScroll,
    setSyncScroll,
    mirrorOrientation,
    setMirrorOrientation,
    justAligned,
    handleAlignLines,
    exportModalOpen,
    setExportModalOpen,
    exporting,
    exportingPdf,
    verifyingExport,
    verificationReport,
    verificationError,
    verifiedSuggestedFileName,
    auxDiscenteNamesText,
    setAuxDiscenteNamesText,
    auxDocenteNamesText,
    setAuxDocenteNamesText,
    parsedAuxDiscenteNames,
    parsedAuxDocenteNames,
    legacyBinaryAlert,
    setLegacyBinaryAlert,
    legacyExtractingPdf,
    reviewCount,
    cadastralFormInfo,
    effectiveNavScope,
    navPosition,
    clearOfficeFlow,
    loadParsedDocument,
    handleOptInLegacyDocToDocx,
    handleOptInLegacyDocToPdf,
    reanalyzeForProfile,
    reanalyzeForInstitutionalPhones,
    reanalyzeForHideObservations,
    handleApplyDocxAuxiliaryLists,
    handleStepFinding,
    handleNavScopeChange,
    handleToggleFinding,
    handleToggleCategoryAll,
    handleToggleAll,
    handleSelectFindingFromSidebar,
    handleAddManualSpan,
    handleRemoveManualSpan,
    handleAddCustomTerm,
    handleRemoveCustomTerm,
    handleExportOriginalFormat,
    handleExportCompanionPdf,
    handleExportAuditReport,
    handleExportPlainText,
    getAuditSidebarProps,
    getViewerProps,
    getExportModalProps,
  };
}
