import { useState } from 'react';
import { TarjaControls } from './components/TarjaControls';
import { TarjaPreview } from './components/TarjaPreview';
import {
  buildTarjaSvg,
  DEFAULT_TARJA_CONFIG,
  slugifyFilename,
  TARJA_FORMATS,
  TARJA_PRESETS,
  type TarjaConfig,
  type TarjaPreset,
} from './utils/tarja';

export default function App() {
  const [config, setConfig] = useState<TarjaConfig>(DEFAULT_TARJA_CONFIG);
  const [activePresetId, setActivePresetId] = useState<string>(TARJA_PRESETS[0].id);
  const [copied, setCopied] = useState(false);

  const handlePatch = (patch: Partial<TarjaConfig>) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  };

  const handleSelectPreset = (preset: TarjaPreset) => {
    setActivePresetId(preset.id);
    setConfig((prev) => ({
      ...prev,
      ...preset.config,
    }));
  };

  const handleReset = () => {
    setActivePresetId(TARJA_PRESETS[0].id);
    setConfig(DEFAULT_TARJA_CONFIG);
    setCopied(false);
  };

  const handleDownloadSvg = () => {
    const svg = buildTarjaSvg(config);
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slugifyFilename(config.title)}.svg`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPng = () => {
    const spec = TARJA_FORMATS[config.format];
    const svg = buildTarjaSvg(config);
    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const svgUrl = URL.createObjectURL(svgBlob);
    const img = new Image();

    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = spec.width * scale;
      canvas.height = spec.height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, spec.width, spec.height);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const link = document.createElement('a');
          link.href = pngUrl;
          link.download = `${slugifyFilename(config.title)}.png`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          URL.revokeObjectURL(pngUrl);
        }, 'image/png');
      }
      URL.revokeObjectURL(svgUrl);
    };

    img.onerror = () => {
      URL.revokeObjectURL(svgUrl);
    };

    img.src = svgUrl;
  };

  const handleCopySvg = async () => {
    const svg = buildTarjaSvg(config);
    try {
      await navigator.clipboard.writeText(svg);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = svg;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const formatsList = Object.values(TARJA_FORMATS);

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] text-[#1C1917]">
      <header className="border-b border-[#E4DFD5] bg-[#FBF9F5]">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#compositor"
            className="font-serif text-lg font-semibold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0"
          >
            Tarja Acadêmica BR
          </a>

          <nav
            aria-label="Navegação principal"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534E]"
          >
            <a
              href="#compositor"
              className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0"
            >
              Compositor
            </a>
            <a
              href="#modelos"
              className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0"
            >
              Modelos
            </a>
            <a
              href="#especificacoes"
              className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0"
            >
              Especificações
            </a>
          </nav>

          <button
            type="button"
            onClick={handleDownloadSvg}
            className="bg-[#1E3A8A] text-white px-4 py-2 text-xs font-medium hover:bg-[#172E6E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Exportar SVG
          </button>
        </div>
      </header>

      <main className="flex-1">
        <section id="compositor" className="max-w-[1200px] mx-auto px-6 pt-12 pb-14">
          <div className="max-w-2xl">
            <p className="text-xs font-medium tracking-[0.12em] uppercase text-[#57534E]">
              Edição institucional · Padrão editorial brasileiro
            </p>
            <h1 className="mt-3 font-serif text-3xl sm:text-4xl lg:text-[42px] font-medium leading-[1.15] tracking-tight text-[#1C1917]">
              Composição de tarjas acadêmicas para artigos, lâminas e relatórios.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-[#57534E]">
              Crie faixas e selos de identificação científica com tipografia editorial,
              contraste calibrado para impressão ou projeção e exportação imediata em
              SVG ou PNG de alta resolução.
            </p>
          </div>

          <div id="modelos" className="mt-10">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#EBE6DF]">
              <h2 className="text-xs font-medium tracking-[0.12em] uppercase text-[#57534E]">
                Modelos de classificação
              </h2>
              <span className="text-xs text-[#78716C]">
                Selecione uma base e ajuste o texto abaixo
              </span>
            </div>

            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {TARJA_PRESETS.map((preset) => {
                const isActive = activePresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleSelectPreset(preset)}
                    className={`text-left p-4 border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                      isActive
                        ? 'bg-white border-[#1E3A8A]'
                        : 'bg-[#FBF9F5] border-[#E4DFD5] hover:bg-white hover:border-[#C7BEB0]'
                    }`}
                  >
                    <div className="text-sm font-semibold text-[#1C1917]">
                      {preset.label}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
                      {preset.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7 flex flex-col [&>section]:flex-1">
              <TarjaPreview
                config={config}
                copied={copied}
                onCopySvg={handleCopySvg}
                onDownloadSvg={handleDownloadSvg}
                onDownloadPng={handleDownloadPng}
              />
            </div>

            <div className="lg:col-span-5">
              <TarjaControls
                config={config}
                onChange={handlePatch}
                onReset={handleReset}
              />
            </div>
          </div>
        </section>

        <section
          id="especificacoes"
          className="border-t border-[#E4DFD5] bg-[#F5F2EB]/60 py-14"
        >
          <div className="max-w-[1200px] mx-auto px-6">
            <div className="max-w-xl">
              <h2 className="font-serif text-2xl font-medium text-[#1C1917]">
                Especificações de formato
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
                Dimensões pensadas para inserção direta em documentos acadêmicos sem
                perda de legibilidade em tela ou papel.
              </p>
            </div>

            <div className="mt-8 overflow-x-auto bg-white border border-[#E4DFD5]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E4DFD5] text-xs font-medium text-[#57534E]">
                    <th className="py-3.5 px-5">Formato</th>
                    <th className="py-3.5 px-5">Dimensão base</th>
                    <th className="py-3.5 px-5">PNG (2×)</th>
                    <th className="py-3.5 px-5">Aplicação recomendada</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBE6DF] text-sm">
                  {formatsList.map((fmt) => (
                    <tr key={fmt.id} className="hover:bg-[#FBF9F5]/70">
                      <td className="py-3.5 px-5 font-medium text-[#1C1917] whitespace-nowrap">
                        {fmt.label}
                      </td>
                      <td className="py-3.5 px-5 font-mono tabular-nums text-[#57534E] whitespace-nowrap">
                        {fmt.width} × {fmt.height} px
                      </td>
                      <td className="py-3.5 px-5 font-mono tabular-nums text-[#57534E] whitespace-nowrap">
                        {fmt.width * 2} × {fmt.height * 2} px
                      </td>
                      <td className="py-3.5 px-5 text-[#57534E]">{fmt.usage}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E4DFD5] bg-[#FBF9F5] py-8">
        <div className="max-w-[1200px] mx-auto px-6 flex flex-wrap items-center justify-between gap-4 text-xs text-[#78716C]">
          <span>Tarja Acadêmica BR</span>
          <span>Exportação vetorial em navegador · Sem envio externo de dados</span>
        </div>
      </footer>
    </div>
  );
}
