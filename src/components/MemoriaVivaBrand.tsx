import React from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Símbolo minimalista do Projeto Memória Viva:
 * combina a silhueta de um dossiê arquivístico, linhas de texto preservado
 * e uma tarja ocre-terra de proteção documental (LGPD/LAI).
 */
export const MemoriaVivaMark: React.FC<BrandMarkProps> = ({ size = 28, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Moldura de folha/dossiê com canto dobrado */}
    <path
      d="M7 4.5C7 3.67157 7.67157 3 8.5 3H19.5L25 8.5V27.5C25 28.3284 24.3284 29 23.5 29H8.5C7.67157 29 7 28.3284 7 27.5V4.5Z"
      fill="#FBF9F4"
      stroke="#1E4635"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    <path
      d="M19.5 3V8.5H25"
      stroke="#1E4635"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
    {/* Linhas de texto histórico preservado */}
    <line x1="10.5" y1="13" x2="21.5" y2="13" stroke="#1E4635" strokeWidth="1.5" strokeLinecap="round" />
    <line x1="10.5" y1="17" x2="18.5" y2="17" stroke="#1E4635" strokeWidth="1.5" strokeLinecap="round" opacity="0.65" />
    {/* Tarja ocre-terra de proteção de dados pessoais */}
    <rect x="10.5" y="20.5" width="11" height="3.2" rx="1" fill="#9A5B25" />
  </svg>
);

interface BrandHeaderProps {
  onGoHome?: () => void;
}

export const MemoriaVivaBrandHeader: React.FC<BrandHeaderProps> = ({ onGoHome }) => (
  <button
    type="button"
    onClick={onGoHome}
    className="group flex items-center gap-2.5 min-w-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E4635]/40 rounded-md cursor-pointer"
    title="Voltar ao início — Projeto Memória Viva"
  >
    <MemoriaVivaMark
      size={30}
      className="shrink-0 transition-transform duration-200 group-hover:scale-[1.03]"
    />
    <div className="min-w-0 leading-tight">
      <span className="block truncate text-[15px] sm:text-[17px] font-semibold tracking-[-0.015em] text-[#1E2421] group-hover:text-[#1E4635] transition-colors font-serif">
        Projeto Memória Viva
      </span>
      <span className="block truncate text-[10px] sm:text-[11px] font-medium tracking-[0.04em] text-[#4A534E] uppercase">
        Curadoria e Tarjamento · UEMG / FAE-UFMG
      </span>
    </div>
  </button>
);
