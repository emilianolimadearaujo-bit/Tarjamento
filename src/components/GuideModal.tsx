import { useEffect } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  Highlighter,
  X,
} from 'lucide-react';

interface GuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function GuideModal({ open, onClose }: GuideModalProps) {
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
      aria-labelledby="guide-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#221F1B]/35 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#E2DACB] shadow-xl">
        <div className="px-6 py-4 border-b border-[#EAE3D6] flex items-center justify-between gap-4 shrink-0">
          <h2
            id="guide-modal-title"
            className="font-serif text-xl font-medium text-[#221F1B]"
          >
            Guia de uso e legenda visual
          </h2>
          <button
            type="button"
            aria-label="Fechar guia de uso"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#635D54] hover:text-[#221F1B] hover:bg-[#ECE7DC] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto doc-scroll space-y-5 text-xs leading-relaxed text-[#2B2823]">
          {/* Section 1: Color & Underline Legend */}
          <section>
            <h3 className="text-xs font-semibold text-[#635D54] mb-2.5">
              Legenda das marcações no texto
            </h3>
            <div className="divide-y divide-[#EAE3D6] rounded-xl overflow-hidden border border-[#E2DACB]">
              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F6F2EA]">
                <div className="flex items-center gap-3">
                  <span className="inline-block px-1.5 py-0.5 bg-[#F7E4DF] text-[#7A2E20] border-b-2 border-[#C96F5B] font-medium rounded-[4px] whitespace-nowrap">
                    529.982.247-25
                  </span>
                  <span className="font-semibold text-[#221F1B]">
                    Dado sensível confirmado
                  </span>
                </div>
                <p className="text-[#635D54] sm:text-right max-w-xs">
                  Padrão de alta certeza (CPF válido, e-mail, RG rotulado, endereço ou termo manual). Ocultado automaticamente.
                </p>
              </div>

              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F6F2EA]">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-baseline gap-0.5 px-1.5 py-0.5 bg-[#F8EED2] text-[#734D0C] border-b-2 border-dashed border-[#C9922E] font-medium rounded-[4px] whitespace-nowrap">
                    <span>3245-6789</span>
                    <span className="text-[10px] font-bold text-[#8C5B0E]">?</span>
                  </span>
                  <span className="font-semibold text-[#221F1B]">
                    Em dúvida — conferir
                  </span>
                </div>
                <p className="text-[#635D54] sm:text-right max-w-xs">
                  Sequência ambígua (número sem rótulo, possível telefone ou data). Confira no contexto se deve ser ocultada.
                </p>
              </div>

              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F6F2EA]">
                <div className="flex items-center gap-3">
                  <span className="inline-block px-1.5 py-0.5 bg-transparent text-[#635D54] border-b-2 border-dotted border-[#A8A092] whitespace-nowrap">
                    Ficará visível
                  </span>
                  <span className="font-semibold text-[#221F1B]">
                    Mantido visível
                  </span>
                </div>
                <p className="text-[#635D54] sm:text-right max-w-xs">
                  Ocorrência liberada pelo revisor — permanecerá visível no arquivo exportado.
                </p>
              </div>

              <div className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#F6F2EA]">
                <div className="flex items-center gap-3">
                  <span className="inline-block px-1.5 py-0.5 bg-[#DFECE6] text-[#163B2F] border-b-2 border-[#265344] ring-2 ring-[#265344]/80 ring-offset-1 font-medium rounded-[4px] whitespace-nowrap">
                    Item em foco
                  </span>
                  <span className="font-semibold text-[#221F1B]">
                    Trecho atualmente em revisão
                  </span>
                </div>
                <p className="text-[#635D54] sm:text-right max-w-xs">
                  Foco verde-musgo acompanhado de realce suave no parágrafo inteiro, para manter o olhar sempre orientado.
                </p>
              </div>
            </div>
          </section>

          {/* Section 2: Guided Navigation */}
          <section>
            <h3 className="text-xs font-semibold text-[#635D54] mb-2.5">
              Revisão guiada sem perder a visão do texto
            </h3>
            <div className="rounded-xl border border-[#E2DACB] p-4 space-y-2.5 bg-[#FAF8F4]">
              <div className="flex items-start gap-2.5">
                <span className="inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 border border-[#DDD4C4] bg-[#F5F1E9] text-[#26231F] font-medium shrink-0">
                  <ChevronUp className="w-3 h-3" aria-hidden="true" />
                  Anterior
                </span>
                <span className="inline-flex items-center gap-0.5 rounded-md px-2 py-0.5 border border-[#265344] bg-[#265344] text-[#FAF8F4] font-medium shrink-0">
                  Próximo
                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                </span>
                <p className="text-[#635D54]">
                  Se o próximo dado já estiver confortável na tela, o texto não salta; se estiver fora de visão, rola suavemente para o terço superior da folha.
                </p>
              </div>
              <p className="text-[#635D54]">
                Atalhos:{' '}
                <kbd className="rounded px-1.5 py-0.5 border border-[#DDD4C4] bg-[#F5F1E9] font-mono text-[11px] text-[#221F1B]">
                  F3
                </kbd>{' '}
                ou{' '}
                <kbd className="rounded px-1.5 py-0.5 border border-[#DDD4C4] bg-[#F5F1E9] font-mono text-[11px] text-[#221F1B]">
                  Alt + ↓
                </kbd>{' '}
                para avançar e{' '}
                <kbd className="rounded px-1.5 py-0.5 border border-[#DDD4C4] bg-[#F5F1E9] font-mono text-[11px] text-[#221F1B]">
                  Shift + F3
                </kbd>{' '}
                ou{' '}
                <kbd className="rounded px-1.5 py-0.5 border border-[#DDD4C4] bg-[#F5F1E9] font-mono text-[11px] text-[#221F1B]">
                  Alt + ↑
                </kbd>{' '}
                para voltar ao anterior.
              </p>
            </div>
          </section>

          {/* Section 3: Reading Modes & Manual Redaction */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="rounded-xl border border-[#E2DACB] p-4 bg-[#F6F2EA]">
              <div className="flex items-center gap-1.5 font-semibold text-[#221F1B] mb-1">
                <BookOpen className="w-3.5 h-3.5 text-[#265344]" aria-hidden="true" />
                Leitura única ou Espelhado
              </div>
              <p className="text-[#635D54]">
                Use <strong>Leitura única</strong> para revisar em uma folha larga com prévia tarjada no mesmo lugar, ou alterne para <strong>Espelhado</strong> e <strong>Empilhado</strong> quando quiser comparar lado a lado.
              </p>
            </div>

            <div className="rounded-xl border border-[#E2DACB] p-4 bg-[#F6F2EA]">
              <div className="flex items-center gap-1.5 font-semibold text-[#221F1B] mb-1">
                <Highlighter className="w-3.5 h-3.5 text-[#265344]" aria-hidden="true" />
                Ocultação manual e conforto
              </div>
              <p className="text-[#635D54]">
                Clique em qualquer trecho destacado para alternar entre ocultar ou deixar visível, selecione qualquer texto com o mouse para ocultá-lo e use <strong>A / A+</strong> para aumentar a letra.
              </p>
            </div>
          </section>
        </div>

        <div className="px-6 py-3.5 border-t border-[#EAE3D6] bg-[#F5F1E9] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-1.5 text-xs font-medium bg-[#265344] text-[#FAF8F4] hover:bg-[#1C4034] transition-colors cursor-pointer"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
