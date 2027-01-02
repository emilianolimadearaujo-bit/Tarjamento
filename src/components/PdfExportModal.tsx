import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileCheck2,
  Flame,
  Info,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  LEGAL_REDACTION_CATALOG,
  normalizeAsciiFilename,
  UI_LEGAL_NOTICES,
} from '../utils/legalRedactionCatalog';
import type {
  PdfRedactionBox,
  PdfRedactionDetailedResult,
} from '../utils/memoriaVivaPdfRedactor';
import type { RedactionProfile } from '../utils/memoriaVivaXlsxRedactor';

interface PdfExportModalProps {
  open: boolean;
  fileName: string;
  pageCount: number;
  boxes: PdfRedactionBox[];
  dpi: number;
  profile: RedactionProfile;
  verifying: boolean;
  progress: { current: number; total: number } | null;
  result: PdfRedactionDetailedResult | null;
  error: string | null;
  onToggleBox: (boxId: string) => void;
  onToggleAllBoxes: (approved: boolean) => void;
  onStartBurn: () => void;
  onResetResult: () => void;
  onClose: () => void;
  onDownloadPdf: () => void;
  onDownloadAuditJson: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortHash(hex: string): string {
  return `${hex.slice(0, 12)}…${hex.slice(-8)}`;
}

export function PdfExportModal({
  open,
  fileName,
  pageCount,
  boxes,
  dpi,
  profile,
  verifying,
  progress,
  result,
  error,
  onToggleBox,
  onToggleAllBoxes,
  onStartBurn,
  onResetResult,
  onClose,
  onDownloadPdf,
  onDownloadAuditJson,
}: PdfExportModalProps) {
  const [humanConfirmed, setHumanConfirmed] = useState(false);

  useEffect(() => {
    if (open) setHumanConfirmed(false);
  }, [open, result?.audit.sha256]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !verifying) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, verifying, onClose]);

  const approvedBoxes = useMemo(() => boxes.filter((b) => b.approved), [boxes]);
  const plannedRasterPages = useMemo(() => {
    const pages = new Set<number>();
    for (const b of approvedBoxes) pages.add(b.pageIndex);
    return pages.size;
  }, [approvedBoxes]);
  const plannedVectorPages = Math.max(0, pageCount - plannedRasterPages);

  if (!open) return null;

  const isReviewStage = !verifying && !result && !error;
  const outputName =
    result?.suggestedFileName ?? normalizeAsciiFilename(fileName, profile, 'pdf');
  const audit = result?.audit ?? null;
  const issues = audit?.issues ?? [];
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const canDownload = !verifying && Boolean(audit?.passed) && humanConfirmed;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdf-export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !verifying) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#221F1B]/40 p-4"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#E2DACB] shadow-xl">
        <div className="px-5 py-3.5 border-b border-[#EAE3D6] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="pdf-export-modal-title"
              className="font-serif text-lg font-medium text-[#221F1B]"
            >
              {isReviewStage
                ? 'Revisão obrigatória antes de queimar o PDF'
                : 'Exportar PDF com tarjamento seletivo irreversível'}
            </h2>
            <p className="text-[11.5px] text-[#635D54] mt-0.5">
              {isReviewStage
                ? 'Desmarque eventuais falsos positivos antes de clicar em "Gerar PDF Tarjado".'
                : 'Rasterização seletiva: apenas páginas tarjadas viram imagem; demais páginas permanecem vetoriais com Ctrl+F.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar janela de exportação PDF"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#635D54] hover:text-[#221F1B] hover:bg-[#ECE7DC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 overflow-y-auto doc-scroll space-y-3.5">
          {/* Mandatory Technical Transparency Callout */}
          <div className="rounded-xl bg-[#EAF1EC] border border-[#C5DAD0] px-3.5 py-2.5 text-xs leading-relaxed text-[#1C4034] space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              {UI_LEGAL_NOTICES.pdfIrreversibleOutputLabel} — Rasterização seletiva por página
            </div>
            <p className="text-[#265344]">
              Somente as <strong>{plannedRasterPages} página(s)</strong> com ocultações aprovadas
              serão rasterizadas em <strong>{dpi} DPI</strong> (0 camada de texto e 0 links/anotações).
              As demais <strong>{plannedVectorPages} página(s)</strong> sem tarjas são copiadas
              intactas em vetor, preservando pesquisa <code>Ctrl+F</code> e peso original.
              Metadados globais (<code>Author</code> e <code>Producer</code>) são sempre higienizados.
            </p>
          </div>

          <dl className="divide-y divide-[#EAE3D6] rounded-xl overflow-hidden border border-[#E2DACB] bg-[#F5F1E9] text-xs">
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Arquivo de saída (ASCII)</dt>
              <dd className="font-mono font-medium text-[#221F1B] truncate">{outputName}</dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Cobertura seletiva</dt>
              <dd className="font-mono tabular-nums font-medium text-[#265344]">
                {approvedBoxes.length} de {boxes.length} ocorrências · {plannedRasterPages} pág.
                rasterizadas · {plannedVectorPages} pág. vetoriais (Ctrl+F)
              </dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Perfil normativo</dt>
              <dd className="text-[#221F1B] text-right">
                {profile === 'PUBLICO_ANONIMIZADO'
                  ? 'Acesso Público LGPD (PUBLICO_ANONIMIZADO)'
                  : 'Uso Interno Controlado (INTERNO_SEM_CONTATOS)'}
              </dd>
            </div>
          </dl>

          {/* STAGE 1: Mandatory Human Review Table BEFORE burning the PDF */}
          {isReviewStage ? (
            <>
              <section
                aria-label="Lista de revisão de ocorrências antes da queima do PDF"
                className="rounded-xl border border-[#DDD4C4] bg-[#FAF8F4] overflow-hidden"
              >
                <div className="px-3.5 py-2 border-b border-[#EAE3D6] bg-[#F2ECE0] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#221F1B]">
                    Ocorrências detectadas para revisão ({approvedBoxes.length}/{boxes.length} marcadas)
                  </span>
                  {boxes.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => onToggleAllBoxes(true)}
                        className="font-medium text-[#265344] hover:underline cursor-pointer"
                      >
                        Marcar todas
                      </button>
                      <span className="text-[#C8BFA9]">·</span>
                      <button
                        type="button"
                        onClick={() => onToggleAllBoxes(false)}
                        className="font-medium text-[#635D54] hover:text-[#221F1B] hover:underline cursor-pointer"
                      >
                        Desmarcar todas
                      </button>
                    </div>
                  )}
                </div>

                {boxes.length === 0 ? (
                  <div className="p-4 text-xs text-[#5B554C] leading-relaxed">
                    Nenhuma ocorrência sensível foi detectada neste PDF. Ao clicar em{' '}
                    <strong>Gerar PDF Tarjado</strong>, todas as {pageCount} páginas serão mantidas
                    vetoriais (Ctrl+F intacto) e os metadados globais serão higienizados.
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto doc-scroll">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-[#F5F1E9] text-[#5B554C] sticky top-0 border-b border-[#E2DACB]">
                        <tr>
                          <th className="px-3 py-2 w-10 text-center font-semibold">Tarjar</th>
                          <th className="px-3 py-2 w-20 font-semibold">Página</th>
                          <th className="px-3 py-2 w-44 font-semibold">Categoria</th>
                          <th className="px-3 py-2 font-semibold">Trecho detectado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EDE7DB]">
                        {boxes.map((box) => {
                          const catLabel = box.manual
                            ? 'Tarja manual'
                            : LEGAL_REDACTION_CATALOG[box.category].shortLabel;
                          return (
                            <tr
                              key={box.id}
                              onClick={() => onToggleBox(box.id)}
                              className={`cursor-pointer transition-colors ${
                                box.approved
                                  ? 'bg-[#FAF8F4] hover:bg-[#F3EFE6]'
                                  : 'bg-[#F5F1E9]/60 text-[#787166] hover:bg-[#EFEAE0]'
                              }`}
                            >
                              <td className="px-3 py-2 text-center align-top">
                                <input
                                  type="checkbox"
                                  checked={box.approved}
                                  aria-label={`Confirmar tarjamento na página ${box.pageIndex + 1}: ${box.matchedText}`}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => onToggleBox(box.id)}
                                  className="h-4 w-4 accent-[#265344] cursor-pointer"
                                />
                              </td>
                              <td className="px-3 py-2 font-mono font-semibold text-[#265344] whitespace-nowrap align-top tabular-nums">
                                Pág. {box.pageIndex + 1}
                              </td>
                              <td className="px-3 py-2 text-[#4F4A42] align-top">
                                {catLabel}
                              </td>
                              <td className="px-3 py-2 align-top break-words">
                                <span
                                  className={
                                    box.approved
                                      ? 'font-medium text-[#221F1B]'
                                      : 'line-through text-[#8A8275]'
                                  }
                                >
                                  {box.manual
                                    ? `Área manual (${Math.round(box.rect.width * 100)}% × ${Math.round(box.rect.height * 100)}%)`
                                    : box.matchedText}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Discrete DSpace PDF/A-2b Preservation Note */}
              <div className="rounded-xl bg-[#F5F1E9] border border-[#E2DACB] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#5B554C] flex items-start gap-2">
                <Info className="w-4 h-4 text-[#265344] shrink-0 mt-0.5" aria-hidden="true" />
                <span>{UI_LEGAL_NOTICES.pdfArchivalNota}</span>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onStartBurn}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#265344] text-[#FAF8F4] px-4 py-2.5 text-sm font-medium hover:bg-[#1C4034] transition-colors cursor-pointer"
                >
                  <Flame className="w-4 h-4 shrink-0" aria-hidden="true" />
                  Gerar PDF Tarjado
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center justify-center rounded-lg bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] px-4 py-2.5 text-xs font-medium hover:bg-[#F5F1E9] transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </>
          ) : (
            /* STAGE 2: Selective Burn-in Progress + Post-Redaction Autoaudit */
            <>
              <section
                aria-label="Autoauditoria pós-tarjamento do PDF"
                className="rounded-xl border border-[#DDD4C4] bg-[#FAF8F4] overflow-hidden"
              >
                <div className="px-3.5 py-2 border-b border-[#EAE3D6] bg-[#F2ECE0] flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#221F1B]">
                    <ShieldCheck className="w-4 h-4 text-[#265344]" aria-hidden="true" />
                    Autoauditoria pós-tarjamento
                  </span>
                  {verifying ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#635D54]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      {progress
                        ? `Queimando pág. tarjada ${progress.current}/${progress.total}...`
                        : 'Auditando PDF...'}
                    </span>
                  ) : audit?.passed ? (
                    <span className="text-[11px] font-semibold tracking-wide text-[#1C4034]">
                      APROVADO{warningCount > 0 ? ` · ${warningCount} aviso(s)` : ''}
                    </span>
                  ) : error || audit ? (
                    <span className="text-[11px] font-semibold tracking-wide text-[#8A2F1F]">
                      BLOQUEADO{errorCount > 0 ? ` · ${errorCount} erro(s)` : ''}
                    </span>
                  ) : null}
                </div>

                <div className="p-3.5 space-y-2.5 text-xs">
                  {verifying ? (
                    <p className="text-[#635D54]">
                      Rasterizando seletivamente {plannedRasterPages} página(s) em {dpi} DPI,
                      preservando {plannedVectorPages} página(s) vetoriais com Ctrl+F, higienizando
                      metadados globais e reabrindo o PDF final para auditoria...
                    </p>
                  ) : error ? (
                    <div className="rounded-lg bg-[#FBF0ED] border border-[#E8C5BC] p-3 text-[#7A2E20]">
                      {error}
                    </div>
                  ) : audit && result ? (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg bg-[#F5F1E9] border border-[#EAE3D6] px-3 py-2 text-[11px]">
                        <div>
                          <span className="block text-[10px] uppercase tracking-wide text-[#787166]">
                            Tarjas queimadas
                          </span>
                          <span className="font-mono font-semibold text-[#221F1B] tabular-nums">
                            {audit.redactedCellsCount}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase tracking-wide text-[#787166]">
                            Raster / Vetorial
                          </span>
                          <span className="font-mono font-semibold text-[#1C4034] tabular-nums">
                            {result.pagesRasterized} / {result.pagesPreservedVector} pág.
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase tracking-wide text-[#787166]">
                            Links removidos
                          </span>
                          <span className="font-mono font-semibold text-[#221F1B] tabular-nums">
                            {audit.removedHyperlinksCount}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase tracking-wide text-[#787166]">
                            Tamanho final
                          </span>
                          <span className="font-mono font-semibold text-[#221F1B] tabular-nums">
                            {formatBytes(audit.outputSizeBytes)}
                          </span>
                        </div>
                      </div>

                      <ul className="space-y-1.5">
                        <li className="flex items-start justify-between gap-3">
                          <span className="inline-flex items-center gap-2 text-[#26231F]">
                            {audit.passed ? (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-[#265344] shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <AlertTriangle
                                className="w-3.5 h-3.5 text-[#A13623] shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            Páginas tarjadas sem camada textual nem links
                          </span>
                          <span
                            className={`font-mono ${
                              audit.passed ? 'text-[#1C4034]' : 'text-[#8A2F1F] font-semibold'
                            }`}
                          >
                            {audit.passed ? '0 dados ocultos · 0 mailto:' : `${errorCount} falha(s)`}
                          </span>
                        </li>
                        <li className="flex items-start justify-between gap-3">
                          <span className="inline-flex items-center gap-2 text-[#26231F]">
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-[#265344] shrink-0"
                              aria-hidden="true"
                            />
                            Rasterização seletiva e metadados globais
                          </span>
                          <span className="font-mono text-[#1C4034]">
                            {result.dpiUsed} DPI · {result.pagesPreservedVector} pág. Ctrl+F ·
                            autoria limpa
                          </span>
                        </li>
                      </ul>

                      <div className="pt-2 border-t border-[#ECE5D8] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-[#635D54]">
                        <div>
                          <span className="block text-[10px] uppercase tracking-wide text-[#8A8275]">
                            SHA-256 Original
                          </span>
                          {shortHash(result.originalSha256)}
                        </div>
                        <div>
                          <span className="block text-[10px] uppercase tracking-wide text-[#8A8275]">
                            SHA-256 Tarjado
                          </span>
                          {shortHash(audit.sha256)}
                        </div>
                      </div>

                      {issues.length > 0 && (
                        <div className="pt-2 border-t border-[#ECE5D8]">
                          <div className="text-[11px] font-semibold text-[#5B554C] mb-1.5">
                            Alertas e pendências da autoauditoria ({issues.length})
                          </div>
                          <div className="max-h-36 overflow-y-auto doc-scroll rounded-lg border border-[#E2DACB] bg-[#FAF8F4]">
                            <table className="w-full text-left border-collapse text-[11px]">
                              <thead className="bg-[#F2ECE0] text-[#635D54] sticky top-0">
                                <tr>
                                  <th className="px-2.5 py-1.5 font-medium">Nível</th>
                                  <th className="px-2.5 py-1.5 font-medium">Local</th>
                                  <th className="px-2.5 py-1.5 font-medium">Detalhe</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#EDE7DB]">
                                {issues.map((issue, idx) => (
                                  <tr
                                    key={`${issue.rule}-${idx}`}
                                    className={
                                      issue.severity === 'error'
                                        ? 'bg-[#FBF0ED]/70'
                                        : 'bg-[#FDF6E7]/50'
                                    }
                                  >
                                    <td className="px-2.5 py-1.5 font-mono font-semibold whitespace-nowrap">
                                      <span
                                        className={
                                          issue.severity === 'error'
                                            ? 'text-[#8A2F1F]'
                                            : 'text-[#8C5B0E]'
                                        }
                                      >
                                        {issue.severity === 'error' ? 'ERRO' : 'AVISO'}
                                      </span>
                                    </td>
                                    <td className="px-2.5 py-1.5 font-mono text-[#3A3630] whitespace-nowrap">
                                      {issue.sheet}
                                    </td>
                                    <td className="px-2.5 py-1.5 text-[#26231F] leading-snug">
                                      {issue.message}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              </section>

              {/* Mandatory Human Sign-off */}
              <label className="flex items-start gap-2.5 rounded-xl border border-[#DDD4C4] bg-[#F6F2EA] px-3.5 py-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={humanConfirmed}
                  disabled={verifying || !audit?.passed}
                  onChange={(e) => setHumanConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                />
                <span className="text-xs leading-snug text-[#26231F]">
                  <strong className="font-semibold">Revisão humana concluída:</strong> confirmo que
                  revisei a lista de ocorrências do PDF e autorizo baixar a cópia derivada com
                  tarjamento seletivo irreversível.
                </span>
              </label>

              <div className="space-y-2 pt-0.5">
                <button
                  type="button"
                  disabled={!canDownload}
                  onClick={onDownloadPdf}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#265344] text-[#FAF8F4] px-4 py-2.5 text-sm font-medium hover:bg-[#1C4034] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {verifying ? 'Gerando e auditando PDF seletivo...' : `Baixar ${outputName}`}
                  </span>
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={onResetResult}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] px-3.5 py-2 text-xs font-medium hover:bg-[#F5F1E9] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 text-[#635D54]" aria-hidden="true" />
                    Voltar à lista de revisão
                  </button>
                  <button
                    type="button"
                    disabled={!result}
                    onClick={onDownloadAuditJson}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] px-3.5 py-2 text-xs font-medium hover:bg-[#F5F1E9] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <FileCheck2 className="w-3.5 h-3.5 text-[#635D54]" aria-hidden="true" />
                    Baixar autoauditoria (.json)
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
