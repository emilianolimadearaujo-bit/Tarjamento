import { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  FileUp,
  Scale,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { NORM_PROFILES } from '../engine/detector';
import type { NormProfileId, RedactionStyle } from '../engine/types';
import {
  LEGAL_REDACTION_CATALOG,
  UI_LEGAL_NOTICES,
} from '../utils/legalRedactionCatalog';

interface HomeLauncherProps {
  profileId: NormProfileId;
  redactionStyle: RedactionStyle;
  scrubMetadata: boolean;
  preserveInstitutionalPhones: boolean;
  hideDiscenteNames: boolean;
  hideObservationsInPublic: boolean;
  studentRedactionDowngradeWarning: boolean;
  auxDiscenteNamesText: string;
  auxDocenteNamesText: string;
  isDragging: boolean;
  onSelectFileClick: () => void;
  onProfileChange: (profile: NormProfileId) => void;
  onRedactionStyleChange: (style: RedactionStyle) => void;
  onToggleScrubMetadata: (scrub: boolean) => void;
  onTogglePreserveInstitutionalPhones: (preserve: boolean) => void;
  onToggleHideDiscenteNames: (hide: boolean) => void;
  onToggleHideObservationsInPublic: (hide: boolean) => void;
  onChangeAuxDiscenteNamesText: (text: string) => void;
  onChangeAuxDocenteNamesText: (text: string) => void;
  onOpenNorms: () => void;
}

const STYLE_PREVIEW: Record<
  RedactionStyle,
  { label: string; sample: string; note?: string }
> = {
  legal: {
    label: 'Etiqueta LGPD',
    sample: LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag,
    note: 'Recomendado — cita lei e artigo com comprimento fixo por categoria',
  },
  bar: {
    label: 'Tarja clássica',
    sample: '████████████',
    note: '12 blocos fixos sem revelar tamanho original',
  },
  label: {
    label: 'Etiqueta curta',
    sample: '[TARJADO: CPF]',
  },
  pseudonym: {
    label: 'Pseudônimo',
    sample: '[DISCENTE-01]',
    note: 'Código estável por entidade durante a revisão',
  },
};

const WORKFLOW_STEPS = [
  {
    num: '01.',
    title: 'Abrir o documento original',
    description:
      'Escolha um arquivo do seu computador. Todo o exame acontece localmente no navegador, sem envio externo.',
  },
  {
    num: '02.',
    title: 'Revisar sem pressa e sem perder a linha',
    description:
      'Leia em folha única ampla ou no modo espelhado, avance dado a dado com foco suave e decida o que ocultar.',
  },
  {
    num: '03.',
    title: 'Exportar preservando o acervo',
    description:
      'Baixe o documento no formato original com formatação mantida, etiquetas legais LGPD/LAI e autoauditoria bloqueante.',
  },
];

export function HomeLauncher({
  profileId,
  redactionStyle,
  scrubMetadata,
  preserveInstitutionalPhones,
  hideDiscenteNames,
  hideObservationsInPublic,
  studentRedactionDowngradeWarning,
  auxDiscenteNamesText,
  auxDocenteNamesText,
  isDragging,
  onSelectFileClick,
  onProfileChange,
  onRedactionStyleChange,
  onToggleScrubMetadata,
  onTogglePreserveInstitutionalPhones,
  onToggleHideDiscenteNames,
  onToggleHideObservationsInPublic,
  onChangeAuxDiscenteNamesText,
  onChangeAuxDocenteNamesText,
  onOpenNorms,
}: HomeLauncherProps) {
  const [legalGuideOpen, setLegalGuideOpen] = useState(false);
  const discenteListFileRef = useRef<HTMLInputElement | null>(null);
  const docenteListFileRef = useRef<HTMLInputElement | null>(null);

  const handleLoadAuxFile = async (
    file: File | undefined,
    current: string,
    setter: (val: string) => void
  ) => {
    if (!file) return;
    const txt = (await file.text()).trim();
    if (!txt) return;
    setter(current.trim() ? `${current.trim()}\n${txt}` : txt);
  };

  return (
    <div className="h-full overflow-y-auto doc-scroll">
      <div className="max-w-[1160px] mx-auto px-6 sm:px-10 py-7 sm:py-9 space-y-7">
        {/* Curatorial Editorial Header */}
        <div className="max-w-3xl">
          <p className="text-xs font-medium tracking-wide text-[#4A534E]">
            Tarjamento de Documentos · Processamento local em papel de leitura
          </p>
          <h1 className="mt-1.5 font-serif text-3xl sm:text-[36px] font-semibold tracking-tight text-[#1E2421] leading-[1.15]">
            Projeto Memória Viva
          </h1>
          <p className="mt-2.5 text-[15px] leading-[1.65] text-[#4A534E] max-w-2xl">
            Ambiente sereno de revisão e preservação documental para identificar e
            ocultar dados pessoais e sensíveis com identificadores jurídicos
            padronizados (LGPD e LAI), pensado para longas jornadas sem fadiga visual.
          </p>
        </div>

        {/* Main 2-Column Archival Desk: Document Intake + Pre-Review Preferences */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-7 items-stretch">
          {/* Primary Focal Anchor: Archival Paper Intake Sheet */}
          <section
            aria-label="Selecionar arquivo para análise"
            className={`flex flex-col justify-between rounded-2xl bg-[#FBF9F4] border transition-colors ${
              isDragging
                ? 'border-[#1E4635] bg-[#E8F0EC]'
                : 'border-[#E2DCD0] hover:border-[#C9C0AE]'
            }`}
          >
            <div
              onClick={onSelectFileClick}
              className="flex-1 flex flex-col items-center justify-center text-center px-8 py-10 sm:py-11 cursor-pointer"
            >
              <div className="w-12 h-12 rounded-xl flex items-center justify-center bg-[#E8F0EC] text-[#1E4635] mb-4">
                <FileUp className="w-5 h-5" aria-hidden="true" />
              </div>

              <h2 className="font-serif text-lg sm:text-[20px] font-medium text-[#1E2421]">
                Arraste seu documento aqui ou escolha no computador
              </h2>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[#4A534E] max-w-md">
                O arquivo abre diretamente na mesa de leitura em folha única ou
                espelhada, preservando a estrutura original para exportação.
              </p>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectFileClick();
                }}
                className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#1E4635] text-[#FBF9F4] px-6 py-2.5 text-sm font-medium hover:bg-[#163628] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E4635] transition-colors whitespace-nowrap cursor-pointer"
              >
                Selecionar documento
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>

              <div className="mt-6 text-xs text-[#4A534E] font-mono leading-relaxed max-w-md">
                Microsoft Office (.xlsx, .docx, .pptx, .rtf) · LibreOffice (.odt, .ods, .odp) · PDF (.pdf — revisão + rasterização seletiva) · Imagens (.jpg, .jpeg, .png, .webp, .bmp — tarjamento irreversível + EXIF/GPS) · .csv / .tsv · .html · .txt · .md
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-[#E2DCD0] bg-[#F5F2EB] rounded-b-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-[#4A534E]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#1E2421]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#1E4635] shrink-0" aria-hidden="true" />
                Leitura 100% local no navegador
              </span>
              <span className="text-[#4A534E]">
                Etiquetas LGPD/LAI · Preserva docentes · Protege discentes
              </span>
            </div>
          </section>

          {/* Secondary Panel: Quiet Pre-Review Preferences */}
          <section
            aria-label="Configurações iniciais de análise"
            className="rounded-2xl bg-[#FBF9F4] border border-[#E2DCD0] p-6 flex flex-col justify-between gap-5"
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#E2DCD0]">
                <h2 className="text-sm font-semibold text-[#1E2421]">
                  Critérios iniciais da revisão
                </h2>
                <button
                  type="button"
                  onClick={onOpenNorms}
                  className="text-xs font-medium text-[#1E4635] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Consultar normas
                </button>
              </div>

              {/* Norm Profile */}
              <div role="radiogroup" aria-label="Perfil normativo padrão" className="space-y-1.5">
                <div className="text-xs font-medium text-[#4A534E]">
                  Perfil de tarjamento
                </div>
                {Object.values(NORM_PROFILES).map((profile) => {
                  const selected = profileId === profile.id;
                  return (
                    <label
                      key={profile.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#E8F0EC] border-[#1E4635]/40'
                          : 'bg-[#FBF9F4] border-[#E2DCD0] hover:border-[#C9C0AE]'
                      }`}
                    >
                      <input
                        type="radio"
                        name="home-norm-profile"
                        value={profile.id}
                        checked={selected}
                        onChange={() => onProfileChange(profile.id)}
                        className="mt-0.5 h-3.5 w-3.5 accent-[#1E4635] shrink-0 cursor-pointer"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#1E2421]">
                          {profile.shortLabel}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-[#4A534E]">
                          {profile.legalBasis}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>

              {/* Redaction Style */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#4A534E]">
                    Formato da ocultação
                  </span>
                  {redactionStyle === 'legal' && (
                    <span className="text-[11px] font-medium text-[#9A5B25]">
                      Recomendado LGPD/LAI
                    </span>
                  )}
                </div>
                <div
                  role="group"
                  aria-label="Estilo de tarjamento inicial"
                  className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#ECE7DC]"
                >
                  {(['legal', 'bar', 'pseudonym'] as const).map((styleId) => {
                    const active = redactionStyle === styleId;
                    return (
                      <button
                        key={styleId}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onRedactionStyleChange(styleId)}
                        className={`px-2 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#FBF9F4] text-[#1E2421] shadow-xs'
                            : 'text-[#4A534E] hover:text-[#1E2421]'
                        }`}
                      >
                        {STYLE_PREVIEW[styleId].label}
                      </button>
                    );
                  })}
                </div>
                <div className="rounded-lg bg-[#F5ECE3]/75 border border-[#E2DCD0] px-3 py-2 text-[11px] font-mono text-[#9A5B25] break-words leading-snug">
                  {STYLE_PREVIEW[redactionStyle].sample}
                </div>
              </div>
            </div>

            {/* Legal Safeguards, Institutional Phones & Metadata Scrubbing */}
            <div className="pt-4 border-t border-[#E2DCD0] space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hideDiscenteNames}
                  onChange={(e) => onToggleHideDiscenteNames(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#1E4635] shrink-0 cursor-pointer"
                />
                <span className="text-xs leading-snug text-[#1E2421]">
                  <span className="font-semibold block">
                    Ocultar nomes e links de discentes (obrigatório para acesso público LGPD)
                  </span>
                  <span className="text-[#4A534E] block mt-0.5">
                    Anonimiza alunos, cursistas e bolsistas (inclusive em texto livre) e
                    preserva docentes e coordenação pela função institucional.
                  </span>
                </span>
              </label>

              {studentRedactionDowngradeWarning && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#F5ECE3] border border-[#DFC0A0] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[#7A440A] flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-[#9A5B25] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{UI_LEGAL_NOTICES.warningIfUserUnchecksStudentRedaction}</span>
                </div>
              )}

              <label
                className={`flex items-start gap-2.5 select-none ${
                  profileId === 'memoria_viva_publico'
                    ? 'cursor-pointer'
                    : 'opacity-55 cursor-not-allowed'
                }`}
              >
                <input
                  type="checkbox"
                  checked={hideObservationsInPublic}
                  disabled={profileId !== 'memoria_viva_publico'}
                  onChange={(e) => onToggleHideObservationsInPublic(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#265344] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                />
                <span className="text-xs leading-snug text-[#26231F]">
                  <span className="font-medium block">
                    Ocultar coluna Observacoes no perfil público (previne reidentificação indireta — LGPD Art. 12)
                  </span>
                  <span className="text-[#635D54] block mt-0.5">
                    Opcional para repositório aberto (ex.: DSpace). Substitui notas livres das abas discentes pela etiqueta de Identificador Indireto, mantendo a Aba 4 preservada.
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
                <span className="text-xs leading-snug text-[#26231F]">
                  <span className="font-medium block">
                    Preservar telefones institucionais públicos (ex.: SME/UFMG)
                  </span>
                  <span className="text-[#635D54] block mt-0.5">
                    Mantém visíveis telefones precedidos por rótulo institucional
                    explícito, sinalizando-os para revisão humana.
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
                <span className="text-xs leading-snug text-[#26231F]">
                  <span className="font-medium block">
                    Limpar metadados e links ocultos ao exportar
                  </span>
                  <span className="text-[#635D54] block mt-0.5">
                    Remove autor, instituição, palavras-chave e destinos mailto: do
                    arquivo final.
                  </span>
                </span>
              </label>

              {/* Optional Expandable Auxiliary Name Lists for .docx and .pdf */}
              <details className="rounded-xl border border-[#E2DACB] bg-[#F5F1E9]/80 px-3.5 py-2.5 text-xs">
                <summary className="font-semibold text-[#221F1B] cursor-pointer select-none">
                  Listas auxiliares de nomes para .docx e .pdf (opcional)
                </summary>
                <div className="mt-3 space-y-3">
                  <p className="text-[11px] leading-relaxed text-[#5B554C]">
                    Para atas, listas de presença e editais históricos do acervo UNIAFRO/PAA em
                    Word ou PDF. A detecção é insensível a acentos (NFD) e absorve sobrenomes
                    associados.
                  </p>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="home-aux-discentes"
                        className="font-medium text-[#221F1B]"
                      >
                        Lista auxiliar de nomes discentes (1 por linha)
                      </label>
                      <button
                        type="button"
                        onClick={() => discenteListFileRef.current?.click()}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#265344] hover:underline cursor-pointer"
                      >
                        <Upload className="w-3 h-3" aria-hidden="true" />
                        Carregar .txt
                      </button>
                      <input
                        ref={discenteListFileRef}
                        type="file"
                        accept=".txt,.csv"
                        className="hidden"
                        onChange={(e) => {
                          void handleLoadAuxFile(
                            e.target.files?.[0],
                            auxDiscenteNamesText,
                            onChangeAuxDiscenteNamesText
                          );
                          e.target.value = '';
                        }}
                      />
                    </div>
                    <textarea
                      id="home-aux-discentes"
                      rows={3}
                      value={auxDiscenteNamesText}
                      onChange={(e) => onChangeAuxDiscenteNamesText(e.target.value)}
                      placeholder={'Ex.:\nJosé Antônio da Conceição\nPatrícia Almeida Rezende'}
                      className="w-full rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1.5 text-xs text-[#221F1B] placeholder:text-[#968E80] focus:outline-none focus:border-[#265344] resize-y"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="home-aux-docentes"
                        className="font-medium text-[#221F1B]"
                      >
                        Nomes institucionais/docentes a preservar (1 por linha)
                      </label>
                      <button
                        type="button"
                        onClick={() => docenteListFileRef.current?.click()}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#265344] hover:underline cursor-pointer"
                      >
                        <Upload className="w-3 h-3" aria-hidden="true" />
                        Carregar .txt
                      </button>
                      <input
                        ref={docenteListFileRef}
                        type="file"
                        accept=".txt,.csv"
                        className="hidden"
                        onChange={(e) => {
                          void handleLoadAuxFile(
                            e.target.files?.[0],
                            auxDocenteNamesText,
                            onChangeAuxDocenteNamesText
                          );
                          e.target.value = '';
                        }}
                      />
                    </div>
                    <textarea
                      id="home-aux-docentes"
                      rows={2}
                      value={auxDocenteNamesText}
                      onChange={(e) => onChangeAuxDocenteNamesText(e.target.value)}
                      placeholder={'Ex.:\nNilma Lino Gomes\nRodrigo Ednilson de Jesus'}
                      className="w-full rounded-lg bg-[#FAF8F4] border border-[#DDD4C4] px-2.5 py-1.5 text-xs text-[#221F1B] placeholder:text-[#968E80] focus:outline-none focus:border-[#265344] resize-y"
                    />
                  </div>
                </div>
              </details>
            </div>
          </section>
        </div>

        {/* Expandable Legal Education Card: Why LGPD/LAI requires redacting student names */}
        <section
          aria-label="Fundamento jurídico do tarjamento de discentes"
          className="rounded-2xl bg-[#FBF9F4] border border-[#E2DCD0] overflow-hidden"
        >
          <button
            type="button"
            aria-expanded={legalGuideOpen}
            onClick={() => setLegalGuideOpen((v) => !v)}
            className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left hover:bg-[#F5F2EB] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <Scale className="w-4 h-4 text-[#1E4635] shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold text-[#1E2421]">
                {UI_LEGAL_NOTICES.whyHideDiscenteNamesTitle}
              </span>
              <span className="hidden sm:inline text-xs text-[#4A534E]">
                LGPD Arts. 5º II, 7º IV, 11 II &ldquo;c&rdquo; · LAI Art. 31 §1º I
              </span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-[#4A534E] shrink-0 transition-transform ${
                legalGuideOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {legalGuideOpen && (
            <div className="px-6 pb-6 pt-2 border-t border-[#E2DCD0] space-y-5">
              <p className="text-[13px] leading-relaxed text-[#4A534E] max-w-4xl">
                {UI_LEGAL_NOTICES.whyHideDiscenteNamesLead}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {UI_LEGAL_NOTICES.whyHideDiscenteNamesPoints.map((pillar) => (
                  <div
                    key={pillar.title}
                    className="rounded-xl bg-[#F5F2EB] border border-[#E2DCD0] p-4 space-y-1.5"
                  >
                    <h3 className="text-xs font-semibold text-[#1E2421] leading-snug">
                      {pillar.title}
                    </h3>
                    <div className="text-[11px] font-mono text-[#1E4635]">
                      {pillar.articles}
                    </div>
                    <p className="text-xs leading-relaxed text-[#4A534E]">
                      {pillar.detail}
                    </p>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#1E2421]">
                  Catálogo de etiquetas jurídicas padronizadas (comprimento fixo por categoria)
                </h3>
                <div className="overflow-x-auto rounded-xl border border-[#E2DCD0]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-[#F5F2EB] text-[#4A534E]">
                      <tr>
                        <th className="px-3.5 py-2 font-semibold">Categoria</th>
                        <th className="px-3.5 py-2 font-semibold">Etiqueta gravada na célula</th>
                        <th className="px-3.5 py-2 font-semibold">Aplicação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2DCD0] bg-[#FBF9F4]">
                      {Object.values(LEGAL_REDACTION_CATALOG).map((spec) => (
                        <tr key={spec.category}>
                          <td className="px-3.5 py-2.5 font-medium text-[#1E2421] align-top whitespace-nowrap">
                            {spec.shortLabel}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-[11px] text-[#9A5B25] align-top">
                            {spec.cellTag}
                          </td>
                          <td className="px-3.5 py-2.5 text-[#4A534E] align-top leading-snug">
                            {spec.appliesTo}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Quiet 3-Step Workflow Strip */}
        <section
          aria-label="Fluxo de trabalho do programa"
          className="pt-6 border-t border-[#E2DCD0]"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-7">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.num}>
                <h3 className="text-sm font-semibold text-[#1E2421]">
                  <span className="font-mono text-[#1E4635] mr-1.5">{step.num}</span>
                  {step.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4A534E]">
                  {step.description}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
