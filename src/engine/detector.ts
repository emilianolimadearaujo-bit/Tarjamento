import {
  buildDiscenteNamePatterns,
  findNominalSpansBeforeEmailAngle,
  findSurnameTailLength,
  isObservationsColumn,
  LEGAL_REDACTION_CATALOG,
  stripNameAnnotations,
  TAIL_NON_SURNAME_WORDS,
  type DiscenteNamePattern,
  type LegalRedactionCategory,
} from '../utils/legalRedactionCatalog';
import {
  RE_INSTITUTIONAL_PHONE_CONTEXT,
  RE_PROTECTED_NUMBER_CONTEXT,
  RE_URL,
  STOP_HANDLES,
} from '../core/patterns';
import {
  isBulkCcoSheet,
  isDiscenteIdentityColumn,
  isFullContactColumn,
  isProtectedMetadataColumn,
} from '../core/spreadsheetRules';
import {
  classifyCadastralTableLabel,
  findCadastralFormFieldSpans,
  isDocenteWordDocument,
  isProtectedUfmgFooterContext,
  MG_AND_STATE_RG_RE,
  SPACED_PAIR_PHONE_RE,
} from '../utils/wordCadastralRules';
import type {
  CategoryMeta,
  Finding,
  ManualRedactionSpan,
  NormProfileId,
  NormProfileSpec,
  ParsedDocument,
  RedactionStyle,
  SensitiveCategory,
} from './types';

export const CATEGORY_META: Record<SensitiveCategory, CategoryMeta> = {
  cpf: {
    id: 'cpf',
    label: 'CPF',
    shortTag: 'CPF',
    normCitation: 'LGPD Art. 5º, I',
    description:
      'Cadastro de Pessoa Física com ou sem pontos/hífen (validado ou declarado).',
    accentHex: '#B91C1C',
    tintClass: 'bg-red-50',
    borderClass: 'border-red-300',
    textClass: 'text-red-900',
  },
  rg_doc: {
    id: 'rg_doc',
    label: 'RG e Documentos Civis',
    shortTag: 'DOC. CIVIL',
    normCitation: 'LGPD Art. 5º, I',
    description:
      'RG (todos os estados, com ou sem pontuação), CNH, Título de Eleitor, PIS/CNS, Passaporte e registros profissionais (CRM, CRP, OAB, CREA, COREN).',
    accentHex: '#C2410C',
    tintClass: 'bg-orange-50',
    borderClass: 'border-orange-300',
    textClass: 'text-orange-900',
  },
  address: {
    id: 'address',
    label: 'Endereços e CEP',
    shortTag: 'ENDEREÇO',
    normCitation: 'LGPD Art. 5º, I · Res. CNS 510/2016',
    description:
      'Logradouros, números, bairros, apartamentos e CEPs (com ou sem hífen).',
    accentHex: '#9A3412',
    tintClass: 'bg-amber-50',
    borderClass: 'border-amber-300',
    textClass: 'text-amber-900',
  },
  grades: {
    id: 'grades',
    label: 'Notas e Desempenho',
    shortTag: 'NOTA',
    normCitation: 'LAI Art. 31 · Privacidade Discente',
    description:
      'Notas individuais, médias, IRA, CR, conceitos, frequência e avaliações nominais.',
    accentHex: '#1D4ED8',
    tintClass: 'bg-blue-50',
    borderClass: 'border-blue-300',
    textClass: 'text-blue-900',
  },
  student_id: {
    id: 'student_id',
    label: 'Matrícula / RA / Prontuário',
    shortTag: 'MATRÍCULA',
    normCitation: 'LGPD Art. 5º, I · Sigilo Institucional',
    description:
      'Registro Acadêmico (RA), número USP, matrícula discente, SIAPE e prontuários.',
    accentHex: '#0F766E',
    tintClass: 'bg-teal-50',
    borderClass: 'border-teal-300',
    textClass: 'text-teal-900',
  },
  contact: {
    id: 'contact',
    label: 'E-mail e Telefone',
    shortTag: 'CONTATO',
    normCitation: 'LGPD Art. 5º, I',
    description:
      'E-mails e telefones celulares ou fixos (com ou sem DDD, parênteses ou hífen).',
    accentHex: '#4338CA',
    tintClass: 'bg-indigo-50',
    borderClass: 'border-indigo-300',
    textClass: 'text-indigo-900',
  },
  birth_date: {
    id: 'birth_date',
    label: 'Data de Nascimento',
    shortTag: 'NASCIMENTO',
    normCitation: 'LGPD Art. 5º, I',
    description: 'Datas de nascimento que permitem reidentificação indireta.',
    accentHex: '#6D28D9',
    tintClass: 'bg-violet-50',
    borderClass: 'border-violet-300',
    textClass: 'text-violet-900',
  },
  financial: {
    id: 'financial',
    label: 'Dados Bancários e Bolsa',
    shortTag: 'FINANCEIRO',
    normCitation: 'LGPD Art. 5º, I · Sigilo Bancário',
    description:
      'Banco, agência, conta corrente, chave PIX e valores nominais de bolsa ou renda.',
    accentHex: '#854D0E',
    tintClass: 'bg-yellow-50',
    borderClass: 'border-yellow-300',
    textClass: 'text-yellow-900',
  },
  health_sensitive: {
    id: 'health_sensitive',
    label: 'Dados Sensíveis (Saúde / CEP)',
    shortTag: 'DADO SENSÍVEL',
    normCitation: 'LGPD Art. 5º, II · Res. CNS 466/2012',
    description:
      'CID-10, diagnósticos clínicos, tratamentos, origem étnica, deficiência ou convicção.',
    accentHex: '#9F1239',
    tintClass: 'bg-rose-50',
    borderClass: 'border-rose-300',
    textClass: 'text-rose-900',
  },
  academic_id: {
    id: 'academic_id',
    label: 'Identificação Autoral / Nomes',
    shortTag: 'AUTORIA',
    normCitation: 'Revisão Duplo-Cega · SciELO / ABNT',
    description:
      'Nomes declarados de discentes/autores/participantes, ORCID, Lattes e processos.',
    accentHex: '#334155',
    tintClass: 'bg-slate-100',
    borderClass: 'border-slate-300',
    textClass: 'text-slate-900',
  },
  custom: {
    id: 'custom',
    label: 'Termos Personalizados',
    shortTag: 'SIGILOSO',
    normCitation: 'Critério do Pesquisador / Revisor',
    description: 'Termos adicionados manualmente para tarjamento em todo o documento.',
    accentHex: '#111827',
    tintClass: 'bg-stone-100',
    borderClass: 'border-stone-400',
    textClass: 'text-stone-900',
  },
};

export const NORM_PROFILES: Record<NormProfileId, NormProfileSpec> = {
  memoria_viva_interno: {
    id: 'memoria_viva_interno',
    label: 'Uso Interno Controlado (INTERNO_SEM_CONTATOS)',
    shortLabel: 'Uso Interno Controlado (oculta contatos)',
    legalBasis: 'LGPD Art. 5º · Cópia derivada sem contatos diretos (mantém nomes sob sigilo interno)',
    description:
      'Oculta 100% dos contatos (e-mails, telefones históricos/anômalos, prefixos citados em observações e listas Cco), preservando nomes, vínculos e metadados diagnósticos para trabalho interno autorizado.',
    defaultCategories: [
      'cpf',
      'rg_doc',
      'address',
      'grades',
      'student_id',
      'contact',
      'birth_date',
      'financial',
      'health_sensitive',
      'custom',
    ],
    scrubMetadataByDefault: true,
  },
  memoria_viva_publico: {
    id: 'memoria_viva_publico',
    label: 'Acesso Público LGPD (PUBLICO_ANONIMIZADO)',
    shortLabel: 'Acesso Público LGPD (contatos + nomes/links discentes)',
    legalBasis: 'Lei nº 13.709/2018 · LAI Art. 31 · Protocolo Arquivístico Memória Viva',
    description:
      'Oculta todos os contatos, documentos e também nomes completos, perfis e hyperlinks de discentes/cursistas/bolsistas, preservando menções institucionais de docentes e coordenação para conferência.',
    defaultCategories: [
      'cpf',
      'rg_doc',
      'address',
      'grades',
      'student_id',
      'contact',
      'birth_date',
      'financial',
      'health_sensitive',
      'academic_id',
      'custom',
    ],
    scrubMetadataByDefault: true,
  },
  lgpd_ethics: {
    id: 'lgpd_ethics',
    label: 'LGPD + Ética em Pesquisa (CEP/CONEP)',
    shortLabel: 'LGPD + CEP/CONEP',
    legalBasis: 'Lei nº 13.709/2018 · Resoluções CNS nº 466/2012 e nº 510/2016',
    description:
      'Anonimiza identificadores diretos, endereços, notas individuais, dados financeiros e informações sensíveis de participantes de pesquisa.',
    defaultCategories: [
      'cpf',
      'rg_doc',
      'address',
      'grades',
      'student_id',
      'contact',
      'birth_date',
      'financial',
      'health_sensitive',
      'custom',
    ],
    scrubMetadataByDefault: true,
  },
  double_blind: {
    id: 'double_blind',
    label: 'Revisão por Pares Duplo-Cega (SciELO / ABNT)',
    shortLabel: 'Duplo-Cego',
    legalBasis: 'Diretrizes SciELO · Comitê Editorial · LGPD',
    description:
      'Além de dados pessoais e sensíveis, tarja identificação de autoria, nomes, orientadores, ORCID, Lattes, processos de fomento e metadados do arquivo.',
    defaultCategories: [
      'cpf',
      'rg_doc',
      'address',
      'grades',
      'student_id',
      'contact',
      'birth_date',
      'financial',
      'health_sensitive',
      'academic_id',
      'custom',
    ],
    scrubMetadataByDefault: true,
  },
  open_data: {
    id: 'open_data',
    label: 'Dados Abertos e Transparência (LAI + LGPD)',
    shortLabel: 'Dados Abertos (LAI)',
    legalBasis: 'Lei nº 12.527/2011 Art. 31 · Lei nº 13.709/2018',
    description:
      'Protege estritamente dados pessoais, bancários, de saúde e notas individuais antes da publicação em repositórios públicos.',
    defaultCategories: [
      'cpf',
      'rg_doc',
      'address',
      'grades',
      'student_id',
      'contact',
      'birth_date',
      'financial',
      'health_sensitive',
      'custom',
    ],
    scrubMetadataByDefault: false,
  },
};

export const ALL_CATEGORIES: SensitiveCategory[] = Object.keys(
  CATEGORY_META
) as SensitiveCategory[];

/** Valid Brazilian DDD area codes (ANATEL) */
const VALID_BR_DDDS = new Set([
  '11', '12', '13', '14', '15', '16', '17', '18', '19',
  '21', '22', '24', '27', '28',
  '31', '32', '33', '34', '35', '37', '38',
  '41', '42', '43', '44', '45', '46', '47', '48', '49',
  '51', '53', '54', '55',
  '61', '62', '63', '64', '65', '66', '67', '68', '69',
  '71', '73', '74', '75', '77', '79',
  '81', '82', '83', '84', '85', '86', '87', '88', '89',
  '91', '92', '93', '94', '95', '96', '97', '98', '99',
]);

/**
 * Validates a Brazilian CPF using the official Modulo-11 algorithm.
 */
