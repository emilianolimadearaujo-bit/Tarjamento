import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildSanitizedImageFileName,
  IMAGE_EXIF_REMOVAL_ATTESTATION,
  IMAGE_REDACTION_CATEGORIES,
  redactMemoriaVivaImage,
  type ImageRedactionBox,
  type ImageRedactionExportResult,
  type ImageSessionInfo,
} from '../utils/memoriaVivaImageRedactor';
import { exportRedactedImageToPdf } from '../utils/memoriaVivaToPdfExporter';
import { auditPdfBinaryArtifact } from '../utils/pdfBinaryAudit';
import type { RedactionProfile } from '../utils/memoriaVivaXlsxRedactor';

interface ImageExportModalProps {
  open: boolean;
  session: ImageSessionInfo;
  boxes: ImageRedactionBox[];
  profile: RedactionProfile;
  discenteNames: string[];
  preservedDocenteNames: string[];
  onClose: () => void;
  onDownloadBytes: (bytes: Uint8Array | string, fileName: string, mime: string) => void;
  onNotify: (message: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortHash(hex: string): string {
  return `${hex.slice(0, 12)}…${hex.slice(-8)}`;
}

export function ImageExportModal({
  open,
  session,
  boxes,
  profile,
  discenteNames,
  preservedDocenteNames,
  onClose,
  onDownloadBytes,
  onNotify,
}: ImageExportModalProps) {
  const [zeroBoxesConfirmed, setZeroBoxesConfirmed] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [result, setResult] = useState<ImageRedactionExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const needsZeroBoxConfirmation = boxes.length === 0;

  useEffect(() => {
    if (!open) {
      setResult(null);
      setError(null);
      setRendering(false);
      setExportingPdf(false);
      setZeroBoxesConfirmed(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !rendering && !exportingPdf) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, rendering, exportingPdf, onClose]);

  // Gerar automaticamente o blob tarjado nativo assim que abrir (ou após confirmar 0 tarjas)
  useEffect(() => {
    if (!open) return;
    if (needsZeroBoxConfirmation && !zeroBoxesConfirmed) {
      setResult(null);
      setError(null);
      setRendering(false);
      return;
    }

    let cancelled = false;
    setRendering(true);
    setError(null);
    setResult(null);

    void (async () => {
      try {
        const res = await redactMemoriaVivaImage(session, boxes, {
          profile,
          discenteNames,
          preservedDocenteNames,
          zeroBoxesConfirmed: needsZeroBoxConfirmation ? zeroBoxesConfirmed : false,
        });
        if (!cancelled) setResult(res);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Falha ao re-renderizar a imagem tarjada localmente.'
          );
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    open,
    session,
    boxes,
    profile,
    discenteNames,
    preservedDocenteNames,
    needsZeroBoxConfirmation,
    zeroBoxesConfirmed,
  ]);

  if (!open) return null;

  const previewFileName =
    result?.suggestedFileName ??
    buildSanitizedImageFileName(session.fileName, profile, session.outputFormat, {
      discenteNames,
      preservedDocenteNames,
    });

  const handleDownloadImage = () => {
    if (!result) return;
    onDownloadBytes(result.bytes, result.suggestedFileName, result.outputMime);
    onNotify(
      `Imagem tarjada "${result.suggestedFileName}" (SHA-256 ${result.sha256.slice(0, 12)}…) exportada localmente.`
    );
  };

  const handleDownloadPdfCertificate = async () => {
    if (!result) return;
    setExportingPdf(true);
    setError(null);
    try {
      const pdfRes = await exportRedactedImageToPdf(result.bytes, result.suggestedFileName, {
        originalFileName: session.fileName,
        sourceFormat: session.sourceFormat,
        outputImageFormat: result.outputFormat,
        profile,
        widthPx: result.widthPx,
        heightPx: result.heightPx,
        redactedAreasCount: result.redactedAreasCount,
        ocrAreasCount: result.ocrDetectedAreasCount,
        manualAreasCount: result.manualAreasCount,
        rotationDegrees: result.rotationDegrees,
        sourceImageSha256: result.sha256,
        includesMinorProtection: result.includesMinorProtection,
        metadataSanitization: result.metadataSanitization,
        legalBasesApplied: result.auditJson.legalBasesApplied,
        discenteNames,
        preservedDocenteNames,
      });
      

      const pdfBinaryAudit = await auditPdfBinaryArtifact(pdfRes.bytes, {
        discenteNames,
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

      onDownloadBytes(pdfRes.bytes, pdfRes.suggestedFileName, 'application/pdf');
      onNotify(
        `Cópia PDF com Certidão Técnica "${pdfRes.suggestedFileName}" (2 pág.) exportada localmente.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao gerar a cópia derivada em PDF com Certidão Técnica.'
      );
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadAuditJson = () => {
    if (!result) return;
    const jsonBase = result.suggestedFileName.replace(/\.[a-z0-9]{2,5}$/i, '');
    onDownloadBytes(
      JSON.stringify(result.auditJson, null, 2),
      `${jsonBase}_auditoria_lgpd.json`,
      'application/json;charset=utf-8'
    );
    onNotify('Relatório JSON de auditoria da imagem exportado localmente.');
  };

  const minorCount = boxes.filter((b) => b.category === 'MINOR_IMAGE').length;
  const pixelateCount = boxes.filter((b) => b.visualMode === 'pixelate').length;
  const ocrCount = boxes.filter((b) => b.source === 'ocr').length;
  const manualCount = boxes.length - ocrCount;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="image-export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !rendering && !exportingPdf) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#221F1B]/45 p-4"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#E2DACB] shadow-xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#EAE3D6] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="image-export-modal-title"
              className="font-serif text-lg font-medium text-[#1E2421]"
            >
              Exportar imagem tarjada e Certidão Técnica
            </h2>
            <p className="text-[11.5px] text-[#5B554C] mt-0.5">
              Destruição irreversível de pixels em resolução nativa + eliminação de EXIF/IPTC/XMP/GPS.
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar janela de exportação de imagem"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#635D54] hover:text-[#1E2421] hover:bg-[#ECE7DC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 py-4 overflow-y-auto doc-scroll space-y-3.5">
          {/* Zero-Box Self-Audit Explicit Confirmation */}
          {needsZeroBoxConfirmation && (
            <div
              role="alert"
              className="rounded-xl bg-[#FBF2E6] border border-[#DEB98A] p-3.5 space-y-2.5 text-xs text-[#6B3A08]"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#9A5B25] shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <div className="font-semibold text-[#5C3105]">
                    Autoauditoria: nenhuma tarja visual aplicada
                  </div>
                  <p className="leading-relaxed">
                    Nenhuma tarja visual aplicada — exportar apenas com higienização de metadados
                    EXIF/GPS?
                  </p>
                </div>
              </div>
              <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={zeroBoxesConfirmed}
                  onChange={(e) => setZeroBoxesConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#1E4635] shrink-0 cursor-pointer"
                />
                <span className="font-medium text-[#1E2421]">
                  Confirmo que a imagem não expõe rostos de menores, nomes, assinaturas ou dados
                  privados e desejo exportar apenas com remoção de metadados EXIF/IPTC/XMP/GPS.
                </span>
              </label>
            </div>
          )}

          {/* Archival Summary */}
          <dl className="divide-y divide-[#EAE3D6] rounded-xl overflow-hidden border border-[#E2DACB] bg-[#F5F1E9] text-xs">
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Arquivo de saída (sanitizado)</dt>
              <dd className="font-mono font-medium text-[#1E2421] truncate">{previewFileName}</dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Resolução nativa preservada</dt>
              <dd className="font-mono tabular-nums text-[#1E2421]">
                {session.widthPx} × {session.heightPx} px · .{session.sourceFormat} → .
                {session.outputFormat}
                {session.outputFormat === 'jpg' ? ' (qualidade 0.92)' : ' (sem perdas)'}
                {session.rotationDegrees ? ` · ${session.rotationDegrees}°` : ''}
              </dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Áreas tarjadas</dt>
              <dd className="font-mono tabular-nums font-medium text-[#1E4635] text-right">
                {boxes.length} área(s) ({ocrCount} OCR Local · {manualCount} manual)
                {minorCount > 0 ? ` · ${minorCount} menor(es) ECA/LGPD` : ''}
                {pixelateCount > 0 ? ` · ${pixelateCount} pixelização` : ''}
              </dd>
            </div>
            <div className="px-3.5 py-2 flex items-center justify-between gap-4">
              <dt className="text-[#635D54] shrink-0">Higienização de metadados</dt>
              <dd className="text-[#1C4034] font-medium text-right">
                {IMAGE_EXIF_REMOVAL_ATTESTATION}
              </dd>
            </div>
          </dl>

          {/* Re-rendering Status & Cryptographic Hashes */}
          <section
            aria-label="Autoauditoria da re-renderização local"
            className="rounded-xl border border-[#DDD4C4] bg-[#FAF8F4] overflow-hidden"
          >
            <div className="px-3.5 py-2 border-b border-[#EAE3D6] bg-[#F2ECE0] flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E2421]">
                <ShieldCheck className="w-4 h-4 text-[#1E4635]" aria-hidden="true" />
                Verificação da cópia derivada
              </span>
              {rendering ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#635D54]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Re-renderizando em resolução nativa...
                </span>
              ) : result ? (
                <span className="text-[11px] font-semibold tracking-wide text-[#1C4034]">
                  PRONTA PARA DOWNLOAD
                </span>
              ) : needsZeroBoxConfirmation ? (
                <span className="text-[11px] font-semibold tracking-wide text-[#9A5B25]">
                  AGUARDANDO CONFIRMAÇÃO
                </span>
              ) : null}
            </div>

            <div className="p-3.5 text-xs space-y-2.5">
              {error ? (
                <div className="rounded-lg bg-[#FBF0ED] border border-[#E8C5BC] p-3 text-[#7A2E20]">
                  {error}
                </div>
              ) : rendering ? (
                <p className="text-[#5B554C]">
                  Renderizando a imagem em resolução original no Canvas local, destruindo pixels
                  sob as tarjas e calculando SHA-256...
                </p>
              ) : result ? (
                <>
                  <ul className="space-y-1.5 text-[#26231F]">
                    <li className="flex items-center justify-between gap-3">
                      <span className="inline-flex items-center gap-2">
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-[#1E4635] shrink-0"
                          aria-hidden="true"
                        />
                        Pixels re-renderizados sem EXIF, GPS, câmera ou miniatura
                      </span>
                      <span className="font-mono text-[#1C4034] tabular-nums">
                        {formatBytes(result.sizeBytes)}
                      </span>
                    </li>
                    {boxes.length > 0 && (
                      <li className="flex items-start justify-between gap-3">
                        <span className="inline-flex items-center gap-2">
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[#1E4635] shrink-0"
                            aria-hidden="true"
                          />
                          Categorias aplicadas
                        </span>
                        <span className="text-right text-[11px] text-[#4A534E]">
                          {Array.from(
                            new Set(boxes.map((b) => IMAGE_REDACTION_CATEGORIES[b.category].shortLabel))
                          ).join(' · ')}
                        </span>
                      </li>
                    )}
                  </ul>

                  <div className="pt-2 border-t border-[#ECE5D8] grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-[#5B554C]">
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-[#8A8275]">
                        SHA-256 Original
                      </span>
                      {shortHash(result.originalSha256)}
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase tracking-wide text-[#8A8275]">
                        SHA-256 Imagem Tarjada
                      </span>
                      {shortHash(result.sha256)}
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-[#5B554C]">
                  Marque a caixa de confirmação acima para prosseguir com a higienização de
                  metadados sem tarjas visuais, ou feche esta janela para desenhar tarjas na imagem.
                </p>
              )}
            </div>
          </section>

          {/* 3 Local Downloads */}
          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={!result || rendering}
              onClick={handleDownloadImage}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E4635] text-[#FBF9F4] px-4 py-2.5 text-sm font-medium hover:bg-[#163628] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ImageIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Baixar imagem tarjada (.{session.outputFormat})
              </span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!result || rendering || exportingPdf}
                onClick={() => void handleDownloadPdfCertificate()}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FAF8F4] text-[#1E4635] border border-[#1E4635]/40 px-3.5 py-2 text-xs font-medium hover:bg-[#EAF1EC] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {exportingPdf
                    ? 'Gerando PDF + Certidão...'
                    : 'Baixar PDF + Certidão Técnica (.pdf)'}
                </span>
              </button>

              <button
                type="button"
                disabled={!result || rendering}
                onClick={handleDownloadAuditJson}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#FAF8F4] text-[#26231F] border border-[#DDD4C4] px-3.5 py-2 text-xs font-medium hover:bg-[#F5F1E9] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5 text-[#635D54] shrink-0" aria-hidden="true" />
                <span>Baixar auditoria (.json)</span>
              </button>
            </div>

            <div className="flex items-center justify-between pt-1 text-[11px] text-[#635D54]">
              <span className="inline-flex items-center gap-1">
                <Download className="w-3 h-3" aria-hidden="true" />
                Todos os 3 downloads são gerados 100% localmente no navegador.
              </span>
              <button
                type="button"
                onClick={onClose}
                className="font-medium text-[#4A534E] hover:text-[#1E2421] hover:underline cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
