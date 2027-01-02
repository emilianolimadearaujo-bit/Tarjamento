import type { LegalRedactionCategory } from './legalRedactionCatalog';
import type { SensitiveCategory } from '../engine/types';

export interface CadastralFieldSpan {
  start: number;
  end: number;
  label: string;
  matchedText: string;
  category: SensitiveCategory;
  legalCategory: LegalRedactionCategory;
  reason: string;
}

export interface CadastralFormDetection {
  isCadastralForm: boolean;
  isDocenteForm: boolean;
  matchedSignals: string[];
}

/**
 * Detects whether a Word (.doc / .docx) document belongs to a docente/professor
 * (e.g., "Ficha Cadastral de Professores", "Docente-Santuza-Amorim-Silva") so that
 * cadastral fields and the docente's own name NEVER receive the "Identidade Discente" tag.
 */
export function isDocenteWordDocument(fileName: string, fullText: string): boolean {
  const fileNorm = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/(?:^|[\s_\-.])(?:docente|professor(?:a|es)?|coordenador(?:a|es)?|coordenac)/i.test(fileNorm)) {
    return true;
  }
  const headText = fullText.slice(0, 3500);
  return /(?:ficha\s+cadastral\s+(?:de\s+|d[oa]s?\s+)?(?:professor(?:a|es)?|docentes?)|cadastro\s+de\s+(?:professor(?:a|es)?|docentes?)|ficha\s+cadastral\s*[-–—:]\s*(?:docente|professor)|dados\s+(?:cadastrais\s+)?d[oa]\s+(?:docente|professor(?:a)?))/i.test(
    headText
  );
}

/**
 * Detects whether a document is an Individual Registration Form ("Ficha Cadastral Individual")
 * based on the simultaneous presence of CPF + RG + Banking details (Banco/Agência/Conta) + Address.
 * Used to warn the researcher to keep the document as Acesso Restrito (LAI Art. 31 §1º I).
 */
export function detectIndividualCadastralForm(
  fullText: string,
  fileName = ''
): CadastralFormDetection {
  const isDocenteForm = isDocenteWordDocument(fileName, fullText);
  if (!fullText || fullText.length < 40) {
    return { isCadastralForm: false, isDocenteForm, matchedSignals: [] };
  }

  const matchedSignals: string[] = [];

  const hasCpf =
    /\bC\.?P\.?F\.?\b/i.test(fullText) || /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(fullText);
  if (hasCpf) matchedSignals.push('CPF');

  const hasRg =
    /\b(?:R\.?\s?G\.?|Identidade|Registro\s+Geral|Org\.?\s*Emissor|[ÓO]rg[ãa]o\s+(?:Emissor|Expedidor))\b/i.test(
      fullText
    );
  if (hasRg) matchedSignals.push('RG');

  let bankHits = 0;
  if (/\bBanco\s*[:=\-]?/i.test(fullText)) bankHits++;
  if (/\bAg[êe]ncia\s*[:=\-]?/i.test(fullText)) bankHits++;
  if (/\b(?:Conta(?:\s+Corrente|\s+Poupan[çc]a)?|C\/C)\s*[:=\-]?/i.test(fullText)) bankHits++;
  const hasBank = bankHits >= 2 || /\bDados\s+Banc[áa]rios\b/i.test(fullText);
  if (hasBank) matchedSignals.push('Banco/Agência/Conta');

  const hasAddress = /\b(?:Endere[çc]o|Logradouro|Bairro|C\.?E\.?P\.?)\b/i.test(fullText);
  if (hasAddress) matchedSignals.push('Endereço');

  return {
    isCadastralForm: hasCpf && hasRg && hasBank && hasAddress,
    isDocenteForm,
    matchedSignals,
  };
}

/**
 * Institutional UFMG / FAE / Programa Ações Afirmativas footer signature.
 * Public addresses, CEPs, and institutional phones immediately preceded by these headers
 * (in the same paragraph or in the preceding 1–2 paragraphs) MUST remain visible.
 */
