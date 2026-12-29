import { RotateCcw } from 'lucide-react';
import {
  TARJA_FORMATS,
  TARJA_TONES,
  type TarjaConfig,
  type TarjaFormatId,
  type TarjaToneId,
} from '../utils/tarja';

interface TarjaControlsProps {
  config: TarjaConfig;
  onChange: (patch: Partial<TarjaConfig>) => void;
  onReset: () => void;
}

export function TarjaControls({ config, onChange, onReset }: TarjaControlsProps) {
  const formatEntries = Object.values(TARJA_FORMATS);
  const toneEntries = Object.values(TARJA_TONES);

  return (
    <section
      aria-label="Configuração da tarja"
      className="bg-white border border-[#E4DFD5] p-6 lg:p-8"
    >
      <div className="flex items-center justify-between gap-4 pb-5 border-b border-[#EBE6DF]">
        <h2 className="font-serif text-xl font-medium text-[#1C1917]">
          Parâmetros da tarja
        </h2>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] hover:text-[#1C1917] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Restaurar padrão
        </button>
      </div>

      <div className="mt-6 space-y-5">
        <div>
          <label
            htmlFor="tarja-kicker"
            className="block text-xs font-medium text-[#57534E] mb-1.5"
          >
            Sobretítulo / classificação
          </label>
          <input
            id="tarja-kicker"
            type="text"
            value={config.kicker}
            maxLength={72}
            onChange={(e) => onChange({ kicker: e.target.value })}
            placeholder="Ex.: CLASSIFICAÇÃO EDITORIAL · BRASIL"
            className="w-full bg-[#FBF9F5] border border-[#D6CEBE] px-3.5 py-2.5 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1E3A8A] transition-colors"
          />
        </div>

        <div>
          <label
            htmlFor="tarja-title"
            className="block text-xs font-medium text-[#57534E] mb-1.5"
          >
            Título principal
          </label>
          <input
            id="tarja-title"
            type="text"
            value={config.title}
            maxLength={64}
            onChange={(e) => onChange({ title: e.target.value })}
            placeholder="Ex.: Avaliado por Pares — Versão de Trabalho"
            className="w-full bg-[#FBF9F5] border border-[#D6CEBE] px-3.5 py-2.5 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1E3A8A] transition-colors"
          />
        </div>

        <div>
          <label
            htmlFor="tarja-institution"
            className="block text-xs font-medium text-[#57534E] mb-1.5"
          >
            Instituição ou programa
          </label>
          <input
            id="tarja-institution"
            type="text"
            value={config.institution}
            maxLength={64}
            onChange={(e) => onChange({ institution: e.target.value })}
            placeholder="Ex.: Programa de Pós-Graduação em Ciências Sociais"
            className="w-full bg-[#FBF9F5] border border-[#D6CEBE] px-3.5 py-2.5 text-sm text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1E3A8A] transition-colors"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label
              htmlFor="tarja-reference"
              className="block text-xs font-medium text-[#57534E] mb-1.5"
            >
              Referência / DOI / edital
            </label>
            <input
              id="tarja-reference"
              type="text"
              value={config.reference}
              maxLength={48}
              onChange={(e) => onChange({ reference: e.target.value })}
              placeholder="Ex.: DOI 10.1590/tarja-2026"
              className="w-full bg-[#FBF9F5] border border-[#D6CEBE] px-3.5 py-2.5 text-sm font-mono text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1E3A8A] transition-colors"
            />
          </div>

          <div>
            <label
              htmlFor="tarja-year"
              className="block text-xs font-medium text-[#57534E] mb-1.5"
            >
              Ano / edição
            </label>
            <input
              id="tarja-year"
              type="text"
              value={config.year}
              maxLength={16}
              onChange={(e) => onChange({ year: e.target.value })}
              placeholder="2026"
              className="w-full bg-[#FBF9F5] border border-[#D6CEBE] px-3.5 py-2.5 text-sm font-mono tabular-nums text-[#1C1917] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#1E3A8A] transition-colors"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-[#EBE6DF]">
          <span className="block text-xs font-medium text-[#57534E] mb-2">
            Formato
          </span>
          <div className="grid grid-cols-3 gap-2">
            {formatEntries.map((fmt) => {
              const active = config.format === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange({ format: fmt.id as TarjaFormatId })}
                  className={`px-3 py-2 text-xs font-medium border transition-colors whitespace-nowrap truncate cursor-pointer ${
                    active
                      ? 'bg-[#1C1917] text-white border-[#1C1917]'
                      : 'bg-[#FBF9F5] text-[#44403C] border-[#D6CEBE] hover:border-[#1C1917]'
                  }`}
                >
                  {fmt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2">
          <div>
            <span className="block text-xs font-medium text-[#57534E] mb-2">
              Paleta institucional
            </span>
            <div className="flex items-center gap-2.5">
              {toneEntries.map((tone) => {
                const active = config.tone === tone.id;
                return (
                  <button
                    key={tone.id}
                    type="button"
                    aria-label={tone.label}
                    aria-pressed={active}
                    title={tone.label}
                    onClick={() => onChange({ tone: tone.id as TarjaToneId })}
                    className={`w-8 h-8 border transition-transform cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                      active
                        ? 'ring-2 ring-[#1C1917] ring-offset-2 border-transparent scale-105'
                        : 'border-[#D6CEBE] hover:scale-105'
                    }`}
                    style={{ backgroundColor: tone.solidBg }}
                  />
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-[#57534E] mb-2">
              Superfície
            </span>
            <div className="inline-flex border border-[#D6CEBE] bg-[#FBF9F5] p-0.5">
              <button
                type="button"
                aria-pressed={!config.outlined}
                onClick={() => onChange({ outlined: false })}
                className={`px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  !config.outlined
                    ? 'bg-[#1C1917] text-white'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                Sólida
              </button>
              <button
                type="button"
                aria-pressed={config.outlined}
                onClick={() => onChange({ outlined: true })}
                className={`px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  config.outlined
                    ? 'bg-[#1C1917] text-white'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                Contorno claro
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