export function isValidCpf(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  if (rem !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  return rem === Number(digits[10]);
}

function isYearRange(raw: string): boolean {
  return /^(1[0-9]|20)\d{2}\s*[-–—./]\s*(1[0-9]|20)\d{2}$/.test(raw.trim());
}

export function isPlausibleBrPhone(
  raw: string,
  allowFormattedMock = false
): boolean {
  const trimmed = raw.trim();
  if (isYearRange(trimmed)) return false;
  const hasFormatting = /[\(\)\-\s.+]/.test(trimmed);
  let digits = trimmed.replace(/\D/g, '');
  if (digits.startsWith('0055') && digits.length >= 14) {
    digits = digits.slice(4);
  }
  if (digits.length === 13 && digits.startsWith('55')) {
    const ddd = digits.slice(2, 4);
    return (allowFormattedMock || VALID_BR_DDDS.has(ddd)) && digits[4] === '9';
  }
  if (digits.length === 12 && digits.startsWith('55')) {
    const ddd = digits.slice(2, 4);
    const localFirstOk =
      allowFormattedMock || hasFormatting
        ? /[2-9]/.test(digits[4])
        : /[2-5]/.test(digits[4]);
    return (allowFormattedMock || VALID_BR_DDDS.has(ddd)) && localFirstOk;
  }
  if (digits.length === 12 && digits.startsWith('0')) {
    // e.g. (011) 98765-4321 or 011987654321
    digits = digits.slice(1);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    // e.g. (011) 3245-6789
    digits = digits.slice(1);
  }

  if (digits.length === 11) {
    if (!allowFormattedMock && !hasFormatting && isValidCpf(digits)) return false;
    const ddd = digits.slice(0, 2);
    if (!allowFormattedMock && !VALID_BR_DDDS.has(ddd)) return false;
    if (!allowFormattedMock && /^(\d)\1+$/.test(digits.slice(2))) return false;
    return digits[2] === '9';
  }
  if (digits.length === 10) {
    const ddd = digits.slice(0, 2);
    if (!allowFormattedMock && !VALID_BR_DDDS.has(ddd)) return false;
    if (!allowFormattedMock && /^(\d)\1+$/.test(digits.slice(2))) return false;
    return allowFormattedMock || hasFormatting
      ? /[2-9]/.test(digits[2])
      : /[2-5]/.test(digits[2]);
  }
  return false;
}

/**
 * Normalizes invisible characters (zero-width spaces, soft hyphens), non-breaking spaces,
 * and Unicode dashes (en-dash, em-dash, non-breaking hyphen) while keeping an exact
 * character index map back into the original string so XML offsets never drift.
 */
function buildCleanSearchText(original: string): {
  clean: string;
  indexMap: number[];
} {
  let clean = '';
  const indexMap: number[] = [];

  for (let i = 0; i < original.length; i++) {
    const code = original.charCodeAt(i);
    // Strip zero-width & soft hyphen characters
    if (
      code === 0x200b ||
      code === 0x200c ||
      code === 0x200d ||
      code === 0xfeff ||
      code === 0x00ad
    ) {
      continue;
    }
    // Map Unicode spaces to ASCII space
    if (
      code === 0x00a0 ||
      (code >= 0x2000 && code <= 0x200a) ||
      code === 0x202f ||
      code === 0x205f ||
      code === 0x3000
    ) {
      clean += ' ';
      indexMap.push(i);
      continue;
    }
    // Map Unicode hyphens / dashes to ASCII hyphen
    if (
      (code >= 0x2010 && code <= 0x2015) ||
      code === 0x2212
    ) {
      clean += '-';
      indexMap.push(i);
      continue;
    }
    clean += original[i];
    indexMap.push(i);
  }

  return { clean, indexMap };
}

const PORTUGUESE_PROSE_BEFORE_AT = new Set([
  'excluido', 'excluida', 'excluidos', 'excluidas',
  'errado', 'errada', 'errados', 'erradas',
  'confirmar', 'verificar', 'corrigir', 'validar', 'revisar',
  'invalido', 'invalida', 'invalidos', 'invalidas',
  'duplicado', 'duplicada', 'duplicados', 'duplicadas',
  'removido', 'removida', 'removidos', 'removidas',
  'filtrado', 'filtrada', 'filtrados', 'filtradas',
  'dominio', 'dominios', 'provedor', 'provedores',
  'endereco', 'enderecos', 'email', 'emails', 'e-mail', 'e-mails',
  'conta', 'contas', 'usuario', 'usuarios', 'contato', 'contatos',
  'apenas', 'somente', 'todo', 'toda', 'todos', 'todas',
  'para', 'com', 'sem', 'por', 'como', 'exemplo', 'exemplos',
  'tipo', 'usar', 'trocar', 'alterar', 'pendente', 'pendentes',
  'ativo', 'ativa', 'ativos', 'ativas', 'inativo', 'inativos',
  'teste', 'testes', 'outro', 'outra', 'outros', 'outras', 'demais',
  'copia', 'lista', 'listas', 'pessoal', 'pessoais',
  'institucional', 'institucionais', 'publico', 'publicos', 'privado', 'privados',
  'correto', 'corretos', 'incorreto', 'incorretos', 'ausente', 'ausentes',
  'faltando', 'entre', 'sobre', 'apos', 'antes', 'tipo', 'padrao', 'formato',
]);

function normalizeAsciiFold(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function normalizeHeaderLabel(label: string): string {
  return label
    .replace(/[_\-\/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isInstitutionalFacultySection(sectionTitle?: string): boolean {
  if (!sectionTitle) return false;
  const normalized = normalizeAsciiFold(normalizeHeaderLabel(sectionTitle));
  const hasFacultyOrMetaRole =
    /\b(docentes?|coordenacao|coordenadores?|professores?|professoras?|banca|equipe\s+tecnica|instrucoes|resumo|auditoria)\b/.test(
      normalized
    );
  const hasStudentRole =
    /\b(alunos?|alunas?|discentes?|cursistas?|bolsistas?|concluintes?|egressos?|egressas?|estudantes?)\b/.test(
      normalized
    );
  return hasFacultyOrMetaRole && !hasStudentRole;
}

export interface DetectionContext {
  columnHeader?: string;
  rowLabel?: string;
  previousBlockText?: string;
  sectionTitle?: string;
  hyperlinkUrl?: string;
  customTerms?: string[];
  manualSpans?: ManualRedactionSpan[];
  /** Passada 2: email local-parts collected across the document to catch un-@ handles in notes */
  knownEmailHandles?: Set<string>;
  /** Passada 2: indexed discente full & partial name patterns (Abas 1-3) for free-text anonymization */
  discenteNamePatterns?: DiscenteNamePattern[];
  /** Passada 2b: discente first names (excluding docentes & common words) for lists in observations */
  discenteFirstNames?: Set<string>;
  /** Passada 2: preserved faculty/coordination names (Aba 4) that must never be redacted in Memória Viva */
  preservedDocenteNames?: Set<string>;
  /** When true (Memória Viva profiles), preserve faculty/coordination names and Lattes links on institutional sheets */
  preserveFacultyIdentity?: boolean;
  /** Preserve public institutional phones preceded by explicit institutional labels (default: true) */
  preserveInstitutionalPhones?: boolean;
  /** When true (PUBLICO_ANONIMIZADO), enables strict public free-text rules (sender before <email>, folder names, etc.) */
  isPublicProfile?: boolean;
  /** Optional LGPD Art. 12 checkbox: hide entire Observacoes column on student sheets in PUBLICO_ANONIMIZADO */
  hideObservationsInPublic?: boolean;
  /** True when analyzing a Word (.doc / .docx) document */
  isWordDocument?: boolean;
  /** True when the Word document is a docente/professor record or registration form */
  isDocenteDocument?: boolean;
  /** Preceding 1–2 non-empty paragraphs for multi-line UFMG institutional footer protection */
  previousParagraphs?: string[];
}

interface RawMatch {
  category: SensitiveCategory;
  start: number;
  end: number;
  matchedText: string;
  reason: string;
  confidence: 'alta' | 'média';
  priority: number;
  manualSpanId?: string;
  institutionalReview?: boolean;
  customReplacement?: string;
  legalCategory?: LegalRedactionCategory;
}

interface PatternRule {
  category: SensitiveCategory;
  regex: RegExp;
  reason: string;
  confidence: 'alta' | 'média';
  priority: number;
  groupIndex?: number;
  useLastIndexOf?: boolean;
  validator?: (matched: string) => boolean;
}

const DETECTION_RULES: PatternRule[] = [
  // =========================================================================
  // 1. CPF (com ou sem pontuação, espaços/barras/traços, ou após rótulo)
  // =========================================================================
  {
    category: 'cpf',
    // Explicitly labeled CPF (incl. CPF/MF, CPF sob o nº, C.P.F.) — accepts ANY 11-digit sequence
    regex:
      /\bC\.?P\.?F\.?(?:\/MF)?(?:\s*(?:(?:sob\s+o|de)\s+)?(?:n[º°o.]*|n[úu]mero)?\s*[:=\-]?\s*)(\d{3}[\s.\-/]?\d{3}[\s.\-/]?\d{3}[\s.\-/]?\d{2})(?!\d)/gi,
    groupIndex: 1,
    reason: 'CPF declarado após rótulo explícito',
    confidence: 'alta',
    priority: 100,
  },
  {
    category: 'cpf',
    // Classic formatted CPF (000.000.000-00) validated by Modulo-11
    regex: /(?<!\d)(\d{3}\.\d{3}\.\d{3}-\d{2})(?!\d)/g,
    groupIndex: 1,
    reason: 'Número de CPF formatado e validado',
    confidence: 'alta',
    priority: 96,
    validator: (m) => isValidCpf(m),
  },
  {
    category: 'cpf',
    // Classic formatted CPF with divergent check digits (typo or fictional ID) — flagged for human review
    regex: /(?<!\d)(\d{3}\.\d{3}\.\d{3}-\d{2})(?!\d)/g,
    groupIndex: 1,
    reason: 'Formato de CPF com dígito verificador divergente — conferir',
    confidence: 'média',
    priority: 94,
    validator: (m) => !/^(\d)\1{10}$/.test(m.replace(/\D/g, '')) && !isValidCpf(m),
  },
  {
    category: 'cpf',
    // Loosely formatted CPF (spaces or slash separators) validated by Modulo-11
    regex: /(?<!\d)(\d{3}[.\s]\d{3}[.\s]\d{3}[\-/\s]\d{2})(?!\d)/g,
    groupIndex: 1,
    reason: 'Número de CPF formatado identificado no texto',
    confidence: 'alta',
    priority: 95,
    validator: (m) => isValidCpf(m),
  },
  {
    category: 'cpf',
    // Unformatted 11-digit CPF (e.g. 52998224725 or 529982247-25) validated by Modulo-11
    regex: /(?<!\d)(\d{9}-?\d{2})(?!\d)/g,
    groupIndex: 1,
    reason: 'CPF sem pontuação validado pelos dígitos verificadores',
    confidence: 'alta',
    priority: 90,
    validator: (m) => isValidCpf(m),
  },

  // =========================================================================
  // 2. RG e Documentos Civis (todos os estados, com/sem órgão e com/sem pontuação)
  // =========================================================================
  {
    category: 'rg_doc',
    // Explicitly labeled RG / Identidade / Cédula de Identidade / Registro Geral / CI (incl. MG single-letter "M.1234567" / "M-1.234.567")
    regex:
      /\b(?:R\.?\s?G\.?|Registro\s+Geral|Carteira\s+de\s+Identidade|C[ée]dula\s+de\s+Identidade|Doc(?:umento)?\.?\s+(?:de\s+)?Identidade|Identidade|C\.?\s?I\.?)(?:\s*(?:(?:sob\s+o|de)\s+)?(?:n[º°o.]*|n[úu]mero)?)?(?:\s*[\(\[]?(?:SSPDS|SEJUSP|DETRAN|DGPC|SSP|IFP|PC|SESP|SDS|IGP|ITEP)[A-Z\/\-]{0,5}[\)\]]?)?(?:\s*[:=\-]?\s*)((?:(?:[A-Z]{2}|M)[\s.\-\/]?)?\d[0-9.\-\/\s]{3,16}[0-9Xx](?:\s*[\-\/]?\s*(?:SSPDS|SEJUSP|DETRAN|DGPC|SSP|IFP|PC[A-Z]{0,2}|SESP|SDS|IIPR|DIC|IPC|IGP|ITEP|PM|MT|SEDS|SJS|PTC|MEX|MB|FAB)(?:[\s\/\-]?[A-Z]{2})?)?)(?=\s|[.,;)\]|]|$)/gi,
    groupIndex: 1,
    reason: 'Registro Geral (RG) ou identidade civil',
    confidence: 'alta',
    priority: 95,
    validator: (m) => {
      const digitCount = m.match(/\d/g)?.length ?? 0;
      return digitCount >= 5 && digitCount <= 12;
    },
  },
  {
    category: 'rg_doc',
    // Standalone RG followed by Brazilian issuing authority (e.g. "1234567 SSP/DF", "12.345.678-9 SSP-SP", "4567890 PC/MG") even WITHOUT "RG" word
    regex:
      /(?<!\d)((?:(?:[A-Z]{2}|M)[\s.\-])?\d[0-9.\-\/]{4,14}[0-9Xx]\s*[\-\/]?\s*(?:SSPDS|SEJUSP|DETRAN|DGPC|SSP|IFP|PC[A-Z]{2}|PC[\s\/\-][A-Z]{2}|SESP|SDS|IIPR|DIC|IGP|ITEP|SEDS|SJS|PTC)(?:[\s\/\-]?[A-Z]{2})?)\b/gi,
    groupIndex: 1,
    reason: 'Número de RG identificado com órgão expedidor',
    confidence: 'alta',
    priority: 92,
    validator: (m) => (m.match(/\d/g)?.length ?? 0) >= 5,
  },
  {
    category: 'rg_doc',
    // Standalone MG single-letter ("M.1234567", "M-1.234.567") and UF-prefixed RG ("MG-12.345.678", "SP-12.345.678-9")
    regex: MG_AND_STATE_RG_RE,
    groupIndex: 1,
    reason: 'Número de RG estadual formatado (incl. padrão MG M.XXXXXXX)',
    confidence: 'alta',
    priority: 88,
  },
  {
    category: 'rg_doc',
    // Standalone formatted RG with check digit (e.g. 38.492.110-7, 1.234.567-8, 12.345.678/9, 12.345.678-90)
    regex:
      /(?<!\d)(\d{1,3}\.\d{3}\.\d{3}[\-\/][0-9Xx]{1,2})(?![\d\-])/g,
    groupIndex: 1,
    reason: 'Número de RG formatado identificado no texto',
    confidence: 'média',
    priority: 85,
  },
  {
    category: 'rg_doc',
    // Standalone dotted 8-digit RG without check digit (e.g. 12.345.678), excluding currency R$
    regex: /(?<!R\$\s*)(?<!\d)(\d{2}\.\d{3}\.\d{3})(?![\d.,\-\/])/g,
    groupIndex: 1,
    reason: 'Número de RG formatado sem dígito verificador',
    confidence: 'média',
    priority: 77,
  },
  {
    category: 'rg_doc',
    regex:
      /\b(?:CNH|Passaporte|T[íi]tulo\s+de\s+Eleitor|PIS(?:\/PASEP)?|PASEP|NIS|NIT|Cart[ãa]o\s+(?:do\s+)?SUS|CNS|CTPS|Reservista)(?:\s*(?:n[º°o.]*|n[úu]mero)?\s*[:=\-]?\s*)([A-Z0-9][A-Z0-9.\-\/\s]{4,19}[A-Z0-9])(?=\s|[.,;)\]|]|$)/gi,
    groupIndex: 1,
    reason: 'Documento civil ou registro governamental',
    confidence: 'alta',
    priority: 91,
    validator: (m) => (m.match(/\d/g)?.length ?? 0) >= 5,
  },
  {
    category: 'rg_doc',
    // Brazilian professional council registrations (CRM-SP 123456, OAB/SP 123.456, CRP 06/123456, CREA-MG 12345/D, COREN-BA 234567)
    regex:
      /\b(?:CRM|CRP|OAB|CREA|COREN|CRN|CRF|CRFa|CRO|CRMV|CRESS|CRBio)(?:[\s\/\-](?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO))?(?:\s*(?:n[º°o.]*|n[úu]mero)?\s*[:=\-]?\s*)(\d{2,3}\/\d{4,7}|\d{1,3}(?:\.\d{3})+(?:-[0-9A-Za-z]{1,2})?|\d{4,10}(?:[\-\/][0-9A-Za-z]{1,2})?)(?=\s|[.,;)\]|]|$)/gi,
    groupIndex: 1,
    reason: 'Registro em conselho profissional',
    confidence: 'alta',
    priority: 91,
    validator: (m) => (m.match(/\d/g)?.length ?? 0) >= 4,
  },

  // =========================================================================
  // 3. E-mail e Telefones (todos os formatos BR, inclusive "9 XXXX-XXXX", 0XX, múltiplos)
  // =========================================================================
  {
    category: 'contact',
    // Comprehensive email pattern (handles mailto:, uppercase, accented typos, sub-domains, punctuation edges)
    regex:
      /(?:mailto:)?([A-Za-z0-9À-ÖØ-öø-ÿ._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,24})(?![A-Za-z0-9\-])/gi,
    groupIndex: 1,
    reason: 'Endereço de e-mail',
    confidence: 'alta',
    priority: 98,
  },
  {
    category: 'contact',
    // Incomplete email missing final TLD (.com/.br) with known provider (local part MUST be glued before @, never consuming preceding prose!)
    regex:
      /(?<![A-Za-z0-9À-ÖØ-öø-ÿ._%+\-])([A-Za-z0-9À-ÖØ-öø-ÿ._%+\-]{2,}@(?:gmail|hotmail|yahoo|outlook|live|uol|bol|terra|ig|oi|uai|globo|globomail|ibest|zipmail|r7|icloud|msn|protonmail|usp|unicamp|ufrj|ufmg|unb|ufba|ufrgs|ufpe|ufpr|ufsc|ufc|ufpa|ufg|ufu|ufes|ufpb|ufrn|unesp|unifesp|ifsp|cefet)(?:\.[A-Za-z]{1,4})?)(?![A-Za-z0-9.\-])/gi,
    groupIndex: 1,
    reason: 'Endereço de e-mail incompleto (sem extensão final .com/.br)',
    confidence: 'alta',
    priority: 97,
  },
  {
    category: 'contact',
    // Generic incomplete email without TLD (localpart@domain with NO space before @)
    regex:
      /(?<![A-Za-z0-9À-ÖØ-öø-ÿ._%+\-])([A-Za-z0-9À-ÖØ-öø-ÿ._%+\-]{2,}@[A-Za-z0-9\-]{3,24})(?![A-Za-z0-9.\-])/gi,
    groupIndex: 1,
    reason: 'Possível e-mail sem extensão final — conferir',
    confidence: 'média',
    priority: 95,
  },
  {
    category: 'contact',
    // Explicit email username / prefix cited in notes without "@" (e.g. "prefixo de e-mail: maria.silva", "usuário: joao_99")
    regex:
      /\b(?:prefixo(?:\s+de\s+e-?mail)?|usu[áa]rio(?:\s+de\s+e-?mail)?|login|e-?mail\s+(?:sem\s+(?:@|dom[íi]nio)|incompleto|sem\s+provedor)|antes\s+do\s+@)\s*[:=\-]\s*([A-Za-z0-9][A-Za-z0-9._\-]{2,40})(?=\s|[.,;)\]|]|$)/gi,
    groupIndex: 1,
    reason: 'Prefixo ou nome de usuário de e-mail citado em observação',
    confidence: 'média',
    priority: 86,
    validator: (m) => /[._\-\d]/.test(m) && !/^\d+$/.test(m),
  },
  {
    category: 'contact',
    // Explicitly labeled phone — supports qualifiers (residencial, comercial, 1/2, /cel) and 7-to-11 digit BR formats (incl. anomalous 9-digit starting 2-9 & DDD+7 digits)
    regex:
      /\b(?:Tel(?:efone)?s?\.?|Cel(?:ular(?:es)?)?\.?|Fones?|WhatsApp|Whats|Wpp|Zap|Contato(?:\s+telef[ôo]nico)?|Fixo|M[óo]vel|Recado|Ramal\s+pessoal)(?:\s+(?:residencial|comercial|pessoal|celular|fixo|principal|secund[áa]rio|alternativo|de\s+contato|para\s+contato|de\s+emerg[êe]ncia|de\s+recado|para\s+recado|p\/\s*contato|p\/\s*recado|\/\s*cel(?:ular)?\.?|\/\s*whatsapp|\/\s*wpp|\/\s*zap))?(?:\s*(?:n[º°o.]*|n[úu]mero)?\s*(?:0?[1-9]\b)?\s*[:=\-]?\s*)((?:\+?0?0?55[\s.\-]*)?(?:\(?0?[1-9]{2}\)?[\s.\-]*)?(?:[2-9][\s.\-]?\d{4}[\s.\-]?\d{4}|[2-9]\d{3}[\s.\-]?\d{4}|[2-9]\d{2,3}[\s.\-]?\d{3,4}))(?!\d)/gi,
    groupIndex: 1,
    reason: 'Telefone ou celular declarado após rótulo',
    confidence: 'alta',
    priority: 95,
    validator: (m) => {
      if (isYearRange(m)) return false;
      const digits = m.replace(/\D/g, '');
      return digits.length >= 7 && digits.length <= 13;
    },
  },
  {
    category: 'contact',
    // Standalone phone with DDD (handles 8/9-digit bodies, legacy 8-digit mobiles, glued DDD, anomalous 9-digit starting with 2-9 when formatted, and parenthesized DDD + 7 digits)
    regex:
      /(?<!\d)((?:\+?0?0?55[\s.\-]*)?(?:\(0?[1-9]{2}\)[\s.\-]*(?:[2-9][\s.\-]?\d{4}[\s.\-]?\d{4}|[2-9]\d{3}[\s.\-]?\d{4}|[2-9]\d{2,3}[\s.\-]?\d{3,4})|0?[1-9]{2}(?:[\s.\-]+(?:9[\s.\-]?\d{4}[\s.\-]?\d{4}|[2-9]\d{3}[\s.\-]?\d{4}|[2-9]\d{4}-\d{4})|(?:9\d{4}-\d{4}|[2-9]\d{3}-\d{4}))))(?!\d)/g,
    groupIndex: 1,
    reason: 'Número de telefone brasileiro com DDD',
    confidence: 'alta',
    priority: 91,
    validator: (m) => {
      if (isYearRange(m)) return false;
      const hasParenOrCountry = m.includes('(') || m.trim().startsWith('+55');
      if (isPlausibleBrPhone(m, hasParenOrCountry)) return true;
      // Also allow anomalous parenthesized DDD + 7 digits (e.g. "(71) 3245678") or DDD + 9 digits starting 2-9 (e.g. "(11) 32456-7890")
      const digits = m.replace(/\D/g, '');
      if (hasParenOrCountry && (digits.length === 9 || digits.length === 11)) {
        const ddd = digits.startsWith('0') ? digits.slice(1, 3) : digits.slice(0, 2);
        return VALID_BR_DDDS.has(ddd);
      }
      return false;
    },
  },
  {
    category: 'contact',
    // Standalone formatted 9-digit mobile/anomalous phone without DDD: "98765-4321", "9 8765-4321", "98765.4321", "32456-7890"
    regex: /(?<![\d\-.])(9[\s.]?\d{4}[-.]\d{4}|[2-8]\d{4}-\d{4})(?![\d\-.])/g,
    groupIndex: 1,
    reason: 'Telefone de 9 dígitos sem DDD identificado pelo formato',
    confidence: 'alta',
    priority: 84,
  },
  {
    category: 'contact',
    // Standalone formatted 8-digit phone without DDD: "3245-6789", "9876-5432", "8877-6655" (excludes year ranges & ORCIDs, works across "/" pairs!)
    regex: /(?<![\d\-.])([2-9]\d{3}-\d{4})(?![\d\-.])/g,
    groupIndex: 1,
    reason: 'Telefone sem DDD identificado pelo formato',
    confidence: 'média',
    priority: 76,
    validator: (m) => !isYearRange(m),
  },
  {
    category: 'contact',
    // Spaced-pair Brazilian phone numbers (e.g. "97 45 95 80", "31 97 45 95 80")
    regex: SPACED_PAIR_PHONE_RE,
    groupIndex: 1,
    reason: 'Telefone grafado com dígitos em pares separados por espaço',
    confidence: 'alta',
    priority: 86,
    validator: (m) => {
      if (isYearRange(m)) return false;
      const digits = m.replace(/\D/g, '');
      return digits.length >= 8 && digits.length <= 12 && !isValidCpf(digits);
    },
  },
  {
    category: 'contact',
    // Unformatted 8/9-digit phone immediately paired with another via "/" (e.g. "987654321/998887766" or "32456789 / 987654321")
    regex: /(?<!\d)([2-9]\d{7}|[2-9]\d{8})(?=\s*\/\s*(?:[2-9]\d{7}|[2-9]\d{8})(?!\d))/g,
    groupIndex: 1,
    reason: 'Telefone sem pontuação em sequência separada por barra',
    confidence: 'média',
    priority: 78,
  },
  {
    category: 'contact',
    // Anomalous historical DDD + 7-digit phone without parentheses (e.g. "31 3223-816", "71 3245-678")
    regex: /(?<!\d)(0?[1-9]{2}\s+[2-9]\d{3}-\d{3})(?!\d)/g,
    groupIndex: 1,
    reason: 'Telefone histórico com DDD e 7 dígitos',
    confidence: 'alta',
    priority: 89,
    validator: (m) => {
      const digits = m.replace(/\D/g, '');
      const ddd = digits.startsWith('0') ? digits.slice(1, 3) : digits.slice(0, 2);
      return VALID_BR_DDDS.has(ddd);
    },
  },
  {
    category: 'contact',
    // Standalone 9-digit unformatted phone in free text (e.g. "'353559812'" anomalous 9-digit landline/mobile)
    regex: /(?<![\d.\-/])([2-9]\d{8})(?![\d.\-/])/g,
    groupIndex: 1,
    reason: 'Telefone histórico de 9 dígitos sem hífen em texto livre',
    confidence: 'alta',
    priority: 79,
    validator: (m) => !/^(\d)\1+$/.test(m) && !/^(?:19|20)\d{7}$/.test(m),
  },
  {
    category: 'contact',
    // Completely unformatted Brazilian mobile: 11987654321, 011987654321, 5511987654321
    regex: /(?<!\d)((?:\+?55|0)?[1-9]{2}9\d{8})(?!\d)/g,
    groupIndex: 1,
    reason: 'Celular brasileiro sem pontuação identificado por DDD e padrão móvel',
    confidence: 'média',
    priority: 80,
    validator: (m) => isPlausibleBrPhone(m, false),
  },
  {
    category: 'contact',
    // Completely unformatted 10-digit Brazilian landline: 1132456789 or 01132456789
    regex: /(?<!\d)(0?[1-9]{2}[2-5]\d{7})(?!\d)/g,
    groupIndex: 1,
    reason: 'Telefone fixo brasileiro sem pontuação identificado por DDD',
    confidence: 'média',
    priority: 75,
    validator: (m) => isPlausibleBrPhone(m, false),
  },

  // =========================================================================
  // 4. Endereços (rotulados com delimitador explícito, logradouros livres, CEPs)
  //    Obs.: exige ":"/"="/"-" após "Endereço" para NUNCA corromper notas LGPD!
  // =========================================================================
  {
    category: 'address',
    // Explicitly labeled address — REQUIRES ":", "=" or "-" after label so prose like "endereço residencial, e-mails, telefones" is NEVER swallowed
    regex:
      /\b(?:Endere[çc]o(?:\s+(?:Residencial|Comercial|Completo|Domiciliar|Pessoal))?|End\.|Resid[êe]ncia|Domic[íi]lio|Logradouro)\s*[:=\-]\s*((?:(?!\s*(?:[,;\-|\/]\s*)?(?:C\.?P\.?F|R\.?\s?G\.?|Identidade|Tel(?:efone)?s?|Cel(?:ular)?|Fones?|WhatsApp|E-?mail|Nota|M[ée]dia|Matr[íi]cula|Data\s+de\s+Nasc|Nasc\.?|Nome\s+Completo)\b)[^\n;|]){6,140})/gi,
    groupIndex: 1,
    reason: 'Endereço residencial declarado após rótulo',
    confidence: 'alta',
    priority: 91,
    validator: (m) => {
      const cleaned = m.trim();
      return (
        cleaned.length >= 6 &&
        !/^(n\/a|n[ãa]o informado|sem endere[çc]o|de e-?mail|eletr[ôo]nic[oa]|institucional|-+)$/i.test(
          cleaned
        )
      );
    },
  },
  {
    category: 'address',
    // Natural-language residence phrase ("Residente na ...", "Morador da ...") stopping cleanly at sentence end
    regex:
      /\b(?:Residente\s+(?:na|no|em|à)|Morador(?:a)?\s+(?:da|do|de|na|no|em))\s+((?:(?!\s*(?:[,;\-|\/]\s*)?(?:C\.?P\.?F|R\.?\s?G\.?|Identidade|Tel(?:efone)?s?|Cel(?:ular)?|Fones?|WhatsApp|E-?mail)\b)[^\n.;|]){6,110})/gi,
    groupIndex: 1,
    reason: 'Endereço residencial informado em texto corrido',
    confidence: 'alta',
    priority: 90,
    validator: (m) => {
      const cleaned = m.trim();
      return cleaned.length >= 6 && /\d|\b(?:rua|av|alameda|bairro|centro|conjunto|quadra|lote|vila|jardim|cep)\b/i.test(cleaned);
    },
  },
  {
    category: 'address',
    // Free-form Brazilian street address (case-insensitive, works WITHOUT "nº" and WITHOUT comma, stops before other PII labels!)
    regex:
      /\b(?:Rua|R\.|Avenida|Av\.|Alameda|Al\.|Travessa|Tv\.|Pra[çc]a|P[çc]a\.|Rodovia|Rod\.|Estrada|Est\.|Largo|Viela|Servid[ãa]o|Quadra|Conjunto|Conj\.|SQN|SQS|SHIS|SHIN|SCLN|SCLS|QNM|QNA|QNB|QNL)\s+[A-Za-zÀ-Úà-ú0-9ºª°.,'\-\s]{2,65}?(?:,?\s*(?:n[º°o.]?\s*\d{1,5}|\d{1,5}(?:\s*[\-\/]\s*[A-Za-z0-9]+)?|s\/n|bloco\s+[A-Za-z0-9]+|lote\s+[A-Za-z0-9]+|casa\s+[A-Za-z0-9]+|apto?\.?\s*[A-Za-z0-9]+))(?:(?:(?!\s*(?:[,;\-|\/]\s*)?(?:C\.?P\.?F|R\.?\s?G\.?|Identidade|Tel(?:efone)?s?|Cel(?:ular)?|Fones?|WhatsApp|E-?mail)\b)[^\n.;|]){0,75})?/gi,
    reason: 'Endereço ou logradouro com numeração',
    confidence: 'alta',
    priority: 92,
  },
  {
    category: 'address',
    // Labeled CEP — accepts WITH OR WITHOUT hyphen (e.g. CEP 01304001, CEP: 01.304-001, CEP 01304-001)
    regex: /\bC\.?E\.?P\.?\s*[:=\-]?\s*(\d{2}\.?\d{3}[\-\s]?\d{3})(?!\d)/gi,
    groupIndex: 1,
    reason: 'Código de Endereçamento Postal (CEP)',
    confidence: 'alta',
    priority: 89,
  },
  {
    category: 'address',
    // Standalone formatted CEP (01304-001 or 01.304-001)
    regex: /(?<!\d)(\d{2}\.?\d{3}-\d{3})(?!\d)/g,
    groupIndex: 1,
    reason: 'Código Postal (CEP) identificado no texto',
    confidence: 'alta',
    priority: 85,
  },

  // =========================================================================
  // 5. Notas, Conceitos e Desempenho Acadêmico
  // =========================================================================
  {
    category: 'grades',
    regex:
      /\b(?:Nota(?:\s+(?:Final|P\d|Parcial|da\s+Banca|Obtida|Geral|M[ée]dia|da\s+Prova|do\s+Trabalho))?|M[ée]dia(?:\s+(?:Final|Geral|Ponderada|Global|Semestral))?|Coeficiente\s+de\s+Rendimento|CR|CRA|CRE|CRG|IRA|IAA|Conceito(?:\s+Final)?|Men[çc][ãa]o|Pontua[çc][ãa]o|Frequ[êe]ncia|Aproveitamento|P[1-3]|N[1-3]|AV[1-3])\s*(?:[:=\-]|\s+)\s*(\d{1,3}(?:[.,]\d{1,3})?(?:\s*%|\/\d{1,3})?|[A-F][+\-]?|SS|MS|MM|MI|II|SR)(?=\s|[.,;)\]]|$)/gi,
    groupIndex: 1,
    reason: 'Nota ou índice de desempenho acadêmico individual',
    confidence: 'alta',
    priority: 86,
    validator: (m) =>
      /\d/.test(m) || /^(?:[A-F][+\-]?|SS|MS|MM|MI|II|SR)$/.test(m.trim()),
  },

  // =========================================================================
  // 6. Matrícula / RA / Prontuário / SIAPE
  // =========================================================================
  {
    category: 'student_id',
    regex:
      /\b(?:R\.?A\.?|Matr[íi]cula|N[º°o.]?\s*(?:USP|Matr[íi]cula|Registro)|DRE|SIAPE|Prontu[áa]rio(?:\s+Cl[íi]nico)?|Registro\s+Acad[êe]mico)\s*(?:n[º°o.]*)?\s*[:=\-]?\s*([A-Z0-9][A-Z0-9.\-\/]{3,18})(?=\s|[.,;)\]]|$)/gi,
    groupIndex: 1,
    reason: 'Identificador institucional ou prontuário individual',
    confidence: 'alta',
    priority: 88,
    validator: (m) => /\d/.test(m),
  },

  {
    category: 'student_id',
    // Generic numeric protocol / inscription / code that may identify a person — flagged for human review
    regex:
      /\b(?:Protocolo|Inscri[çc][ãa]o|C[óo]digo|C[óo]d\.|Identificador|ID)\s*(?:n[º°o.]*)?\s*[:=\-]?\s*(\d[0-9.\-\/]{4,16}\d)(?=\s|[.,;)\]]|$)/gi,
    groupIndex: 1,
    reason: 'Código ou protocolo numérico potencialmente identificável — conferir',
    confidence: 'média',
    priority: 74,
    validator: (m) => (m.match(/\d/g)?.length ?? 0) >= 6,
  },

  // =========================================================================
  // 7. Data de Nascimento (com /, - ou .)
  // =========================================================================
  {
    category: 'birth_date',
    regex:
      /\b(?:Data\s+(?:de\s+)?Nasc(?:imento)?\.?|Nascimento|Nascid[oa]\s+em|Nasc\.?|D\.?N\.?)\s*[:=\-]?\s*(\d{2}[\/.\-]\d{2}[\/.\-]\d{2,4}|\d{4}-\d{2}-\d{2})\b/gi,
    groupIndex: 1,
    reason: 'Data de nascimento declarada',
    confidence: 'alta',
    priority: 89,
  },
  {
    category: 'birth_date',
    // Standalone plausible birth-range date (1920-2012) without explicit label — flagged for human review
    regex:
      /(?<!(?:publicad[oa]|aprovad[oa]|realizad[oa]|edital|portaria|resolu[çc][ãa]o|decreto|lei)\s+(?:em|de)\s+)(?<!\d)(\d{2}\/\d{2}\/(?:19[2-9]\d|200\d|201[0-2]))(?!\d)/gi,
    groupIndex: 1,
    reason: 'Data isolada compatível com nascimento — conferir contexto',
    confidence: 'média',
    priority: 72,
    validator: (m) => {
      const [dd, mm] = m.split('/').map(Number);
      return dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12;
    },
  },

  // =========================================================================
  // 8. Dados Bancários, PIX e Bolsa nominal
  // =========================================================================
  {
    category: 'financial',
    regex:
      /\b(?:Ag[êe]ncia|Ag\.?)\s*[:=\-]?\s*\d{3,5}(?:-[0-9Xx])?(?:\s*[,\/\|;\-]\s*|\s+)(?:Conta(?:\s+Corrente|\s+Poupan[çc]a)?|C\/C|C\.C\.|CC|C\/P)\s*[:=\-]?\s*\d{4,12}(?:-[0-9Xx])?\b/gi,
    reason: 'Dados bancários (agência e conta)',
    confidence: 'alta',
    priority: 90,
  },
  {
    category: 'financial',
    regex: /\b(?:Ag[êe]ncia|Ag\.?)\s*[:=\-]\s*(\d{3,5}(?:-[0-9Xx])?)\b/gi,
    groupIndex: 1,
    reason: 'Número de agência bancária',
    confidence: 'média',
    priority: 80,
  },
  {
    category: 'financial',
    regex: /\b(?:Conta(?:\s+Corrente|\s+Poupan[çc]a)?|C\/C|C\.C\.)\s*[:=\-]\s*(\d{4,12}(?:-[0-9Xx])?)\b/gi,
    groupIndex: 1,
    reason: 'Número de conta bancária',
    confidence: 'média',
    priority: 80,
  },
  {
    category: 'financial',
    regex: /\b(?:Chave\s+PIX|PIX)\s*[:=\-]\s*([^\n,;]{5,52})/gi,
    groupIndex: 1,
    reason: 'Chave PIX vinculada a titular',
    confidence: 'alta',
    priority: 91,
  },
  {
    category: 'financial',
    regex:
      /\b(?:Bolsa\s+(?:CAPES|CNPq|FAPESP|FAPERJ|FAPEMIG|PIBIC|IC|Mestrado|Doutorado)?|Remunera[çc][ãa]o|Sal[áa]rio|Renda(?:\s+Familiar|\s+Mensal)?)\s*[:=\-]?\s*(R\$\s*\d{1,3}(?:\.\d{3})*(?:,\d{2})?)\b/gi,
    groupIndex: 1,
    reason: 'Informação financeira nominal',
    confidence: 'média',
    priority: 82,
  },

  // =========================================================================
  // 9. Dados Pessoais Sensíveis (LGPD Art. 5º, II — Saúde, CID-10, Origem, Crença)
  // =========================================================================
  {
    category: 'health_sensitive',
    regex:
      /\b(?:Diagn[óo]stico(?:\s+Cl[íi]nico)?\s*[:=\-]\s*(?:[A-Z]\d{2}\.\d{1,2}|[^\n.;]){3,85}|CID[\-\s]?(?:10|11)?\s*[:=\-]?\s*[A-Z]\d{2}(?:\.\d{1,2})?|Medica[çc][ãa]o(?:\s+em\s+uso)?\s*[:=\-]\s*[^\n.;]{3,75}|Laudo(?:\s+M[ée]dico)?\s*[:=\-]\s*[^\n.;]{4,80}|Comorbidade(?:s)?\s*[:=\-]\s*[^\n.;]{3,70}|Defici[êe]ncia\s*[:=\-]\s*[^\n.;]{3,60}|Transtorno\s+[A-Za-zÀ-ú\s]{4,40}|Depress[ãa]o\s+(?:grave|moderada|cl[íi]nica)|Esquizofrenia|HIV\s+positivo|Soropositiv[oa]|Ra[çc]a\/Cor\s*[:=\-]\s*[^\n.;,]{3,30}|Etnia\s*[:=\-]\s*[^\n.;,]{3,30}|Religi[ãa]o\s*[:=\-]\s*[^\n.;,]{3,40}|Filia[çc][ãa]o\s+(?:religiosa|partid[áa]ria|sindical)\s*[:=\-]\s*[^\n.;]{3,50})\b/gi,
    reason: 'Dado pessoal sensível protegido pela LGPD Art. 5º, II e CEP/CONEP',
    confidence: 'alta',
    priority: 91,
  },

  // =========================================================================
  // 10. Identificação Autoral / Nomes (suporta Título e CAIXA ALTA)
  // =========================================================================
  {
    category: 'academic_id',
    regex: /\b\d{4}-\d{4}-\d{4}-\d{3}[0-9X]\b/g,
    reason: 'Identificador ORCID que revela autoria',
    confidence: 'alta',
    priority: 93,
  },
  {
    category: 'academic_id',
    regex:
      /\bhttps?:\/\/(?:(?:www\.)?(?:lattes\.cnpq\.br|buscatextual\.cnpq\.br|orcid\.org|escavador\.com\/sobre|linkedin\.com\/in|facebook\.com|instagram\.com))\/[^\s<>"')\]]+/gi,
    reason: 'Link pessoal ou perfil acadêmico identificável (Lattes/ORCID/Escavador/Rede)',
    confidence: 'alta',
    priority: 94,
  },
  {
    category: 'academic_id',
    regex:
      /\b(?:Processo\s+(?:FAPESP|CNPq|CAPES|FAPERJ|FAPEMIG)|Aux[íi]lio\s+(?:FAPESP|CNPq)|CAAE)\s*(?:n[º°o.]*)?\s*[:=\-]?\s*([0-9.\/\-]{6,28})\b/gi,
    groupIndex: 1,
    reason: 'Número de processo de fomento ou CAAE rastreável',
    confidence: 'alta',
    priority: 88,
  },
  {
    category: 'rg_doc',
    // Filiação / Nome do Pai / Nome da Mãe — ALWAYS Dado Cadastral (SENSITIVE_DOCUMENT_ID), NEVER Identidade Discente
    regex:
      /\b(?:nome\s+da\s+m[ãa]e|nome\s+do\s+pai|m[ãa]e|pai|filia[çc][ãa]o)\s*[:=\-]\s*([A-Za-zÀ-Úà-ú]{2,}(?:\s+(?:da|de|do|das|dos|e|[A-Za-zÀ-Úà-ú]{2,})){1,5})(?=\s|$|[,.;|)\]])/gi,
    groupIndex: 1,
    reason: 'Filiação / nome de genitor declarado após rótulo (dado cadastral)',
    confidence: 'alta',
    priority: 89,
    validator: (m) => {
      const cleaned = m.trim();
      return !/^(?:n[ãa]o\s+informad[oa]|sem\s+nome|n\/a|nome(?:\s+(?:do|da)(?:\s+(?:pai|m[ãa]e))?)?|pai|m[ãa]e)$/i.test(
        cleaned
      );
    },
  },
  {
    category: 'academic_id',
    // Explicitly labeled with : / = / - (accepts Title Case, ALL CAPS, or even lowercase names)
    regex:
      /\b(?:nome(?:\s+completo)?|autor(?:a)?|discente|alun[oa]|estudante|candidat[oa]|orientand[oa]|orientador(?:a)?|participante|entrevistad[oa]|paciente|bolsista|respons[áa]vel)\s*[:=\-]\s*([A-Za-zÀ-Úà-ú]{2,}(?:\s+(?:da|de|do|das|dos|e|[A-Za-zÀ-Úà-ú]{2,})){1,5})(?=\s|$|[,.;|)\]])/gi,
    groupIndex: 1,
    reason: 'Nome completo declarado após rótulo',
    confidence: 'alta',
    priority: 84,
    validator: (m) => {
      const cleaned = m.trim();
      return !/^(?:n[ãa]o\s+informad[oa]|sem\s+nome|n\/a|da\s+disserta[çc][ãa]o|do\s+estudo|da\s+pesquisa|do\s+projeto)$/i.test(
        cleaned
      );
    },
  },
  {
    category: 'academic_id',
    // Explicitly introduced full names in archival observations (e.g. "Nome completo confirmado na publicação: ...", "Nome completo localizado em MG: ...", "Identificado como ...", "Registro DOE-MG 2016/2018: ...", "Homônimo ...")
    regex:
      /\b(?:[Nn][Oo][Mm][Ee]\s+[Cc][Oo][Mm][Pp][Ll][Ee][Tt][Oo]\s+(?:[Ll][Oo][Cc][Aa][Ll][Ii][Zz][Aa][Dd][Oo]|[Cc][Oo][Nn][Ff][Ii][Rr][Mm][Aa][Dd][Oo])(?:\s+(?:em|na|no|EM|NA|NO)\s+[A-Za-zÀ-Úà-ú0-9\s\-]{2,28})?|[Ii][Dd][Ee][Nn][Tt][Ii][Ff][Ii][Cc][Aa][Dd][OoAa]\s+[Cc][Oo][Mm][Oo]|[Rr][Ee][Gg][Ii][Ss][Tt][Rr][Oo]\s+[Dd][Oo][Ee](?:\-[A-Z]{2})?(?:\s+\d{4}(?:\/\d{4})?)?|[Hh][Oo][Mm][ÔôOo][Nn][Ii][Mm][OoAa](?:\s+[Dd][Ee][Ss][Cc][Aa][Rr][Tt][Aa][Dd][OoAa])?)\s*[:\-]?\s*([A-ZÀ-Ú][A-Za-zÀ-Úà-ú]+(?:\s+(?:da|de|do|das|dos|e|DA|DE|DO|DAS|DOS|E|[A-ZÀ-Ú]\.|[A-ZÀ-Ú][A-Za-zÀ-Úà-ú]+)){1,6})(?=\s|$|[,.;|)\(\[])/g,
    groupIndex: 1,
    reason: 'Nome completo de discente ou homônimo citado em observação',
    confidence: 'alta',
    priority: 92,
    validator: (m) => {
      const cleaned = m.trim();
      if (cleaned.length < 7) return false;
      if (
        /^(?:UFMG|UEMG|UFPR|UFAM|CNPq|CAPES|MG|SP|RJ|PR|Betim|Juatuba|Sete\s+Lagoas)\b/i.test(
          cleaned
        )
      ) {
        return false;
      }
      const nonParticles = cleaned
        .split(/\s+/)
        .filter((t) => !/^(?:da|de|do|das|dos|e)$/i.test(t));
      if (nonParticles.length < 2) return false;
      return nonParticles.every((t) => /^[A-ZÀ-Ú]/.test(t));
    },
  },
  {
    category: 'academic_id',
    // Label followed only by whitespace (no colon): excludes "Bolsista" & grant/institution acronyms so "Bolsista Ford PAA" / "Bolsista IC UFPR" are NEVER corrupted
    regex:
      /\b(?:Nome(?:\s+Completo)?|NOME(?:\s+COMPLETO)?|Autor(?:a)?|AUTOR(?:A)?|Discente|DISCENTE|Alun[oa]|ALUN[OA]|Estudante|ESTUDANTE|Candidat[oa]|CANDIDAT[OA]|Orientand[oa]|ORIENTAND[OA]|Orientador(?:a)?|ORIENTADOR(?:A)?|Participante|PARTICIPANTE|Entrevistad[oa]|ENTREVISTAD[OA]|Paciente|PACIENTE|Respons[áa]vel|RESPONS[ÁA]VEL)\s+((?:[A-ZÀ-Ú][a-zà-ú]+|[A-ZÀ-Ú]{2,})(?:\s+(?:da|de|do|das|dos|e|DA|DE|DO|DAS|DOS|E|[A-ZÀ-Ú][a-zà-ú]+|[A-ZÀ-Ú]{2,})){1,5})\b/g,
    groupIndex: 1,
    reason: 'Nome completo associado a papel acadêmico, civil ou de pesquisa',
    confidence: 'média',
    priority: 78,
    validator: (m) => {
      const trimmed = m.trim();
      if (/^(?:da|de|do|das|dos|em|para)\b/i.test(trimmed)) return false;
      if (/\b(?:Ford|PAA|IC|CNPq|CAPES|PIBIC|UFPR|UFMG|UEMG|UNIAFRO|PROUNI|FAPEMIG|MEC|NEAB|SME)\b/i.test(trimmed)) {
        return false;
      }
      return true;
    },
  },
];