export const UFMG_INSTITUTIONAL_FOOTER_RE =
  /(?:Faculdade\s+de\s+Educa[çc][ãa]o(?:\s*[-–—\/]\s*UFMG)?|Universidade\s+Federal\s+de\s+Minas\s+Gerais|Programa\s+A[çc][õo]es\s+Afirmativas\s+na\s+UFMG|\bFAE\s*[-–—\/]\s*UFMG\b|Campus\s+Pampulha|Av\.?\s*Ant[ôo]nio\s+Carlos\s*,?\s*6627|31270[\-\s]?901)/i;

/**
 * Known public academic and cultural institutions whose public address/landline lines
 * must NOT be redacted as private residential data.
 */
export const KNOWN_PUBLIC_INSTITUTION_RE =
  /(?:Universidade\s+de\s+S[ãa]o\s+Paulo|Pontif[íi]cia\s+Universidade\s+Cat[óo]lica|Museu\s+Afro[\s\-]*Brasil(?:eiro)?|Parque\s+do\s+Ibirapuera|Faculdade\s+de\s+Educa[çc][ãa]o|Casa\s+das\s+[ÁA]fricas)/i;

const PERSONAL_RESIDENTIAL_PREFIX_RE =
  /\b(?:Residente\s+(?:[àa]|na|no|em)\b|Endere[çc]o\s+(?:Residencial|Completo|Domiciliar|Pessoal)\s*:|Resid[êe]ncia\s*:|Celular\s*:|Tel\.?\s*Res(?:idencial)?\s*:|Bairro\s*:|Complemento\s*:|Nome\s+do\s+Pai\s*:|Nome\s+da\s+M[ãa]e\s*:)/i;

const UFMG_FOOTER_LINE_SIGNAL_RE =
  /(?:Av\.?\s*Ant[ôo]nio\s+Carlos\s*,?\s*6627|Campus\s+Pampulha|31270[\-\s]?901|fae\.ufmg\.br|www\.ufmg\.br|Belo\s+Horizonte\s*[-–—\/,]\s*MG\s*[-–—\/,]\s*(?:CEP|Brasil))/i;

const PERSONAL_OR_ATA_BODY_SIGNAL_RE =
  /\b(?:Residente\s+(?:[àa]|na|no|em)\b|Endere[çc]o\s+(?:Residencial|Completo|Domiciliar|Pessoal)|Resid[êe]ncia|Celular|WhatsApp|Tel\.?\s*Res(?:idencial)?|Complemento|Nome\s+do\s+Pai|Nome\s+da\s+M[ãa]e|cursista|alun[oa]|discente|bolsista|menor\s+de|cpf|pis\s*\/\s*pasep)\b|@(?:gmail|hotmail|yahoo|outlook|uol|bol|terra|globo|live|ig)\b/i;

const PERSON_BIO_HEADER_RE =
  /^\s*(?:Prof(?:a|ª)?\.?|Professor(?:a)?|Dr(?:a|ª)?\.?|Nome(?:\s+Completo)?\s*:|Docente\s*:|Coordenador(?:a)?\s*:)/i;

const PERSONAL_MOBILE_PHONE_RE = /(?:\(?0?[1-9]{2}\)?[\s.\-]+)?9\d{3,4}[\s.\-]?\d{4}\b/;

