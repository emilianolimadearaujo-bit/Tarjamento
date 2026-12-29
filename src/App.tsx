import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Presentation,
  Upload,
} from 'lucide-react';
import { AuditSidebar } from './components/AuditSidebar';
import { ExportModal } from './components/ExportModal';
import { MirroredDocumentView } from './components/MirroredDocumentView';
import { NormsModal } from './components/NormsModal';
import {
  analyzeDocument,
  applyRedactionsToText,
  buildAuditReport,
  NORM_PROFILES,
} from './engine/detector';
import {
  buildRedactedFileName,
  exportRedactedDocument,
  getMimeType,
  parseDocumentBytes,
} from './engine/office';
import {
  loadSampleDocumentBytes,
  SAMPLE_DOCUMENTS,
  type SampleDocumentInfo,
} from './engine/samples';
import type {
  Finding,
  ManualRedactionSpan,
  NormProfileId,
  ParsedDocument,
  RedactionStyle,
  SensitiveCategory,
} from './engine/types';

function triggerDownload(bytes: Uint8Array | string, fileName: string, mime: string) {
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

export default function App() {
  const [doc, setDoc] = useState<ParsedDocument | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [activeSampleId, setActiveSampleId] = useState<SampleDocumentInfo['id'] | null>(
    'ata_docx'
  );
  const [profileId, setProfileId] = useState<NormProfileId>('lgpd_ethics');
  const [redactionStyle, setRedactionStyle] = useState<RedactionStyle>('bar');
  const [scrubMetadata, setScrubMetadata] = useState<boolean>(true);
  const [syncScroll, setSyncScroll] = useState<boolean>(true);
  const [selectedCategory, setSelectedCategory] = useState<SensitiveCategory | 'all'>(
    'all'
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [customTerms, setCustomTerms] = useState<string[]>([]);
  const [manualSpans, setManualSpans] = useState<ManualRedactionSpan[]>([]);
  const [mobileTab, setMobileTab] = useState<'original' | 'redacted' | 'audit'>(
    'redacted'
  );

  const [loading, setLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [normsModalOpen, setNormsModalOpen] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadParsedDocument = async (
    bytes: Uint8Array,
    fileName: string,
    targetProfile: NormProfileId,
    sampleId: SampleDocumentInfo['id'] | null
  ) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const parsed = await parseDocumentBytes(bytes, fileName);
      const detected = analyzeDocument(parsed, targetProfile, [], []);
      setDoc(parsed);
      setFindings(detected);
      setCustomTerms([]);
      setManualSpans([]);
      setActiveSampleId(sampleId);
      setSelectedCategory('all');
      setSearchQuery('');
      setSelectedFindingId(detected[0]?.id ?? null);
      setScrubMetadata(NORM_PROFILES[targetProfile].scrubMetadataByDefault);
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

  useEffect(() => {
    let active = true;
    loadSampleDocumentBytes('ata_docx').then(({ bytes, fileName }) => {
      if (!active) return;
      loadParsedDocument(bytes, fileName, 'lgpd_ethics', 'ata_docx');
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSelectSample = async (sampleId: SampleDocumentInfo['id']) => {
    const { bytes, fileName } = await loadSampleDocumentBytes(sampleId);
    await loadParsedDocument(bytes, fileName, profileId, sampleId);
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await loadParsedDocument(new Uint8Array(buffer), file.name, profileId, null);
    setStatusNotice(`Documento "${file.name}" carregado e analisado localmente.`);
    window.setTimeout(() => setStatusNotice(null), 4000);
  };

  const handleProfileChange = (nextProfile: NormProfileId) => {
    setProfileId(nextProfile);
    const defaultCats = new Set(NORM_PROFILES[nextProfile].defaultCategories);
    setScrubMetadata(NORM_PROFILES[nextProfile].scrubMetadataByDefault);
    setFindings((prev) =>
      prev.map((f) => ({ ...f, approved: defaultCats.has(f.category) }))
    );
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

  const recomputeFindings = (
    nextTerms: string[],
    nextManualSpans: ManualRedactionSpan[]
  ): Finding[] => {
    if (!doc) return [];
    const prevDecisions = new Map<string, boolean>();
    for (const f of findings) {
      prevDecisions.set(`${f.unitId}:${f.start}:${f.end}:${f.category}`, f.approved);
    }
    const recomputed = analyzeDocument(doc, profileId, nextTerms, nextManualSpans).map(
      (f) => {
        const key = `${f.unitId}:${f.start}:${f.end}:${f.category}`;
        const existing = prevDecisions.get(key);
        return existing !== undefined ? { ...f, approved: existing } : f;
      }
    );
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
      const redactedBytes = await exportRedactedDocument(
        doc,
        findings,
        redactionStyle,
        scrubMetadata
      );
      const outName = buildRedactedFileName(doc.fileName);
      triggerDownload(redactedBytes, outName, getMimeType(doc.format));
      setExportModalOpen(false);
      setStatusNotice(
        `Arquivo "${outName}" exportado preservando a formatação original.`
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

  const handleExportAuditReport = () => {
    if (!doc) return;
    const report = buildAuditReport(
      doc,
      findings,
      profileId,
      redactionStyle,
      scrubMetadata
    );
    const baseName = doc.fileName.replace(/\.[^.]+$/, '');
    triggerDownload(
      JSON.stringify(report, null, 2),
      `${baseName}_auditoria_lgpd.json`,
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

    const baseName = doc.fileName.replace(/\.[^.]+$/, '');
    triggerDownload(
      lines.join('\n'),
      `${baseName}_tarjado.txt`,
      'text/plain;charset=utf-8'
    );
    setStatusNotice('Cópia em texto tarjado exportada.');
    window.setTimeout(() => setStatusNotice(null), 4000);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void handleFileSelected(dropped);
    }
  };

  const sampleIcon = (id: SampleDocumentInfo['id']) => {
    if (id === 'planilha_xlsx') {
      return <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />;
    }
    if (id === 'slides_pptx') {
      return <Presentation className="w-3.5 h-3.5" aria-hidden="true" />;
    }
    return <FileText className="w-3.5 h-3.5" aria-hidden="true" />;
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917] overflow-hidden"
    >
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        aria-label="Selecionar documento Office ou texto"
        accept=".docx,.xlsx,.pptx,.odt,.csv,.html,.htm,.txt,.md"
        className="hidden"
        onChange={(e) => {
          void handleFileSelected(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Drag Overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#1E3A8A]/10 backdrop-blur-[1px] border-2 border-dashed border-[#1E3A8A] pointer-events-none">
          <div className="bg-white border border-[#1E3A8A] px-8 py-6 text-center shadow-lg">
            <Upload className="w-6 h-6 text-[#1E3A8A] mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-semibold text-[#1C1917]">
              Solte o documento para analisar localmente
            </p>
            <p className="mt-1 text-xs text-[#57534E]">
              Suporta Word (.docx), Excel (.xlsx), PowerPoint (.pptx), LibreOffice (.odt), CSV, HTML e TXT
            </p>
          </div>
        </div>
      )}

      {/* Top Bar Contract (exact 3 zones) */}
      <header className="border-b border-[#E2DDD4] bg-white shrink-0">
        <div className="max-w-[1600px] mx-auto px-5 h-14 flex items-center justify-between gap-8">
          <a
            href="#workspace"
            className="font-serif text-lg font-semibold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0"
          >
            Tarja Acadêmica BR
          </a>

          <nav
            aria-label="Navegação principal"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534E]"
          >
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Carregar arquivo
            </button>
            <button
              type="button"
              onClick={() => setNormsModalOpen(true)}
              className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Normas e LGPD
            </button>
            <button
              type="button"
              onClick={handleExportAuditReport}
              disabled={!doc}
              className="hover:text-[#1C1917] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Auditoria JSON
            </button>
          </nav>

          <button
            type="button"
            disabled={!doc}
            onClick={() => setExportModalOpen(true)}
            className="inline-flex items-center gap-2 bg-[#1E3A8A] text-white px-4 py-2 text-xs font-medium hover:bg-[#172E6E] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            {doc ? `Exportar .${doc.format}` : 'Exportar'}
          </button>
        </div>
      </header>

      {/* Workspace Control Strip */}
      <div className="border-b border-[#E2DDD4] bg-[#FAF8F4] shrink-0">
        <div className="max-w-[1600px] mx-auto px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* File upload + Quick Office Samples */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 bg-white text-[#1C1917] border border-[#CFC7B8] px-3 py-1.5 text-xs font-medium hover:border-[#1C1917] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Abrir Office / Texto
            </button>

            <span className="hidden sm:inline text-[#D6CEBE]" aria-hidden="true">
              |
            </span>

            <div
              role="group"
              aria-label="Documentos de exemplo"
              className="flex items-center gap-1"
            >
              {SAMPLE_DOCUMENTS.map((sample) => {
                const active = activeSampleId === sample.id;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void handleSelectSample(sample.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#1C1917] text-white border-[#1C1917]'
                        : 'bg-white text-[#57534E] border-[#E2DDD4] hover:text-[#1C1917] hover:border-[#C7BEB0]'
                    }`}
                  >
                    {sampleIcon(sample.id)}
                    <span className="hidden xl:inline">{sample.label}</span>
                    <span className="xl:hidden">
                      {sample.id === 'ata_docx'
                        ? '.docx'
                        : sample.id === 'planilha_xlsx'
                        ? '.xlsx'
                        : '.pptx'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Norm profile, Redaction style & Sync Scroll */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="norm-profile-select"
                className="text-xs text-[#57534E] whitespace-nowrap"
              >
                Norma:
              </label>
              <select
                id="norm-profile-select"
                value={profileId}
                onChange={(e) =>
                  handleProfileChange(e.target.value as NormProfileId)
                }
                className="bg-white border border-[#CFC7B8] px-2.5 py-1.5 text-xs font-medium text-[#1C1917] focus:outline-none focus:border-[#1E3A8A] cursor-pointer"
              >
                {Object.values(NORM_PROFILES).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.shortLabel}
                  </option>
                ))}
              </select>
            </div>

            <div
              role="group"
              aria-label="Estilo de tarjamento"
              className="inline-flex border border-[#CFC7B8] bg-white p-0.5"
            >
              {(
                [
                  { id: 'bar', label: 'Tarja preta' },
                  { id: 'label', label: 'Etiqueta' },
                  { id: 'pseudonym', label: 'Pseudônimo' },
                ] as const
              ).map((opt) => {
                const active = redactionStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setRedactionStyle(opt.id)}
                    className={`px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#1C1917] text-white'
                        : 'text-[#57534E] hover:text-[#1C1917]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              aria-pressed={syncScroll}
              onClick={() => setSyncScroll((v) => !v)}
              className={`hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                syncScroll
                  ? 'bg-white text-[#1E3A8A] border-[#1E3A8A]/40'
                  : 'bg-white text-[#78716C] border-[#E2DDD4]'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              Rolagem sincronizada
            </button>
          </div>
        </div>
      </div>

      {/* Inline Feedback Banner (error or confirmation) */}
      {(errorMessage || statusNotice) && (
        <div
          role={errorMessage ? 'alert' : 'status'}
          className={`px-5 py-2 text-xs border-b shrink-0 flex items-center justify-between gap-4 ${
            errorMessage
              ? 'bg-red-50 text-red-900 border-red-200'
              : 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {!errorMessage && (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            {errorMessage || statusNotice}
          </span>
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setStatusNotice(null);
            }}
            className="underline cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Mobile View Switcher (< 1024px) */}
      <div className="lg:hidden border-b border-[#E2DDD4] bg-white px-4 py-2 shrink-0">
        <div className="grid grid-cols-3 gap-1 bg-[#F5F2EB] p-1">
          <button
            type="button"
            aria-pressed={mobileTab === 'original'}
            onClick={() => setMobileTab('original')}
            className={`py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mobileTab === 'original'
                ? 'bg-white text-[#1C1917] shadow-xs'
                : 'text-[#57534E]'
            }`}
          >
            Original
          </button>
          <button
            type="button"
            aria-pressed={mobileTab === 'redacted'}
            onClick={() => setMobileTab('redacted')}
            className={`py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mobileTab === 'redacted'
                ? 'bg-white text-[#1E3A8A] shadow-xs'
                : 'text-[#57534E]'
            }`}
          >
            Tarjado
          </button>
          <button
            type="button"
            aria-pressed={mobileTab === 'audit'}
            onClick={() => setMobileTab('audit')}
            className={`py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              mobileTab === 'audit'
                ? 'bg-white text-[#1C1917] shadow-xs'
                : 'text-[#57534E]'
            }`}
          >
            Ocorrências ({findings.length})
          </button>
        </div>
      </div>

      {/* Main Mirrored Workspace */}
      <main
        id="workspace"
        className="flex-1 min-h-0 max-w-[1600px] w-full mx-auto p-3 sm:p-4 overflow-hidden"
      >
        {loading || !doc ? (
          <div className="h-full flex items-center justify-center bg-white border border-[#E2DDD4]">
            <p className="text-sm text-[#57534E]">
              Analisando estrutura e dados sensíveis do documento...
            </p>
          </div>
        ) : (
          <div className="h-full grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-3 sm:gap-4 min-h-0">
            {/* Left Audit Rail */}
            <div
              className={`min-h-0 h-full ${
                mobileTab === 'audit' ? 'block' : 'hidden lg:block'
              }`}
            >
              <AuditSidebar
                findings={findings}
                metadata={doc.metadata}
                scrubMetadata={scrubMetadata}
                redactionStyle={redactionStyle}
                selectedCategory={selectedCategory}
                searchQuery={searchQuery}
                selectedFindingId={selectedFindingId}
                customTerms={customTerms}
                onSelectCategory={setSelectedCategory}
                onSearchChange={setSearchQuery}
                onSelectFinding={(id) => {
                  setSelectedFindingId(id);
                  if (mobileTab === 'audit') setMobileTab('redacted');
                }}
                onToggleFinding={handleToggleFinding}
                onToggleCategoryAll={handleToggleCategoryAll}
                onToggleAll={handleToggleAll}
                onToggleScrubMetadata={setScrubMetadata}
                onAddCustomTerm={handleAddCustomTerm}
                onRemoveCustomTerm={handleRemoveCustomTerm}
                onRemoveManualSpan={handleRemoveManualSpan}
              />
            </div>

            {/* Mirrored Split Document Viewer */}
            <div
              className={`min-h-0 h-full ${
                mobileTab === 'audit' ? 'hidden lg:block' : 'block'
              }`}
            >
              <MirroredDocumentView
                document={doc}
                findings={findings}
                redactionStyle={redactionStyle}
                syncScroll={syncScroll}
                selectedFindingId={selectedFindingId}
                mobilePane={mobileTab === 'original' ? 'original' : 'redacted'}
                onSelectFinding={setSelectedFindingId}
                onToggleFinding={handleToggleFinding}
                onAddManualSpan={handleAddManualSpan}
                onRemoveManualSpan={handleRemoveManualSpan}
                onAddCustomTerm={handleAddCustomTerm}
              />
            </div>
          </div>
        )}
      </main>

      {/* Modals */}
      {doc && (
        <ExportModal
          open={exportModalOpen}
          document={doc}
          findings={findings}
          profileId={profileId}
          redactionStyle={redactionStyle}
          scrubMetadata={scrubMetadata}
          exporting={exporting}
          onClose={() => setExportModalOpen(false)}
          onExportOriginalFormat={() => void handleExportOriginalFormat()}
          onExportAuditReport={handleExportAuditReport}
          onExportPlainText={handleExportPlainText}
        />
      )}

      <NormsModal
        open={normsModalOpen}
        onClose={() => setNormsModalOpen(false)}
      />
    </div>
  );
}
