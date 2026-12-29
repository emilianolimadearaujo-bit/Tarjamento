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

export function isPlausibleBrPhone(
  raw: string,
  allowFormattedMock = false
): boolean {
  let digits = raw.replace(/\D/g, '');
  if (digits.startsWith('0055') && digits.length >= 14) {
    digits = digits.slice(4);
  }
  if (digits.length === 13 && digits.startsWith('55')) {
    const ddd = digits.slice(2, 4);
    return (allowFormattedMock || VALID_BR_DDDS.has(ddd)) && digits[4] === '9';
  }
  if (digits.length === 12 && digits.startsWith('55')) {
    const ddd = digits.slice(2, 4);
    return (allowFormattedMock || VALID_BR_DDDS.has(ddd)) && /[2-5]/.test(digits[4]);
  }
  if (digits.length === 12 && digits.startsWith('0')) {
    // e.g. (011) 98765-4321 or 011987654321
    digits = digits.slice(1);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    // e.g. (011) 3245-6789
    digits = digits.slice(1);
  }

  if (digits.length === 11) {
    if (!allowFormattedMock && isValidCpf(digits)) return false;
    const ddd = digits.slice(0, 2);
    if (!allowFormattedMock && !VALID_BR_DDDS.has(ddd)) return false;
    if (!allowFormattedMock && /^(\d)\1+$/.test(digits.slice(2))) return false;
    return digits[2] === '9';
  }
  if (digits.length === 10) {
    const ddd = digits.slice(0, 2);
    if (!allowFormattedMock && !VALID_BR_DDDS.has(ddd)) return false;
    if (!allowFormattedMock && /^(\d)\1+$/.test(digits.slice(2))) return false;
    return /[2-5]/.test(digits[2]);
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

export interface DetectionContext {
  columnHeader?: string;
  rowLabel?: string;
  previousBlockText?: string;
  customTerms?: string[];
  manualSpans?: ManualRedactionSpan[];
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
    // Classic formatted CPF (000.000.000-00) — catches even fictional/typo check digits except all-identical
    regex: /(?<!\d)(\d{3}\.\d{3}\.\d{3}-\d{2})(?!\d)/g,
    groupIndex: 1,
    reason: 'Número de CPF formatado identificado no texto',
    confidence: 'alta',
    priority: 96,
    validator: (m) => !/^(\d)\1{10}$/.test(m.replace(/\D/g, '')),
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
    // Explicitly labeled RG / Identidade / Cédula de Identidade / Registro Geral / CI
    regex:
      /\b(?:R\.?\s?G\.?|Registro\s+Geral|Carteira\s+de\s+Identidade|C[ée]dula\s+de\s+Identidade|Doc(?:umento)?\.?\s+(?:de\s+)?Identidade|Identidade|C\.?\s?I\.?)(?:\s*(?:(?:sob\s+o|de)\s+)?(?:n[º°o.]*|n[úu]mero)?)?(?:\s*[\(\[]?(?:SSPDS|SEJUSP|DETRAN|DGPC|SSP|IFP|PC|SESP|SDS|IGP|ITEP)[A-Z\/\-]{0,5}[\)\]]?)?(?:\s*[:=\-]?\s*)((?:[A-Z]{2}[\s.\-\/]?)?\d[0-9.\-\/\s]{3,16}[0-9Xx](?:\s*[\-\/]?\s*(?:SSPDS|SEJUSP|DETRAN|DGPC|SSP|IFP|PC[A-Z]{0,2}|SESP|SDS|IIPR|DIC|IPC|IGP|ITEP|PM|MT|SEDS|SJS|PTC|MEX|MB|FAB)(?:[\s\/\-]?[A-Z]{2})?)?)(?=\s|[.,;)\]|]|$)/gi,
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
      /(?<!\d)((?:[A-Z]{2}[\s\-])?\d[0-9.\-\/]{4,14}[0-9Xx]\s*[\-\/]?\s*(?:SSPDS|SEJUSP|DETRAN|DGPC|SSP|IFP|PC[A-Z]{2}|PC[\s\/\-][A-Z]{2}|SESP|SDS|IIPR|DIC|IGP|ITEP|SEDS|SJS|PTC)(?:[\s\/\-]?[A-Z]{2})?)\b/gi,
    groupIndex: 1,
    reason: 'Número de RG identificado com órgão expedidor',
    confidence: 'alta',
    priority: 92,
    validator: (m) => (m.match(/\d/g)?.length ?? 0) >= 5,
  },
  {
    category: 'rg_doc',
    // Standalone UF-prefixed RG (e.g. MG-14.555.222, MG 14.555.222, SP-12.345.678-9)
    regex:
      /\b((?:AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)[\s\-]\d{1,2}\.\d{3}\.\d{3}(?:[\-\/][0-9Xx]{1,2})?)\b/g,
    groupIndex: 1,
    reason: 'Número de RG estadual formatado',
    confidence: 'alta',
    priority: 87,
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
    // Malformed email with accidental spaces around @ or dot (common in OCR / PDF-to-Word conversions)
    regex:
      /(?<![A-Za-z0-9._%+\-])([A-Za-z0-9._%+\-]{2,}\s*@\s*[A-Za-z0-9.\-]{2,}\s*\.\s*(?:com(?:\.br)?|org(?:\.br)?|net(?:\.br)?|gov\.br|edu\.br|br|io|me|info|usp\.br|unicamp\.br|ufrj\.br|ufmg\.br|unb\.br))(?![A-Za-z0-9\-])/gi,
    groupIndex: 1,
    reason: 'Endereço de e-mail (com espaços irregulares)',
    confidence: 'alta',
    priority: 97,
  },
  {
    category: 'contact',
    // Explicitly labeled phone — accepts +55, 0XX, (XX), space after 9 ("9 9999-8888"), with or without separators
    regex:
      /\b(?:Tel(?:efone)?s?\.?|Cel(?:ular(?:es)?)?\.?|Fones?|WhatsApp|Whats|Wpp|Zap|Contato(?:\s+telef[ôo]nico)?|Fixo|M[óo]vel|Recado|Ramal\s+pessoal)(?:\s*(?:n[º°o.]*|n[úu]mero)?\s*[:=\-]?\s*)((?:\+?0?0?55[\s.\-]*)?(?:\(?0?[1-9]{2}\)?[\s.\-]*)?(?:9[\s.\-]?\d{4}[\s.\-]?\d{4}|[2-9]\d{3}[\s.\-]?\d{4}))(?!\d)/gi,
    groupIndex: 1,
    reason: 'Telefone ou celular declarado após rótulo',
    confidence: 'alta',
    priority: 95,
  },
  {
    category: 'contact',
    // Second unformatted or formatted phone right after a labeled phone (e.g. "Tel: 32456789 / 987654321")
    regex:
      /\b(?:Tel(?:efone)?s?\.?|Cel(?:ular(?:es)?)?\.?|Fones?|WhatsApp|Whats|Wpp|Zap|Contato(?:\s+telef[ôo]nico)?|Fixo|M[óo]vel|Recado)\s*(?:n[º°o.]*|n[úu]mero)?\s*[:=\-]?\s*(?:\+?0?0?55[\s.\-]*)?(?:\(?0?[1-9]{2}\)?[\s.\-]*)?(?:9[\s.\-]?\d{4}[\s.\-]?\d{4}|[2-9]\d{3}[\s.\-]?\d{4})\s*(?:\/|,|;|\bou\b|\be\b|\|)\s*((?:\+?0?0?55[\s.\-]*)?(?:\(?0?[1-9]{2}\)?[\s.\-]*)?(?:9[\s.\-]?\d{4}[\s.\-]?\d{4}|[2-9]\d{3}[\s.\-]?\d{4}))(?!\d)/gi,
    groupIndex: 1,
    useLastIndexOf: true,
    reason: 'Telefone secundário declarado após rótulo',
    confidence: 'alta',
    priority: 94,
  },
  {
    category: 'contact',
    // Standalone phone with DDD (handles (11) 9 8765-4321, (011) 98765-4321, (11)-98765-4321, 11 987654321, 11.98765.4321, (11) 32456789, +55 11 9 8765-4321)
    regex:
      /(?<!\d)((?:\+?0?0?55[\s.\-]*)?(?:\(0?[1-9]{2}\)[\s.\-]*|0?[1-9]{2}[\s.\-]+)(?:9[\s.\-]?\d{4}[\s.\-]?\d{4}|[2-5]\d{3}[\s.\-]?\d{4}))(?!\d)/g,
    groupIndex: 1,
    reason: 'Número de telefone brasileiro com DDD',
    confidence: 'alta',
    priority: 91,
    validator: (m) => isPlausibleBrPhone(m, true),
  },
  {
    category: 'contact',
    // Standalone formatted 9-digit mobile without DDD: "98765-4321", "9 8765-4321", "9.8765-4321"
    regex: /(?<![\d\-\/])(9[\s.]?\d{4}-\d{4})(?![\d\-\/])/g,
    groupIndex: 1,
    reason: 'Celular brasileiro sem DDD identificado pelo formato',
    confidence: 'alta',
    priority: 84,
  },
  {
    category: 'contact',
    // Standalone formatted 8-digit landline without DDD: "3245-6789" (excludes ORCID/process numbers via boundary lookarounds)
    regex: /(?<![\d\-\/])([2-5]\d{3}-\d{4})(?![\d\-\/])/g,
    groupIndex: 1,
    reason: 'Telefone fixo sem DDD identificado pelo formato',
    confidence: 'média',
    priority: 76,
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
  // 4. Endereços (rotulados em qualquer formato, logradouros livres, CEPs com/sem hífen)
  //    Obs.: param antes de outros rótulos (CPF, RG, Tel, E-mail) na mesma linha!
  // =========================================================================
  {
    category: 'address',
    // Explicitly labeled address — stops cleanly before inline RG/CPF/Tel/E-mail labels
    regex:
      /\b(?:Endere[çc]o(?:\s+(?:Residencial|Comercial|Completo|Domiciliar|Pessoal))?|End\.|Resid[êe]ncia|Domic[íi]lio|Logradouro|Residente\s+(?:na|no|em|à)|Morador(?:a)?\s+(?:da|do|de|na|no|em))\s*[:=\-]?\s*((?:(?!\s*(?:[,;\-|\/]\s*)?(?:C\.?P\.?F|R\.?\s?G\.?|Identidade|Tel(?:efone)?s?|Cel(?:ular)?|Fones?|WhatsApp|E-?mail|Nota|M[ée]dia|Matr[íi]cula|Data\s+de\s+Nasc|Nasc\.?|Nome\s+Completo)\b)[^\n;|]){6,140})/gi,
    groupIndex: 1,
    reason: 'Endereço residencial declarado após rótulo',
    confidence: 'alta',
    priority: 91,
    validator: (m) => {
      const cleaned = m.trim();
      return (
        cleaned.length >= 6 &&
        !/^(n\/a|não informado|nao informado|sem endereço|-+)$/i.test(cleaned)
      );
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
    regex: /\bhttps?:\/\/(?:lattes\.cnpq\.br|orcid\.org)\/[A-Za-z0-9\-_\/]+\b/gi,
    reason: 'Link de Currículo Lattes ou perfil ORCID',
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
    category: 'academic_id',
    // Explicitly labeled with : / = / - (accepts Title Case, ALL CAPS, or even lowercase names)
    regex:
      /\b(?:nome(?:\s+completo)?|autor(?:a)?|discente|alun[oa]|estudante|candidat[oa]|orientand[oa]|orientador(?:a)?|participante|entrevistad[oa]|paciente|bolsista|respons[áa]vel|m[ãa]e|pai|filia[çc][ãa]o)\s*[:=\-]\s*([A-Za-zÀ-Úà-ú]{2,}(?:\s+(?:da|de|do|das|dos|e|[A-Za-zÀ-Úà-ú]{2,})){1,5})(?=\s|$|[,.;|)\]])/gi,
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
    // Label followed only by whitespace (no colon): requires Title Case or ALL-CAPS name words
    regex:
      /\b(?:Nome(?:\s+Completo)?|NOME(?:\s+COMPLETO)?|Autor(?:a)?|AUTOR(?:A)?|Discente|DISCENTE|Alun[oa]|ALUN[OA]|Estudante|ESTUDANTE|Candidat[oa]|CANDIDAT[OA]|Orientand[oa]|ORIENTAND[OA]|Orientador(?:a)?|ORIENTADOR(?:A)?|Participante|PARTICIPANTE|Entrevistad[oa]|ENTREVISTAD[OA]|Paciente|PACIENTE|Bolsista|BOLSISTA|Respons[áa]vel|RESPONS[ÁA]VEL)\s+((?:[A-ZÀ-Ú][a-zà-ú]+|[A-ZÀ-Ú]{2,})(?:\s+(?:da|de|do|das|dos|e|DA|DE|DO|DAS|DOS|E|[A-ZÀ-Ú][a-zà-ú]+|[A-ZÀ-Ú]{2,})){1,5})\b/g,
    groupIndex: 1,
    reason: 'Nome completo associado a papel acadêmico, civil ou de pesquisa',
    confidence: 'média',
    priority: 78,
    validator: (m) => {
      return !/^(?:da|de|do|das|dos|em|para)\b/i.test(m.trim());
    },
  },
];