// Context header/label matchers (for spreadsheet columns, Word key-value tables, and previous-line labels)
// Headers are normalized (underscores/hyphens -> spaces) before testing so Snake_Case columns like Telefone_1 or Email_Pessoal match deterministically.
const EMPTY_PLACEHOLDER_RE =
  /^(?:n\/a|s\/n|nao informado|não informado|sem telefone|sem email|sem e-mail|sem endereco|sem endereço|sem nome|nenhum|nenhuma|nao possui|não possui|nao consta|não consta|vazio|anonimo|anônimo|-+|—+|\.+)$/i;

const CONTEXT_PATTERNS: Array<{
  category: SensitiveCategory;
  headerRegex: RegExp;
  valueValidator: (val: string, hyperlinkUrl?: string) => boolean;
  reasonPrefix: string;
}> = [
  {
    category: 'cpf',
    headerRegex: /\b(c\.?p\.?f\.?)\b/i,
    valueValidator: (v) => (v.match(/\d/g)?.length ?? 0) >= 9,
    reasonPrefix: 'CPF identificado pelo esquema de',
  },
  {
    category: 'rg_doc',
    headerRegex: /\b(r\.?g\.?|identidade|registro\s+geral|cnh|passaporte|t[íi]tulo|pis|pasep|cns|sus|ctps)\b/i,
    valueValidator: (v) => (v.match(/\d/g)?.length ?? 0) >= 5,
    reasonPrefix: 'Documento civil identificado pelo esquema de',
  },
  {
    category: 'contact',
    headerRegex:
      /^(?:tel(?:efone)?s?|cel(?:ular(?:es)?)?|fones?|whatsapp|wpp|zap|contato(?:s)?|e-?mails?|emails?.*|email\s+(?:principal|alternativo|atualizado|pessoal|fonte|contato)|correio|cco|c[óo]pia\s+oculta|lista\s+(?:limpa|de\s+e-?mails?))/i,
    valueValidator: (v, hyperlinkUrl) => {
      if (EMPTY_PLACEHOLDER_RE.test(v)) return false;
      if (hyperlinkUrl && /^mailto:/i.test(hyperlinkUrl)) return true;
      const digits = v.match(/\d/g)?.length ?? 0;
      if (digits >= 6) return true;
      if (v.includes('@')) {
        // Avoid redacting pure prose metadata notes like "excluídos @gmail.com" inside descriptive columns
        const strippedAt = v.replace(/\s*@[A-Za-z0-9.\-]+/g, '').trim();
        if (strippedAt.length > 0 && PORTUGUESE_PROSE_BEFORE_AT.has(normalizeAsciiFold(strippedAt))) {
          return false;
        }
        return true;
      }
      return false;
    },
    reasonPrefix: 'Contato identificado pelo esquema de',
  },
  {
    category: 'address',
    headerRegex: /\b(endere[çc]o|end\.|logradouro|resid[êe]ncia|domic[íi]lio|cep|bairro|moradia)\b/i,
    valueValidator: (v) => v.length >= 5 && !EMPTY_PLACEHOLDER_RE.test(v),
    reasonPrefix: 'Endereço/CEP identificado pelo esquema de',
  },
  {
    category: 'birth_date',
    headerRegex: /\b(nascimento|data\s+(?:de\s+)?nasc|d\.?n\.?)\b/i,
    valueValidator: (v) => /\d{2}[\/.\-]\d{2}[\/.\-]\d{2,4}|\d{4}-\d{2}-\d{2}/.test(v),
    reasonPrefix: 'Data de nascimento identificada pelo esquema de',
  },
  {
    category: 'grades',
    headerRegex:
      /\b(nota|notas|m[ée]dia|ira|cr|cra|cre|iaa|crg|conceito|men[çc][ãa]o|p[1-3]|n[1-3]|av[1-3]|prova|avalia[çc][ãa]o|frequ[êe]ncia|desempenho|pontua[çc][ãa]o)\b/i,
    valueValidator: (v) =>
      /^(\d{1,3}([.,]\d{1,3})?(\s*%|\/\d{1,3})?|[A-F][+\-]?|SS|MS|MM|MI|II|SR|Aprovad[oa]|Reprovad[oa])$/i.test(
        v
      ),
    reasonPrefix: 'Desempenho acadêmico identificado pelo esquema de',
  },
  {
    category: 'student_id',
    headerRegex: /\b(r\.?a\.?|matr[íi]cula|prontu[áa]rio|siape|dre|n[º°o.]?\s*usp)\b/i,
    valueValidator: (v) => /\d/.test(v) && v.length >= 4 && v.length <= 24,
    reasonPrefix: 'Identificador institucional identificado pelo esquema de',
  },
  {
    category: 'financial',
    headerRegex: /\b(banco|ag[êe]ncia|conta|pix|bolsa|sal[áa]rio|renda|remunera[çc][ãa]o)\b/i,
    valueValidator: (v) => v.length >= 3 && !EMPTY_PLACEHOLDER_RE.test(v) && !/^(?:não|nao)$/i.test(v),
    reasonPrefix: 'Dado financeiro identificado pelo esquema de',
  },
  {
    category: 'health_sensitive',
    headerRegex:
      /\b(diagn[óo]stico|cid|sa[úu]de|cl[íi]nic[oa]|prontu[áa]rio|medica[çc][ãa]o|laudo|observa[çc][ãa]o\s+cl[íi]nica|defici[êe]ncia|ra[çc]a|etnia|religi[ãa]o)\b/i,
    valueValidator: (v) =>
      v.length >= 3 &&
      !EMPTY_PLACEHOLDER_RE.test(v) &&
      !/^(?:sem altera[çc][õo]es|não|nao)$/i.test(v),
    reasonPrefix: 'Dado sensível identificado pelo esquema de',
  },
  {
    category: 'rg_doc',
    headerRegex: /\b(nome\s+da\s+m[ãa]e|nome\s+do\s+pai|m[ãa]e|pai|filia[çc][ãa]o)\b/i,
    valueValidator: (v) =>
      !EMPTY_PLACEHOLDER_RE.test(v) &&
      v.length >= 4 &&
      /[A-Za-zÀ-Úà-ú]{2,}\s+[A-Za-zÀ-Úà-ú]{2,}/.test(v),
    reasonPrefix: 'Filiação identificada pelo esquema de',
  },
  {
    category: 'academic_id',
    headerRegex:
      /\b(participante|discente|alun[oa]s?|estudante|cursista|concluinte|bolsista|egress[oa]|nome(?:\s+completo)?|candidat[oa]|autor(?:a)?|orientador(?:a)?|entrevistad[oa]|paciente|respons[áa]vel|lattes|escavador|orcid|linkedin|perfil|link\s+pessoal)\b/i,
    valueValidator: (v, hyperlinkUrl) => {
      if (EMPTY_PLACEHOLDER_RE.test(v)) return false;
      if (hyperlinkUrl && /^https?:\/\//i.test(hyperlinkUrl)) return true;
      if (/^https?:\/\//i.test(v)) return true;
      // Accepts names with abbreviated initials such as "Suelene D. M. Louzada"
      return (
        v.length >= 4 &&
        /[A-Za-zÀ-Úà-ú]{2,}\s+(?:[A-Za-zÀ-Úà-ú]\.?\s+)*[A-Za-zÀ-Úà-ú]{2,}/.test(v)
      );
    },
    reasonPrefix: 'Identificação pessoal identificada pelo esquema de',
  },
];

function buildContextSnippet(text: string, start: number, end: number): string {
  const pad = 28;
  const from = Math.max(0, start - pad);
  const to = Math.min(text.length, end + pad);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return `${prefix}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${suffix}`;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function detectInText(
  text: string,
  contextOrHeader?: string | DetectionContext
): RawMatch[] {
  if (!text || !text.trim()) return [];

  const ctx: DetectionContext =
    typeof contextOrHeader === 'string'
      ? { columnHeader: contextOrHeader }
      : contextOrHeader ?? {};

  const { clean, indexMap } = buildCleanSearchText(text);
  const toOrigSpan = (cStart: number, cEnd: number): { start: number; end: number; matchedText: string } | null => {
    if (cStart < 0 || cEnd <= cStart || cEnd > indexMap.length) return null;
    const origStart = indexMap[cStart];
    const origEnd = indexMap[cEnd - 1] + 1;
    if (origStart === undefined || origEnd === undefined || origEnd <= origStart) return null;
    return {
      start: origStart,
      end: origEnd,
      matchedText: text.slice(origStart, origEnd),
    };
  };

  const raw: RawMatch[] = [];

  // 0. Direct manual spans selected by user in this exact unit (absolute highest priority)
  if (ctx.manualSpans && ctx.manualSpans.length > 0) {
    for (const span of ctx.manualSpans) {
      if (span.start >= 0 && span.end > span.start && span.end <= text.length) {
        raw.push({
          category: span.category,
          start: span.start,
          end: span.end,
          matchedText: text.slice(span.start, span.end),
          reason: 'Trecho tarjado manualmente pelo revisor',
          confidence: 'alta',
          priority: 120,
          manualSpanId: span.id,
        });
      }
    }
  }

  // 1. Custom user-provided terms (normalized whitespace/dashes for reliable matching)
  if (ctx.customTerms && ctx.customTerms.length > 0) {
    for (const term of ctx.customTerms) {
      const cleanedTerm = buildCleanSearchText(term.trim()).clean;
      if (cleanedTerm.length < 2) continue;
      // Allow flexible whitespace in multi-word custom terms
      const pattern = escapeRegExp(cleanedTerm).replace(/\s+/g, '\\s+');
      const re = new RegExp(pattern, 'gi');
      let m: RegExpExecArray | null;
      while ((m = re.exec(clean)) !== null) {
        const mapped = toOrigSpan(m.index, m.index + m[0].length);
        if (mapped) {
          raw.push({
            category: 'custom',
            start: mapped.start,
            end: mapped.end,
            matchedText: mapped.matchedText,
            reason: `Termo personalizado "${term.trim()}"`,
            confidence: 'alta',
            priority: 110,
          });
        }
        if (m[0].length === 0) re.lastIndex++;
      }
    }
  }

  // Precompute structural flags so pattern rules respect protected metadata & faculty identity rules
  const isInstitutionalSheet = isInstitutionalFacultySection(ctx.sectionTitle);
  const isProtectedMetaCol = isProtectedMetadataColumn(ctx.columnHeader);
  const isSourceDriveCol = /^fonte_drive$/i.test(ctx.columnHeader?.trim() ?? '');
  const isSituacaoCol = /^situa[çc][ãa]o/i.test(ctx.columnHeader?.trim() ?? '');
  const isBulkCco = isBulkCcoSheet(ctx.sectionTitle);
  const isWordDoc = Boolean(ctx.isWordDocument);
  const inUfmgFooter =
    isWordDoc && isProtectedUfmgFooterContext(text, ctx.previousParagraphs ?? []);
  const isFacultyPreservedContext =
    (isInstitutionalSheet || Boolean(ctx.isDocenteDocument)) &&
    Boolean(ctx.preserveFacultyIdentity);
  const isDirectContactCol =
    !isProtectedMetaCol && isFullContactColumn(ctx.columnHeader);
  const isDirectDiscenteIdCol =
    !isInstitutionalSheet &&
    !isProtectedMetaCol &&
    isDiscenteIdentityColumn(ctx.columnHeader);

  // 1.5 Word (.doc / .docx) cadastral form scanner — preserves all field labels before ":",
  // uses Dado Cadastral / Dado Pessoal Sensível (Cor/Raça), and protects UFMG public footer.
  if (isWordDoc) {
    const formSpans = findCadastralFormFieldSpans(text, {
      skipAddressAndPhone: inUfmgFooter,
    });
    for (const sp of formSpans) {
      raw.push({
        category: sp.category,
        start: sp.start,
        end: sp.end,
        matchedText: sp.matchedText,
        reason: sp.reason,
        confidence: 'alta',
        priority: 99,
        legalCategory: sp.legalCategory,
      });
    }

    const tableLabel = ctx.rowLabel?.trim() || ctx.columnHeader?.trim();
    if (tableLabel && text.trim().length > 0) {
      const tableVerdict = classifyCadastralTableLabel(tableLabel, text);
      if (
        tableVerdict &&
        !(inUfmgFooter && (tableVerdict.category === 'address' || tableVerdict.category === 'contact'))
      ) {
        const trimmed = text.trim();
        const tStart = text.indexOf(trimmed);
        raw.push({
          category: tableVerdict.category,
          start: tStart,
          end: tStart + trimmed.length,
          matchedText: trimmed,
          reason: `${tableVerdict.reason} (tabela "${tableLabel}")`,
          confidence: 'alta',
          priority: 100,
          legalCategory: tableVerdict.legalCategory,
        });
      }
    }
  }

  // 2. Pattern-based detection rules (run on normalized clean string, mapped back to exact original offsets)
  const phoneSeedCleanEnds: Array<{ cStart: number; cEnd: number; confidence: 'alta' | 'média' }> = [];

  for (const rule of DETECTION_RULES) {
    // Never run loose name/academic heuristics on protected metadata columns (e.g. Categoria_Turma "Bolsista Ford PAA"),
    // except explicit high-priority archival rules inside Situacao* audit notes
    if (isProtectedMetaCol && rule.category === 'academic_id' && !(isSituacaoCol && rule.priority >= 90)) {
      continue;
    }
    // Preserve faculty/coordination names & Lattes links on Aba 4 (Docentes e Coordenação) in Memória Viva profiles
    if (isFacultyPreservedContext && rule.category === 'academic_id') {
      continue;
    }

    const regex = new RegExp(rule.regex.source, rule.regex.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(clean)) !== null) {
      let matchedClean = match[0];
      let cStart = match.index;
      if (rule.groupIndex && match[rule.groupIndex]) {
        const sub = match[rule.groupIndex];
        const innerOffset = rule.useLastIndexOf
          ? match[0].lastIndexOf(sub)
          : match[0].indexOf(sub);
        if (innerOffset >= 0) {
          matchedClean = sub;
          cStart = match.index + innerOffset;
        }
      }

      // Trim trailing punctuation/spaces from captured text
      const trimmedRight = matchedClean.replace(/[\s,;:]+$/, '');
      if (!trimmedRight) continue;
      matchedClean = trimmedRight;
      const cEnd = cStart + matchedClean.length;

      if (rule.validator && !rule.validator(matchedClean)) {
        continue;
      }

      // Skip preserved faculty names in free-text observations (e.g. orient. Nilma Lino Gomes / Santuza Amorim da Silva)
      if (
        rule.category === 'academic_id' &&
        ctx.preservedDocenteNames &&
        ctx.preservedDocenteNames.has(normalizeAsciiFold(matchedClean))
      ) {
        continue;
      }

      const mapped = toOrigSpan(cStart, cEnd);
      if (!mapped) continue;

      const inferredLegalCat: LegalRedactionCategory | undefined =
        rule.category === 'contact'
          ? 'PRIVATE_CONTACT'
          : rule.category === 'health_sensitive'
            ? 'SENSITIVE_PERSONAL_DATA'
            : rule.category === 'academic_id'
              ? /^https?:\/\/|^\d{4}-\d{4}-\d{4}-\d{3}[0-9X]$/i.test(mapped.matchedText)
                ? 'DISCENTE_INDIRECT_ID'
                : 'DISCENTE_IDENTITY'
              : 'SENSITIVE_DOCUMENT_ID';

      raw.push({
        category: rule.category,
        start: mapped.start,
        end: mapped.end,
        matchedText: mapped.matchedText,
        reason: rule.reason,
        confidence: rule.confidence,
        priority: rule.priority,
        legalCategory: inferredLegalCat,
      });

      if (rule.category === 'contact' && !matchedClean.includes('@')) {
        phoneSeedCleanEnds.push({ cStart, cEnd, confidence: rule.confidence });
      }

      if (match[0].length === 0) {
        regex.lastIndex += 1;
      }
    }
  }

  // 2.5 Iterative sequential phone chain continuation
  // Catches 2nd, 3rd, 4th... Nth phone numbers separated by /, //, ,, ;, |, -, e, ou
  // even when omitting DDD, omitting hyphens, including parenthetical notes like "(WhatsApp)",
  // anomalous 9-digit numbers, or using shortened slash extensions like "3245-6789/6790".
  if (phoneSeedCleanEnds.length > 0) {
    const CHAIN_NEXT_PHONE_RE =
      /^(?:\s*\([^)\n]{1,28}\))?\s*(?:\/{1,2}|\\|,|;|\||•|·|\be\/ou\b|\bou\b|\be\b|-)\s*(?:(?:tel(?:efone)?s?\.?|cel(?:ular)?\.?|fones?|whatsapp|whats|wpp|zap|fixo|m[óo]vel|recado|res(?:idencial)?\.?|com(?:ercial)?\.?|ramal|contato)(?:\s*(?:0?[1-9]\b))?\s*[:=\-]?\s*)?((?:\+?0?0?55[\s.\-]*)?(?:\(?0?[1-9]{2}\)?[\s.\-]*)?(?:[2-9][\s.\-]?\d{4}[\s.\-]?\d{4}|[2-9]\d{3}[\s.\-]?\d{4}|[2-9]\d{2,3}[\s.\-]?\d{3,4}))(?!\d)/i;
    const CHAIN_SHORT_EXT_RE =
      /^(?:\s*\([^)\n]{1,28}\))?\s*\/\s*(\d{4})(?![\d\-])/i;

    const visitedChainSpans = new Set<string>();

    for (const seed of phoneSeedCleanEnds) {
      let cursor = seed.cEnd;
      let steps = 0;
      while (cursor < clean.length && steps < 12) {
        steps += 1;
        const tail = clean.slice(cursor);
        const fullNext = CHAIN_NEXT_PHONE_RE.exec(tail);
        if (fullNext && fullNext[1]) {
          const cand = fullNext[1].replace(/[\s,;:]+$/, '');
          const digits = cand.replace(/\D/g, '');
          const hasParenOrCountry = cand.includes('(') || cand.trim().startsWith('+55');
          const validCand =
            !isYearRange(cand) &&
            (digits.length >= 10
              ? isPlausibleBrPhone(cand, hasParenOrCountry) ||
                (digits.length === 11 &&
                  !isValidCpf(digits) &&
                  VALID_BR_DDDS.has(digits.slice(0, 2)))
              : digits.length >= 7 && digits.length <= 9);

          if (!validCand) break;

          const relOffset = fullNext[0].lastIndexOf(cand);
          const nextCStart = cursor + relOffset;
          const nextCEnd = nextCStart + cand.length;
          const spanKey = `${nextCStart}:${nextCEnd}`;
          cursor = nextCEnd;

          if (!visitedChainSpans.has(spanKey)) {
            visitedChainSpans.add(spanKey);
            const mapped = toOrigSpan(nextCStart, nextCEnd);
            if (mapped) {
              raw.push({
                category: 'contact',
                start: mapped.start,
                end: mapped.end,
                matchedText: mapped.matchedText,
                reason: 'Telefone em sequência identificado',
                confidence: seed.confidence === 'alta' || digits.length >= 9 ? 'alta' : 'média',
                priority: 94,
              });
            }
          }
          continue;
        }

        const shortNext = CHAIN_SHORT_EXT_RE.exec(tail);
        if (shortNext && shortNext[1]) {
          const cand = shortNext[1];
          const relOffset = shortNext[0].lastIndexOf(cand);
          const nextCStart = cursor + relOffset;
          const nextCEnd = nextCStart + cand.length;
          const spanKey = `${nextCStart}:${nextCEnd}`;
          cursor = nextCEnd;

          if (!visitedChainSpans.has(spanKey)) {
            visitedChainSpans.add(spanKey);
            const mapped = toOrigSpan(nextCStart, nextCEnd);
            if (mapped) {
              raw.push({
                category: 'contact',
                start: mapped.start,
                end: mapped.end,
                matchedText: mapped.matchedText,
                reason: 'Final alternativo de telefone em sequência',
                confidence: 'alta',
                priority: 93,
              });
            }
          }
          continue;
        }

        break;
      }
    }
  }

  // 2.6 URL shielding, protected number context (Escavador/Lattes/Processo/CEP), & Institutional phone check
  const urlSpans: Array<{ start: number; end: number }> = [];
  {
    const urlRe = new RegExp(RE_URL.source, 'gi');
    let um: RegExpExecArray | null;
    while ((um = urlRe.exec(text)) !== null) {
      urlSpans.push({ start: um.index, end: um.index + um[0].length });
    }
  }
  const PERSONAL_PHONE_OVERRIDE_RE =
    /\b(?:pessoal|particular|celular|residencial|casa|recado|whatsapp|wpp)\b/i;

  const filteredRaw: RawMatch[] = [];
  for (const m of raw) {
    // Protect UFMG institutional footer address, CEP, and phone in Word documents
    if (
      inUfmgFooter &&
      m.priority < 110 &&
      (m.category === 'address' || (m.category === 'contact' && !m.matchedText.includes('@')))
    ) {
      continue;
    }

    if (m.category === 'contact' && !m.matchedText.includes('@') && m.priority < 110) {
      // Never flag numeric IDs inside URLs (e.g. lattes.cnpq.br/0759896346247457 or escavador.com/sobre/6847556/...)
      const insideUrl = urlSpans.some((u) => m.start >= u.start && m.end <= u.end);
      if (insideUrl) continue;

      const lookback45 = text.slice(Math.max(0, m.start - 48), m.start);
      // Never flag Escavador/Lattes/ORCID/Processo/Edital/Lei/CEP IDs as phone numbers
      if (RE_PROTECTED_NUMBER_CONTEXT.test(lookback45)) continue;

      const lookback72 = text.slice(Math.max(0, m.start - 72), m.start);
      if (
        RE_INSTITUTIONAL_PHONE_CONTEXT.test(lookback72) &&
        !PERSONAL_PHONE_OVERRIDE_RE.test(lookback72)
      ) {
        m.confidence = 'média';
        m.reason = 'Telefone institucional público (ex.: SME/UFMG) — preservado por padrão';
        m.institutionalReview = true;
      }
    }
    filteredRaw.push(m);
  }
  raw.length = 0;
  raw.push(...filteredRaw);

  // 2.7 Passada 2: Catch standalone literal email handles (without "@") cited in observations/notes
  // e.g. "'marliceiagonzaga'", "'camilamoreirasl'", "e-mail cleidemeloufv"
  const colNormForHandles = ctx.columnHeader
    ? normalizeAsciiFold(normalizeHeaderLabel(ctx.columnHeader))
    : '';
  const skipHandlesOnColumn =
    isProtectedMetadataColumn(ctx.columnHeader) ||
    /\b(nome|lattes|perfil|orcid|fonte\s+drive|portal)\b/.test(colNormForHandles);

  if (
    !skipHandlesOnColumn &&
    ctx.knownEmailHandles &&
    ctx.knownEmailHandles.size > 0 &&
    text.length >= 5
  ) {
    const EMAIL_MENTION_LOOKBACK_RE =
      /\b(?:e-?mail|grafia|aparece\s+como|compat[íi]vel\s+com|prefixo|usu[áa]rio|conta|endere[çc]o\s+eletr[ôo]nico)\b/i;
    for (const handle of ctx.knownEmailHandles) {
      if (!text.toLowerCase().includes(handle)) continue;
      const reHandle = new RegExp(
        `(?<![A-Za-z0-9À-ÖØ-öø-ÿ._%+\\-])${escapeRegExp(handle)}(?![A-Za-z0-9À-ÖØ-öø-ÿ._%+\\-])`,
        'gi'
      );
      let hm: RegExpExecArray | null;
      while ((hm = reHandle.exec(text)) !== null) {
        const start = hm.index;
        const end = start + hm[0].length;
        const matchedSlice = text.slice(start, end);
        // Never match inside a URL or directly attached to an '@' (already handled by email rules)
        if (urlSpans.some((u) => start >= u.start && end <= u.end)) continue;
        if (text[end] === '@' || text[start - 1] === '@') continue;
        // Guard against proper capitalized nouns in institutional titles unless preceded by email context
        const isCapitalizedAlphaOnly = /^[A-ZÀ-Ú][a-zà-ú]+$/.test(matchedSlice);
        const beforeCtx = text.slice(Math.max(0, start - 56), start);
        if (isCapitalizedAlphaOnly && !EMAIL_MENTION_LOOKBACK_RE.test(beforeCtx)) {
          continue;
        }
        raw.push({
          category: 'contact',
          start,
          end,
          matchedText: matchedSlice,
          reason: 'Prefixo literal de e-mail pessoal detectado em texto livre (Passada 2)',
          confidence: 'alta',
          priority: 97,
        });
      }
    }
  }

  // 2.8 Passada 2 (Discente Names in Free Text): catches full and partial mentions of students
  // from Abas 1-3 across Aba 0 (Resumo), Observacoes, Fonte_Drive (e.g. "beatriz gabardo.doc" / sem acentos),
  // Situacao_2026 (Aba 7 Auditoria), Aba 5 (Emails sem nome) and Aba 6 (Listas Cco observações)
  const allowDiscenteFreeTextScan =
    !isDirectContactCol &&
    !isDirectDiscenteIdCol &&
    !(isFacultyPreservedContext && isDiscenteIdentityColumn(ctx.columnHeader)) &&
    (!isProtectedMetaCol || isSourceDriveCol || isSituacaoCol);

  if (allowDiscenteFreeTextScan && text.length >= 6) {
    const occupiedSpans: Array<{ start: number; end: number }> = [];

    if (ctx.discenteNamePatterns && ctx.discenteNamePatterns.length > 0) {
      for (const pat of ctx.discenteNamePatterns) {
        const reName = new RegExp(pat.regex.source, pat.regex.flags);
        let nm: RegExpExecArray | null;
        while ((nm = reName.exec(text)) !== null) {
          const start = nm.index;
          let end = start + nm[0].length;
          // Skip inside URLs or overlapping an already-matched longer discente name
          if (urlSpans.some((u) => start >= u.start && end <= u.end)) continue;
          if (occupiedSpans.some((s) => start < s.end && end > s.start)) continue;
          // Extend span immediately if followed by an exposed surname/initial tail (e.g. " A. Souza", " da Silva")
          const tailLen = findSurnameTailLength(text, end, ctx.preservedDocenteNames);
          if (tailLen > 0) {
            end += tailLen;
          }
          occupiedSpans.push({ start, end });
          raw.push({
            category: 'academic_id',
            start,
            end,
            matchedText: text.slice(start, end),
            reason:
              pat.kind === 'full'
                ? 'Nome completo de discente citado em texto livre (Passada 2 LGPD)'
                : 'Menção nominal a discente em texto livre (Passada 2 LGPD)',
            confidence: 'alta',
            priority: 98,
            legalCategory: 'DISCENTE_IDENTITY',
          });
        }
      }
    }

    // 2.8b Passada 2b: discente first-name mentions in observations/audit lists (e.g. "de Andreia, Lóren e Suely", "mistura Gleice/Sílvia", "para Gleice")
    const isNoteOrAuditField =
      (!isProtectedMetaCol || isSituacaoCol) &&
      (/^(?:observa|nota|detalhe|descri|motivo|coment|resumo|grupo|auditoria|situa[çc][ãa]o)/i.test(
        ctx.columnHeader?.trim() ?? ''
      ) ||
        /(?:instrucoes|resumo|auditoria|listas?_copia|_cco|emails?_sem)/i.test(
          ctx.sectionTitle ?? ''
        ));

    if (
      isNoteOrAuditField &&
      ctx.discenteFirstNames &&
      ctx.discenteFirstNames.size > 0
    ) {
      const capWordRe = /(?<![A-Za-zÀ-ÖØ-öø-ÿ0-9])([A-ZÀ-Ú][a-zà-ú]{3,})(?![A-Za-zÀ-ÖØ-öø-ÿ0-9])/g;
      let wm: RegExpExecArray | null;
      while ((wm = capWordRe.exec(text)) !== null) {
        const start = wm.index;
        let end = start + wm[1].length;
        if (urlSpans.some((u) => start >= u.start && end <= u.end)) continue;
        if (occupiedSpans.some((s) => start < s.end && end > s.start)) continue;
        const folded = normalizeAsciiFold(wm[1]);
        if (!ctx.discenteFirstNames.has(folded)) continue;
        // Require person-list / preposition context (e.g. "de Andreia,", "Gleice/Sílvia", "e Suely", "para Gleice")
        const before = text.slice(Math.max(0, start - 22), start);
        const after = text.slice(end, Math.min(text.length, end + 16));
        const hasPersonContext =
          /(?:\b(?:de|da|do|para|com|por|entre|mistura|contato|alun[oa]|cursista|bolsista|nome|e)\s+|[,\/]\s*)$/i.test(
            before
          ) || /^\s*(?:,|\/|\be\b|\(UFMG|\(UEMG|\(UFPR|\(UFAM)/i.test(after);
        if (!hasPersonContext) continue;
        const tailLen = findSurnameTailLength(text, end, ctx.preservedDocenteNames);
        if (tailLen > 0) {
          end += tailLen;
        }
        occupiedSpans.push({ start, end });
        raw.push({
          category: 'academic_id',
          start,
          end,
          matchedText: text.slice(start, end),
          reason: 'Prenome de discente citado em nota ou lista de auditoria (Passada 2 LGPD)',
          confidence: 'alta',
          priority: 96,
          legalCategory: 'DISCENTE_IDENTITY',
        });
      }
    }

    // 2.8c Personal folder references in observations (e.g. pasta 'XXXX' em Orientações)
    if (ctx.isPublicProfile && !isInstitutionalSheet) {
      const folderRe =
        /\bpasta\s+(['"‘’“”])([^'"‘’“”\n]{2,48})\1\s+em\s+Orienta[çc][õo]es\b/gi;
      let fm: RegExpExecArray | null;
      while ((fm = folderRe.exec(text)) !== null) {
        const inner = fm[2];
        const cleaned = inner.trim();
        const folded = normalizeAsciiFold(cleaned);
        if (cleaned.length < 3 || TAIL_NON_SURNAME_WORDS.has(folded)) continue;
        const innerOffset = fm[0].indexOf(inner);
        const start = fm.index + innerOffset;
        const end = start + inner.length;
        if (occupiedSpans.some((s) => start < s.end && end > s.start)) continue;
        occupiedSpans.push({ start, end });
        raw.push({
          category: 'academic_id',
          start,
          end,
          matchedText: text.slice(start, end),
          reason: 'Pasta nominal pessoal citada em observação de Orientações (LGPD)',
          confidence: 'alta',
          priority: 99,
          legalCategory: 'DISCENTE_IDENTITY',
        });
      }
    }

    // 2.8d Sender nominal sequence immediately before <email> or <[OCULTADO: ... Contato Privado]>
    if (ctx.isPublicProfile && !isFacultyPreservedContext) {
      const senderSpans = findNominalSpansBeforeEmailAngle(text, ctx.preservedDocenteNames);
      for (const sp of senderSpans) {
        if (urlSpans.some((u) => sp.start >= u.start && sp.end <= u.end)) continue;
        if (occupiedSpans.some((s) => sp.start < s.end && sp.end > s.start)) continue;
        occupiedSpans.push({ start: sp.start, end: sp.end });
        raw.push({
          category: 'academic_id',
          start: sp.start,
          end: sp.end,
          matchedText: sp.matchedText,
          reason: 'Nome de remetente antes de endereço de e-mail em nota/auditoria (LGPD)',
          confidence: 'alta',
          priority: 99,
          legalCategory: 'DISCENTE_IDENTITY',
        });
      }
    }
  }

  // 2.8e Tail absorption on any free-text DISCENTE_IDENTITY finding (from DETECTION_RULES or Passada 2)
  if (!isDirectDiscenteIdCol && !isDirectContactCol) {
    for (const m of raw) {
      if (m.category === 'academic_id' && m.legalCategory === 'DISCENTE_IDENTITY' && m.priority < 105) {
        const tailLen = findSurnameTailLength(text, m.end, ctx.preservedDocenteNames);
        if (tailLen > 0) {
          const candidateEnd = m.end + tailLen;
          const overlapsOther = raw.some(
            (other) => other !== m && other.start < candidateEnd && other.end > m.end
          );
          if (!overlapsOther) {
            m.end = candidateEnd;
            m.matchedText = text.slice(m.start, m.end);
          }
        }
      }
    }
  }

  // 3. Schema-guided context detection (ZERO exceptions on structured contact & discente identity columns)
  const contextSources: Array<{ label: string; normalizedLabel: string; kind: string }> = [];
  const trimmedRowLabel = ctx.rowLabel?.trim() ?? '';
  if (
    trimmedRowLabel.length > 0 &&
    trimmedRowLabel.length <= 32 &&
    !/\d/.test(trimmedRowLabel) &&
    !trimmedRowLabel.includes('@') &&
    !isProtectedMetadataColumn(trimmedRowLabel)
  ) {
    contextSources.push({
      label: trimmedRowLabel,
      normalizedLabel: normalizeHeaderLabel(trimmedRowLabel),
      kind: `campo "${trimmedRowLabel}"`,
    });
  }
  if (
    !isProtectedMetaCol &&
    ctx.columnHeader &&
    ctx.columnHeader.trim().length > 0 &&
    ctx.columnHeader.trim().length <= 64
  ) {
    const colTrim = ctx.columnHeader.trim();
    contextSources.push({
      label: colTrim,
      normalizedLabel: normalizeHeaderLabel(colTrim),
      kind: `coluna "${colTrim}"`,
    });
  }
  const prevTrimmed = ctx.previousBlockText?.trim() ?? '';
  if (
    prevTrimmed.length > 0 &&
    prevTrimmed.length <= 32 &&
    !/\d/.test(prevTrimmed) &&
    !prevTrimmed.includes('@') &&
    /^(?:c\.?p\.?f\.?|r\.?g\.?|identidade|registro\s+geral|endere[çc]o(?:\s+(?:residencial|completo))?|cep|telefone|celular|fone|whatsapp|e-?mail|nota(?:\s+final)?|m[ée]dia(?:\s+final)?|ira|cr|matr[íi]cula|r\.?a\.?|nome(?:\s+completo)?|data\s+(?:de\s+)?nascimento|nascimento|dados\s+banc[áa]rios|chave\s+pix|diagn[óo]stico(?:\s+cl[íi]nico)?)\s*:?$/i.test(
      prevTrimmed
    )
  ) {
    contextSources.push({
      label: prevTrimmed,
      normalizedLabel: normalizeHeaderLabel(prevTrimmed),
      kind: `rótulo anterior "${prevTrimmed}"`,
    });
  }

  const trimmedCell = text.trim();
  const cellStart = text.indexOf(trimmedCell);
  const cellEnd = cellStart + trimmedCell.length;

  // 3A. Bulk Cco column (e.g. 6_Listas_Copia_Rapida_Cco -> Lista_Limpa_Para_Colar_no_Cco): replace whole list cleanly
  if (
    isBulkCco &&
    isDirectContactCol &&
    trimmedCell.length > 0 &&
    !EMPTY_PLACEHOLDER_RE.test(trimmedCell)
  ) {
    raw.push({
      category: 'contact',
      start: cellStart,
      end: cellEnd,
      matchedText: trimmedCell,
      reason: `Lista de disparo Cco removida integralmente (coluna "${ctx.columnHeader}")`,
      confidence: 'alta',
      priority: 105,
      customReplacement: LEGAL_REDACTION_CATALOG.BULK_CONTACT_LIST.cellTag,
      legalCategory: 'BULK_CONTACT_LIST',
    });
  } else if (
    // 3B. Structured contact & civil-ID columns (Email_*, Telefone_*, Celular_*, WhatsApp, CPF, RG, Endereco, Conta_Banc): 100% coverage, ZERO regex exceptions
    isDirectContactCol &&
    trimmedCell.length >= 2 &&
    !EMPTY_PLACEHOLDER_RE.test(trimmedCell)
  ) {
    const colNorm = normalizeAsciiFold(normalizeHeaderLabel(ctx.columnHeader ?? ''));
    let directCat: SensitiveCategory = 'contact';
    let directLegal: LegalRedactionCategory = 'PRIVATE_CONTACT';
    let directReason = `Contato privado em coluna estruturada "${ctx.columnHeader}" (cobertura integral)`;
    if (/^c\.?p\.?f\.?$/i.test(colNorm)) {
      directCat = 'cpf';
      directLegal = 'SENSITIVE_DOCUMENT_ID';
      directReason = `CPF em coluna estruturada "${ctx.columnHeader}" (cobertura integral)`;
    } else if (/^(?:r\.?g\.?|nis|masp)$/i.test(colNorm)) {
      directCat = 'rg_doc';
      directLegal = 'SENSITIVE_DOCUMENT_ID';
      directReason = `Documento civil em coluna estruturada "${ctx.columnHeader}" (cobertura integral)`;
    } else if (/endereco/i.test(colNorm)) {
      directCat = 'address';
      directLegal = 'SENSITIVE_DOCUMENT_ID';
      directReason = `Endereço em coluna estruturada "${ctx.columnHeader}" (cobertura integral)`;
    } else if (/conta\s+banc/i.test(colNorm)) {
      directCat = 'financial';
      directLegal = 'SENSITIVE_DOCUMENT_ID';
      directReason = `Dado bancário em coluna estruturada "${ctx.columnHeader}" (cobertura integral)`;
    }
    raw.push({
      category: directCat,
      start: cellStart,
      end: cellEnd,
      matchedText: trimmedCell,
      reason: directReason,
      confidence: 'alta',
      priority: 102,
      legalCategory: directLegal,
    });
  } else if (
    // 3C. Structured discente identity columns (Abas 1-3: Nome_Completo, Link_Lattes_CNPq, Perfil_Academico_Alternativo, ORCID):
    // 100% coverage, ZERO regex exceptions (fixes initials like "Suelene D. M. Louzada" in B33!)
    isDirectDiscenteIdCol &&
    trimmedCell.length >= 2 &&
    !EMPTY_PLACEHOLDER_RE.test(trimmedCell)
  ) {
    const isIndirectId =
      /lattes|perfil|orcid|link/i.test(ctx.columnHeader ?? '') ||
      /^https?:\/\//i.test(trimmedCell) ||
      Boolean(ctx.hyperlinkUrl && /^https?:\/\//i.test(ctx.hyperlinkUrl));
    raw.push({
      category: 'academic_id',
      start: cellStart,
      end: cellEnd,
      matchedText: trimmedCell,
      reason: isIndirectId
        ? `Identificador indireto de discente na coluna "${ctx.columnHeader}" (LGPD Art. 7º IV e Art. 12)`
        : `Identidade de discente na coluna "${ctx.columnHeader}" (LGPD Art. 5º II e Art. 11 II "c")`,
      confidence: 'alta',
      priority: 102,
      legalCategory: isIndirectId ? 'DISCENTE_INDIRECT_ID' : 'DISCENTE_IDENTITY',
    });
  } else if (
    // 3D. Optional LGPD Art. 12 setting: hide entire Observacoes column on student sheets in PUBLICO_ANONIMIZADO
    ctx.hideObservationsInPublic &&
    ctx.isPublicProfile &&
    !isInstitutionalSheet &&
    isObservationsColumn(ctx.columnHeader) &&
    trimmedCell.length >= 2 &&
    !EMPTY_PLACEHOLDER_RE.test(trimmedCell)
  ) {
    raw.push({
      category: 'academic_id',
      start: cellStart,
      end: cellEnd,
      matchedText: trimmedCell,
      reason:
        'Coluna Observacoes ocultada no perfil público (prevenção de reidentificação indireta — LGPD Art. 12)',
      confidence: 'alta',
      priority: 104,
      legalCategory: 'DISCENTE_INDIRECT_ID',
    });
  } else if (contextSources.length > 0 && trimmedCell.length > 0) {
    const alreadyCoveredByHigherOrEqual = raw.some(
      (m) => m.start <= cellStart && m.end >= cellEnd && m.priority >= 97
    );

    if (!alreadyCoveredByHigherOrEqual) {
      for (const source of contextSources) {
        let matchedContext = false;
        for (const cp of CONTEXT_PATTERNS) {
          if (
            cp.headerRegex.test(source.normalizedLabel) &&
            cp.valueValidator(trimmedCell, ctx.hyperlinkUrl)
          ) {
            // Preserve faculty/coordination identity columns on institutional sheets in Memória Viva profiles
            if (cp.category === 'academic_id' && isFacultyPreservedContext) {
              matchedContext = true;
              break;
            }
            const isFacultyAcademicCell =
              cp.category === 'academic_id' && isInstitutionalSheet;
            const inferredLegal: LegalRedactionCategory =
              cp.category === 'contact'
                ? 'PRIVATE_CONTACT'
                : cp.category === 'health_sensitive'
                  ? 'SENSITIVE_PERSONAL_DATA'
                  : cp.category === 'academic_id'
                    ? /^https?:\/\//i.test(trimmedCell) ||
                      /lattes|perfil|orcid|link/i.test(source.normalizedLabel)
                      ? 'DISCENTE_INDIRECT_ID'
                      : 'DISCENTE_IDENTITY'
                    : 'SENSITIVE_DOCUMENT_ID';
            raw.push({
              category: cp.category,
              start: cellStart,
              end: cellEnd,
              matchedText: trimmedCell,
              reason: isFacultyAcademicCell
                ? `Identificação em aba docente/institucional (${source.kind}) — conferir governança`
                : `${cp.reasonPrefix} ${source.kind}`,
              confidence: isFacultyAcademicCell ? 'média' : 'alta',
              priority: 97,
              institutionalReview: isFacultyAcademicCell || undefined,
              legalCategory: inferredLegal,
            });
            matchedContext = true;
            break;
          }
        }
        if (matchedContext) break;
      }
    }
  }

  // 3.5 Attached personal hyperlink on spreadsheet cell (e.g. personal Lattes/Escavador/ORCID/LinkedIn or mailto:)
  if (ctx.hyperlinkUrl && trimmedCell.length > 0) {
    const urlLower = ctx.hyperlinkUrl.toLowerCase().trim();
    const isMailto = urlLower.startsWith('mailto:');
    const isPersonalProfileLink =
      !isProtectedMetaCol &&
      !isFacultyPreservedContext &&
      /(?:lattes\.cnpq\.br\/\d{6,}|buscatextual\.cnpq\.br\/.+|escavador\.com\/sobre\/.+|orcid\.org\/\d{4}-.+|linkedin\.com\/in\/.+|facebook\.com\/.+|instagram\.com\/.+)/i.test(
        urlLower
      );
    const alreadyCovered = raw.some(
      (m) => m.start <= cellStart && m.end >= cellEnd && m.priority >= 96
    );
    if (!alreadyCovered && (isMailto || isPersonalProfileLink)) {
      const isFacultyLink = !isMailto && isInstitutionalSheet;
      raw.push({
        category: isMailto ? 'contact' : 'academic_id',
        start: cellStart,
        end: cellEnd,
        matchedText: trimmedCell,
        reason: isMailto
          ? 'Célula com hyperlink mailto: ativo'
          : isFacultyLink
            ? 'Hyperlink de perfil docente/institucional — conferir governança'
            : 'Célula com hyperlink pessoal ativo (Lattes/Escavador/ORCID/Rede)',
        confidence: isFacultyLink ? 'média' : 'alta',
        priority: 96,
        institutionalReview: isFacultyLink || undefined,
        legalCategory: isMailto ? 'PRIVATE_CONTACT' : 'DISCENTE_INDIRECT_ID',
      });
    }
  }

  // Deduplicate & resolve overlapping matches (prefer higher priority, then longer span, then earlier start)
  raw.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.end - b.start - (a.end - a.start);
  });

  const resolved: RawMatch[] = [];
  for (const candidate of raw) {
    const overlappingIdx = resolved.findIndex(
      (kept) => candidate.start < kept.end && candidate.end > kept.start
    );
    if (overlappingIdx === -1) {
      resolved.push(candidate);
    } else {
      const existing = resolved[overlappingIdx];
      const existingLen = existing.end - existing.start;
      const candidateLen = candidate.end - candidate.start;

      // Manual spans / custom terms / bulk Cco replacement always win cleanly
      if (candidate.priority >= 105 && existing.priority < 105) {
        resolved[overlappingIdx] = candidate;
        continue;
      }
      if (existing.priority >= 105 && candidate.priority < 105) {
        continue;
      }

      // Same category: for academic_id (person names), prefer the wider span so full names
      // (e.g. "Homônimo Júlio César Pereira") aren't truncated by a shorter partial match ("César Pereira").
      // For other categories (e.g. cadastral address/bank_account preserving "Agência:"/"Conta:"/"Nº:"),
      // higher priority wins, then wider span on tie.
      if (existing.category === candidate.category) {
        if (existing.category === 'academic_id' && existing.priority < 102 && candidate.priority < 102) {
          if (
            candidateLen > existingLen ||
            (candidateLen === existingLen && candidate.priority > existing.priority)
          ) {
            resolved[overlappingIdx] = candidate;
          }
        } else if (
          candidate.priority > existing.priority ||
          (candidate.priority === existing.priority && candidateLen > existingLen)
        ) {
          resolved[overlappingIdx] = candidate;
        }
        continue;
      }

      // Different categories on exact same span (e.g. context CPF vs heuristic phone): strictly higher priority wins
      if (candidate.start === existing.start && candidate.end === existing.end) {
        if (candidate.priority > existing.priority) {
          resolved[overlappingIdx] = candidate;
        }
        continue;
      }

      // Different categories with partial/contained overlap: if candidate has higher priority and starts later,
      // preserve the non-overlapping prefix of existing so nothing leaks
      if (candidate.priority > existing.priority) {
        if (candidate.start > existing.start) {
          const trimmedPrefix = text.slice(existing.start, candidate.start).replace(/[\s,;:|\-]+$/, '');
          if (trimmedPrefix.length >= 4) {
            resolved[overlappingIdx] = {
              ...existing,
              end: existing.start + trimmedPrefix.length,
              matchedText: trimmedPrefix,
            };
            resolved.push(candidate);
            continue;
          }
        }
        resolved[overlappingIdx] = candidate;
      } else if (candidate.priority === existing.priority && candidateLen > existingLen) {
        resolved[overlappingIdx] = candidate;
      }
    }
  }

  resolved.sort((a, b) => a.start - b.start);
  return resolved;
}

function collectKnownEmailHandles(doc: ParsedDocument): Set<string> {
  const handles = new Set<string>();
  const emailExtractRe = /(?<![A-Za-z0-9._%+\-])([A-Za-z0-9._%+\-]+)@[A-Za-z0-9.\-]{2,}/g;
  const scan = (str: string) => {
    if (!str || !str.includes('@')) return;
    let m: RegExpExecArray | null;
    while ((m = emailExtractRe.exec(str)) !== null) {
      const local = m[1].toLowerCase();
      if (
        (local.length >= 10 || (local.length >= 5 && /[0-9._\-]/.test(local))) &&
        !STOP_HANDLES.has(local)
      ) {
        handles.add(local);
      }
    }
  };

  for (const section of doc.sections) {
    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        scan(block.text);
      } else {
        for (const row of block.rows) {
          for (const cell of row) {
            scan(cell.text);
            if (cell.hyperlinkUrl) scan(cell.hyperlinkUrl);
          }
        }
      }
    }
  }
  return handles;
}

function collectDiscenteAndDocenteNames(doc: ParsedDocument): {
  discenteFullNames: string[];
  preservedDocenteNames: string[];
} {
  const discenteSet = new Set<string>();
  const docenteSet = new Set<string>();

  for (const section of doc.sections) {
    const isInst = isInstitutionalFacultySection(section.title);
    for (const block of section.blocks) {
      if (block.kind !== 'table') continue;
      for (const row of block.rows) {
        for (const cell of row) {
          if (cell.isHeader || !cell.columnHeader) continue;
          const colNorm = normalizeAsciiFold(normalizeHeaderLabel(cell.columnHeader));
          const isNameCol = /^(?:nome(?:\s+completo|\s+cursista|\s+aluno|\s+discente|\s+bolsista)?)$/.test(
            colNorm
          );
          if (!isNameCol) continue;
          const val = stripNameAnnotations(cell.text.trim());
          if (val.length < 4 || EMPTY_PLACEHOLDER_RE.test(val)) continue;
          if (isInst) {
            docenteSet.add(val);
          } else {
            discenteSet.add(val);
          }
        }
      }
    }
  }

  return {
    discenteFullNames: Array.from(discenteSet),
    preservedDocenteNames: Array.from(docenteSet),
  };
}

export function resolveLegalCategory(
  finding: Pick<Finding, 'category' | 'matchedText' | 'legalCategory'>
): LegalRedactionCategory {
  if (finding.legalCategory) return finding.legalCategory;
  if (finding.category === 'contact') return 'PRIVATE_CONTACT';
  if (finding.category === 'health_sensitive') return 'SENSITIVE_PERSONAL_DATA';
  if (finding.category === 'academic_id') {
    if (
      /^https?:\/\//i.test(finding.matchedText.trim()) ||
      /^\d{4}-\d{4}-\d{4}-\d{3}[0-9X]$/i.test(finding.matchedText.trim())
    ) {
      return 'DISCENTE_INDIRECT_ID';
    }
    return 'DISCENTE_IDENTITY';
  }
  return 'SENSITIVE_DOCUMENT_ID';
}

export interface AnalyzeOptions {
  preserveInstitutionalPhones?: boolean;
  hideObservationsInPublic?: boolean;
  /** Lista auxiliar opcional de nomes discentes (usada em .docx) */
  extraDiscenteNames?: string[];
  /** Lista auxiliar opcional de nomes docentes/coordenação a preservar (usada em .docx) */
  extraPreservedDocenteNames?: string[];
}

export function analyzeDocument(
  doc: ParsedDocument,
  profileId: NormProfileId,
  customTerms: string[] = [],
  manualSpans: ManualRedactionSpan[] = [],
  options: AnalyzeOptions = {}
): Finding[] {
  const profile = NORM_PROFILES[profileId];
  const defaultSet = new Set<SensitiveCategory>(profile.defaultCategories);
  const preserveInstitutionalPhones = options.preserveInstitutionalPhones ?? true;
  const isPublicProfile = profileId === 'memoria_viva_publico';
  const hideObservationsInPublic = Boolean(options.hideObservationsInPublic && isPublicProfile);
  const isMemoriaVivaProfile =
    profileId === 'memoria_viva_interno' || profileId === 'memoria_viva_publico';
  const isWordDocument = doc.format === 'doc' || doc.format === 'docx';
  let isDocenteDocument = false;
  if (isWordDocument) {
    const sampleParts: string[] = [];
    let sampleLen = 0;
    for (const section of doc.sections) {
      for (const block of section.blocks) {
        if (sampleLen >= 5000) break;
        if (block.kind === 'paragraph') {
          sampleParts.push(block.text);
          sampleLen += block.text.length;
        } else {
          for (const row of block.rows) {
            const rowTxt = row.map((c) => c.text).join(' ');
            sampleParts.push(rowTxt);
            sampleLen += rowTxt.length;
            if (sampleLen >= 5000) break;
          }
        }
      }
      if (sampleLen >= 5000) break;
    }
    isDocenteDocument = isDocenteWordDocument(doc.fileName, sampleParts.join('\n'));
  }
  const findings: Finding[] = [];

  // Passada 1: index all specific email local-parts across the entire document
  const knownEmailHandles = collectKnownEmailHandles(doc);

  // Passada 2 (Discente Names): index all student full names (Abas 1-3) and preserved faculty names (Aba 4)
  const collectedNames = collectDiscenteAndDocenteNames(doc);
  const discenteFullNames =
    options.extraDiscenteNames && options.extraDiscenteNames.length > 0
      ? Array.from(
          new Set([
            ...collectedNames.discenteFullNames,
            ...options.extraDiscenteNames.map(stripNameAnnotations).filter((n) => n.length >= 4),
          ])
        )
      : collectedNames.discenteFullNames;
  const preservedDocenteNames =
    options.extraPreservedDocenteNames && options.extraPreservedDocenteNames.length > 0
      ? Array.from(
          new Set([
            ...collectedNames.preservedDocenteNames,
            ...options.extraPreservedDocenteNames
              .map(stripNameAnnotations)
              .filter((n) => n.length >= 4),
          ])
        )
      : collectedNames.preservedDocenteNames;
  const preservedDocenteSet = new Set(
    preservedDocenteNames.map((n) => normalizeAsciiFold(stripNameAnnotations(n)))
  );
  const discenteNamePatterns =
    defaultSet.has('academic_id') && discenteFullNames.length > 0
      ? buildDiscenteNamePatterns(discenteFullNames, preservedDocenteNames)
      : undefined;

  const NON_PERSON_FIRST_WORDS = new Set([
    'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto',
    'setembro', 'outubro', 'novembro', 'dezembro', 'brasil', 'minas', 'gerais',
    'betim', 'juatuba', 'contagem', 'sabara', 'santa', 'santo', 'sao', 'belo',
    'ouro', 'nova', 'sete', 'lagoas', 'serra', 'riacho', 'santana', 'parana',
    'bahia', 'ceara', 'goias', 'lattes', 'escavador', 'gmail', 'yahoo', 'hotmail',
    'drive', 'pasta', 'turma', 'curso', 'lista', 'perfil', 'busca', 'nome', 'email',
    'telefone', 'contato', 'fonte', 'erro', 'risco', 'inativo', 'ativo', 'manual',
    'bloco', 'novo', 'novos', 'dados', 'apenas', 'mistura', 'provedor', 'dominio',
    'servico', 'gratuito', 'pago', 'publico', 'privado', 'original', 'confirmado',
    'localizado', 'removido', 'excluido', 'mantido', 'sinalizado', 'verificar',
    'confirmar', 'testar', 'monitorar', 'pendente', 'projeto', 'programa', 'sistema',
    'instituto', 'revista', 'repositorio', 'educacao', 'matematica', 'geografia',
    'historia', 'cultura', 'afirmacao', 'acoes', 'bolsistas', 'cursistas', 'alunos',
    'docentes', 'equipe', 'parceria', 'formacao', 'simposio', 'monografia',
    'resultado', 'concluintes', 'participantes', 'convite', 'oficina', 'relatorio',
    'registro', 'materia', 'apiario', 'ambar', 'portal', 'egressos', 'vinculo',
    'homonimo', 'homonima', 'homonimas', 'atencao', 'divergencia', 'substituido',
    'inclui', 'excluidos', 'consta', 'possui', 'grafia', 'celulares', 'cabecalho',
    'maria', 'rosa', 'clara', 'vitoria', 'vera', 'regina', 'celia', 'lucia',
  ]);
  const docenteFirstNameSet = new Set(
    preservedDocenteNames
      .map((n) => normalizeAsciiFold(stripNameAnnotations(n).split(/\s+/)[0] ?? ''))
      .filter(Boolean)
  );
  const discenteFirstNames =
    defaultSet.has('academic_id') && discenteFullNames.length > 0
      ? new Set(
          discenteFullNames
            .map((n) => normalizeAsciiFold(stripNameAnnotations(n).split(/\s+/)[0] ?? ''))
            .filter(
              (fn) =>
                fn.length >= 4 &&
                !NON_PERSON_FIRST_WORDS.has(fn) &&
                !docenteFirstNameSet.has(fn)
            )
        )
      : undefined;

  const manualByUnit = new Map<string, ManualRedactionSpan[]>();
  for (const ms of manualSpans) {
    const list = manualByUnit.get(ms.unitId) ?? [];
    list.push(ms);
    manualByUnit.set(ms.unitId, list);
  }

  const pseudonymMaps = new Map<SensitiveCategory, Map<string, string>>();
  const getPseudonym = (category: SensitiveCategory, value: string): string => {
    let catMap = pseudonymMaps.get(category);
    if (!catMap) {
      catMap = new Map<string, string>();
      pseudonymMaps.set(category, catMap);
    }
    const key = value.trim().toLowerCase();
    const existing = catMap.get(key);
    if (existing) return existing;
    const index = String(catMap.size + 1).padStart(2, '0');
    const tag = `[${CATEGORY_META[category].shortTag}-${index}]`;
    catMap.set(key, tag);
    return tag;
  };

  const resolveAutoApproved = (m: RawMatch): boolean => {
    if (m.priority >= 105) return true;
    if (m.institutionalReview) {
      // Institutional phones respect the user checkbox; faculty/coordination names stay unapproved in Memória Viva
      if (m.category === 'contact') {
        return !preserveInstitutionalPhones;
      }
      if (isMemoriaVivaProfile) {
        return false;
      }
    }
    return defaultSet.has(m.category);
  };

  let counter = 1;

  for (const section of doc.sections) {
    let previousParagraphText: string | undefined;
    const recentParagraphs: string[] = [];
    const pushRecentParagraph = (txt: string) => {
      const t = txt.trim();
      if (!t) return;
      recentParagraphs.push(t);
      if (recentParagraphs.length > 2) recentParagraphs.shift();
    };

    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        const matches = detectInText(block.text, {
          previousBlockText: previousParagraphText,
          previousParagraphs: isWordDocument ? [...recentParagraphs] : undefined,
          sectionTitle: section.title,
          customTerms,
          manualSpans: manualByUnit.get(block.id),
          knownEmailHandles,
          discenteNamePatterns,
          discenteFirstNames,
          preservedDocenteNames: preservedDocenteSet,
          preserveFacultyIdentity: isMemoriaVivaProfile,
          preserveInstitutionalPhones,
          isPublicProfile,
          hideObservationsInPublic,
          isWordDocument,
          isDocenteDocument,
        });
        for (const m of matches) {
          const legalCat = resolveLegalCategory({
            category: m.category,
            matchedText: m.matchedText,
            legalCategory: m.legalCategory,
          });
          findings.push({
            id: `f-${counter++}`,
            unitId: block.id,
            sectionId: section.id,
            sectionTitle: section.title,
            category: m.category,
            matchedText: m.matchedText,
            start: m.start,
            end: m.end,
            contextSnippet: buildContextSnippet(block.text, m.start, m.end),
            normCitation: LEGAL_REDACTION_CATALOG[legalCat].legalBasis,
            reason: m.reason,
            confidence: m.confidence,
            approved: resolveAutoApproved(m),
            pseudonymTag: getPseudonym(m.category, m.matchedText),
            manualSpanId: m.manualSpanId,
            customReplacement: m.customReplacement,
            institutionalReview: m.institutionalReview,
            legalCategory: legalCat,
          });
        }
        previousParagraphText = block.text;
        if (isWordDocument) pushRecentParagraph(block.text);
      } else if (block.kind === 'table') {
        previousParagraphText = undefined;
        for (const row of block.rows) {
          const rowCombinedText = isWordDocument
            ? row.map((c) => c.text.trim()).filter(Boolean).join(' ')
            : '';
          for (const cell of row) {
            // NEVER skip Row 0 (isHeader) for pattern/custom/manual detection — only skip columnHeader inference on Row 0!
            const matches = detectInText(cell.text, {
              columnHeader: cell.isHeader ? undefined : cell.columnHeader,
              rowLabel: cell.rowLabel,
              previousParagraphs: isWordDocument ? [...recentParagraphs] : undefined,
              sectionTitle: section.title,
              hyperlinkUrl: cell.hyperlinkUrl,
              customTerms,
              manualSpans: manualByUnit.get(cell.id),
              knownEmailHandles,
              discenteNamePatterns,
              discenteFirstNames,
              preservedDocenteNames: preservedDocenteSet,
              preserveFacultyIdentity: isMemoriaVivaProfile,
              preserveInstitutionalPhones,
              isPublicProfile,
              hideObservationsInPublic,
              isWordDocument,
              isDocenteDocument,
            });
            for (const m of matches) {
              const legalCat = resolveLegalCategory({
                category: m.category,
                matchedText: m.matchedText,
                legalCategory: m.legalCategory,
              });
              findings.push({
                id: `f-${counter++}`,
                unitId: cell.id,
                sectionId: section.id,
                sectionTitle: section.title,
                category: m.category,
                matchedText: m.matchedText,
                start: m.start,
                end: m.end,
                contextSnippet: buildContextSnippet(cell.text, m.start, m.end),
                normCitation: LEGAL_REDACTION_CATALOG[legalCat].legalBasis,
                reason: m.reason,
                confidence: m.confidence,
                approved: resolveAutoApproved(m),
                pseudonymTag: getPseudonym(m.category, m.matchedText),
                manualSpanId: m.manualSpanId,
                customReplacement: m.customReplacement,
                institutionalReview: m.institutionalReview,
                legalCategory: legalCat,
              });
            }
          }
          if (isWordDocument && rowCombinedText) {
            pushRecentParagraph(rowCombinedText);
          }
        }
      }
    }
  }

  return findings;
}

export function formatReplacement(
  finding: Pick<
    Finding,
    'category' | 'matchedText' | 'pseudonymTag' | 'customReplacement' | 'legalCategory'
  >,
  style: RedactionStyle
): string {
  if (finding.customReplacement) {
    return finding.customReplacement;
  }
  if (style === 'legal') {
    const legalCat = resolveLegalCategory(finding);
    return LEGAL_REDACTION_CATALOG[legalCat].cellTag;
  }
  if (style === 'bar') {
    // Fixed constant-length block prevents side-channel length leakage of the original PII
    return '████████████';
  }
  if (style === 'label') {
    return `[TARJADO: ${CATEGORY_META[finding.category].shortTag}]`;
  }
  return finding.pseudonymTag;
}

export function applyRedactionsToText(
  text: string,
  unitFindings: Finding[],
  style: RedactionStyle
): string {
  const approved = unitFindings
    .filter((f) => f.approved)
    .sort((a, b) => a.start - b.start);

  if (approved.length === 0) return text;

  let cursor = 0;
  let result = '';
  for (const f of approved) {
    if (f.start < cursor || f.end > text.length) continue;
    result += text.slice(cursor, f.start);
    result += formatReplacement(f, style);
    cursor = f.end;
  }
  result += text.slice(cursor);
  return result;
}

export interface AuditVerificationSummary {
  passed: boolean;
  checkedAt: string;
  originalSha256: string;
  redactedSha256: string;
  originalBytes: number;
  exportedBytes: number;
  sizeRatio: number;
  compressionMethod: 'DEFLATE' | 'STORE' | 'TEXT';
  redactedCellsCount?: number;
  emptiedSharedStringsCount?: number;
  removedHyperlinksCount?: number;
  residualPlaintextCount: number;
  residualHyperlinkCount: number;
  metadataClean: boolean;
  uncertainPendingCount: number;
}

export interface AuditReport {
  generatedAt: string;
  sourceFileName: string;
  format: string;
  normProfile: string;
  legalBasis: string;
  redactionStyle: RedactionStyle;
  metadataScrubbed: boolean;
  verification?: AuditVerificationSummary;
  summary: {
    totalDetected: number;
    totalRedacted: number;
    totalKept: number;
    byCategory: Record<string, { detected: number; redacted: number }>;
  };
  entries: Array<{
    id: string;
    section: string;
    category: string;
    normCitation: string;
    status: 'TARJADO' | 'MANTIDO';
    replacement: string | null;
    reason: string;
  }>;
}

export function buildAuditReport(
  doc: ParsedDocument,
  findings: Finding[],
  profileId: NormProfileId,
  style: RedactionStyle,
  scrubMetadata: boolean,
  verification?: AuditVerificationSummary | null
): AuditReport {
  const profile = NORM_PROFILES[profileId];
  const byCategory: Record<string, { detected: number; redacted: number }> = {};

  for (const f of findings) {
    const label = CATEGORY_META[f.category].label;
    if (!byCategory[label]) {
      byCategory[label] = { detected: 0, redacted: 0 };
    }
    byCategory[label].detected += 1;
    if (f.approved) byCategory[label].redacted += 1;
  }

  const totalRedacted = findings.filter((f) => f.approved).length;

  return {
    generatedAt: new Date().toISOString(),
    sourceFileName: doc.fileName,
    format: doc.format.toUpperCase(),
    normProfile: profile.label,
    legalBasis: profile.legalBasis,
    redactionStyle: style,
    metadataScrubbed: scrubMetadata,
    ...(verification
      ? {
          verification: {
            passed: verification.passed,
            checkedAt: verification.checkedAt,
            originalSha256: verification.originalSha256,
            redactedSha256: verification.redactedSha256,
            originalBytes: verification.originalBytes,
            exportedBytes: verification.exportedBytes,
            sizeRatio: verification.sizeRatio,
            compressionMethod: verification.compressionMethod,
            ...(verification.redactedCellsCount !== undefined
              ? { redactedCellsCount: verification.redactedCellsCount }
              : {}),
            ...(verification.emptiedSharedStringsCount !== undefined
              ? { emptiedSharedStringsCount: verification.emptiedSharedStringsCount }
              : {}),
            ...(verification.removedHyperlinksCount !== undefined
              ? { removedHyperlinksCount: verification.removedHyperlinksCount }
              : {}),
            residualPlaintextCount: verification.residualPlaintextCount,
            residualHyperlinkCount: verification.residualHyperlinkCount,
            metadataClean: verification.metadataClean,
            uncertainPendingCount: verification.uncertainPendingCount,
          },
        }
      : {}),
    summary: {
      totalDetected: findings.length,
      totalRedacted,
      totalKept: findings.length - totalRedacted,
      byCategory,
    },
    entries: findings.map((f) => ({
      id: f.id,
      section: f.sectionTitle,
      category: CATEGORY_META[f.category].label,
      normCitation: f.normCitation,
      status: f.approved ? 'TARJADO' : 'MANTIDO',
      replacement: f.approved ? formatReplacement(f, style) : null,
      reason:
        f.category === 'custom'
          ? f.manualSpanId
            ? 'Trecho tarjado manualmente pelo revisor'
            : 'Termo personalizado definido pelo revisor'
          : f.reason,
    })),
  };
}
