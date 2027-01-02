import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  AlertTriangle, AlignVerticalJustifyCenter, ArrowLeft, BookOpen, CheckCircle2,
  Columns2, Download, Link2, PanelLeft, Rows2, Upload, X,
} from 'lucide-react';
import { AuditSidebar } from './components/AuditSidebar';
import { CreditosTab } from './components/CreditosTab';
import { ExportModal } from './components/ExportModal';
import { GuideModal } from './components/GuideModal';
import { HomeLauncher } from './components/HomeLauncher';
import { ImageExportModal } from './components/ImageExportModal';
import { ImageRedactionWorkspace } from './components/ImageRedactionWorkspace';
import { MemoriaVivaBrandHeader } from './components/MemoriaVivaBrand';
import { MirroredDocumentView } from './components/MirroredDocumentView';
import { NormsModal } from './components/NormsModal';
import { PdfExportModal } from './components/PdfExportModal';
import { PdfRedactionWorkspace } from './components/PdfRedactionWorkspace';
import { NORM_PROFILES } from './engine/detector';
import { inspectLegacyBinaryOffice } from './engine/legacyOffice';
import { getExportFormat } from './engine/office';
import type { NormProfileId, RedactionStyle } from './engine/types';
import { useImageRedactionFlow } from './hooks/useImageRedactionFlow';
import { formatFileSize, useOfficeRedactionFlow } from './hooks/useOfficeRedactionFlow';
import { usePdfRedactionFlow } from './hooks/usePdfRedactionFlow';
import { UI_LEGAL_NOTICES } from './utils/legalRedactionCatalog';
import { detectMemoriaVivaFileKind } from './utils/memoriaVivaFileRouter';
import { getUnsupportedImageMessage } from './utils/memoriaVivaImageRedactor';
import type { RedactionProfile } from './utils/memoriaVivaXlsxRedactor';

const READING_MODES = [
  { id: 'single' as const, label: 'Leitura única', title: 'Folha única ampla para leitura confortável sem dividir a atenção', Icon: BookOpen },
  { id: 'side-by-side' as const, label: 'Espelhado', title: 'Comparação lado a lado entre original e tarjado', Icon: Columns2 },
  { id: 'stacked' as const, label: 'Empilhado', title: 'Comparação empilhada (cima e baixo — ideal para tabelas largas)', Icon: Rows2 },
];

const REDACTION_STYLES = [
  { id: 'legal' as const, label: 'Etiqueta LGPD' },
  { id: 'bar' as const, label: 'Tarja' },
  { id: 'pseudonym' as const, label: 'Pseudônimo' },
];

const PRIMARY_CTA_CLASS =
  'inline-flex items-center gap-2 rounded-lg bg-[#1E4635] text-[#FBF9F4] px-4 py-2 text-xs font-medium hover:bg-[#163628] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E4635] transition-colors whitespace-nowrap shrink-0 cursor-pointer';