export function isProtectedUfmgFooterContext(
  currentText: string,
  previousTexts: string[] = [],
  isFooterPart = false
): boolean {
  if (PERSONAL_RESIDENTIAL_PREFIX_RE.test(currentText)) return false;
  if (PERSONAL_OR_ATA_BODY_SIGNAL_RE.test(currentText)) return false;
  // Strong institutional footer signal directly on this paragraph (Av. Antônio Carlos 6627, Campus Pampulha, 31270-901)
  if (UFMG_FOOTER_LINE_SIGNAL_RE.test(currentText)) return true;
  // Known public institution directly referenced on this line (USP, PUC, Museu Afro-Brasileiro, Parque do Ibirapuera, Faculdade de Educação, Casa das Áfricas)
  // Guard: never exempt a person's bio line that starts with Prof./Dr. and carries a personal mobile phone
  if (
    KNOWN_PUBLIC_INSTITUTION_RE.test(currentText) &&
    !(PERSON_BIO_HEADER_RE.test(currentText) && PERSONAL_MOBILE_PHONE_RE.test(currentText))
  ) {
    return true;
  }
  // Inside word/footer*.xml, institutional UFMG/FAE header/address/landline text is protected
  if (isFooterPart && UFMG_INSTITUTIONAL_FOOTER_RE.test(currentText)) return true;
  // Immediately following a known public institution header line (non-bio), protect public address/landline/CEP lines
  const immediatePrev = previousTexts[previousTexts.length - 1] ?? '';
  if (
    immediatePrev &&
    KNOWN_PUBLIC_INSTITUTION_RE.test(immediatePrev) &&
    !PERSON_BIO_HEADER_RE.test(immediatePrev) &&
    !PERSONAL_MOBILE_PHONE_RE.test(currentText)
  ) {
    return true;
  }
  // Inside footer parts, protect subsequent lines after UFMG/FAE institutional header
  if (isFooterPart) {
    for (const prev of previousTexts) {
      if (prev && (UFMG_INSTITUTIONAL_FOOTER_RE.test(prev) || KNOWN_PUBLIC_INSTITUTION_RE.test(prev))) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Minas Gerais & Brazilian state-prefixed RG numbers (including single-letter MG prefix "M.1234567",
 * "M-1.234.567", "M 1234567", "MG-12.345.678", "MG 12345678", "SP-12.345.678-9").
 */
export const MG_AND_STATE_RG_RE =
  /\b((?:M[G]?|SP|RJ|BA|RS|PR|SC|PE|CE|DF|GO|ES|PA|PB|RN|AL|SE|PI|MA|MT|MS|RO|RR|AC|AP|TO)[-.\s]?\d{1,2}\.?\d{3}\.?\d{3}(?:[-\/][0-9Xx])?)\b/g;

/**
 * Free-text Brazilian phones written with spaced digit pairs (e.g. "97 45 95 80", "31 97 45 95 80",
 * "(31) 97 45 95 80", "9 97 45 95 80").
 */
export const SPACED_PAIR_PHONE_RE =
  /(?<!\d)((?:\(?0?[1-9]{2}\)?[\s.\-]+)?(?:9[\s.\-]+)?\d{2}[\s.\-]\d{2}[\s.\-]\d{2}[\s.\-]\d{2})(?!\d)/g;

const BLANK_OR_PLACEHOLDER_RE =
  /^(?:[\s_\-—–.\/|•]+|n\/a|nao\s+informado|n[ãa]o\s+informado|nao\s+possui|n[ãa]o\s+possui|nao\s+consta|n[ãa]o\s+consta|sem\s+informa[çc][ãa]o|\[OCULTADO:.*)$/i;

interface CadastralLabelSpec {
  id: string;
  regex: RegExp;
  category: SensitiveCategory;
  legalCategory: LegalRedactionCategory;
  reason: string;
  /** Optional custom value validator/classifier */
  classifyValue?: (
    value: string
  ) => { accept: boolean; category?: SensitiveCategory; legalCategory?: LegalRedactionCategory; reason?: string };
}

const STREET_WORD_RE = /\b(?:rua|av\.?|avenida|alameda|travessa|pra[çc]a|rodovia|estrada|bairro|apto?\.?|casa|bloco)\b/i;

const CADASTRAL_LABELS: CadastralLabelSpec[] = [
  // Sensitive racial/ethnic self-declaration (LGPD Art. 5º II)
  {
    id: 'cor_raca',
    regex: /\b(?:Cor\s*\/\s*Ra[çc]a|Ra[çc]a\s*\/\s*Cor|Cor|Ra[çc]a|Etnia)\s*:/gi,
    category: 'health_sensitive',
    legalCategory: 'SENSITIVE_PERSONAL_DATA',
    reason: 'Autodeclaração de cor/raça (dado pessoal sensível — LGPD Art. 5º II)',
    classifyValue: (val) => {
      const trimmed = val.trim();
      if (!trimmed || BLANK_OR_PLACEHOLDER_RE.test(trimmed)) return { accept: false };
      // If it's a checkbox list "( ) Branca ( ) Preta ...", redact whenever any box is marked
      const hasCheckboxes = /\(\s*[^)]{0,3}\s*\)|\[\s*[^\]]{0,3}\s*\]|[☐☑☒]/.test(trimmed);
      if (hasCheckboxes) {
        const hasMarkedBox =
          /\(\s*[xX×✓✔]\s*\)|\[\s*[xX×✓✔]\s*\]|[☑☒]/.test(trimmed);
        return { accept: hasMarkedBox };
      }
      // Plain text answer (e.g. "Parda", "Preta", "Negra", "Branca", "Indígena", "Amarela")
      return { accept: trimmed.length >= 3 };
    },
  },
  // Labeled phones (Tel., Telefone, Telefones, Telefone(s), Tel./Fax, Celular, Trabalho, Residência, Fone, Fax)
  {
    id: 'tel_label',
    regex:
      /\b(?:Tel(?:efone)?(?:\(s\)|s)?\.?(?:\s*\/\s*Fax|\s+(?:Res(?:idencial)?\.?|Com(?:ercial)?\.?|Cel(?:ular)?\.?|Trabalho|Pessoal|Recado))?|Cel(?:ular)?\.?|Fone|WhatsApp|Wpp|Fax)\s*:/gi,
    category: 'contact',
    legalCategory: 'PRIVATE_CONTACT',
    reason: 'Telefone declarado em campo de ficha cadastral',
    classifyValue: (val) => {
      const digits = val.replace(/\D/g, '');
      return { accept: digits.length >= 7 };
    },
  },
  {
    id: 'trabalho_phone',
    regex: /\bTrabalho\s*:/gi,
    category: 'contact',
    legalCategory: 'PRIVATE_CONTACT',
    reason: 'Telefone de trabalho declarado em ficha cadastral',
    classifyValue: (val) => {
      const digits = val.replace(/\D/g, '');
      return { accept: digits.length >= 7 && digits.length <= 22 };
    },
  },
  {
    id: 'residencia_field',
    regex: /\bResid[êe]ncia\s*:/gi,
    category: 'address',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Telefone ou endereço residencial declarado em ficha cadastral',
    classifyValue: (val) => {
      const trimmed = val.trim();
      if (!trimmed || BLANK_OR_PLACEHOLDER_RE.test(trimmed)) return { accept: false };
      const digits = trimmed.replace(/\D/g, '');
      if (digits.length >= 7 && !STREET_WORD_RE.test(trimmed)) {
        return {
          accept: true,
          category: 'contact',
          legalCategory: 'PRIVATE_CONTACT',
          reason: 'Telefone residencial declarado em ficha cadastral',
        };
      }
      return {
        accept: trimmed.length >= 3,
        category: 'address',
        legalCategory: 'SENSITIVE_DOCUMENT_ID',
        reason: 'Endereço residencial declarado em ficha cadastral',
      };
    },
  },
  // Civil IDs & issuing authority
  {
    id: 'cpf',
    regex: /\bC\.?P\.?F\.?\s*:/gi,
    category: 'cpf',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'CPF declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: (val.match(/\d/g)?.length ?? 0) >= 9 }),
  },
  {
    id: 'rg',
    regex: /\b(?:R\.?\s?G\.?|Registro\s+Geral|C[ée]dula\s+de\s+Identidade|Identidade|C\.?\s?I\.?)\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'RG ou identidade civil declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: (val.match(/\d/g)?.length ?? 0) >= 5 }),
  },
  {
    id: 'org_emissor',
    regex:
      /\b(?:Org\.?\s*(?:Emissor|Expedidor|Exp\.?)|[ÓO]rg[ãa]o\s+(?:Emissor|Expedidor|Exp\.?)|Expedidor|Emissor)\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Órgão emissor do RG declarado em ficha cadastral',
    classifyValue: (val) => {
      const t = val.trim();
      return { accept: t.length >= 2 && !BLANK_OR_PLACEHOLDER_RE.test(t) };
    },
  },
  {
    id: 'titulo_eleitor',
    regex: /\bT[íi]tulo\s+(?:de\s+)?Eleitor(?:al)?\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Título de eleitor declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: (val.match(/\d/g)?.length ?? 0) >= 6 }),
  },
  {
    id: 'zona_eleitoral',
    regex: /\bZona(?:\s+Eleitoral)?\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Zona eleitoral declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 1 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'secao_eleitoral',
    regex: /\bSe[çc][ãa]o(?:\s+Eleitoral)?\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Seção eleitoral declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 1 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'pis_pasep',
    regex: /\b(?:PIS\s*\/\s*PASEP|PASEP\s*\/\s*PIS|PIS|PASEP|NIS|NIT)\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'PIS/PASEP/NIS/NIT declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: (val.match(/\d/g)?.length ?? 0) >= 8 }),
  },
  // Residential address components
  {
    id: 'endereco',
    regex: /\b(?:Endere[çc]o(?:\s+(?:Residencial|Domiciliar|Pessoal|Completo))?|End\.|Logradouro)\s*:/gi,
    category: 'address',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Endereço residencial declarado em ficha cadastral',
    classifyValue: (val) => {
      const t = val.trim();
      return {
        accept:
          t.length >= 3 &&
          !BLANK_OR_PLACEHOLDER_RE.test(t) &&
          !/^(?:eletr[ôo]nic[oa]|de\s+e-?mail)$/i.test(t),
      };
    },
  },
  {
    id: 'numero_endereco',
    regex: /\b(?:N[º°o.]|N\.º|N[úu]mero)\s*:/gi,
    category: 'address',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Número de endereço residencial declarado em ficha cadastral',
    classifyValue: (val) => {
      const t = val.trim();
      return {
        accept:
          t.length >= 1 &&
          t.length <= 24 &&
          !BLANK_OR_PLACEHOLDER_RE.test(t) &&
          (/\d/.test(t) || /^s\/n$/i.test(t)),
      };
    },
  },
  {
    id: 'complemento',
    regex: /\b(?:Complemento|Compl\.)\s*:/gi,
    category: 'address',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Complemento de endereço declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 1 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'bairro',
    regex: /\bBairro\s*:/gi,
    category: 'address',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Bairro residencial declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 2 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'cidade_est',
    regex: /\b(?:Cidade\s*\/\s*(?:Est\.?|Estado|UF)|Munic[íi]pio\s*\/\s*(?:Est\.?|Estado|UF)|Cidade)\s*:/gi,
    category: 'address',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Cidade/Estado residencial declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 2 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'cep',
    regex: /\bC\.?E\.?P\.?\s*:/gi,
    category: 'address',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'CEP residencial declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: (val.match(/\d/g)?.length ?? 0) >= 7 }),
  },
  // Personal civil attributes (NEVER "Identidade Discente"!)
  {
    id: 'data_nascimento',
    regex: /\b(?:Data\s+(?:de\s+)?Nasc(?:imento)?\.?|Dt\.?\s*Nasc(?:imento)?\.?|Nascimento)\s*:/gi,
    category: 'birth_date',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Data de nascimento declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: (val.match(/\d/g)?.length ?? 0) >= 4 }),
  },
  {
    id: 'naturalidade',
    regex: /\bNaturalidade\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Naturalidade declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 2 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'estado_civil',
    regex: /\b(?:Estado\s+Civil|Est\.?\s*Civil)\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Estado civil declarado em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 3 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'sexo',
    regex: /\b(?:Sexo|G[êe]nero)\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Sexo/gênero declarado em ficha cadastral',
    classifyValue: (val) => {
      const trimmed = val.trim();
      if (!trimmed || BLANK_OR_PLACEHOLDER_RE.test(trimmed)) return { accept: false };
      const hasCheckboxes = /\(\s*[^)]{0,3}\s*\)|\[\s*[^\]]{0,3}\s*\]|[☐☑☒]/.test(trimmed);
      if (hasCheckboxes) {
        return { accept: /\(\s*[xX×✓✔]\s*\)|\[\s*[xX×✓✔]\s*\]|[☑☒]/.test(trimmed) };
      }
      return { accept: trimmed.length >= 1 };
    },
  },
  // Banking details (Banco, Agência, Conta)
  {
    id: 'banco',
    regex: /\bBanco\s*:/gi,
    category: 'financial',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Instituição bancária declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 2 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'agencia',
    regex: /\b(?:Ag[êe]ncia|Ag\.)\s*:/gi,
    category: 'financial',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Agência bancária declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 2 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  {
    id: 'conta',
    regex: /\b(?:Conta(?:\s+(?:Corrente|Poupan[çc]a|Sal[áa]rio))?|C\/C|C\.C\.)\s*:/gi,
    category: 'financial',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Conta bancária declarada em ficha cadastral',
    classifyValue: (val) => ({ accept: val.trim().length >= 2 && !BLANK_OR_PLACEHOLDER_RE.test(val) }),
  },
  // Family / Filiação (ALWAYS Dado Cadastral, NEVER Identidade Discente!)
  {
    id: 'filiacao',
    regex: /\b(?:Filia[çc][ãa]o|Nome\s+do\s+Pai|Nome\s+da\s+M[ãa]e|Pai|M[ãa]e)\s*:/gi,
    category: 'rg_doc',
    legalCategory: 'SENSITIVE_DOCUMENT_ID',
    reason: 'Filiação / nome de genitor declarado em ficha cadastral',
    classifyValue: (val) => ({
      accept:
        val.trim().length >= 3 &&
        !BLANK_OR_PLACEHOLDER_RE.test(val) &&
        !/^(?:nome\s+do\s+pai|nome\s+da\s+m[ãa]e|pai|m[ãa]e)$/i.test(val.trim()),
    }),
  },
];

