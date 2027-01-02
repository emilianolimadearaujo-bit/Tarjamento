import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { NORM_PROFILES } from '../engine/detector';
import { buildRedactedFileName, getExportFormat } from '../engine/office';
import type {
  Finding,
  NormProfileId,
  ParsedDocument,
  RedactionStyle,
} from '../engine/types';
import type { VerificationGateReport } from '../engine/verification';
import { UI_LEGAL_NOTICES } from '../utils/legalRedactionCatalog';

interface ExportModalProps {
  open: boolean;
  document: ParsedDocument;
  findings: Finding[];
  profileId: NormProfileId;
  redactionStyle: RedactionStyle;
  scrubMetadata: boolean;
  studentRedactionDowngradeWarning?: boolean;
  isIndividualCadastralForm?: boolean;
  exporting: boolean;
  exportingPdf?: boolean;
  supportsPdfExport?: boolean;
  verifying: boolean;
  verification: VerificationGateReport | null;
  verificationError: string | null;
  suggestedOutputFileName?: string | null;
  onClose: () => void;
  onExportOriginalFormat: () => void;
  onExportPdf?: (includeAuditCertificatePage: boolean) => void;
  onExportAuditReport: () => void;
  onExportPlainText: () => void;
}

const STYLE_DESC: Record<RedactionStyle, string> = {
  legal: 'Etiqueta jurídica padronizada (LGPD/LAI — comprimento fixo por categoria)',
  bar: 'Tarja fixa constante (████████████ — sem vazamento de tamanho)',
  label: 'Etiqueta normativa ([TARJADO: CPF], [TARJADO: CONTATO], etc.)',
  pseudonym: 'Pseudonimização consistente ([CPF-01], [CONTATO-01], etc.)',
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortHash(hex: string): string {
  return `${hex.slice(0, 12)}…${hex.slice(-8)}`;
}

export function ExportModal({
  open,
  document: doc,
  findings,
  profileId,
  redactionStyle,
  scrubMetadata,
  studentRedactionDowngradeWarning,
  isIndividualCadastralForm,
  exporting,
  exportingPdf = false,
  supportsPdfExport = false,
  verifying,
  verification,
  verificationError,
  suggestedOutputFileName,
  onClose,
  onExportOriginalFormat,
  onExportPdf,
  onExportAuditReport,
  onExportPlainText,
}: ExportModalProps) {
  const [humanConfirmed, setHumanConfirmed] = useState(false);
  const [includePdfCertificate, setIncludePdfCertificate] = useState(true);

  useEffect(() => {
    if (open) {
      setHumanConfirmed(false);
    }
  }, [open, verification?.redactedSha256]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, exporting, onClose]);

  if (!open) return null;

  const approvedCount = findings.filter((f) => f.approved).length;
  const exportFormat = getExportFormat(doc.format);
  const isLegacyBinary =
    doc.format === 'doc' || doc.format === 'xls' || doc.format === 'ppt';
  const outputFileName =
    suggestedOutputFileName ?? buildRedactedFileName(doc.fileName, profileId, doc.format);
  const profile = NORM_PROFILES[profileId];
  const canDownloadOriginal =
    !exporting &&
    !exportingPdf &&
    !verifying &&
    Boolean(verification?.passed) &&
    humanConfirmed;

  const auditIssues = verification?.issues ?? [];
  const errorIssuesCount = auditIssues.filter((i) => i.severity === 'error').length;
  const warningIssuesCount = auditIssues.filter((i) => i.severity === 'warning').length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#221F1B]/35 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#E2DACB] shadow-xl">
        <div className="px-5 py-3.5 border-b border-[#EAE3D6] flex items-center justify-between gap-4 shrink-0">
          <h2
            id="export-modal-title"
            className="font-serif text-lg font-medium text-[#221F1B]"
          >
            Exportar documento tarjado
          </h2>
          <button
            type="button"
            aria-label="Fechar janela de exportação"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#635D54] hover:text-[#221F1B] hover:bg-[#ECE7DC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 overflow-y-auto doc-scroll space-y-3.5">
          <p className="text-[13px] leading-relaxed text-[#635D54]">
            {isLegacyBinary ? (
              <>
                O documento legado do Office 97–2003 (
                <strong className="font-semibold text-[#221F1B]">.{doc.format}</strong>) será
                reconstruído localmente em formato moderno limpo{' '}
                <strong className="font-semibold text-[#221F1B]">.{exportFormat}</strong> para
                eliminar setores binários ocultos e histórico de edição, com nome canônico
                ASCII, compressão DEFLATE e autoauditoria XML antes da liberação.
              </>
            ) : (
              <>
                O arquivo será gerado localmente preservando estrutura, fórmulas e
                estilos do formato{' '}
                <strong className="font-semibold text-[#221F1B]">
                  .{exportFormat}
                </strong>
                , com nome canônico ASCII, compressão DEFLATE e autoauditoria do
                pacote XML antes da liberação.
              </>
            )}
          </p>

          <dl className="divide-y divide-[#EAE3D6] rounded-xl overflow-hidden border border-[#E2DACB] bg-[#F5F1E9] text-xs">
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Arquivo de saída (ASCII)</dt>
              <dd className="font-mono font-medium text-[#221F1B] truncate">
                {outputFileName}
              </dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Ocorrências ocultadas</dt>
              <dd className="font-mono tabular-nums font-medium text-[#265344]">
                {approvedCount} de {findings.length}
              </dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Perfil aplicado</dt>
              <dd className="text-[#221F1B] text-right">{profile.shortLabel}</dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Estilo de ocultação</dt>
              <dd className="text-[#221F1B] text-right max-w-[340px]">
                {STYLE_DESC[redactionStyle]}
              </dd>
            </div>
          </dl>

          {(studentRedactionDowngradeWarning || profileId === 'memoria_viva_interno') && (
            <div
              role="alert"
              className="rounded-xl bg-[#FBF2E6] border border-[#DEB98A] px-3.5 py-2.5 text-xs leading-relaxed text-[#7A440A] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-[#A45D12] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{UI_LEGAL_NOTICES.warningIfUserUnchecksStudentRedaction}</span>
            </div>
          )}

          {isIndividualCadastralForm && (
            <div
              role="alert"
              className="rounded-xl bg-[#FBF2E6] border border-[#DEB98A] px-3.5 py-2.5 text-xs leading-relaxed text-[#7A440A] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-[#A45D12] shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="font-semibold text-[#5C3105]">
                  {UI_LEGAL_NOTICES.cadastralFormRestrictedTitle}:
                </strong>{' '}
                {UI_LEGAL_NOTICES.cadastralFormRestrictedNotice}
              </span>
            </div>
          )}

          <details className="rounded-xl border border-[#EAE3D6] bg-[#F5F1E9]/70 px-3.5 py-2 text-xs text-[#4F4A42]">
            <summary className="font-medium text-[#221F1B] cursor-pointer select-none">
              {UI_LEGAL_NOTICES.whyHideDiscenteNamesTitle}
            </summary>
            <div className="mt-2 space-y-2 leading-relaxed">
              <p>{UI_LEGAL_NOTICES.whyHideDiscenteNamesLead}</p>
              <ul className="space-y-1.5 list-disc pl-4">
                {UI_LEGAL_NOTICES.whyHideDiscenteNamesPoints.map((pt) => (
                  <li key={pt.title}>
                    <strong className="text-[#221F1B]">{pt.title}</strong> ({pt.articles}):{' '}
                    {pt.detail}
                  </li>
                ))}
              </ul>
            </div>
          </details>

          {/* Post-Redaction Verification Gate */}
          <section
            aria-label="Autoauditoria pós-tarjamento"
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
                  Auditando XML...
                </span>
              ) : verification?.passed ? (
                <span className="text-[11px] font-semibold tracking-wide text-[#1C4034]">
                  APROVADO{warningIssuesCount > 0 ? ` · ${warningIssuesCount} aviso(s)` : ''}
                </span>
              ) : verificationError || verification ? (
                <span className="text-[11px] font-semibold tracking-wide text-[#8A2F1F]">
                  PENDENTE DE REVISÃO{errorIssuesCount > 0 ? ` · ${errorIssuesCount} erro(s)` : ''}
                </span>
              ) : null}
            </div>

            <div className="p-3.5 space-y-2.5 text-xs">
              {verifying ? (
                <p className="text-[#635D54]">
                  Reabrindo o pacote gerado para conferir XML interno,{' '}
                  <code>sharedStrings.xml</code>, hyperlinks ativos, compressão e
                  checksums SHA-256...
                </p>
              ) : verificationError ? (
                <div className="rounded-lg bg-[#FBF0ED] border border-[#E8C5BC] p-3 text-[#7A2E20]">
                  {verificationError}
                </div>
              ) : verification ? (
                <>
                  {/* Compact forensic telemetry counters */}
                  <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#F5F1E9] border border-[#EAE3D6] px-3 py-2 text-[11px]">
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-[#787166]">
                        {exportFormat === 'xlsx' ? 'Células tarjadas' : 'Unidades tarjadas'}
                      </span>
                      <span className="font-mono font-semibold text-[#221F1B] tabular-nums">
                        {verification.redactedCellsCount}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-[#787166]">
                        Strings limpas (XML)
                      </span>
                      <span className="font-mono font-semibold text-[#221F1B] tabular-nums">
                        {doc.format === 'xlsx'
                          ? verification.emptiedSharedStringsCount
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-[#787166]">
                        Links removidos
                      </span>
                      <span className="font-mono font-semibold text-[#221F1B] tabular-nums">
                        {doc.format === 'xlsx' ||
                        doc.format === 'docx' ||
                        doc.format === 'pptx' ||
                        doc.format === 'odt' ||
                        doc.format === 'ods' ||
                        doc.format === 'odp'
                          ? verification.removedHyperlinksCount
                          : '—'}
                      </span>
                    </div>
                  </div>

                  <ul className="space-y-1.5">
                    <li className="flex items-start justify-between gap-3">
                      <span className="inline-flex items-center gap-2 text-[#26231F]">
                        {verification.residualPlaintextCount === 0 ? (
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
                        Varredura XML e sharedStrings
                      </span>
                      <span
                        className={`font-mono ${
                          verification.residualPlaintextCount === 0
                            ? 'text-[#1C4034]'
                            : 'text-[#8A2F1F] font-semibold'
                        }`}
                      >
                        {verification.residualPlaintextCount === 0
                          ? '0 vazamentos residuais'
                          : `${verification.residualPlaintextCount} resíduo(s)`}
                      </span>
                    </li>

                    <li className="flex items-start justify-between gap-3">
                      <span className="inline-flex items-center gap-2 text-[#26231F]">
                        {verification.residualHyperlinkCount === 0 ? (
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
                        Hyperlinks e mailto: em células tarjadas
                      </span>
                      <span
                        className={`font-mono ${
                          verification.residualHyperlinkCount === 0
                            ? 'text-[#1C4034]'
                            : 'text-[#8A2F1F] font-semibold'
                        }`}
                      >
                        {verification.residualHyperlinkCount === 0
                          ? '0 links ativos'
                          : `${verification.residualHyperlinkCount} link(s) ativo(s)`}
                      </span>
                    </li>

                    <li className="flex items-start justify-between gap-3">
                      <span className="inline-flex items-center gap-2 text-[#26231F]">
                        {verification.metadataClean &&
                        verification.compressionMethod !== 'STORE' ? (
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
                        Empacotamento e autoria
                      </span>
                      <span className="font-mono text-[#1C4034]">
                        {verification.compressionMethod} ·{' '}
                        {formatBytes(verification.exportedBytes)} (
                        {verification.sizeRatio}×) ·{' '}
                        {scrubMetadata
                          ? verification.metadataClean
                            ? 'autoria limpa'
                            : 'autoria residual'
                          : 'autoria mantida'}
                      </span>
                    </li>
                  </ul>

                  <div className="pt-2 border-t border-[#ECE5D8] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-[#635D54]">
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-[#8A8275]">
                        SHA-256 Original
                      </span>
                      {shortHash(verification.originalSha256)}
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-[#8A8275]">
                        SHA-256 Tarjado
                      </span>
                      {shortHash(verification.redactedSha256)}
                    </div>
                  </div>

                  {/* Structured Audit Issues Table */}
                  {auditIssues.length > 0 && (
                    <div className="pt-2 border-t border-[#ECE5D8]">
                      <div className="text-[11px] font-semibold text-[#5B554C] mb-1.5">
                        Alertas e pendências da autoauditoria ({auditIssues.length})
                      </div>
                      <div className="max-h-36 overflow-y-auto doc-scroll rounded-lg border border-[#E2DACB] bg-[#FAF8F4]">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="bg-[#F2ECE0] text-[#635D54] sticky top-0">
                            <tr>
                              <th className="px-2.5 py-1.5 font-medium">Nível</th>
                              <th className="px-2.5 py-1.5 font-medium">Aba / Local</th>
                              <th className="px-2.5 py-1.5 font-medium">Detalhe</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EDE7DB]">
                            {auditIssues.map((issue, idx) => (
                              <tr
                                key={`${issue.rule}-${issue.sheet}-${issue.cell ?? idx}`}
                                className={
                                  issue.severity === 'error'
                                    ? 'bg-[#FBF0ED]/70'
                                    : 'bg-[#FDF6E7]/50'
                                }
                              >
                                <td className="px-2.5 py-1.5 whitespace-nowrap font-mono font-semibold">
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
                                  {issue.cell ? `!${issue.cell}` : ''}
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

          {/* Mandatory Human Sign-off Checkbox */}
          <label className="flex items-start gap-2.5 rounded-xl border border-[#DDD4C4] bg-[#F6F2EA] px-3.5 py-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={humanConfirmed}
              disabled={verifying || !verification?.passed}
              onChange={(e) => setHumanConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer disabled:cursor-not-allowed"
            />
            <span className="text-xs leading-snug text-[#26231F]">
              <strong className="font-semibold">
                Revisão humana concluída:
              </strong>{' '}
              confirmo que conferi os alertas e ocorrências sinalizadas e
              autorizo baixar a cópia derivada tarjada.
            </span>
          </label>

          <div className="space-y-2 pt-0.5">
            <button
              type="button"
              disabled={!canDownloadOriginal}
              onClick={onExportOriginalFormat}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#265344] text-[#FAF8F4] px-4 py-2.5 text-sm font-medium hover:bg-[#1C4034] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {exporting
                  ? 'Exportando arquivo...'
                  : verifying
                    ? 'Validando pacote final...'
                    : `Baixar ${outputFileName}`}
              </span>
            </button>

            {supportsPdfExport && onExportPdf && (
              <div className="rounded-xl border border-[#DDD4C4] bg-[#F5F1E9] px-3.5 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-[11px] text-[#3A3630] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={includePdfCertificate}
                      disabled={exportingPdf || verifying}
                      onChange={(e) => setIncludePdfCertificate(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#265344] cursor-pointer"
                    />
                    <span>Incluir certidão técnica de tarjamento (LGPD/LAI + SHA-256)</span>
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!canDownloadOriginal}
                  onClick={() => onExportPdf(includePdfCertificate)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#FAF8F4] text-[#1C4034] border border-[#265344]/40 px-3.5 py-2 text-xs font-semibold hover:bg-[#EAF1EC] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  {exportingPdf ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">
                    {exportingPdf
                      ? 'Gerando cópia em PDF...'
                      : `Exportar também em PDF (${outputFileName.replace(/\.[^.]+$/, '.pdf')})`}
                  </span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onExportAuditReport}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] px-3.5 py-2 text-xs font-medium hover:bg-[#F5F1E9] hover:border-[#B9AE9B] transition-colors cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5 text-[#635D54]" aria-hidden="true" />
                Relatório de auditoria (.json)
              </button>

              <button
                type="button"
                onClick={onExportPlainText}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] px-3.5 py-2 text-xs font-medium hover:bg-[#F5F1E9] hover:border-[#B9AE9B] transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-[#635D54]" aria-hidden="true" />
                Cópia em texto (.txt)
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
