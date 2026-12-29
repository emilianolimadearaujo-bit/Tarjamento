export type TarjaFormatId = 'banner' | 'compact' | 'cover';

export type TarjaToneId = 'lapis' | 'charcoal' | 'forest' | 'burgundy' | 'bronze';

export interface TarjaConfig {
  kicker: string;
  title: string;
  institution: string;
  reference: string;
  year: string;
  format: TarjaFormatId;
  tone: TarjaToneId;
  outlined: boolean;
}

export interface TarjaFormatSpec {
  id: TarjaFormatId;
  label: string;
  width: number;
  height: number;
  usage: string;
}

export interface TarjaToneSpec {
  id: TarjaToneId;
  label: string;
  solidBg: string;
  solidFg: string;
  solidMuted: string;
  solidRule: string;
  lightBg: string;
  lightFg: string;
  lightMuted: string;
  lightRule: string;
}

export interface TarjaPreset {
  id: string;
  label: string;
  description: string;
  config: Omit<TarjaConfig, 'format' | 'outlined'>;
}

export const TARJA_FORMATS: Record<TarjaFormatId, TarjaFormatSpec> = {
  banner: {
    id: 'banner',
    label: 'Faixa horizontal',
    width: 960,
    height: 180,
    usage: 'Apresentações, cabeçalhos de relatórios e lâminas de defesa',
  },
  compact: {
    id: 'compact',
    label: 'Tarja compacta',
    width: 720,
    height: 120,
    usage: 'Rodapé de figuras científicas, gráficos e tabelas ABNT',
  },
  cover: {
    id: 'cover',
    label: 'Selo de capa',
    width: 960,
    height: 240,
    usage: 'Capas de cadernos técnicos, preprints e dossiês editoriais',
  },
};

export const TARJA_TONES: Record<TarjaToneId, TarjaToneSpec> = {
  lapis: {
    id: 'lapis',
    label: 'Azul institucional',
    solidBg: '#1E3A8A',
    solidFg: '#F8FAFC',
    solidMuted: '#CBD5E1',
    solidRule: '#3B5998',
    lightBg: '#F8FAFC',
    lightFg: '#0F172A',
    lightMuted: '#475569',
    lightRule: '#1E3A8A',
  },
  charcoal: {
    id: 'charcoal',
    label: 'Grafite editorial',
    solidBg: '#1C1917',
    solidFg: '#FAFAF9',
    solidMuted: '#D6D3D1',
    solidRule: '#44403C',
    lightBg: '#FFFFFF',
    lightFg: '#1C1917',
    lightMuted: '#57534E',
    lightRule: '#1C1917',
  },
  forest: {
    id: 'forest',
    label: 'Verde pesquisa',
    solidBg: '#14532D',
    solidFg: '#F7FEE7',
    solidMuted: '#BBF7D0',
    solidRule: '#166534',
    lightBg: '#F7FAF7',
    lightFg: '#14532D',
    lightMuted: '#3F624D',
    lightRule: '#14532D',
  },
  burgundy: {
    id: 'burgundy',
    label: 'Bordô acadêmico',
    solidBg: '#7F1D1D',
    solidFg: '#FEF2F2',
    solidMuted: '#FECACA',
    solidRule: '#991B1B',
    lightBg: '#FDF8F8',
    lightFg: '#450A0A',
    lightMuted: '#7F1D1D',
    lightRule: '#7F1D1D',
  },
  bronze: {
    id: 'bronze',
    label: 'Bronze arquivo',
    solidBg: '#78350F',
    solidFg: '#FFFBEB',
    solidMuted: '#FDE68A',
    solidRule: '#92400E',
    lightBg: '#FBF9F5',
    lightFg: '#451A03',
    lightMuted: '#78350F',
    lightRule: '#78350F',
  },
};