// Context header/label matchers (for spreadsheet columns, Word key-value tables, and previous-line labels)
const CONTEXT_PATTERNS: Array<{
  category: SensitiveCategory;
  headerRegex: RegExp;
  valueValidator: (val: string) => boolean;
  reasonPrefix: string;
}> = [
  {
    category: 'cpf',
    headerRegex: /\b(c\.?p\.?f\.?)\b/i,
    valueValidator: (v) => (v.match(/\d/g)?.length ?? 0) >= 9,
    reasonPrefix: 'CPF identificado pelo contexto de',
  },
  {
    category: 'rg_doc',
    headerRegex: /\b(r\.?g\.?|identidade|registro\s+geral|cnh|passaporte|t[íi]tulo|pis|pasep|cns|sus|ctps)\b/i,
    valueValidator: (v) => (v.match(/\d/g)?.length ?? 0) >= 5,
    reasonPrefix: 'Documento civil identificado pelo contexto de',
  },
  {
    category: 'contact',
    headerRegex: /\b(tel(?:efone)?|cel(?:ular)?|fone|whatsapp|contato|e-?mail)\b/i,
    valueValidator: (v) => (v.match(/\d/g)?.length ?? 0) >= 8 || v.includes('@'),
    reasonPrefix: 'Contato identificado pelo contexto de',
  },
  {
    category: 'address',
    headerRegex: /\b(endere[çc]o|end\.|logradouro|resid[êe]ncia|domic[íi]lio|cep|bairro|moradia)\b/i,
    valueValidator: (v) =>
      v.length >= 5 && !/^(n\/a|nao informado|não informado|-|—)$/i.test(v),
    reasonPrefix: 'Endereço/CEP identificado pelo contexto de',
  },
  {
    category: 'birth_date',
    headerRegex: /\b(nascimento|data\s+nasc|d\.?n\.?)\b/i,
    valueValidator: (v) => /\d{2}[\/.\-]\d{2}[\/.\-]\d{2,4}|\d{4}-\d{2}-\d{2}/.test(v),
    reasonPrefix: 'Data de nascimento identificada pelo contexto de',
  },
  {
    category: 'grades',
    headerRegex:
      /\b(nota|notas|m[ée]dia|ira|cr|cra|cre|iaa|crg|conceito|men[çc][ãa]o|p[1-3]|n[1-3]|av[1-3]|prova|avalia[çc][ãa]o|frequ[êe]ncia|desempenho|pontua[çc][ãa]o)\b/i,
    valueValidator: (v) =>
      /^(\d{1,3}([.,]\d{1,3})?(\s*%|\/\d{1,3})?|[A-F][+\-]?|SS|MS|MM|MI|II|SR|Aprovad[oa]|Reprovad[oa])$/i.test(
        v
      ),
    reasonPrefix: 'Desempenho acadêmico identificado pelo contexto de',
  },
  {
    category: 'student_id',
    headerRegex: /\b(r\.?a\.?|matr[íi]cula|prontu[áa]rio|siape|dre|n[º°o.]?\s*usp)\b/i,
    valueValidator: (v) => /\d/.test(v) && v.length >= 4 && v.length <= 24,
    reasonPrefix: 'Identificador institucional identificado pelo contexto de',
  },
  {
    category: 'financial',
    headerRegex: /\b(banco|ag[êe]ncia|conta|pix|bolsa|sal[áa]rio|renda|remunera[çc][ãa]o)\b/i,
    valueValidator: (v) => v.length >= 3 && !/^(n\/a|-|—|não|nao)$/i.test(v),
    reasonPrefix: 'Dado financeiro identificado pelo contexto de',
  },
  {
    category: 'health_sensitive',
    headerRegex:
      /\b(diagn[óo]stico|cid|sa[úu]de|cl[íi]nic[oa]|prontu[áa]rio|medica[çc][ãa]o|laudo|observa[çc][ãa]o\s+cl[íi]nica|defici[êe]ncia|ra[çc]a|etnia|religi[ãa]o)\b/i,
    valueValidator: (v) =>
      v.length >= 3 &&
      !/^(nenhum|nenhuma|n\/a|-|—|sem altera[çc][õo]es|não|nao)$/i.test(v),
    reasonPrefix: 'Dado sensível identificado pelo contexto de',
  },
  {
    category: 'academic_id',
    headerRegex:
      /\b(participante|discente|alun[oa]|estudante|nome(?:\s+completo)?|candidat[oa]|autor(?:a)?|orientador(?:a)?|entrevistad[oa]|paciente|m[ãa]e|pai|filia[çc][ãa]o|respons[áa]vel)\b/i,
    valueValidator: (v) =>
      v.length >= 5 &&
      /[A-Za-zÀ-Úà-ú]{2,}\s+[A-Za-zÀ-Úà-ú]{2,}/.test(v) &&
      !/^(n\/a|-|—|não informado)$/i.test(v),
    reasonPrefix: 'Identificação pessoal identificada pelo contexto de',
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

  // 2. Pattern-based detection rules (run on normalized clean string, mapped back to exact original offsets)
  for (const rule of DETECTION_RULES) {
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

      const mapped = toOrigSpan(cStart, cEnd);
      if (!mapped) continue;

      raw.push({
        category: rule.category,
        start: mapped.start,
        end: mapped.end,
        matchedText: mapped.matchedText,
        reason: rule.reason,
        confidence: rule.confidence,
        priority: rule.priority,
      });

      if (match[0].length === 0) {
        regex.lastIndex += 1;
      }
    }
  }

  // 3. Context-based detection (columnHeader, pure rowLabel in key-value tables, or previous-line short label)
  const contextSources: Array<{ label: string; kind: string }> = [];
  const trimmedRowLabel = ctx.rowLabel?.trim() ?? '';
  if (
    trimmedRowLabel.length > 0 &&
    trimmedRowLabel.length <= 32 &&
    !/\d/.test(trimmedRowLabel) &&
    !trimmedRowLabel.includes('@')
  ) {
    contextSources.push({ label: trimmedRowLabel, kind: `campo "${trimmedRowLabel}"` });
  }
  if (
    ctx.columnHeader &&
    ctx.columnHeader.trim().length > 0 &&
    ctx.columnHeader.trim().length <= 48
  ) {
    contextSources.push({
      label: ctx.columnHeader.trim(),
      kind: `coluna "${ctx.columnHeader.trim()}"`,
    });
  }
  if (
    ctx.previousBlockText &&
    ctx.previousBlockText.trim().length > 0 &&
    ctx.previousBlockText.trim().length <= 42 &&
    /:$|^(?:cpf|rg|identidade|endere[çc]o|cep|telefone|celular|fone|whatsapp|e-?mail|nota|m[ée]dia|ira|cr|matr[íi]cula|ra|nome(?:\s+completo)?|data\s+de\s+nascimento|nascimento|dados\s+banc[áa]rios|chave\s+pix|diagn[óo]stico)\b/i.test(
      ctx.previousBlockText.trim()
    )
  ) {
    contextSources.push({
      label: ctx.previousBlockText.trim(),
      kind: `rótulo anterior "${ctx.previousBlockText.trim()}"`,
    });
  }

  if (contextSources.length > 0) {
    const trimmed = text.trim();
    const start = text.indexOf(trimmed);
    const end = start + trimmed.length;
    const alreadyCoveredByHigherOrEqual = raw.some(
      (m) => m.start <= start && m.end >= end && m.priority >= 97
    );

    if (!alreadyCoveredByHigherOrEqual && trimmed.length > 0) {
      for (const source of contextSources) {
        let matchedContext = false;
        for (const cp of CONTEXT_PATTERNS) {
          if (cp.headerRegex.test(source.label) && cp.valueValidator(trimmed)) {
            raw.push({
              category: cp.category,
              start,
              end,
              matchedText: trimmed,
              reason: `${cp.reasonPrefix} ${source.kind}`,
              confidence: 'alta',
              priority: 97,
            });
            matchedContext = true;
            break;
          }
        }
        if (matchedContext) break;
      }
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

      // Manual spans / custom terms always win cleanly over auto-detected overlaps
      if (candidate.priority >= 110 && existing.priority < 110) {
        resolved[overlappingIdx] = candidate;
        continue;
      }
      if (existing.priority >= 110 && candidate.priority < 110) {
        continue;
      }

      // Same category: always prefer the wider span so sub-matches (like CEP inside an address) never erase the full span
      if (existing.category === candidate.category) {
        if (candidateLen > existingLen) {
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

export function analyzeDocument(
  doc: ParsedDocument,
  profileId: NormProfileId,
  customTerms: string[] = [],
  manualSpans: ManualRedactionSpan[] = []
): Finding[] {
  const profile = NORM_PROFILES[profileId];
  const defaultSet = new Set<SensitiveCategory>(profile.defaultCategories);
  const findings: Finding[] = [];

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

  let counter = 1;

  for (const section of doc.sections) {
    let previousParagraphText: string | undefined;

    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        const matches = detectInText(block.text, {
          previousBlockText: previousParagraphText,
          customTerms,
          manualSpans: manualByUnit.get(block.id),
        });
        for (const m of matches) {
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
            normCitation: CATEGORY_META[m.category].normCitation,
            reason: m.reason,
            confidence: m.confidence,
            approved: m.priority >= 110 ? true : defaultSet.has(m.category),
            pseudonymTag: getPseudonym(m.category, m.matchedText),
            manualSpanId: m.manualSpanId,
          });
        }
        previousParagraphText = block.text;
      } else if (block.kind === 'table') {
        previousParagraphText = undefined;
        for (const row of block.rows) {
          for (const cell of row) {
            // NEVER skip Row 0 (isHeader) for pattern/custom/manual detection — only skip columnHeader inference on Row 0!
            const matches = detectInText(cell.text, {
              columnHeader: cell.isHeader ? undefined : cell.columnHeader,
              rowLabel: cell.rowLabel,
              customTerms,
              manualSpans: manualByUnit.get(cell.id),
            });
            for (const m of matches) {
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
                normCitation: CATEGORY_META[m.category].normCitation,
                reason: m.reason,
                confidence: m.confidence,
                approved: m.priority >= 110 ? true : defaultSet.has(m.category),
                pseudonymTag: getPseudonym(m.category, m.matchedText),
                manualSpanId: m.manualSpanId,
              });
            }
          }
        }
      }
    }
  }

  return findings;
}

export function formatReplacement(
  finding: Pick<Finding, 'category' | 'matchedText' | 'pseudonymTag'>,
  style: RedactionStyle
): string {
  if (style === 'bar') {
    const length = Math.max(4, Math.min(22, finding.matchedText.length));
    return '█'.repeat(length);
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

export interface AuditReport {
  generatedAt: string;
  sourceFileName: string;
  format: string;
  normProfile: string;
  legalBasis: string;
  redactionStyle: RedactionStyle;
  metadataScrubbed: boolean;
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
  scrubMetadata: boolean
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
