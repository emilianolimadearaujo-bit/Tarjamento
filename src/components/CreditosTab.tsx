import React from 'react';
import { MemoriaVivaMark } from './MemoriaVivaBrand';

export const CreditosTab: React.FC = () => {
  return (
    <section
      aria-labelledby="creditos-heading"
      className="mx-auto max-w-3xl px-4 py-10 text-[#1E2421]"
    >
      <div className="rounded-xl border border-[#E2DCD0] bg-[#FBF9F4] p-7 sm:p-9 shadow-[0_1px_2px_rgba(30,36,33,0.04)]">
        {/* Cabeçalho editorial */}
        <div className="flex items-start gap-3.5 pb-6 border-b border-[#E2DCD0]">
          <MemoriaVivaMark size={34} className="shrink-0 mt-0.5" />
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#9A5B25]">
              Créditos e Autoria
            </p>
            <h1
              id="creditos-heading"
              className="mt-1 font-serif text-2xl font-semibold tracking-[-0.015em] text-[#1E2421] leading-snug"
            >
              Projeto Memória Viva — Sistema de Curadoria e Tarjamento Documental
            </h1>
          </div>
        </div>

        {/* Ficha técnica editorial */}
        <dl className="mt-6 divide-y divide-[#E2DCD0]/80 text-sm">
          <div className="py-4 sm:grid sm:grid-cols-[200px_1fr] sm:gap-6">
            <dt className="text-xs font-semibold uppercase tracking-[0.05em] text-[#4A534E]">
              Concepção e desenvolvimento
            </dt>
            <dd className="mt-1 sm:mt-0 font-medium text-[#1E2421]">
              Emiliano Lima de Araújo
            </dd>
          </div>

          <div className="py-4 sm:grid sm:grid-cols-[200px_1fr] sm:gap-6">
            <dt className="text-xs font-semibold uppercase tracking-[0.05em] text-[#4A534E]">
              Contexto da pesquisa
            </dt>
            <dd className="mt-1 sm:mt-0 text-[#4A534E] leading-relaxed">
              Projeto Memória Viva e Formação Docente Antirracista (UEMG / FAE-UFMG) —
              Licenciatura em História, UEMG Divinópolis.
            </dd>
          </div>

          <div className="py-4 sm:grid sm:grid-cols-[200px_1fr] sm:gap-6">
            <dt className="text-xs font-semibold uppercase tracking-[0.05em] text-[#4A534E]">
              Referência normativa
            </dt>
            <dd className="mt-1 sm:mt-0 text-[#4A534E] leading-relaxed">
              LGPD (Lei nº 13.709/2018), LAI (Lei nº 12.527/2011), ECA (Lei nº 8.069/1990),
              Resoluções CNS 466/2012 e 510/2016, e diretrizes arquivísticas CONARQ / NOBRADE.
            </dd>
          </div>

          <div className="py-4 sm:grid sm:grid-cols-[200px_1fr] sm:gap-6">
            <dt className="text-xs font-semibold uppercase tracking-[0.05em] text-[#4A534E]">
              Arquitetura e privacidade
            </dt>
            <dd className="mt-1 sm:mt-0 text-[#4A534E] leading-relaxed">
              Processamento 100% local no navegador (<span className="font-mono text-[13px] text-[#1E4635]">client-side</span>). Nenhum documento,
              dado pessoal ou metadado é enviado a servidores externos.
            </dd>
          </div>

          <div className="py-4 sm:grid sm:grid-cols-[200px_1fr] sm:gap-6">
            <dt className="text-xs font-semibold uppercase tracking-[0.05em] text-[#4A534E]">
              Nota metodológica
            </dt>
            <dd className="mt-1 sm:mt-0 text-[#4A534E] leading-relaxed">
              Esta ferramenta auxilia a curadoria, a anonimização padronizada e a autoauditoria
              técnica de acervos documentais. A revisão humana final e a decisão de publicação
              permanecem sob responsabilidade da equipe de pesquisa e dos respectivos comitês
              institucionais.
            </dd>
          </div>

          <div className="pt-4 sm:grid sm:grid-cols-[200px_1fr] sm:gap-6">
            <dt className="text-xs font-semibold uppercase tracking-[0.05em] text-[#4A534E]">
              Ano / Edição
            </dt>
            <dd className="mt-1 sm:mt-0 font-mono text-[12.5px] text-[#1E4635]">
              2026 · Versão estável (XLSX · DOCX · PPTX · PDF · ODF · CSV)
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
};