export const TARJA_PRESETS: TarjaPreset[] = [
  {
    id: 'peer-review',
    label: 'Revisão por Pares',
    description: 'Para manuscritos submetidos ou artigos em avaliação editorial.',
    config: {
      kicker: 'CLASSIFICAÇÃO EDITORIAL · BRASIL',
      title: 'Avaliado por Pares — Versão de Trabalho',
      institution: 'Programa de Pós-Graduação em Ciências Sociais',
      reference: 'Fluxo contínuo · Acesso aberto',
      year: '2026',
      tone: 'lapis',
    },
  },
  {
    id: 'preliminary',
    label: 'Dados Preliminares',
    description: 'Sinaliza achados parciais em congressos, pôsteres e seminários.',
    config: {
      kicker: 'NOTA METODOLÓGICA · NÃO CITAR SEM AUTORIZAÇÃO',
      title: 'Resultados Preliminares de Pesquisa',
      institution: 'Laboratório de Estudos Urbanos e Regionais',
      reference: 'Série Técnica nº 14 · Coleta em curso',
      year: '2026',
      tone: 'bronze',
    },
  },
  {
    id: 'open-access',
    label: 'Acesso Aberto',
    description: 'Indicação de licenciamento livre e repositório institucional.',
    config: {
      kicker: 'REPOSITÓRIO INSTITUCIONAL · CC BY 4.0',
      title: 'Publicação Científica de Acesso Aberto',
      institution: 'Rede Brasileira de Informação Científica',
      reference: 'DOI 10.1590/tarja-2026-042',
      year: '2026',
      tone: 'forest',
    },
  },
  {
    id: 'restricted',
    label: 'Circulação Restrita',
    description: 'Para bancas de qualificação, pareceres e documentos internos.',
    config: {
      kicker: 'DOCUMENTO ACADÊMICO · BANCA EXAMINADORA',
      title: 'Circulação Restrita — Texto para Qualificação',
      institution: 'Faculdade de Arquitetura e Urbanismo',
      reference: 'Exemplar exclusivo da comissão avaliadora',
      year: '2026',
      tone: 'burgundy',
    },
  },
];

export const DEFAULT_TARJA_CONFIG: TarjaConfig = {
  ...TARJA_PRESETS[0].config,
  format: 'banner',
  outlined: false,
};

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function slugifyFilename(title: string): string {
  const normalized = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized ? `tarja-${normalized.slice(0, 48)}` : 'tarja-academica-br';
}

export function truncateText(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function buildTarjaSvg(config: TarjaConfig): string {
  const spec = TARJA_FORMATS[config.format];
  const tone = TARJA_TONES[config.tone];

  const bg = config.outlined ? tone.lightBg : tone.solidBg;
  const fg = config.outlined ? tone.lightFg : tone.solidFg;
  const muted = config.outlined ? tone.lightMuted : tone.solidMuted;
  const rule = config.outlined ? tone.lightRule : tone.solidRule;

  const isCompact = config.format === 'compact';
  const isCover = config.format === 'cover';

  const padX = isCompact ? 32 : 44;
  const kickerY = isCompact ? 32 : isCover ? 52 : 44;
  const titleY = isCompact ? 68 : isCover ? 114 : 94;
  const dividerY = isCompact ? 86 : isCover ? 168 : 126;
  const metaY = isCompact ? 105 : isCover ? 204 : 154;

  const kickerSize = isCompact ? 10 : 11;
  const titleSize = isCompact ? 22 : isCover ? 34 : 28;
  const metaSize = isCompact ? 11 : 13;

  const kicker = escapeXml(truncateText(config.kicker || 'CLASSIFICAÇÃO ACADÊMICA', 72));
  const title = escapeXml(truncateText(config.title || 'Título da Tarja Acadêmica', isCompact ? 50 : 58));
  const institution = escapeXml(truncateText(config.institution || 'Instituição de Ensino Superior', 56));
  const reference = escapeXml(truncateText(config.reference || 'Referência institucional', 48));
  const year = escapeXml(truncateText(config.year || '2026', 16));

  const rightColX = spec.width - padX;
  const borderStroke = config.outlined ? `stroke="${rule}" stroke-width="1.5"` : 'stroke="none"';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${spec.width}" height="${spec.height}" viewBox="0 0 ${spec.width} ${spec.height}" role="img" aria-label="${title}">
  <rect x="0.75" y="0.75" width="${spec.width - 1.5}" height="${spec.height - 1.5}" rx="2" fill="${bg}" ${borderStroke} />
  <line x1="${padX}" y1="${isCompact ? 14 : 18}" x2="${rightColX}" y2="${isCompact ? 14 : 18}" stroke="${rule}" stroke-width="1" opacity="0.65" />
  <text x="${padX}" y="${kickerY}" fill="${muted}" font-family="'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif" font-size="${kickerSize}" font-weight="600" letter-spacing="1.4">${kicker}</text>
  <text x="${rightColX}" y="${kickerY}" text-anchor="end" fill="${muted}" font-family="'JetBrains Mono', monospace" font-size="${kickerSize}" font-weight="500">${year}</text>
  <text x="${padX}" y="${titleY}" fill="${fg}" font-family="'Fraunces', Georgia, serif" font-size="${titleSize}" font-weight="500">${title}</text>
  <line x1="${padX}" y1="${dividerY}" x2="${rightColX}" y2="${dividerY}" stroke="${rule}" stroke-width="1" opacity="0.55" />
  <text x="${padX}" y="${metaY}" fill="${fg}" font-family="'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif" font-size="${metaSize}" font-weight="500" opacity="0.92">${institution}</text>
  <text x="${rightColX}" y="${metaY}" text-anchor="end" fill="${muted}" font-family="'JetBrains Mono', monospace" font-size="${Math.max(10, metaSize - 1)}" font-weight="400">${reference}</text>
</svg>`;
}
