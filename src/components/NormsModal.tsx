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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#221F1B]/35 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#E2DACB] shadow-xl">
        <div className="px-6 py-4 border-b border-[#EAE3D6] flex items-center justify-between gap-4 shrink-0">
          <h2
            id="norms-modal-title"
            className="font-serif text-xl font-medium text-[#221F1B]"
          >
            Normas e critérios de privacidade
          </h2>
          <button
            type="button"
            aria-label="Fechar janela de normas"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#635D54] hover:text-[#221F1B] hover:bg-[#ECE7DC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto doc-scroll space-y-6">
          <p className="text-sm leading-relaxed text-[#635D54]">
            Todo o processamento é executado localmente no navegador. Nenhum
            documento enviado é transmitido a servidores externos, atendendo ao
            princípio de minimização de dados da LGPD.
          </p>

          <div>
            <h3 className="text-xs font-semibold text-[#635D54] mb-3">
              Perfis normativos disponíveis
            </h3>
            <div className="divide-y divide-[#EAE3D6] rounded-xl overflow-hidden border border-[#E2DACB]">
              {Object.values(NORM_PROFILES).map((profile) => (
                <div key={profile.id} className="p-4 bg-[#F6F2EA]">
                  <div className="font-medium text-sm text-[#221F1B]">
                    {profile.label}
                  </div>
                  <div className="mt-0.5 text-xs font-mono text-[#265344]">
                    {profile.legalBasis}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#635D54]">
                    {profile.description}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold text-[#635D54] mb-3">
              Categorias de dados analisadas
            </h3>
            <div className="overflow-x-auto rounded-xl border border-[#E2DACB]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F2ECE0] border-b border-[#E2DACB] text-[#635D54]">
                    <th className="py-2.5 px-3 font-medium">Categoria</th>
                    <th className="py-2.5 px-3 font-medium">Base normativa</th>
                    <th className="py-2.5 px-3 font-medium">Escopo de detecção</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE6DA]">
                  {ALL_CATEGORIES.map((cat) => {
                    const meta = CATEGORY_META[cat];
                    return (
                      <tr key={cat}>
                        <td className="py-2.5 px-3 font-medium text-[#221F1B] whitespace-nowrap">
                          {meta.label}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[#635D54] whitespace-nowrap">
                          {meta.normCitation}
                        </td>
                        <td className="py-2.5 px-3 text-[#635D54]">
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