export default function App() {
  const [profileId, setProfileId] = useState<NormProfileId>('memoria_viva_publico');
  const [redactionStyle, setRedactionStyle] = useState<RedactionStyle>('legal');
  const [scrubMetadata, setScrubMetadata] = useState<boolean>(true);
  const [preserveInstitutionalPhones, setPreserveInstitutionalPhones] = useState<boolean>(true);
  const [hideObservationsInPublic, setHideObservationsInPublic] = useState<boolean>(false);
  const [studentRedactionDowngradeWarning, setStudentRedactionDowngradeWarning] = useState<boolean>(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [normsModalOpen, setNormsModalOpen] = useState<boolean>(false);
  const [guideModalOpen, setGuideModalOpen] = useState<boolean>(false);
  const [showCredits, setShowCredits] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const clearNonOfficeRef = useRef<() => void>(() => {});
  const clearImageRef = useRef<() => void>(() => {});

  const memoriaVivaProfile: RedactionProfile =
    profileId === 'memoria_viva_interno' ? 'INTERNO_SEM_CONTATOS' : 'PUBLICO_ANONIMIZADO';

  const officeFlow = useOfficeRedactionFlow({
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
    clearOtherFlows: () => clearNonOfficeRef.current(),
  });

  const pdfFlow = usePdfRedactionFlow({
    memoriaVivaProfile,
    preserveInstitutionalPhones,
    scrubMetadata,
    auxDiscenteNamesText: officeFlow.auxDiscenteNamesText,
    auxDocenteNamesText: officeFlow.auxDocenteNamesText,
    parsedAuxDiscenteNames: officeFlow.parsedAuxDiscenteNames,
    parsedAuxDocenteNames: officeFlow.parsedAuxDocenteNames,
    setAuxDiscenteNamesText: officeFlow.setAuxDiscenteNamesText,
    setAuxDocenteNamesText: officeFlow.setAuxDocenteNamesText,
    setLoading,
    setErrorMessage,
    setStatusNotice,
    clearOtherFlows: () => { officeFlow.clearOfficeFlow(); clearImageRef.current(); },
  });

  const imageFlow = useImageRedactionFlow({
    profile: memoriaVivaProfile,
    auxDiscenteNamesText: officeFlow.auxDiscenteNamesText,
    auxDocenteNamesText: officeFlow.auxDocenteNamesText,
    parsedAuxDiscenteNames: officeFlow.parsedAuxDiscenteNames,
    parsedAuxDocenteNames: officeFlow.parsedAuxDocenteNames,
    setAuxDiscenteNamesText: officeFlow.setAuxDiscenteNamesText,
    setLoading,
    setErrorMessage,
    setStatusNotice,
    clearOtherFlows: () => { officeFlow.clearOfficeFlow(); pdfFlow.clearPdfFlow(); },
  });

  clearNonOfficeRef.current = () => { pdfFlow.clearPdfFlow(); imageFlow.clearImageFlow(); };
  clearImageRef.current = imageFlow.clearImageFlow;

  const { doc, findings, legacyBinaryAlert, legacyExtractingPdf } = officeFlow;
  const { pdfSession } = pdfFlow;
  const { imageSession } = imageFlow;
  const hideDiscenteNames = profileId === 'memoria_viva_publico' || profileId === 'double_blind';

  const handleCloseDocument = () => {
    setShowCredits(false);
    officeFlow.clearOfficeFlow();
    pdfFlow.clearPdfFlow();
    imageFlow.clearImageFlow();
    setErrorMessage(null);
    setStatusNotice(null);
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setShowCredits(false);
    const kind = detectMemoriaVivaFileKind(file.name, file.type);
    if (kind === 'unsupported_image') {
      setErrorMessage(getUnsupportedImageMessage(file.name));
      return;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const legacyCheck = inspectLegacyBinaryOffice(bytes, file.name);
    if (legacyCheck) {
      officeFlow.setLegacyBinaryAlert({ inspection: legacyCheck, bytes });
      return;
    }

    if (kind === 'image') {
      const ok = await imageFlow.loadImageFile(bytes, file.name, file.type);
      if (ok) {
        setStatusNotice(`Imagem "${file.name}" carregada em resolução nativa para tarjamento visual irreversível.`);
      }
    } else if (kind === 'pdf') {
      await pdfFlow.loadPdfFile(bytes, file.name);
      setStatusNotice(`PDF "${file.name}" carregado localmente para revisão e rasterização seletiva.`);
    } else {
      await officeFlow.loadParsedDocument(bytes, file.name, profileId);
      setStatusNotice(`Documento "${file.name}" carregado e analisado localmente.`);
    }
    window.setTimeout(() => setStatusNotice(null), 4000);
  };

  const handleProfileChange = (nextProfile: NormProfileId) => {
    setProfileId(nextProfile);
    if (nextProfile === 'memoria_viva_publico' || nextProfile === 'double_blind') {
      setStudentRedactionDowngradeWarning(false);
    }
    setScrubMetadata(NORM_PROFILES[nextProfile].scrubMetadataByDefault);
    if (doc) {
      officeFlow.reanalyzeForProfile(nextProfile);
    } else if (pdfSession) {
      void pdfFlow.reanalyzePdfWithOptions({
        nextProfile: nextProfile === 'memoria_viva_interno' ? 'INTERNO_SEM_CONTATOS' : 'PUBLICO_ANONIMIZADO',
      });
    } else {
      officeFlow.reanalyzeForProfile(nextProfile);
    }
  };

  const handleToggleHideDiscenteNames = (nextHide: boolean) => {
    setStudentRedactionDowngradeWarning(!nextHide);
    handleProfileChange(nextHide ? 'memoria_viva_publico' : 'memoria_viva_interno');
  };

  const handleTogglePreserveInstitutionalPhones = (nextPreserve: boolean) => {
    setPreserveInstitutionalPhones(nextPreserve);
    if (doc) officeFlow.reanalyzeForInstitutionalPhones(nextPreserve);
    else if (pdfSession) void pdfFlow.reanalyzePdfWithOptions({ nextPreserveInstitutionalPhones: nextPreserve });
  };

  const handleToggleHideObservationsInPublic = (nextHide: boolean) => {
    setHideObservationsInPublic(nextHide);
    officeFlow.reanalyzeForHideObservations(nextHide);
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
    if (dropped) void handleFileSelected(dropped);
  };

  const headerCta =
    showCredits && (doc || pdfSession || imageSession)
      ? { label: 'Voltar ao documento', onClick: () => setShowCredits(false), Icon: ArrowLeft }
      : doc && !showCredits
        ? { label: `Exportar .${getExportFormat(doc.format)}`, onClick: () => officeFlow.setExportModalOpen(true), Icon: Download }
        : pdfSession && !showCredits
          ? { label: 'Exportar .pdf', onClick: pdfFlow.handleOpenPdfExport, Icon: Download }
          : imageSession && !showCredits
            ? { label: `Exportar .${imageSession.outputFormat}`, onClick: () => imageFlow.setImageExportModalOpen(true), Icon: Download }
            : { label: 'Abrir documento', onClick: () => fileInputRef.current?.click(), Icon: Upload };
  const HeaderCtaIcon = headerCta.Icon;

  const docToolbarRightPrefix: ReactNode = (
    <div role="group" aria-label="Modo de visualização do documento" className="hidden lg:inline-flex rounded-lg bg-[#EAE4D7] p-0.5 gap-0.5">
      {READING_MODES.map(({ id, label, title, Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={officeFlow.mirrorOrientation === id}
          title={title}
          onClick={() => officeFlow.setMirrorOrientation(id)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            officeFlow.mirrorOrientation === id ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs' : 'text-[#635D54] hover:text-[#221F1B]'
          }`}
        >
          <Icon className="w-3.5 h-3.5" aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );

  const docToolbarRightSuffix: ReactNode = (
    <>
      <div role="group" aria-label="Estilo de tarjamento" className="inline-flex rounded-lg bg-[#EAE4D7] p-0.5 gap-0.5">
        {REDACTION_STYLES.map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={redactionStyle === opt.id}
            onClick={() => setRedactionStyle(opt.id)}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              redactionStyle === opt.id ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs' : 'text-[#635D54] hover:text-[#221F1B]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {officeFlow.mirrorOrientation !== 'single' && (
        <>
          <button
            type="button"
            aria-pressed={officeFlow.syncScroll}
            title="Ativar ou desativar rolagem sincronizada"
            onClick={() => officeFlow.setSyncScroll((v) => !v)}
            className={`hidden lg:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              officeFlow.syncScroll ? 'bg-[#EAF1EC] text-[#1C4034] border-[#BFD5C9]' : 'bg-[#FAF8F4] text-[#635D54] border-[#DDD4C4]'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            Sincronizar
          </button>
          <button
            type="button"
            title="Realinhar e parear as linhas visíveis entre Original e Proposta"
            onClick={officeFlow.handleAlignLines}
            className={`hidden lg:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              officeFlow.justAligned
                ? 'bg-[#EAF1EC] text-[#1C4034] border-[#BFD5C9]'
                : 'bg-[#FAF8F4] text-[#26231F] border-[#DDD4C4] hover:border-[#B9AE9B]'
            }`}
          >
            <AlignVerticalJustifyCenter className="w-3.5 h-3.5" aria-hidden="true" />
            {officeFlow.justAligned ? 'Pareadas' : 'Parear linhas'}
          </button>
        </>
      )}
    </>
  );

  const activeToolbar = showCredits
    ? null
    : doc
      ? {
          selectId: 'norm-profile-select',
          fileTitle: `${doc.fileName} (${formatFileSize(doc.sizeBytes)})`,
          fileName: doc.fileName,
          metaText: formatFileSize(doc.sizeBytes),
          metaClassName: 'text-[#8E8679] shrink-0',
          fileWrapClass: 'hidden xl:flex',
          fileNameMaxW: 'max-w-[230px]',
          sidebarTitle: sidebarOpen ? 'Ocultar painel lateral para leitura em tela ampla' : 'Mostrar painel lateral de ocorrências',
          rightWrapClass: 'flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0',
          normWrapClass: 'flex items-center gap-1.5',
          rightPrefix: docToolbarRightPrefix,
          rightSuffix: docToolbarRightSuffix,
        }
      : imageSession && !pdfSession
        ? {
            selectId: 'image-norm-select',
            fileTitle: `${imageSession.fileName} (${imageSession.widthPx}×${imageSession.heightPx} px)`,
            fileName: imageSession.fileName,
            metaText: `${imageSession.widthPx}×${imageSession.heightPx} px · ${formatFileSize(imageSession.sizeBytes)}`,
            metaClassName: 'text-[#8E8679] shrink-0 tabular-nums',
            fileWrapClass: 'hidden sm:flex',
            fileNameMaxW: 'max-w-[260px]',
            rightWrapClass: 'flex items-center gap-2 shrink-0',
            normWrapClass: 'flex items-center gap-2',
          }
        : pdfSession
          ? {
              selectId: 'pdf-norm-select',
              fileTitle: `${pdfSession.fileName} (${formatFileSize(pdfSession.sizeBytes)})`,
              fileName: pdfSession.fileName,
              metaText: `${formatFileSize(pdfSession.sizeBytes)} · ${pdfSession.pageCount} pág.`,
              metaClassName: 'text-[#8E8679] shrink-0',
              fileWrapClass: 'hidden sm:flex',
              fileNameMaxW: 'max-w-[260px]',
              rightWrapClass: 'flex items-center gap-2 shrink-0',
              normWrapClass: 'flex items-center gap-2',
            }
          : null;

  const imageWorkspaceProps = imageFlow.getWorkspaceProps(sidebarOpen);
  const imageExportModalProps = imageFlow.getExportModalProps();
  const pdfWorkspaceProps = pdfFlow.getWorkspaceProps({
    sidebarOpen,
    onTogglePreserveInstitutionalPhones: handleTogglePreserveInstitutionalPhones,
    onToggleScrubMetadata: setScrubMetadata,
  });
  const pdfExportModalProps = pdfFlow.getExportModalProps();
  const auditSidebarProps = officeFlow.getAuditSidebarProps({
    hideDiscenteNames,
    studentRedactionDowngradeWarning,
    onToggleScrubMetadata: setScrubMetadata,
    onTogglePreserveInstitutionalPhones: handleTogglePreserveInstitutionalPhones,
    onToggleHideDiscenteNames: handleToggleHideDiscenteNames,
    onToggleHideObservationsInPublic: handleToggleHideObservationsInPublic,
  });
  const viewerProps = officeFlow.getViewerProps(() => setGuideModalOpen(true));
  const officeExportModalProps = officeFlow.getExportModalProps({ studentRedactionDowngradeWarning });

  return (
    <div onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop} className="h-screen flex flex-col bg-[#F5F2EB] text-[#1E2421] overflow-hidden">
      {/* 3px institutional signature gradient bar (#1E4635 -> #9A5B25) */}
      <div className="h-[3px] w-full shrink-0 bg-gradient-to-r from-[#1E4635] to-[#9A5B25]" aria-hidden="true" />

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        aria-label="Selecionar documento Office, PDF, imagem ou texto"
        accept=".xlsx,.docx,.pdf,.jpg,.jpeg,.png,.webp,.bmp,.docm,.dotx,.dotm,.xlsm,.xltx,.xltm,.pptx,.pptm,.ppsx,.potx,.rtf,.odt,.ods,.odp,.csv,.tsv,.html,.htm,.txt,.md,.doc,.xls,.ppt"
        className="hidden"
        onChange={(e) => { void handleFileSelected(e.target.files?.[0]); e.target.value = ''; }}
      />

      {/* Global Drag Overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#1E4635]/10 backdrop-blur-[2px] border-2 border-dashed border-[#1E4635] pointer-events-none">
          <div className="rounded-2xl bg-[#FBF9F4] border border-[#1E4635]/40 px-8 py-6 text-center shadow-lg">
            <Upload className="w-6 h-6 text-[#1E4635] mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-semibold text-[#1E2421]">Solte o documento ou imagem para analisar localmente</p>
            <p className="mt-1 text-xs text-[#4A534E]">
              Office (.xlsx, .docx, .pptx, .rtf), LibreOffice (.odt, .ods, .odp), PDF (.pdf seletivo), Imagens (.jpg, .jpeg, .png, .webp, .bmp), CSV/TSV, HTML, TXT e MD
            </p>
          </div>
        </div>
      )}

      {/* Top Bar Contract (3 zones + institutional brand header) */}
      <header className="border-b border-[#E2DCD0] bg-[#FBF9F4] shrink-0">
        <div className="max-w-[1600px] mx-auto px-3.5 sm:px-5 min-h-16 py-2 flex items-center justify-between gap-3 sm:gap-6">
          <MemoriaVivaBrandHeader onGoHome={handleCloseDocument} />

          <nav aria-label="Navegação principal" className="hidden md:flex items-center gap-5 text-sm font-medium text-[#4A534E]">
            <button type="button" onClick={() => fileInputRef.current?.click()} className="hover:text-[#1E2421] transition-colors whitespace-nowrap shrink-0 cursor-pointer">Abrir arquivo</button>
            <button type="button" onClick={() => setNormsModalOpen(true)} className="hover:text-[#1E2421] transition-colors whitespace-nowrap shrink-0 cursor-pointer">Normas</button>
            <button type="button" onClick={() => setGuideModalOpen(true)} className="hover:text-[#1E2421] transition-colors whitespace-nowrap shrink-0 cursor-pointer">Guia de uso</button>
            <button
              type="button"
              aria-current={showCredits ? 'page' : undefined}
              onClick={() => setShowCredits((prev) => !prev)}
              className={`rounded-md px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showCredits ? 'bg-[#E8F0EC] text-[#1E4635] font-semibold' : 'text-[#4A534E] hover:text-[#1E2421]'
              }`}
            >
              Créditos
            </button>
            {doc && !showCredits && (
              <button type="button" onClick={officeFlow.handleExportAuditReport} className="hover:text-[#1E2421] transition-colors whitespace-nowrap shrink-0 cursor-pointer">Auditoria JSON</button>
            )}
          </nav>

          <button type="button" onClick={headerCta.onClick} className={PRIMARY_CTA_CLASS}>
            <HeaderCtaIcon className="w-3.5 h-3.5" aria-hidden="true" />
            {headerCta.label}
          </button>
        </div>
      </header>

      {/* Calm Single-Row Active Workspace Toolbar (Image / PDF / Office) */}
      {activeToolbar && (
        <div className="border-b border-[#E2DCD0] bg-[#F5F2EB] shrink-0">
          <div className="max-w-[1600px] mx-auto px-5 py-2 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <button type="button" onClick={handleCloseDocument} className="inline-flex items-center gap-1.5 rounded-lg bg-[#FAF8F4] text-[#635D54] border border-[#DDD4C4] px-2.5 py-1.5 text-xs font-medium hover:text-[#221F1B] hover:border-[#B9AE9B] transition-colors whitespace-nowrap shrink-0 cursor-pointer">
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Início
              </button>
              <button
                type="button"
                aria-pressed={sidebarOpen}
                title={activeToolbar.sidebarTitle}
                onClick={() => setSidebarOpen((v) => !v)}
                className={`hidden lg:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sidebarOpen ? 'bg-[#EAF1EC] text-[#1C4034] border-[#BFD5C9]' : 'bg-[#FAF8F4] text-[#635D54] border-[#DDD4C4] hover:text-[#221F1B]'
                }`}
              >
                <PanelLeft className="w-3.5 h-3.5" aria-hidden="true" />
                {sidebarOpen ? 'Ocultar painel' : 'Mostrar painel'}
              </button>
              <span className="hidden xl:inline text-[#D4CAB7] shrink-0" aria-hidden="true">·</span>
              <div title={activeToolbar.fileTitle} className={`${activeToolbar.fileWrapClass} items-center gap-1.5 min-w-0 text-xs font-mono text-[#635D54]`}>
                <span className={`truncate ${activeToolbar.fileNameMaxW}`}>{activeToolbar.fileName}</span>
                <span className={activeToolbar.metaClassName}>{activeToolbar.metaText}</span>
              </div>
            </div>

            <div className={activeToolbar.rightWrapClass}>
              {activeToolbar.rightPrefix}
              <div className={activeToolbar.normWrapClass}>
                <label htmlFor={activeToolbar.selectId} className="text-xs text-[#635D54] whitespace-nowrap">Norma:</label>
                <select
                  id={activeToolbar.selectId}
                  value={profileId}
                  onChange={(e) => handleProfileChange(e.target.value as NormProfileId)}
                  className="rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1.5 text-xs font-medium text-[#221F1B] focus:outline-none focus:border-[#265344] cursor-pointer"
                >
                  {Object.values(NORM_PROFILES).map((p) => (
                    <option key={p.id} value={p.id}>{p.shortLabel}</option>
                  ))}
                </select>
              </div>
              {activeToolbar.rightSuffix}
            </div>
          </div>
        </div>
      )}

      {/* Inline Feedback Banner (error or confirmation) */}
      {(errorMessage || statusNotice) && (
        <div
          role={errorMessage ? 'alert' : 'status'}
          className={`px-5 py-2 text-xs border-b shrink-0 flex items-center justify-between gap-4 ${
            errorMessage ? 'bg-[#FBF0ED] text-[#7A2E20] border-[#E8C5BC]' : 'bg-[#EAF1EC] text-[#1C4034] border-[#C9DDD2]'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {!errorMessage && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
            {errorMessage || statusNotice}
          </span>
          <button type="button" onClick={() => { setErrorMessage(null); setStatusNotice(null); }} className="underline cursor-pointer">Fechar</button>
        </div>
      )}

      {/* Archival Warning Banner for Individual Registration Forms (Ficha Cadastral Individual) */}
      {!showCredits && doc && officeFlow.cadastralFormInfo?.isCadastralForm && (
        <div role="status" aria-label="Aviso arquivístico de Ficha Cadastral Individual" className="px-5 py-2.5 text-xs border-b border-[#E0C6AB] bg-[#F5ECE3] text-[#7A440A] shrink-0">
          <div className="max-w-[1600px] mx-auto flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#9A5B25] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong className="font-semibold text-[#5C3105]">{UI_LEGAL_NOTICES.cadastralFormRestrictedTitle}:</strong>{' '}
              {UI_LEGAL_NOTICES.cadastralFormRestrictedNotice}
            </p>
          </div>
        </div>
      )}

      {/* Mobile View Switcher (< 1024px, shown only when document is open) */}
      {!showCredits && doc && (
        <div className="lg:hidden border-b border-[#E2DCD0] bg-[#FBF9F4] px-4 py-2 shrink-0">
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#ECE7DC] p-1">
            {(
              [
                { id: 'original', label: 'Original', activeText: 'text-[#221F1B]' },
                { id: 'redacted', label: 'Tarjado', activeText: 'text-[#265344]' },
                { id: 'audit', label: `Ocorrências (${findings.length})`, activeText: 'text-[#221F1B]' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={officeFlow.mobileTab === tab.id}
                onClick={() => officeFlow.setMobileTab(tab.id)}
                className={`py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  officeFlow.mobileTab === tab.id ? `bg-[#FAF8F4] ${tab.activeText} shadow-xs` : 'text-[#635D54]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Content Area: Credits Tab OR Program Home Launcher OR Image/PDF/Office Workspace */}
      <main id="workspace" className={`flex-1 min-h-0 w-full overflow-hidden ${!showCredits && (doc || pdfSession || imageSession) ? 'max-w-[1600px] mx-auto p-3.5 sm:p-4' : ''}`}>
        {showCredits ? (
          <div className="h-full overflow-y-auto doc-scroll bg-[#F5F2EB]"><CreditosTab /></div>
        ) : loading ? (
          <div className="h-full flex items-center justify-center bg-[#F5F2EB]">
            <div className="rounded-2xl bg-[#FBF9F4] border border-[#E2DCD0] px-8 py-6 text-center">
              <p className="text-sm font-medium text-[#1E2421]">Analisando estrutura e dados sensíveis do arquivo...</p>
              <p className="mt-1 text-xs text-[#4A534E]">O processamento acontece localmente no seu navegador.</p>
            </div>
          </div>
        ) : imageWorkspaceProps && !doc && !pdfSession ? (
          <ImageRedactionWorkspace {...imageWorkspaceProps} />
        ) : pdfWorkspaceProps && !doc ? (
          <PdfRedactionWorkspace {...pdfWorkspaceProps} />
        ) : !doc ? (
          <HomeLauncher
            profileId={profileId}
            redactionStyle={redactionStyle}
            scrubMetadata={scrubMetadata}
            preserveInstitutionalPhones={preserveInstitutionalPhones}
            hideDiscenteNames={hideDiscenteNames}
            hideObservationsInPublic={hideObservationsInPublic}
            studentRedactionDowngradeWarning={studentRedactionDowngradeWarning}
            auxDiscenteNamesText={officeFlow.auxDiscenteNamesText}
            auxDocenteNamesText={officeFlow.auxDocenteNamesText}
            isDragging={isDragging}
            onSelectFileClick={() => fileInputRef.current?.click()}
            onProfileChange={handleProfileChange}
            onRedactionStyleChange={setRedactionStyle}
            onToggleScrubMetadata={setScrubMetadata}
            onTogglePreserveInstitutionalPhones={handleTogglePreserveInstitutionalPhones}
            onToggleHideDiscenteNames={handleToggleHideDiscenteNames}
            onToggleHideObservationsInPublic={handleToggleHideObservationsInPublic}
            onChangeAuxDiscenteNamesText={officeFlow.setAuxDiscenteNamesText}
            onChangeAuxDocenteNamesText={officeFlow.setAuxDocenteNamesText}
            onOpenNorms={() => setNormsModalOpen(true)}
          />
        ) : (
          <div className={`h-full grid grid-cols-1 gap-4 min-h-0 ${sidebarOpen ? 'lg:grid-cols-[348px_minmax(0,1fr)]' : 'lg:grid-cols-1'}`}>
            <div className={`min-h-0 h-full ${officeFlow.mobileTab === 'audit' ? 'block' : sidebarOpen ? 'hidden lg:block' : 'hidden'}`}>
              {auditSidebarProps && <AuditSidebar {...auditSidebarProps} />}
            </div>
            <div className={`min-h-0 h-full ${officeFlow.mobileTab === 'audit' ? 'hidden lg:block' : 'block'}`}>
              {viewerProps && <MirroredDocumentView {...viewerProps} />}
            </div>
          </div>
        )}
      </main>

      {/* Minimalist Single-Line Institutional Footer */}
      <footer className="shrink-0 border-t border-[#E2DCD0] bg-[#FBF9F4] px-5 py-2 text-center text-[11.5px] text-[#4A534E]">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5">
          <span>Projeto Memória Viva (UEMG / FAE-UFMG)</span>
          <span aria-hidden="true" className="text-[#CFC7B8]">·</span>
          <span>Processamento 100% local</span>
          <span aria-hidden="true" className="text-[#CFC7B8]">·</span>
          <button type="button" onClick={() => setShowCredits(true)} className={`underline-offset-2 hover:underline transition-colors cursor-pointer ${showCredits ? 'font-semibold text-[#1E4635]' : 'text-[#4A534E] hover:text-[#1E4635]'}`}>
            Créditos
          </button>
        </div>
      </footer>

      {/* Modals */}
      {officeExportModalProps && <ExportModal {...officeExportModalProps} />}
      {pdfExportModalProps && <PdfExportModal {...pdfExportModalProps} />}
      {imageExportModalProps && <ImageExportModal {...imageExportModalProps} />}

      {/* Safe Policy Modal for Legacy Office 97–2003 OLE2 Binary Files (.doc, .xls, .ppt) */}
      {legacyBinaryAlert && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="legacy-office-modal-title"
          onClick={(e) => { if (e.target === e.currentTarget && !legacyExtractingPdf) officeFlow.setLegacyBinaryAlert(null); }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#221F1B]/45 p-4"
        >
          <div className="w-full max-w-xl rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#DEB98A] shadow-xl">
            <div className="px-5 py-3.5 border-b border-[#EAD7BD] bg-[#FBF2E6] flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-[#A45D12] shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h2 id="legacy-office-modal-title" className="font-serif text-base font-semibold text-[#5C3105]">{legacyBinaryAlert.inspection.title}</h2>
                  <p className="text-[11px] font-mono text-[#7A440A] mt-0.5">
                    {legacyBinaryAlert.inspection.fileName} ({formatFileSize(legacyBinaryAlert.inspection.sizeBytes)}) · OLE2 Office 97–2003
                  </p>
                </div>
              </div>
              <button type="button" aria-label="Fechar aviso de formato legado" onClick={() => officeFlow.setLegacyBinaryAlert(null)} className="p-1 rounded-lg text-[#7A440A] hover:bg-[#F2E2CC] cursor-pointer">
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="px-5 py-4 space-y-3.5 text-xs text-[#26231F] leading-relaxed">
              <p>{legacyBinaryAlert.inspection.message}</p>
              <div className="rounded-xl bg-[#F5F1E9] border border-[#E2DACB] p-3.5 space-y-1.5">
                <div className="font-semibold text-[#221F1B]">Como converter com segurança (recomendado):</div>
                <ol className="list-decimal pl-4 space-y-1 text-[#4F4A42]">
                  {legacyBinaryAlert.inspection.conversionSteps.map((step, i) => <li key={i}>{step}</li>)}
                </ol>
              </div>
              {legacyBinaryAlert.inspection.allowSanitizedExtraction ? (
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] font-medium text-[#7A440A]">Opção explícita para este `.doc` simples sem imagens (somente texto/tabelas):</div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <button type="button" disabled={legacyExtractingPdf} onClick={() => void officeFlow.handleOptInLegacyDocToDocx()} className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#265344] text-[#FAF8F4] px-3.5 py-2 text-xs font-medium hover:bg-[#1C4034] disabled:opacity-55 transition-colors cursor-pointer">
                      Extrair texto sanitizado (.docx)
                    </button>
                    <button type="button" disabled={legacyExtractingPdf} onClick={() => void officeFlow.handleOptInLegacyDocToPdf()} className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FAF8F4] text-[#1C4034] border border-[#265344]/40 px-3.5 py-2 text-xs font-medium hover:bg-[#EAF1EC] disabled:opacity-55 transition-colors cursor-pointer">
                      {legacyExtractingPdf ? 'Gerando PDF sanitizado...' : 'Extrair e baixar PDF sanitizado (.pdf)'}
                    </button>
                  </div>
                  <button type="button" onClick={() => officeFlow.setLegacyBinaryAlert(null)} className="w-full rounded-lg bg-[#FAF8F4] text-[#5B554C] border border-[#DDD4C4] px-3.5 py-1.5 text-xs font-medium hover:bg-[#F5F1E9] transition-colors cursor-pointer">
                    Cancelar e converter no Word / LibreOffice
                  </button>
                </div>
              ) : (
                <div className="flex justify-end pt-1">
                  <button type="button" onClick={() => officeFlow.setLegacyBinaryAlert(null)} className="rounded-lg bg-[#265344] text-[#FAF8F4] px-4 py-2 text-xs font-medium hover:bg-[#1C4034] transition-colors cursor-pointer">
                    Entendi — vou converter para {legacyBinaryAlert.inspection.recommendedExtension}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <NormsModal open={normsModalOpen} onClose={() => setNormsModalOpen(false)} />
      <GuideModal open={guideModalOpen} onClose={() => setGuideModalOpen(false)} />
    </div>
  );
}
