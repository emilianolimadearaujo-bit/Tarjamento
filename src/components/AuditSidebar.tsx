import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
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
import { UI_LEGAL_NOTICES } from '../utils/legalRedactionCatalog';

interface AuditSidebarProps {
  findings: Finding[];
  metadata: DocumentMetadata;
  scrubMetadata: boolean;
  preserveInstitutionalPhones: boolean;
  hideDiscenteNames: boolean;
  hideObservationsInPublic: boolean;
  studentRedactionDowngradeWarning: boolean;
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
  onTogglePreserveInstitutionalPhones: (preserve: boolean) => void;
  onToggleHideDiscenteNames: (hide: boolean) => void;
  onToggleHideObservationsInPublic: (hide: boolean) => void;
  onAddCustomTerm: (term: string) => void;
  onRemoveCustomTerm: (term: string) => void;
  onRemoveManualSpan: (manualSpanId: string) => void;
  showAuxiliaryNameLists?: boolean;
  auxDiscenteNamesText?: string;
  auxDocenteNamesText?: string;
  onChangeAuxDiscenteNamesText?: (text: string) => void;
  onChangeAuxDocenteNamesText?: (text: string) => void;
  onApplyAuxiliaryNameLists?: () => void;
}

type SidebarTab = 'occurrences' | 'rules';
type StatusFilter = 'all' | 'review' | 'redacted' | 'visible';

