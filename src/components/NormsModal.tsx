import { useEffect } from 'react';
import { X } from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  NORM_PROFILES,
} from '../engine/detector';

interface NormsModalProps {
  open: boolean;
  onClose: () => void;
}

export function NormsModal({ open, onClose }: NormsModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="norms-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
    >
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col bg-white border border-[#D6CEBE] shadow-xl">
        <div className="px-6 py-4 border-b border-[#EAE5DC] flex items-center justify-between gap-4 shrink-0">
          <h2
            id="norms-modal-title"
            className="font-serif text-xl font-medium text-[#1C1917]"
          >
            Normas acadêmicas e critérios de privacidade
          </h2>
          <button
            type="button"
            aria-label="Fechar janela de normas"
            onClick={onClose}
            className="p-1.5 text-[#57534E] hover:text-[#1C1917] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          <p className="text-sm leading-relaxed text-[#57534E]">
            Todo o processamento é executado localmente no navegador. Nenhum
            documento enviado é transmitido a servidores externos, atendendo ao
            princípio de minimização de dados da LGPD.
          </p>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[#57534E] mb-3">
              Perfis normativos disponíveis
            </h3>
            <div className="divide-y divide-[#EAE5DC] border border-[#EAE5DC]">
              {Object.values(NORM_PROFILES).map((profile) => (
                <div key={profile.id} className="p-4 bg-[#FAF8F4]/60">
                  <div className="font-medium text-sm text-[#1C1917]">
                    {profile.label}
                  </div>
                  <div className="mt-0.5 text-xs font-mono text-[#1E3A8A]">
                    {profile.legalBasis}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#57534E]">
                    {profile.description}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[#57534E] mb-3">
              Categorias de dados analisadas
            </h3>
            <div className="overflow-x-auto border border-[#EAE5DC]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF8F4] border-b border-[#EAE5DC] text-[#57534E]">
                    <th className="py-2.5 px-3 font-medium">Categoria</th>
                    <th className="py-2.5 px-3 font-medium">Base normativa</th>
                    <th className="py-2.5 px-3 font-medium">Escopo de detecção</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE4]">
                  {ALL_CATEGORIES.map((cat) => {
                    const meta = CATEGORY_META[cat];
                    return (
                      <tr key={cat}>
                        <td className="py-2.5 px-3 font-medium text-[#1C1917] whitespace-nowrap">
                          {meta.label}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[#57534E] whitespace-nowrap">
                          {meta.normCitation}
                        </td>
                        <td className="py-2.5 px-3 text-[#57534E]">
                          {meta.description}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