// Auxiliary boundary labels that terminate a preceding field value even if they themselves are NOT redacted
// (e.g. "Nome:", "E-mail:", "Cargo:", "Instituição:", "Titulação:", "Curso:", "Data:")
const AUX_BOUNDARY_LABEL_RE =
  /\b(?:Nome(?:\s+Completo)?|E-?mail(?:\s+Institucional|\s+Pessoal)?|Cargo|Fun[çc][ãa]o|Institui[çc][ãa]o|Titula[çc][ãa]o|Forma[çc][ãa]o|Departamento|Unidade|Curso|Disciplina|V[íi]nculo|SIAPE|MASP|Matr[íi]cula|Data(?:\s+de\s+Expedi[çc][ãa]o|\s+de\s+Emiss[ãa]o)?|UF|Estado|OBS\.?|Observa[çc][õo]es)\s*:/gi;

interface FoundLabelAnchor {
  start: number;
  end: number;
  labelText: string;
  spec: CadastralLabelSpec | null;
}

/**
 * Boundary-aware parser for single- or multi-field cadastral form lines in Word documents.
 * Preserves EVERY field label before ":" (e.g., "Endereço: [OCULTADO: ...]", "Agência: [OCULTADO: ...]")
 * and returns exact value spans to redact.
 */
export function findCadastralFormFieldSpans(
  text: string,
  options: { skipAddressAndPhone?: boolean } = {}
): CadastralFieldSpan[] {
  if (!text || !text.includes(':')) return [];

  const anchors: FoundLabelAnchor[] = [];

  for (const spec of CADASTRAL_LABELS) {
    const re = new RegExp(spec.regex.source, spec.regex.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      anchors.push({
        start: m.index,
        end: m.index + m[0].length,
        labelText: m[0],
        spec,
      });
    }
  }

  {
    const re = new RegExp(AUX_BOUNDARY_LABEL_RE.source, AUX_BOUNDARY_LABEL_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      anchors.push({
        start: m.index,
        end: m.index + m[0].length,
        labelText: m[0],
        spec: null,
      });
    }
  }

  if (anchors.length === 0) return [];

  // Sort by start, preferring longer specific label on same/overlapping span
  anchors.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const aSpec = a.spec ? 1 : 0;
    const bSpec = b.spec ? 1 : 0;
    if (bSpec !== aSpec) return bSpec - aSpec;
    return b.end - b.start - (a.end - a.start);
  });

  const mergedAnchors: FoundLabelAnchor[] = [];
  for (const anc of anchors) {
    const overlap = mergedAnchors.find((k) => anc.start < k.end && anc.end > k.start);
    if (!overlap) {
      mergedAnchors.push(anc);
    }
  }
  mergedAnchors.sort((a, b) => a.start - b.start);

  const results: CadastralFieldSpan[] = [];

  for (let i = 0; i < mergedAnchors.length; i++) {
    const curr = mergedAnchors[i];
    if (!curr.spec) continue;

    // Limit value scan to the start of the next label anchor or newline / pipe
    const nextLimit = i + 1 < mergedAnchors.length ? mergedAnchors[i + 1].start : text.length;
    let rawSlice = text.slice(curr.end, nextLimit);
    const hardStopIdx = rawSlice.search(/[\r\n|]/);
    if (hardStopIdx >= 0) {
      rawSlice = rawSlice.slice(0, hardStopIdx);
    }

    const leadingWs = rawSlice.match(/^\s*/)?.[0].length ?? 0;
    const trimmed = rawSlice.trim().replace(/[\s,;\-–—]+$/, '').trim();
    if (!trimmed) continue;

    const valStart = curr.end + leadingWs;
    const valEnd = valStart + trimmed.length;

    let category = curr.spec.category;
    let legalCategory = curr.spec.legalCategory;
    let reason = curr.spec.reason;

    if (curr.spec.classifyValue) {
      const verdict = curr.spec.classifyValue(trimmed);
      if (!verdict.accept) continue;
      if (verdict.category) category = verdict.category;
      if (verdict.legalCategory) legalCategory = verdict.legalCategory;
      if (verdict.reason) reason = verdict.reason;
    } else if (BLANK_OR_PLACEHOLDER_RE.test(trimmed)) {
      continue;
    }

    if (
      options.skipAddressAndPhone &&
      (category === 'address' || category === 'contact')
    ) {
      continue;
    }

    results.push({
      start: valStart,
      end: valEnd,
      label: curr.labelText.trim(),
      matchedText: text.slice(valStart, valEnd),
      category,
      legalCategory,
      reason,
    });
  }

  return results;
}

/**
 * Classifies a standalone table header or left-column label cell (e.g. "Agência:", "Org. Emissor:",
 * "Cor:", "Bairro:", "Trabalho:") so two-column Word tables redact the adjacent value cell cleanly
 * while preserving the label cell intact.
 */
export function classifyCadastralTableLabel(
  rawLabel: string | undefined,
  cellValue: string
): {
  category: SensitiveCategory;
  legalCategory: LegalRedactionCategory;
  reason: string;
} | null {
  if (!rawLabel || !cellValue) return null;
  const trimmedVal = cellValue.trim();
  if (!trimmedVal || BLANK_OR_PLACEHOLDER_RE.test(trimmedVal)) return null;

  const probe = `${rawLabel.trim().replace(/:?\s*$/, '')}: ${trimmedVal}`;
  const spans = findCadastralFormFieldSpans(probe);
  if (spans.length === 0) return null;

  const first = spans[0];
  return {
    category: first.category,
    legalCategory: first.legalCategory,
    reason: first.reason,
  };
}