export function AuditSidebar({
  findings,
  metadata,
  scrubMetadata,
  preserveInstitutionalPhones,
  hideDiscenteNames,
  hideObservationsInPublic,
  studentRedactionDowngradeWarning,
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
  onTogglePreserveInstitutionalPhones,
  onToggleHideDiscenteNames,
  onToggleHideObservationsInPublic,
  onAddCustomTerm,
  onRemoveCustomTerm,
  onRemoveManualSpan,
  showAuxiliaryNameLists,
  auxDiscenteNamesText = '',
  auxDocenteNamesText = '',
  onChangeAuxDiscenteNamesText,
  onChangeAuxDocenteNamesText,
  onApplyAuxiliaryNameLists,
}: AuditSidebarProps) {
  const [activeTab, setActiveTab] = useState<SidebarTab>('occurrences');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [termInput, setTermInput] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  const totalCount = findings.length;
  const approvedCount = findings.filter((f) => f.approved).length;
  const visibleCount = totalCount - approvedCount;
  const uncertainCount = findings.filter((f) => f.confidence === 'média').length;

  const presentCategories = ALL_CATEGORIES.filter((cat) =>
    findings.some((f) => f.category === cat)
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleFindings = findings.filter((f) => {
    if (statusFilter === 'review' && f.confidence !== 'média') return false;
    if (statusFilter === 'redacted' && !f.approved) return false;
    if (statusFilter === 'visible' && f.approved) return false;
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

  // Gently keep the active finding card visible inside the list when stepping
  useEffect(() => {
    if (activeTab !== 'occurrences' || !selectedFindingId || !listRef.current) return;
    const card = listRef.current.querySelector<HTMLElement>(
      `[data-sidebar-finding="${selectedFindingId}"]`
    );
    if (!card) return;
    const listRect = listRef.current.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const isInside =
      cardRect.top >= listRect.top + 8 && cardRect.bottom <= listRect.bottom - 8;
    if (!isInside) {
      const nextTop =
        listRef.current.scrollTop +
        (cardRect.top - listRect.top) -
        listRef.current.clientHeight * 0.25;
      listRef.current.scrollTo({
        top: Math.max(0, nextTop),
        behavior: 'smooth',
      });
    }
  }, [selectedFindingId, activeTab]);

  return (
    <aside
      aria-label="Painel de revisão de ocorrências"
      className="flex flex-col rounded-2xl overflow-hidden bg-[#FAF8F4] border border-[#E2DACB] h-full min-h-0"
    >
      {/* Top Calm Tab Switcher + Clean Unboxed Summary */}
      <div className="px-4 pt-3.5 pb-3 border-b border-[#EAE3D6] space-y-3 shrink-0">
        <div
          role="tablist"
          aria-label="Seções do painel lateral"
          className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#ECE7DC]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'occurrences'}
            onClick={() => setActiveTab('occurrences')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'occurrences'
                ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                : 'text-[#635D54] hover:text-[#221F1B]'
            }`}
          >
            Ocorrências ({totalCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'rules'}
            onClick={() => setActiveTab('rules')}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'rules'
                ? 'bg-[#FAF8F4] text-[#221F1B] shadow-xs'
                : 'text-[#635D54] hover:text-[#221F1B]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            Regras e Filtros
          </button>
        </div>

        {/* Quiet numeric summary — no heavy boxes */}
        <div className="flex items-center justify-between text-xs text-[#635D54] px-0.5">
          <span className="tabular-nums">
            <strong className="font-semibold text-[#265344]">{approvedCount}</strong>{' '}
            {approvedCount === 1 ? 'ocultado' : 'ocultados'}
            <span aria-hidden="true" className="mx-1.5 text-[#C5BBA8]">·</span>
            <strong className="font-semibold text-[#26231F]">{visibleCount}</strong>{' '}
            {visibleCount === 1 ? 'visível' : 'visíveis'}
          </span>
          {uncertainCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('occurrences');
                setStatusFilter((prev) => (prev === 'review' ? 'all' : 'review'));
              }}
              className="font-medium text-[#8C5B0E] hover:underline whitespace-nowrap cursor-pointer"
            >
              {uncertainCount} {uncertainCount === 1 ? 'dúvida' : 'dúvidas'}
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: Spacious, Un-truncated Occurrences List */}
      {activeTab === 'occurrences' ? (
        <>
          <div className="px-4 py-3 border-b border-[#EAE3D6] bg-[#F5F1E9]/60 space-y-2.5 shrink-0">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#857E73] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Buscar dado, categoria ou norma"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Buscar termo, categoria ou norma..."
                className="w-full rounded-lg pl-8.5 pr-3 py-1.5 text-xs bg-[#FAF8F4] border border-[#DDD4C4] text-[#221F1B] placeholder:text-[#968E82] focus:outline-none focus:border-[#265344]"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Filtrar ocorrências por situação"
                className="flex items-center gap-1 flex-wrap"
              >
                {(
                  [
                    { id: 'all', label: 'Todos' },
                    { id: 'redacted', label: 'Ocultados' },
                    { id: 'visible', label: 'Visíveis' },
                    ...(uncertainCount > 0
                      ? [{ id: 'review' as const, label: 'Dúvidas' }]
                      : []),
                  ] as const
                ).map((item) => {
                  const active = statusFilter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(item.id)}
                      className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#265344] text-[#FAF8F4]'
                          : 'text-[#635D54] hover:bg-[#ECE7DC] hover:text-[#221F1B]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {selectedCategory !== 'all' && (
                <button
                  type="button"
                  onClick={() => onSelectCategory('all')}
                  className="text-[11px] font-medium text-[#265344] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Limpar categoria
                </button>
              )}
            </div>

            {selectedCategory !== 'all' && (
              <div className="text-[11.5px] text-[#635D54]">
                Categoria ativa:{' '}
                <span className="font-medium text-[#221F1B]">
                  {CATEGORY_META[selectedCategory].label}
                </span>
              </div>
            )}
          </div>

          <div
            ref={listRef}
            className="flex-1 overflow-y-auto doc-scroll divide-y divide-[#EDE7DB] min-h-0"
          >
            {visibleFindings.length === 0 ? (
              <div className="p-7 text-center">
                <ShieldCheck
                  className="w-6 h-6 text-[#857E73] mx-auto mb-2.5"
                  aria-hidden="true"
                />
                <p className="text-xs font-semibold text-[#221F1B]">
                  {totalCount === 0
                    ? 'Nenhum dado sensível identificado'
                    : 'Nenhuma ocorrência corresponde ao filtro'}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#635D54]">
                  {totalCount === 0
                    ? 'O documento analisado não apresentou padrões restritos pelas normas ativas.'
                    : 'Limpe a busca ou altere o filtro acima para ver todas as ocorrências.'}
                </p>
              </div>
            ) : (
              visibleFindings.map((finding) => {
                const meta = CATEGORY_META[finding.category];
                const isSelected = finding.id === selectedFindingId;
                const replacement = formatReplacement(finding, redactionStyle);
                const findingOrder = findings.findIndex((x) => x.id === finding.id) + 1;

                return (
                  <div
                    key={finding.id}
                    data-sidebar-finding={finding.id}
                    className={`px-4 py-3.5 transition-colors ${
                      isSelected
                        ? 'bg-[#EAF1EC]'
                        : 'bg-[#FAF8F4] hover:bg-[#F5F1E9]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <button
                        type="button"
                        onClick={() => onSelectFinding(finding.id)}
                        className="text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 flex-wrap text-[11.5px]">
                          <span className="font-mono tabular-nums text-[#857E73]">
                            #{findingOrder}
                          </span>
                          <span
                            className={`font-semibold ${
                              finding.confidence === 'média'
                                ? 'text-[#8C5B0E]'
                                : 'text-[#221F1B]'
                            }`}
                          >
                            {meta.label}
                          </span>
                          {finding.confidence === 'média' && (
                            <span className="font-semibold text-[#9A6310]">
                              · Conferir?
                            </span>
                          )}
                        </div>

                        <div className="mt-1.5 text-[13px] font-medium text-[#221F1B] break-words leading-snug">
                          {finding.matchedText}
                        </div>

                        <div className="mt-1.5 text-[11.5px] leading-snug text-[#635D54]">
                          {finding.normCitation}
                        </div>

                        <div className="mt-1 text-[11.5px] text-[#787166]">
                          {finding.approved ? (
                            <span className="font-mono text-[#265344]">
                              Saída: {replacement}
                            </span>
                          ) : (
                            <span>Permanecerá visível no arquivo final</span>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0 pt-0.5">
                        {finding.manualSpanId && (
                          <button
                            type="button"
                            aria-label={`Remover tarja manual "${finding.matchedText}"`}
                            title="Remover tarja manual"
                            onClick={() => onRemoveManualSpan(finding.manualSpanId!)}
                            className="p-1.5 rounded-lg text-[#787166] border border-[#DDD4C4] hover:text-[#7A2E20] hover:border-[#DEC0B8] bg-[#FAF8F4] transition-colors cursor-pointer"
                          >
                            <X className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label={
                            finding.approved
                              ? `Deixar "${finding.matchedText}" visível no documento`
                              : `Ocultar "${finding.matchedText}" com tarja`
                          }
                          aria-pressed={finding.approved}
                          onClick={() => onToggleFinding(finding.id)}
                          className={`rounded-lg px-2.5 py-1.5 text-[11.5px] font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            finding.approved
                              ? 'bg-[#E5EFEA] text-[#1C4034] border-[#BFD5C9] hover:bg-[#D8E8E0]'
                              : 'bg-[#FAF8F4] text-[#635D54] border-[#DDD4C4] hover:border-[#265344] hover:text-[#265344]'
                          }`}
                        >
                          {finding.approved ? (
                            <span className="inline-flex items-center gap-1">
                              <Check className="w-3 h-3" aria-hidden="true" />
                              Ocultado
                            </span>
                          ) : (
                            'Visível'
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      ) : (
        /* TAB 2: Breathable, Un-truncated Rules, Categories & Manual Terms */
        <div className="flex-1 overflow-y-auto doc-scroll p-4 space-y-5 min-h-0">
          <section className="space-y-2">
            <h3 className="text-xs font-semibold text-[#635D54]">
              Ações em lote
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onToggleAll(true)}
                className="rounded-lg px-3 py-2 text-xs font-medium bg-[#265344] text-[#FAF8F4] hover:bg-[#1C4034] transition-colors whitespace-nowrap cursor-pointer"
              >
                Ocultar todos
              </button>
              <button
                type="button"
                onClick={() => onToggleAll(false)}
                className="rounded-lg px-3 py-2 text-xs font-medium bg-[#FAF8F4] text-[#5B554C] border border-[#DDD4C4] hover:text-[#221F1B] hover:border-[#B9AE9B] transition-colors whitespace-nowrap cursor-pointer"
              >
                Deixar visíveis
              </button>
            </div>
          </section>

          <section className="space-y-2 pt-4 border-t border-[#EAE3D6]">
            <h3 className="text-xs font-semibold text-[#635D54]">
              Ocultar termo específico em todo o arquivo
            </h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const cleaned = termInput.trim();
                if (cleaned.length >= 2) {
                  onAddCustomTerm(cleaned);
                  setTermInput('');
                }
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                aria-label="Adicionar termo personalizado para tarjar"
                value={termInput}
                onChange={(e) => setTermInput(e.target.value)}
                placeholder="Digite um nome, código ou termo..."
                className="flex-1 min-w-0 rounded-lg px-3 py-2 text-xs bg-[#FAF8F4] border border-[#DDD4C4] text-[#221F1B] placeholder:text-[#968E82] focus:outline-none focus:border-[#265344]"
              />
              <button
                type="submit"
                disabled={termInput.trim().length < 2}
                aria-label="Adicionar termo à lista de tarjamento"
                className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium bg-[#265344] text-[#FAF8F4] hover:bg-[#1C4034] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Tarjar
              </button>
            </form>

            {customTerms.length > 0 && (
              <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#5B554C]">
                {customTerms.map((term) => (
                  <span
                    key={term}
                    className="inline-flex items-center gap-1 font-mono text-[#221F1B]"
                  >
                    <span>{term}</span>
                    <button
                      type="button"
                      aria-label={`Remover termo personalizado ${term}`}
                      onClick={() => onRemoveCustomTerm(term)}
                      className="text-[#857E73] hover:text-[#7A2E20] cursor-pointer"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="pt-4 border-t border-[#EAE3D6] space-y-3">
            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideDiscenteNames}
                onChange={(e) => onToggleHideDiscenteNames(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer"
              />
              <span className="text-xs leading-relaxed text-[#26231F] min-w-0 flex-1">
                <span className="font-semibold block">
                  Ocultar nomes e links de discentes (obrigatório para acesso público LGPD)
                </span>
                <span className="text-[#635D54] block mt-0.5">
                  Protege alunos, cursistas e bolsistas (inclusive em texto livre) e mantém
                  docentes e coordenação visíveis.
                </span>
              </span>
            </label>

            {studentRedactionDowngradeWarning && (
              <div
                role="alert"
                className="rounded-xl bg-[#FBF2E6] border border-[#DEB98A] px-3 py-2.5 text-[11.5px] leading-relaxed text-[#7A440A] flex items-start gap-2"
              >
                <AlertTriangle
                  className="w-3.5 h-3.5 text-[#A45D12] shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{UI_LEGAL_NOTICES.warningIfUserUnchecksStudentRedaction}</span>
              </div>
            )}

            <label
              className={`flex items-start gap-2.5 select-none ${
                hideDiscenteNames ? 'cursor-pointer' : 'opacity-55 cursor-not-allowed'
              }`}
            >
              <input
                type="checkbox"
                checked={hideObservationsInPublic}
                disabled={!hideDiscenteNames}
                onChange={(e) => onToggleHideObservationsInPublic(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer disabled:cursor-not-allowed"
              />
              <span className="text-xs leading-relaxed text-[#26231F] min-w-0 flex-1">
                <span className="font-semibold block">
                  Ocultar coluna Observacoes no perfil público (previne reidentificação indireta — LGPD Art. 12)
                </span>
                <span className="text-[#635D54] block mt-0.5">
                  Opcional para publicação em repositório aberto (DSpace). Mantém a Aba 4 (Docentes) preservada.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={preserveInstitutionalPhones}
                onChange={(e) =>
                  onTogglePreserveInstitutionalPhones(e.target.checked)
                }
                className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer"
              />
              <span className="text-xs leading-relaxed text-[#26231F] min-w-0 flex-1">
                <span className="font-semibold block">
                  Preservar telefones institucionais públicos (ex.: SME/UFMG)
                </span>
                <span className="text-[#635D54] block mt-0.5">
                  Mantém telefones institucionais explícitos fora do tarjamento
                  automático, sinalizando-os para conferência.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={scrubMetadata}
                onChange={(e) => onToggleScrubMetadata(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer"
              />
              <span className="text-xs leading-relaxed text-[#26231F] min-w-0 flex-1">
                <span className="font-semibold block">
                  Limpar metadados de autoria
                </span>
                {metadata.author ? (
                  <span className="text-[#635D54] block mt-0.5 break-words">
                    Autor detectado no arquivo: {metadata.author}
                  </span>
                ) : (
                  <span className="text-[#635D54] block mt-0.5">
                    Remove autor, revisor, instituição e links mailto: ocultos no
                    arquivo exportado.
                  </span>
                )}
              </span>
            </label>
          </section>

          {showAuxiliaryNameLists &&
            onChangeAuxDiscenteNamesText &&
            onChangeAuxDocenteNamesText && (
              <section className="pt-4 border-t border-[#EAE3D6]">
                <details className="rounded-xl border border-[#E2DACB] bg-[#F5F1E9]/80 px-3 py-2.5 text-xs">
                  <summary className="font-semibold text-[#221F1B] cursor-pointer select-none">
                    Listas auxiliares de nomes (.docx)
                  </summary>
                  <div className="mt-2.5 space-y-2.5">
                    <div className="space-y-1">
                      <label
                        htmlFor="sidebar-aux-discentes"
                        className="font-medium text-[#221F1B] block"
                      >
                        Lista auxiliar de nomes discentes (1 por linha)
                      </label>
                      <textarea
                        id="sidebar-aux-discentes"
                        rows={3}
                        value={auxDiscenteNamesText}
                        onChange={(e) => onChangeAuxDiscenteNamesText(e.target.value)}
                        placeholder={'Ex.:\nJosé Antônio da Conceição\nPatrícia Almeida Rezende'}
                        className="w-full rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1.5 text-xs text-[#221F1B] placeholder:text-[#968E80] focus:outline-none focus:border-[#265344] resize-y"
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="sidebar-aux-docentes"
                        className="font-medium text-[#221F1B] block"
                      >
                        Nomes institucionais/docentes a preservar (1 por linha)
                      </label>
                      <textarea
                        id="sidebar-aux-docentes"
                        rows={2}
                        value={auxDocenteNamesText}
                        onChange={(e) => onChangeAuxDocenteNamesText(e.target.value)}
                        placeholder={'Ex.:\nNilma Lino Gomes'}
                        className="w-full rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1.5 text-xs text-[#221F1B] placeholder:text-[#968E80] focus:outline-none focus:border-[#265344] resize-y"
                      />
                    </div>
                    {onApplyAuxiliaryNameLists && (
                      <button
                        type="button"
                        onClick={onApplyAuxiliaryNameLists}
                        className="w-full rounded-lg bg-[#265344] text-[#FAF8F4] py-1.5 text-xs font-medium hover:bg-[#1C4034] transition-colors cursor-pointer"
                      >
                        Aplicar listas ao documento
                      </button>
                    )}
                  </div>
                </details>
              </section>
            )}

          {presentCategories.length > 0 && (
            <section className="pt-4 border-t border-[#EAE3D6] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#635D54]">
                  Categorias encontradas ({presentCategories.length})
                </h3>
                {selectedCategory !== 'all' && (
                  <button
                    type="button"
                    onClick={() => onSelectCategory('all')}
                    className="text-xs font-medium text-[#265344] hover:underline cursor-pointer"
                  >
                    Ver todas
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                {presentCategories.map((cat) => {
                  const meta = CATEGORY_META[cat];
                  const catFindings = findings.filter((f) => f.category === cat);
                  const catApproved = catFindings.filter((f) => f.approved).length;
                  const allApproved = catApproved === catFindings.length;
                  const isSelected = selectedCategory === cat;

                  return (
                    <div
                      key={cat}
                      className={`flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs border transition-colors ${
                        isSelected
                          ? 'bg-[#EAF1EC] border-[#265344]/35'
                          : 'bg-[#F5F1E9]/60 border-transparent hover:bg-[#EFEAE0]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectCategory(isSelected ? 'all' : cat);
                          setActiveTab('occurrences');
                        }}
                        className="flex-1 text-left flex items-center justify-between gap-2 min-w-0 cursor-pointer"
                      >
                        <span className="font-medium text-[#221F1B] leading-snug">
                          {meta.label}
                        </span>
                        <span className="font-mono tabular-nums text-[11.5px] text-[#635D54] shrink-0">
                          {catApproved}/{catFindings.length}
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-label={
                          allApproved
                            ? `Deixar todos os itens de ${meta.label} visíveis`
                            : `Ocultar todos os itens de ${meta.label}`
                        }
                        onClick={() => onToggleCategoryAll(cat, !allApproved)}
                        className={`p-1.5 rounded-lg border transition-colors shrink-0 cursor-pointer ${
                          allApproved
                            ? 'bg-[#E5EFEA] text-[#1C4034] border-[#BFD5C9] hover:bg-[#D8E8E0]'
                            : 'bg-[#FAF8F4] text-[#635D54] border-[#DDD4C4] hover:border-[#265344] hover:text-[#265344]'
                        }`}
                      >
                        {allApproved ? (
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </aside>
  );
}
