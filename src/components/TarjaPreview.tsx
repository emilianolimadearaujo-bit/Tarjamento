import { Check, Copy, Download, Image as ImageIcon } from 'lucide-react';
import {
  buildTarjaSvg,
  TARJA_FORMATS,
  TARJA_TONES,
  type TarjaConfig,
} from '../utils/tarja';

interface TarjaPreviewProps {
  config: TarjaConfig;
  copied: boolean;
  onCopySvg: () => void;
  onDownloadSvg: () => void;
  onDownloadPng: () => void;
}

export function TarjaPreview({
  config,
  copied,
  onCopySvg,
  onDownloadSvg,
  onDownloadPng,
}: TarjaPreviewProps) {
  const spec = TARJA_FORMATS[config.format];
  const tone = TARJA_TONES[config.tone];
  const svgMarkup = buildTarjaSvg(config);
  const svgDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;

  return (
    <section
      aria-label="Pré-visualização da tarja"
      className="flex flex-col justify-between bg-white border border-[#E4DFD5] p-6 lg:p-8"
    >
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-4 pb-5 border-b border-[#EBE6DF]">
          <div>
            <h2 className="font-serif text-xl font-medium text-[#1C1917]">
              Pré-visualização em escala
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#57534E] font-mono tabular-nums">
              <span>
                {spec.width} × {spec.height} px
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">{spec.label}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">{tone.label}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">
                {config.outlined ? 'Fundo claro' : 'Fundo sólido'}
              </span>
            </div>
          </div>
        </div>

        <div
          data-testid="tarja-preview"
          className="mt-6 flex min-h-[260px] items-center justify-center bg-[#F5F2EB] border border-[#E4DFD5] p-6 lg:p-10"
        >
          <img
            src={svgDataUri}
            alt={`Tarja acadêmica: ${config.title || 'Pré-visualização'}`}
            width={spec.width}
            height={spec.height}
            className="w-full h-auto max-w-full shadow-[0_8px_24px_rgba(28,25,23,0.08)] transition-opacity duration-150"
          />
        </div>

        <p className="mt-4 text-xs leading-relaxed text-[#57534E]">
          Uso recomendado: {spec.usage}. Exportação vetorial pronta para LaTeX,
          LibreOffice, Keynote, PowerPoint e edição web.
        </p>
      </div>

      <div className="mt-8 pt-6 border-t border-[#EBE6DF] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onDownloadSvg}
            className="inline-flex items-center gap-2 bg-[#1E3A8A] text-white px-4 py-2.5 text-sm font-medium hover:bg-[#172E6E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Baixar SVG
          </button>

          <button
            type="button"
            onClick={onDownloadPng}
            className="inline-flex items-center gap-2 bg-white text-[#1C1917] border border-[#D6CEBE] px-4 py-2.5 text-sm font-medium hover:bg-[#F7F4EE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ImageIcon className="w-4 h-4" aria-hidden="true" />
            Baixar PNG (2×)
          </button>

          <button
            type="button"
            onClick={onCopySvg}
            className="inline-flex items-center gap-2 bg-white text-[#1C1917] border border-[#D6CEBE] px-4 py-2.5 text-sm font-medium hover:bg-[#F7F4EE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <Check className="w-4 h-4 text-[#14532D]" aria-hidden="true" />
            ) : (
              <Copy className="w-4 h-4" aria-hidden="true" />
            )}
            {copied ? 'SVG copiado' : 'Copiar SVG'}
          </button>
        </div>

        <span className="text-xs font-mono tabular-nums text-[#78716C]">
          SVG 1.1 · UTF-8
        </span>
      </div>
    </section>
  );
}
