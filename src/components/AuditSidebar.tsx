import { useState } from 'react';
import { Check, Eye, EyeOff, Plus, Search, ShieldCheck, X } from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  formatReplacement,
} from '../engine/detector';
import type {
  DocumentMetadata,
  Finding,
  RedactionStyle,
  SensitiveCategory,
} from '../engine/types';

interface AuditSidebarProps {
  findings: Finding[];
  metadata: DocumentMetadata;
  scrubMetadata: boolean;
  redactionStyle: RedactionStyle;
  selectedCategory: SensitiveCategory | 'all';
  searchQuery: string;
  selectedFindingId: string | null;
  customTerms: string[];
  onSelectCategory: (cat: SensitiveCategory | 'all') => void;
  onSearchChange: (q: string) => void;
  onSelectFinding: (id: string) => void;
  onToggleFinding: (id: string) => void;
  onToggleCategoryAll: (cat: SensitiveCategory, approve: boolean) => void;
  onToggleAll: (approve: boolean) => void;
  onToggleScrubMetadata: (scrub: boolean) => void;
  onAddCustomTerm: (term: string) => void;
  onRemoveCustomTerm: (term: string) => void;
  onRemoveManualSpan: (manualSpanId: string) => void;
}

export function AuditSidebar({
  findings,
  metadata,
  scrubMetadata,
  redactionStyle,
  selectedCategory,
  searchQuery,
  selectedFindingId,
  customTerms,
  onSelectCategory,
  onSearchChange,
  onSelectFinding,
  onToggleFinding,
  onToggleCategoryAll,
  onToggleAll,
  onToggleScrubMetadata,
  onAddCustomTerm,
  onRemoveCustomTerm,
  onRemoveManualSpan,
}: AuditSidebarProps) {
  const [termInput, setTermInput] = useState('');
  const totalCount = findings.length;
  const approvedCount = findings.filter((f) => f.approved).length;
  const keptCount = totalCount - approvedCount;

  const presentCategories = ALL_CATEGORIES.filter((cat) =>
    findings.some((f) => f.category === cat)
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleFindings = findings.filter((f) => {
    if (selectedCategory !== 'all' && f.category !== selectedCategory) {
      return false;
    }
    if (!normalizedQuery) return true;
    const catLabel = CATEGORY_META[f.category].label.toLowerCase();
    return (
      f.matchedText.toLowerCase().includes(normalizedQuery) ||
      catLabel.includes(normalizedQuery) ||
      f.normCitation.toLowerCase().includes(normalizedQuery) ||
      f.sectionTitle.toLowerCase().includes(normalizedQuery)
    );
  });

  return (
    <aside
      aria-label="Painel de ocorrências sensíveis"
      className="flex flex-col bg-white border border-[#E2DDD4] h-full min-h-0"
    >
      {/* Summary metrics */}
      <div className="p-4 border-b border-[#EAE5DC]">
        <div className="grid grid-cols-3 divide-x divide-[#EAE5DC] text-center">
          <div className="px-2">
            <div className="text-lg font-semibold font-mono tabular-nums text-[#1C1917]">
              {totalCount}
            </div>
            <div className="text-[11px] text-[#57534E]">Detectados</div>
          </div>
          <div className="px-2">
            <div className="text-lg font-semibold font-mono tabular-nums text-[#1E3A8A]">
              {approvedCount}
            </div>
            <div className="text-[11px] text-[#57534E]">Tarjados</div>
          </div>
          <div className="px-2">
            <div className="text-lg font-semibold font-mono tabular-nums text-[#57534E]">
              {keptCount}
            </div>
            <div className="text-[11px] text-[#57534E]">Mantidos</div>
          </div>
        </div>

        <div className="mt-3 pt-3 border-t border-[#F0ECE4] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onToggleAll(true)}
            className="flex-1 px-2.5 py-1.5 text-xs font-medium bg-[#F7F4EE] text-[#1C1917] border border-[#DDD6CA] hover:bg-[#EFECE4] transition-colors whitespace-nowrap cursor-pointer"
          >
            Tarjar todos
          </button>
          <button
            type="button"
            onClick={() => onToggleAll(false)}
            className="flex-1 px-2.5 py-1.5 text-xs font-medium bg-white text-[#57534E] border border-[#DDD6CA] hover:text-[#1C1917] hover:bg-[#FAF8F4] transition-colors whitespace-nowrap cursor-pointer"
          >
            Manter todos
          </button>
        </div>
      </div>

      {/* Metadata scrubbing */}
      <div className="px-4 py-3 border-b border-[#EAE5DC] bg-[#FAF8F4]">
        <label className="flex items-start gap-2.5 cursor-pointer select-none min-w-0">
          <input
            type="checkbox"
            checked={scrubMetadata}
            onChange={(e) => onToggleScrubMetadata(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[#1E3A8A] shrink-0 cursor-pointer"
          />
          <span className="text-xs leading-snug text-[#292524] min-w-0 flex-1">
            <span className="font-medium block">
              Limpar metadados de autoria do arquivo
            </span>
            {metadata.author ? (
              <span
                title={metadata.author}
                className="text-[#57534E] block mt-0.5 truncate"
              >
                Autor no arquivo: {metadata.author}
              </span>
            ) : (
              <span className="text-[#78716C] block mt-0.5">
                Remove autor, revisor e palavras-chave XML
              </span>
            )}
          </span>
        </label>
      </div>

      {/* Categories filter */}
      {presentCategories.length > 0 && (
        <div className="px-4 py-2.5 border-b border-[#EAE5DC]">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-medium text-[#57534E]">
              Categorias detectadas ({presentCategories.length})
            </span>
            {selectedCategory !== 'all' && (
              <button
                type="button"
                onClick={() => onSelectCategory('all')}
                className="text-[11px] font-medium text-[#1E3A8A] hover:underline cursor-pointer"
              >
                Ver todas
              </button>
            )}
          </div>

          <div className="space-y-0.5 max-h-36 overflow-y-auto pr-1">
            {presentCategories.map((cat) => {
              const meta = CATEGORY_META[cat];
              const catFindings = findings.filter((f) => f.category === cat);
              const catApproved = catFindings.filter((f) => f.approved).length;
              const allApproved = catApproved === catFindings.length;
              const isSelected = selectedCategory === cat;

              return (
                <div
                  key={cat}
                  className={`flex items-center justify-between gap-2 px-2 py-1.5 text-xs border transition-colors ${
                    isSelected
                      ? 'bg-[#F3F5FA] border-[#1E3A8A]/40'
                      : 'bg-white border-transparent hover:bg-[#FAF8F4]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onSelectCategory(isSelected ? 'all' : cat)
                    }
                    className="flex-1 text-left flex items-center justify-between gap-2 min-w-0 cursor-pointer"
                  >
                    <span className="truncate font-medium text-[#1C1917]">
                      {meta.label}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-[#57534E] shrink-0">
                      {catApproved}/{catFindings.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-label={
                      allApproved
                        ? `Manter todos os itens de ${meta.label}`
                        : `Tarjar todos os itens de ${meta.label}`
                    }
                    onClick={() => onToggleCategoryAll(cat, !allApproved)}
                    className={`p-1 border transition-colors shrink-0 cursor-pointer ${
                      allApproved
                        ? 'bg-[#1C1917] text-white border-[#1C1917]'
                        : 'bg-white text-[#57534E] border-[#D6CEBE] hover:border-[#1C1917]'
                    }`}
                  >
                    {allApproved ? (
                      <EyeOff className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <Eye className="w-3 h-3" aria-hidden="true" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Custom term manual redaction */}
      <div className="px-4 py-2.5 border-b border-[#EAE5DC] bg-[#FAF8F4]/60">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const cleaned = termInput.trim();
            if (cleaned.length >= 2) {
              onAddCustomTerm(cleaned);
              setTermInput('');
            }
          }}
          className="flex items-center gap-1.5"
        >
          <input
            type="text"
            aria-label="Adicionar termo personalizado para tarjar"
            value={termInput}
            onChange={(e) => setTermInput(e.target.value)}
            placeholder="Tarjar termo específico..."
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-[#DDD6CA] text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1E3A8A]"
          />
          <button
            type="submit"
            disabled={termInput.trim().length < 2}
            aria-label="Adicionar termo à lista de tarjamento"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-[#1C1917] text-white hover:bg-[#1E3A8A] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Tarjar
          </button>
        </form>

        {customTerms.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-[#57534E]">
            {customTerms.map((term) => (
              <span key={term} className="inline-flex items-center gap-1 font-mono text-[#1C1917]">
                <span>{term}</span>
                <button
                  type="button"
                  aria-label={`Remover termo personalizado ${term}`}
                  onClick={() => onRemoveCustomTerm(term)}
                  className="text-[#78716C] hover:text-red-700 cursor-pointer"
                >
                  <X className="w-3 h-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Search */}
      <div className="px-4 py-2.5 border-b border-[#EAE5DC]">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-[#78716C] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Filtrar ocorrências sensíveis"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filtrar ocorrências ou norma..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FBF9F5] border border-[#DDD6CA] text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1E3A8A]"
          />
        </div>
      </div>

      {/* Findings list */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#EFECE4] min-h-0">
        {visibleFindings.length === 0 ? (
          <div className="p-6 text-center">
            <ShieldCheck
              className="w-6 h-6 text-[#57534E] mx-auto mb-2"
              aria-hidden="true"
            />
            <p className="text-xs font-medium text-[#1C1917]">
              {totalCount === 0
                ? 'Nenhum dado sensível identificado'
                : 'Nenhuma ocorrência corresponde ao filtro'}
            </p>
            <p className="mt-1 text-[11px] text-[#78716C]">
              {totalCount === 0
                ? 'O documento analisado não apresentou padrões restritos pelas normas ativas.'
                : 'Limpe a busca ou selecione outra categoria acima.'}
            </p>
          </div>
        ) : (
          visibleFindings.map((finding) => {
            const meta = CATEGORY_META[finding.category];
            const isSelected = finding.id === selectedFindingId;
            const replacement = formatReplacement(finding, redactionStyle);

            return (
              <div
                key={finding.id}
                className={`p-3 transition-colors ${
                  isSelected ? 'bg-[#F3F5FA]' : 'bg-white hover:bg-[#FAF8F4]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectFinding(finding.id)}
                    className="text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-[#57534E]">
                      <span className="font-semibold text-[#1C1917]">
                        {meta.shortTag}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{finding.normCitation}</span>
                    </div>

                    <div className="mt-1 text-xs font-mono text-[#1C1917] break-all">
                      {finding.matchedText}
                    </div>

                    <div className="mt-1 text-[11px] text-[#57534E] truncate">
                      {finding.approved ? (
                        <span className="font-mono text-[#1E3A8A]">
                          → {replacement}
                        </span>
                      ) : (
                        <span>Mantido no documento exportado</span>
                      )}
                    </div>
                  </button>

                  <div className="mt-0.5 flex items-center gap-1 shrink-0">
                    {finding.manualSpanId && (
                      <button
                        type="button"
                        aria-label={`Remover tarja manual "${finding.matchedText}"`}
                        title="Remover tarja manual"
                        onClick={() => onRemoveManualSpan(finding.manualSpanId!)}
                        className="p-1 text-[#78716C] border border-[#D6CEBE] hover:text-red-700 hover:border-red-300 bg-white transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={
                        finding.approved
                          ? `Manter "${finding.matchedText}" sem tarja`
                          : `Tarjar "${finding.matchedText}"`
                      }
                      aria-pressed={finding.approved}
                      onClick={() => onToggleFinding(finding.id)}
                      className={`px-2 py-1 text-[11px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        finding.approved
                          ? 'bg-[#1C1917] text-white border-[#1C1917] hover:bg-[#292524]'
                          : 'bg-white text-[#57534E] border-[#D6CEBE] hover:border-[#1C1917] hover:text-[#1C1917]'
                      }`}
                    >
                      {finding.approved ? (
                        <span className="inline-flex items-center gap-1">
                          <Check className="w-3 h-3" aria-hidden="true" />
                          Tarjar
                        </span>
                      ) : (
                        'Manter'
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
