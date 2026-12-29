import { useEffect } from 'react';
import { Download, FileCheck2, FileText, X } from 'lucide-react';
import { NORM_PROFILES } from '../engine/detector';
import { buildRedactedFileName } from '../engine/office';
import type {
  Finding,
  NormProfileId,
  ParsedDocument,
  RedactionStyle,
} from '../engine/types';

interface ExportModalProps {
  open: boolean;
  document: ParsedDocument;
  findings: Finding[];
  profileId: NormProfileId;
  redactionStyle: RedactionStyle;
  scrubMetadata: boolean;
  exporting: boolean;
  onClose: () => void;
  onExportOriginalFormat: () => void;
  onExportAuditReport: () => void;
  onExportPlainText: () => void;
}

const STYLE_DESC: Record<RedactionStyle, string> = {
  bar: 'Tarja visual preta (substituição definitiva dos caracteres sensíveis)',
  label: 'Etiqueta normativa ([TARJADO: CPF], [TARJADO: NOTA], etc.)',
  pseudonym: 'Pseudonimização consistente ([CPF-01], [NOTA-01], etc.)',
};

export function ExportModal({
  open,
  document: doc,
  findings,
  profileId,
  redactionStyle,
  scrubMetadata,
  exporting,
  onClose,
  onExportOriginalFormat,
  onExportAuditReport,
  onExportPlainText,
}: ExportModalProps) {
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
  const outputFileName = buildRedactedFileName(doc.fileName);
  const profile = NORM_PROFILES[profileId];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
    >
      <div className="w-full max-w-lg bg-white border border-[#D6CEBE] shadow-xl">
        <div className="px-6 py-4 border-b border-[#EAE5DC] flex items-center justify-between gap-4">
          <h2
            id="export-modal-title"
            className="font-serif text-xl font-medium text-[#1C1917]"
          >
            Exportar documento tarjado
          </h2>
          <button
            type="button"
            aria-label="Fechar janela de exportação"
            onClick={onClose}
            className="p-1.5 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-sm leading-relaxed text-[#57534E]">
            O arquivo será gerado diretamente no seu navegador preservando estilos,
            fontes, tabelas, slides e estrutura do formato{' '}
            <strong className="font-semibold text-[#1C1917]">
              .{doc.format}
            </strong>
            . Os caracteres sensíveis tarjados são removidos do conteúdo XML final.
          </p>

          <dl className="divide-y divide-[#EFECE4] border border-[#EAE5DC] bg-[#FAF8F4] text-xs">
            <div className="px-4 py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#57534E]">Arquivo de saída</dt>
              <dd className="font-mono font-medium text-[#1C1917] truncate">
                {outputFileName}
              </dd>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#57534E]">Ocorrências tarjadas</dt>
              <dd className="font-mono tabular-nums font-medium text-[#1E3A8A]">
                {approvedCount} de {findings.length}
              </dd>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#57534E]">Norma aplicada</dt>
              <dd className="text-[#1C1917] text-right">{profile.shortLabel}</dd>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#57534E]">Estilo de tarjamento</dt>
              <dd className="text-[#1C1917] text-right max-w-[260px]">
                {STYLE_DESC[redactionStyle]}
              </dd>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between gap-4">
              <dt className="text-[#57534E]">Metadados de autoria</dt>
              <dd className="text-[#1C1917]">
                {scrubMetadata ? 'Removidos no arquivo final' : 'Preservados'}
              </dd>
            </div>
          </dl>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={exporting}
              onClick={onExportOriginalFormat}
              className="w-full inline-flex items-center justify-center gap-2 bg-[#1E3A8A] text-white px-4 py-3 text-sm font-medium hover:bg-[#172E6E] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              {exporting
                ? 'Gerando arquivo...'
                : `Baixar no formato original (.${doc.format})`}
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onExportAuditReport}
                className="inline-flex items-center justify-center gap-2 bg-white text-[#1C1917] border border-[#D6CEBE] px-3.5 py-2.5 text-xs font-medium hover:bg-[#FAF8F4] transition-colors cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />
                Relatório de auditoria (.json)
              </button>

              <button
                type="button"
                onClick={onExportPlainText}
                className="inline-flex items-center justify-center gap-2 bg-white text-[#1C1917] border border-[#D6CEBE] px-3.5 py-2.5 text-xs font-medium hover:bg-[#FAF8F4] transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                Cópia em texto (.txt)
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
