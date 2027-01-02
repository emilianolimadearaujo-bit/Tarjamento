import {
  absorbDiscenteTagTails,
  applyPublicDiscenteFreeTextPostRules,
  LEGAL_REDACTION_CATALOG,
  stripNameAnnotations,
  TAIL_NON_SURNAME_WORDS,
  type DiscenteNamePattern,
  type LegalRedactionCategory,
} from '../utils/legalRedactionCatalog';
import { isValidBrCpfDigits } from './patterns';
import type { RedactionProfile } from './redactionTypes';
import {
  classifyCadastralTableLabel,
  findCadastralFormFieldSpans,
  KNOWN_PUBLIC_INSTITUTION_RE,
  MG_AND_STATE_RG_RE,
  SPACED_PAIR_PHONE_RE,
} from '../utils/wordCadastralRules';

// ---------------------------------------------------------------------------
// 1. PADRÕES DE DETECÇÃO PARA TEXTO LIVRE DE PARÁGRAFOS (CORE PURO, SEM OOXML/ZIP)
// ---------------------------------------------------------------------------

export const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
export const INCOMPLETE_EMAIL_RE =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:gmail|hotmail|yahoo|outlook|live|msn|uol|bol|ig|terra|oi|globo|uai)(?![A-Za-z0-9.-])/gi;
const MAILTO_URI_RE = /mailto:[^\s"'<>]+/gi;

// CPFs formatados (000.000.000-00), precedidos por rótulo "CPF" (sem duplicar "CPF: CPF:") ou 11 dígitos limpos válidos
export const CPF_FORMATTED_RE = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g;
const CPF_LABELED_RE =
  /\b(C\.?P\.?F\.?\s*(?:n[º°.]*)?\s*[:\-]?\s*)((?:C\.?P\.?F\.?\s*(?:n[º°.]*)?\s*[:\-]?\s*)?\d{3}\.?\d{3}\.?\d{3}[-\s]?\d{2})\b/gi;
const CPF_BARE_11_RE = /(?<!\d)\d{11}(?!\d)/g;

// RGs com rótulo explícito ou padrão MG (M.XXXXXXX / M-X.XXX.XXX / MG-XX.XXX.XXX) e estaduais
const RG_LABELED_RE =
  /\b(R\.?G\.?\s*(?:n[º°.]*)?\s*[:\-]?\s*|Identidade\s*(?:n[º°.]*)?\s*[:\-]?\s*|CI\s*[:\-]\s*)((?:(?:[A-Z]{2}|M)[-.\s]?)?\d{1,2}\.?\d{3}\.?\d{3}(?:-[\dXx])?|\d{6,10}(?:-[\dXx])?)\b/gi;
const RG_UF_PREFIX_RE = MG_AND_STATE_RG_RE;

// NIS / PIS / PASEP (rotulado ou formato canônico 000.00000.00-0)
const NIS_LABELED_RE =
  /\b((?:PIS\s*\/\s*PASEP|PASEP\s*\/\s*PIS|NIS|PIS|PASEP|NIT)\s*(?:n[º°.]*)?\s*[:\-]?\s*)(\d{3}\.?\d{5}\.?\d{2}[-.]?\d|\d{11})\b/gi;
export const PIS_PASEP_STANDALONE_RE = /\b\d{3}\.\d{5}\.\d{2}-\d\b/g;

// Matrícula / MASP / RA / SIAPE com rótulo explícito
const MATRICULA_LABELED_RE =
  /\b((?:MASP|Matr[íi]cula(?:\s+SIAPE)?|SIAPE|N[º°.]\s*de\s*matr[íi]cula|Registro\s+Acad[êe]mico|R\.?A\.?)\s*(?:n[º°.]*)?\s*[:\-]?\s*)(\d[\d.\-\/]{4,14}\d)\b/gi;

// Campos cadastrais adicionais de formulários FUNDEP/UFMG (MV-DOC-041):
// - "Endereço:" mesmo colado à palavra anterior (ex.: "EndereçoEndereço: RUA ...")
// - "Data Expedição:" / "Data de Emissão:" (com ou sem preposição de/da)
// - "Matricula SIAPE:" / "Matrícula SIAPE:"
const GLUED_ENDERECO_LABELED_RE =
  /(?:Endere[çc]o)?Endere[çc]o(?:\s+(?:Residencial|Domiciliar|Pessoal|Completo))?\s*:\s*/gi;
const DATA_EXPEDICAO_LABELED_RE =
  /\b(Data\s*(?:de|da)?\s*(?:Expedi[çc][ãa]o|Emiss[ãa]o)\s*:\s*)([^\r\n|]+)/gi;
const MATRICULA_SIAPE_LABELED_RE =
  /\b(Matr[íi]cula(?:\s+SIAPE)?\s*:\s*)([^\r\n|]+)/gi;
const EXTRA_DOC_ID_TABLE_LABEL_RE =
  /^(?:Data\s*(?:de|da)?\s*(?:Expedi[çc][ãa]o|Emiss[ãa]o)|Matr[íi]cula(?:\s+SIAPE)?|SIAPE)\s*:?$/i;

// Delimitadores de rótulo inline para impedir captura gulosa em linhas com múltiplos campos (ex.: EndereçoEndereço:, Banco/Agência/Conta antes de Descrição da atividade da bolsa:, 1.3.2 Endereço: antes de 1.3.3 Número de acessos:)
const EXTRA_INLINE_STOP_LABEL_RE =
  /(?<![A-Za-zÀ-Úà-ú])(?:Endere[çc]o(?:\s+(?:Residencial|Domiciliar|Pessoal|Completo))?|N[úu]mero\s+de\s+acessos|N[úu]mero|N[º°o.]|N\.º|Complemento|Compl\.?|Bairro|Cidade(?:\s*\/\s*(?:Est\.?|Estado|UF))?|Munic[íi]pio(?:\s*\/\s*(?:Est\.?|Estado|UF))?|UF|Estado|C\.?E\.?P\.?|Tel(?:efone)?(?:\(s\)|s)?\.?(?:\s*\/\s*Fax)?|Cel(?:ular)?\.?|Fone|Fax|WhatsApp|Wpp|E-?mail(?:\s+(?:Institucional|Pessoal))?|C\.?P\.?F\.?|R\.?G\.?|Identidade|[ÓO]rg[ãa]o\s+(?:Expedidor|Emissor)|Org\.?\s*(?:Expedidor|Emissor)|Data\s*(?:de|da)?\s*(?:Nasc(?:imento)?\.?|Expedi[çc][ãa]o|Emiss[ãa]o)|Dt\.?\s*Nasc(?:imento)?\.?|Matr[íi]cula(?:\s+SIAPE)?|SIAPE|MASP|Banco|Ag[êe]ncia|Ag\.|Conta(?:\s+(?:Corrente|Poupan[çc]a|Sal[áa]rio))?|C\/C|Opera[çc][ãa]o|Tipo\s+de\s+Conta|Descri[çc][ãa]o(?:\s+d[aeo]s?\s+atividades?(?:\s+d[ae]\s+bolsa)?)?|Atividades?(?:\s+d[ae]\s+bolsa)?|Plano\s+de\s+Trabalho|Local\s+d[ae]s?\s+atividades?|V[íi]nculo\s+Institucional|Dados\s+d[oa](?:\(a\))?\s+Bolsista|Dados\s+Pessoais|Dados\s+Banc[áa]rios|Institui[çc][ãa]o|Unidade|Departamento|Setor|Curso|Projeto|Coordenador(?:a)?|Orientador(?:a)?|Vig[êe]ncia|Per[íi]odo|Valor|Carga\s+Hor[áa]ria|Modalidade|Observa[çc][õo]es|OBS\.?)\s*:/i;
const FINANCIAL_HEADING_STOP_RE =
  /(?<![A-Za-zÀ-Úà-ú])(?:Descri[çc][ãa]o\s+d[aeo]s?\s+atividades?(?:\s+d[ae]\s+bolsa)?|Plano\s+de\s+Trabalho|Local\s+d[ae]s?\s+atividades?|V[íi]nculo\s+Institucional|Dados\s+d[oa](?:\(a\))?\s+Bolsista|Dados\s+Pessoais)(?:\s*:)?/i;
const FINANCIAL_GENERIC_LABEL_STOP_RE = /\s+[A-ZÀ-Ú][A-Za-zÀ-Úà-ú0-9\s\/()º°.\-]{3,52}\s*:/;
const NUMBERED_SUBITEM_STOP_RE =
  /(?:^|\s)\d{1,2}\.\d{1,2}(?:\.\d{1,2})*(?=\s+(?:[A-ZÀ-Úa-zà-ú]|\d+\.\d+)|$)/;
const NUMERO_DE_ACESSOS_RE = /\bN[úu]mero\s+de\s+acessos\s*:/i;
const ENDERECO_LABEL_ONLY_RE = /^(?:Endere[çc]o(?:\s+(?:Residencial|Domiciliar|Pessoal|Completo))?|End\.|Logradouro)\s*:?$/i;

// Endereços residenciais ("Residente à/na/no...", "Endereço Completo:", logradouro + complementos "/ 801", "Bl. 39 Ap. 203", "Bairro ...") e CEP
const RESIDENTE_OR_FULL_ADDRESS_LINE_RE =
  /\b(Residente\s+(?:[àa]|na|no|em)\s+|Endere[çc]o\s+(?:Completo|Residencial|Domiciliar|Pessoal)\s*:\s*)([^\r\n]+)/gi;
const RESIDENTE_INLINE_STOP_LABEL_RE =
  /\b(?:C\.?E\.?P\.?|Bairro|N[úu]mero\s+de\s+acessos|Tel(?:efone)?(?:\(s\)|s)?\.?(?:\s*\/\s*Fax)?|Cel(?:ular)?\.?|Fone|Fax|WhatsApp|Wpp|E-?mail|C\.?P\.?F\.?|R\.?G\.?|Identidade|Data\s*(?:de|da)?\s*(?:Nasc(?:imento)?\.?|Expedi[çc][ãa]o|Emiss[ãa]o)|Banco|Ag[êe]ncia|Conta|Curr[íi]culo\s+Lattes|Lattes)\s*:/i;
const ADDRESS_RE =
  /\b(?:Rua|Av\.?|Avenida|Alameda|Travessa|Pra[çc]a|Estrada|Rodovia)\s+[A-ZÀ-Úa-zà-ú0-9][A-ZÀ-Úa-zà-ú0-9\s.,º°\-]{3,65}?,?\s*(?:n[º°.]?\s*\d{1,5}|\d{1,5})(?:\s*(?:\/\s*\d{1,5}[A-Za-z]?|[-–,/]?\s*(?:apto?\.?|ap\.?|bloco|bl\.?|casa|cs\.?|sala|sl\.?|lote|lt\.?|quadra|qd\.?|bairro|cep)\b[^.;\n]{0,55}))*/gi;
const CEP_LABELED_RE = /\b(C\.?E\.?P\.?\s*[:\-]?\s*)(\d{2}\.?\d{3}\s*[-–—]\s*\d{3})\b/gi;
const CEP_STANDALONE_RE = /(?<!\d)\d{2}\.?\d{3}[-–—]\d{3}(?!\d)/g;
export const CEP_AUDIT_RE = /(?:\bC\.?E\.?P\.?\s*[:\-]?\s*)?(?<!\d)\d{2}\.?\d{3}[-–—]\d{3}(?!\d)/gi;

const PUBLIC_INSTITUTION_CEP_CONTEXT_RE =
  /(?:Av\.?\s*Ant[ôo]nio\s+Carlos\s*,?\s*6627|Campus\s+Pampulha|31\.?270[\-\s]?901|fae\.ufmg\.br|www\.ufmg\.br|\bUFMG\b|\bUEMG\b|\bFAE\s*[-–—\/]\s*UFMG\b|\bUSP\b|\bPUC(?:[-\s]?(?:SP|MG|RJ|PR|RS))?\b|Universidade\s+de\s+S[ãa]o\s+Paulo|Universidade\s+Federal\s+de\s+Minas\s+Gerais|Pontif[íi]cia\s+Universidade\s+Cat[óo]lica|Museu\s+Afro[\s\-]*Brasil(?:eiro)?|Parque\s+do\s+Ibirapuera|Faculdade\s+de\s+Educa[çc][ãa]o|Casa\s+das\s+[ÁA]fricas|Programa\s+A[çc][õo]es\s+Afirmativas\s+na\s+UFMG)/i;

export const PERSONAL_RESIDENTIAL_LINE_SIGNAL_RE =
  /\b(?:Residente\s+(?:[àa]|na|no|em)(?=\s)|Endere[çc]o\s+(?:Completo|Residencial|Domiciliar|Pessoal)\s*:|Resid[êe]ncia\s*:|Bairro\s*:|Complemento\s*:)/i;

// Telefones brasileiros (7 a 11 dígitos, inclusive DD-XXXXXXXX "31-99751364", DD-XXXX-XXXX "31-3409-5323", "(31) 9 8877-6655", "31 3224-512", "98441234", "98 76 54 32")
export const PHONE_WITH_DDD_RE =
  /(?<!\d)(?:\+?55[\s.\-]*)?(?:\(0?[1-9]{2}\)[\s.\-]*(?:9[\s.\-]?\d{4}[\s.\-]?\d{4}|9?\d{4}[\s.\-]?\d{3,4}|\d{8,9})|\b0?[1-9]{2}\b[\s.\-]+(?:9[\s.\-]?\d{4}[\s.\-]?\d{4}|9?\d{4}[\s.\-]?\d{3,4}|\d{8,9})|0?[1-9]{2}(?:9\d{8}|[2-9]\d{7}))(?!\d)/g;
export const PHONE_LOCAL_HYPHEN_RE = /(?<!\d)9?\d{3,4}-\d{4}(?!\d)/g;
export const PHONE_8_9_BARE_RE = /(?<!\d)[2-9]\d{7,8}(?!\d)/g;
const PHONE_7_TO_11_LABELED_RE =
  /\b((?:tel(?:efone)?(?:\(s\)|s)?\.?(?:\s*\/\s*fax|\s+(?:res(?:idencial)?\.?|com(?:ercial)?\.?|cel(?:ular)?\.?|trabalho|pessoal))?|cel(?:ular)?\.?|fone|fax|whatsapp|wpp|zap|contato|trabalho|resid[êe]ncia)\s*[:\-]?\s*)((?:\+?55[\s.\-]*)?(?:\(?0?\d{2}\)?[\s.\-]+)?(?:\d{2}[\s.\-]\d{2}[\s.\-]\d{2}[\s.\-]\d{2}|(?:9[\s.\-]?)?\d{3,5}[\s.\-]?\d{3,4}|\d{8,9})(?:\s*(?:\([a-zà-ú.]{2,12}\))?\s*(?:[\/;,e\-–—]|\bou\b)\s*(?:\(?0?\d{2}\)?[\s.\-]+)?(?:\d{2}[\s.\-]\d{2}[\s.\-]\d{2}[\s.\-]\d{2}|(?:9[\s.\-]?)?\d{3,5}[\s.\-]?\d{3,4}|\d{8,9}))*)/gi;

// Ancorado no fim do trecho anterior para evitar que "FAE/UFMG" no início da frase isente celular de discente adiante
const INSTITUTIONAL_PHONE_CTX_RE =
  /(?:tel(?:efone)?\.?\s*institucional(?:\s+[A-ZÀ-Úa-zà-ú0-9\/.\-]{2,24})?|secretaria(?:\s+(?:municipal|estadual|de\s+educa[çc][ãa]o|acad[êe]mica|de\s+sa[úu]de))?|prefeitura(?:\s+de\s+[A-Za-zÀ-Úà-ú\s]{2,24})?|\bSME\b|\bUFMG\b|\bUEMG\b|\bFAE(?:\s*[\/-]\s*UFMG)?\b|\bMEC\b|Universidade\s+de\s+S[ãa]o\s+Paulo|Pontif[íi]cia\s+Universidade\s+Cat[óo]lica|Museu\s+Afro[\s\-]*Brasil(?:eiro)?|Parque\s+do\s+Ibirapuera|Faculdade\s+de\s+Educa[çc][ãa]o|Casa\s+das\s+[ÁA]fricas|reitoria|pr[óo]-reitoria|coordena[çc][ãa]o\s+geral|central\s+de\s+atendimento|ouvidoria|0800)(?:\s*[-–—\/:,]?\s*(?:tel(?:efone)?s?\.?|fone|fax|ramal|contato))?\s*[:#\-–—]?\s*(?:\(?0?[1-9]{2}\)?[\s.\-]+)?$/i;

export const DOCX_MINOR_SIGNAL_RE = /\bmenor\s+de\b|\b1[0-7]\s*anos\b|\b[1-9]\s*anos\b/i;
export const DOCENTE_TITLE_PREFIX_RE =
  /^(?:Prof(?:a|ª)?\.?|Professor(?:a)?|Dr(?:a|ª)?\.?|Coord(?:enador(?:a)?)?\.?)\b/i;
export const BLANK_CELL_RE =
  /^(?:[\s\u00A0\u2000-\u200B_\-—–―─═=.\/|•\uFF3F]+|n\/a|nao\s+informado|n[ãa]o\s+informado|nao\s+possui|n[ãa]o\s+possui|nao\s+consta|n[ãa]o\s+consta|sem\s+informa[çc][ãa]o|\[OCULTADO:.*)$/i;
export const TABLE_SUMMARY_ROW_RE = /^(?:TOTAL|SUBTOTAL|SOMA|RESUMO)\b/i;

// Contexto de endereço para restringir "Número:" / "Nº:" (evitando falsos positivos como "Professores (número: 12)")
const NUMERO_FIELD_LABEL_RE = /^(?:N[úu]mero|N[º°o.]|N\.º)\s*:?$/i;
export const ADDRESS_PRECEDING_CONTEXT_RE =
  /(?:Endere[çc]o|Logradouro|Residente\s+(?:[àa]|na|no|em)\b)/i;
const ADDRESS_FOLLOWING_CONTEXT_RE =
  /(?<![A-Za-zÀ-Úà-ú])(?:Bairro|Complemento|Compl\.?|C\.?E\.?P\.?)\s*[:\-]?/i;

// URLs pessoais de discentes (Lattes, ORCID, Escavador, redes sociais, WhatsApp)
const PERSONAL_PROFILE_URL_RE =
  /https?:\/\/(?:www\.)?(?:lattes\.cnpq\.br\/[^\s"'<>)\]]+|buscatextual\.cnpq\.br\/[^\s"'<>)\]]+|orcid\.org\/[\d\-X]+|escavador\.com\/sobre\/[^\s"'<>)\]]+|linkedin\.com\/in\/[^\s"'<>)\]]+|(?:instagram|facebook)\.com\/[^\s"'<>)\]]+|wa\.me\/\d+|api\.whatsapp\.com\/[^\s"'<>)\]]+)/gi;
export const LATTES_URL_RE = /^https?:\/\/(?:www\.)?(?:lattes|buscatextual)\.cnpq\.br\//i;
const DOCENTE_LATTES_CONTEXT_RE =
  /\b(?:Prof(?:a|ª)?\.?|Professor(?:a|es)?|Dr(?:a|ª)?\.?|Coordena[çc][ãa]o|Coordenador(?:a|es)?|Docentes?\s+do\s+Curso|Corpo\s+Docente|Equipe\s+Docente|Orientador(?:a|es)?|Ministrantes?)\b/i;
const DISCENTE_LATTES_CONTEXT_RE =
  /\b(?:Cursistas?|Alun[oa]s?|Discentes?|Bolsistas?|Estudantes?|Egress[oa]s?)\b/i;

const INSTITUTIONAL_SAFE_HOSTS = [
  'ufmg.br',
  'uemg.br',
  'gov.br',
  'scielo.br',
  'capes.gov.br',
  'mec.gov.br',
  'periodicos.capes.gov.br',
  'repositorio.ufmg.br',
  'dspace',
  'planalto.gov.br',
  'unesco.org',
];

const PERSONAL_SOCIAL_HOSTS = [
  'lattes.cnpq.br',
  'buscatextual.cnpq.br',
  'orcid.org',
  'escavador.com',
  'linkedin.com/in/',
  'instagram.com',
  'facebook.com',
  'wa.me',
  'api.whatsapp.com',
  'twitter.com',
  'x.com',
];

const VALID_BR_DDDS = new Set([
  '11','12','13','14','15','16','17','18','19',
  '21','22','24','27','28',
  '31','32','33','34','35','37','38',
  '41','42','43','44','45','46','47','48','49',
  '51','53','54','55',
  '61','62','63','64','65','66','67','68','69',
  '71','73','74','75','77','79',
  '81','82','83','84','85','86','87','88','89',
  '91','92','93','94','95','96','97','98','99',
]);

// ---------------------------------------------------------------------------
// 2. UTILITÁRIOS PUROS (NORMALIZAÇÃO, CONTEXTOS E VALIDAÇÃO)
// ---------------------------------------------------------------------------

export function foldAscii(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isYearRange(raw: string): boolean {
  return /^(1[0-9]|20)\d{2}\s*[-–—./]\s*(1[0-9]|20)\d{2}$/.test(raw.trim());
}

/**
 * Determina se um CEP na linha atual pertence legitimamente a um endereço institucional público
 * conhecido (USP, PUC-SP, UFMG, Museu Afro-Brasileiro, Parque do Ibirapuera, Faculdade de Educação,
 * Casa das Áfricas) na própria linha ou no bloco imediatamente anterior — nunca protegendo linhas
 * residenciais ou imediatamente subsequentes a "Residente à ..." / "Endereço Completo:".
 */
export function isInstitutionalCepContext(
  currentText: string,
  previousTexts: string[] = [],
  isFooterPart = false
): boolean {
  if (PERSONAL_RESIDENTIAL_LINE_SIGNAL_RE.test(currentText)) return false;

  const recent = previousTexts.slice(-2);
  const immediatePrev = recent[recent.length - 1] ?? '';
  if (immediatePrev && PERSONAL_RESIDENTIAL_LINE_SIGNAL_RE.test(immediatePrev)) {
    return false;
  }

  if (
    PUBLIC_INSTITUTION_CEP_CONTEXT_RE.test(currentText) &&
    !DOCENTE_TITLE_PREFIX_RE.test(currentText.trim())
  ) {
    return true;
  }

  for (let i = recent.length - 1; i >= 0; i--) {
    const prev = recent[i];
    if (!prev) continue;
    if (PERSONAL_RESIDENTIAL_LINE_SIGNAL_RE.test(prev)) return false;
    if (
      PUBLIC_INSTITUTION_CEP_CONTEXT_RE.test(prev) &&
      !DOCENTE_TITLE_PREFIX_RE.test(prev.trim())
    ) {
      return true;
    }
  }

  if (isFooterPart && /\b31\.?270[-–—\s]?901\b/.test(currentText)) {
    return true;
  }

  return false;
}

export type FormAddressSection = 'default' | 'institutional_block' | 'personal_block';

const INSTITUTIONAL_FORM_SECTION_RE =
  /\b(?:Local\s+d[ae]s?\s+atividades?(?:\s+d[ae]\s+bolsa)?|V[íi]nculo\s+Institucional|Dados\s+Institucionais|Endere[çc]o\s+Institucional)\b/i;

const PERSONAL_FORM_SECTION_RE =
  /\b(?:Dados\s+d[oa](?:\(a\))?\s+(?:Bolsista|Estagi[áa]ri[oa]|Cursista|Benefici[áa]ri[oa]|Candidat[oa])|Dados\s+Pessoais|Dados\s+Cadastrais\s+d[oa](?:\(a\))?\s+Bolsista|Dados\s+Banc[áa]rios|Identifica[çc][ãa]o\s+d[oa](?:\(a\))?\s+Bolsista|Endere[çc]o\s+(?:Residencial|Domiciliar|Pessoal)|Residente\s+(?:[àa]|na|no|em)(?=\s))\b/i;

export function updateFormAddressSection(
  text: string,
  current: FormAddressSection
): FormAddressSection {
  const t = text.trim();
  if (!t) return current;

  const instMatch = INSTITUTIONAL_FORM_SECTION_RE.exec(t);
  const persMatch = PERSONAL_FORM_SECTION_RE.exec(t);

  if (instMatch && persMatch) {
    return instMatch.index > persMatch.index ? 'institutional_block' : 'personal_block';
  }
  if (instMatch) return 'institutional_block';
  if (persMatch) return 'personal_block';
  return current;
}

// Subseções discentes em relatórios MEC (ex.: "- 2 Discentes", "Discentes", "Bolsistas", "Estudantes")
// vs. subseções docentes/entidades ("- 1 Docentes", "- 3 Entidades", "VI.", "VII.")
const DISCENTE_LIST_SECTION_INLINE_START_RE =
  /(?:^|[\s|])[-–—•]\s*\d+\s*[-–—.)]?\s*(?:Discentes?|Bolsistas?|Estudantes?|Alun[oa]s?|Cursistas?)\b/i;
const DISCENTE_LIST_SECTION_HEADING_RE =
  /^\s*(?:[-–—•*]\s*)?(?:(?:\d+(?:\.\d+)*|[IVX]+)\s*[-–—.):]?\s*)?(?:Rela[çc][ãa]o\s+de\s+|Lista\s+de\s+|Quadro\s+de\s+|Equipe\s+de\s+)?(?:Discentes?|Bolsistas?|Estudantes?|Alun[oa]s?|Cursistas?)(?:\s+(?:envolvidos|participantes|atendidos|da\s+equipe|do\s+projeto|bolsistas))?\s*:?(?:\s*$|(?=\s+(?:\d+\s*[.)]\s*)?Nome\s*:))/i;
export const DISCENTE_LIST_SECTION_INLINE_END_RE =
  /(?:^|[\s|])(?:[-–—•]\s*\d+\s*[-–—.)]?\s*(?!(?:Discentes?|Bolsistas?|Estudantes?|Alun[oa]s?|Cursistas?)\b)[A-ZÀ-Ú][A-Za-zÀ-Úà-ú]{2,}|(?:I{1,3}|IV|V|VI{1,3}|IX|X)\.\s+[A-ZÀ-Ú])/;
export const DISCENTE_LIST_SECTION_END_HEADING_RE =
  /^\s*(?:(?:I{1,3}|IV|V|VI{1,3}|IX|X)\s*[.\-–—]\s+\S|(?:[-–—•*]\s*)?(?:(?:\d+(?:\.\d+)*|[IVX]+)\s*[-–—.):]?\s*)?(?:Docentes?|Professores?|Coordenador(?:es|a|as)?|Coordena[çc][ãa]o|Entidades?(?:\s+Parceiras?)?|Parceiros?|Institui[çc][õo]es?|Equipe\s+Docente|Corpo\s+Docente|Dados\s+d[eo]\s+(?:repasse|conv[êe]nio|projeto|institui[çc][ãa]o)|Execu[çc][ãa]o\s+Financeira|Avalia[çc][ãa]o|Considera[çc][õo]es\s+Finais|Conclus[ãa]o|Anexos?)\b)/i;

const DISCENTE_SECTION_INLINE_NOME_RE =
  /((?:\b\d+\s*[.)]\s*)?\bNome(?:\s+Completo)?\s*:\s*)([^\r\n]+?)(?=(?:\s*[-–—;|]\s*|\s+)\b(?:Curso|Per[íi]odo|Endere[çc]o|E-?mail|Atividades?|Telefone|Tel\.?|Fone|Celular|C\.?P\.?F\.?|R\.?G\.?|Matr[íi]cula|Modalidade|Bolsista|Carga\s+Hor[áa]ria|Vig[êe]ncia|Institui[çc][ãa]o|Departamento|Unidade|Setor|Turno|Semestre|Turma|Ano|Titula[çc][ãa]o|Forma[çc][ãa]o)\b\s*:|\s+[-–—]\s+(?=[A-ZÀ-Ú])|\s+\d+\s*[.)]\s*Nome\s*:|\r?\n|$)/gi;

export function updateDiscenteListSection(text: string, current: boolean): boolean {
  const t = text.trim();
  if (!t) return current;

  const startsInline = DISCENTE_LIST_SECTION_INLINE_START_RE.exec(t);
  const endsInline = DISCENTE_LIST_SECTION_INLINE_END_RE.exec(t);

  if (startsInline && endsInline) {
    return startsInline.index > endsInline.index;
  }
  if (startsInline) return true;
  if (DISCENTE_LIST_SECTION_HEADING_RE.test(t) && t.length <= 120 && !/\b(?:Docentes?|Professores?|Coordenador)/i.test(t)) {
    return true;
  }
  if (DISCENTE_LIST_SECTION_END_HEADING_RE.test(t) || endsInline) {
    return false;
  }
  return current;
}

// Blocos de repasse orçamentário / convênio público (ex.: "II. Dados do repasse de recursos",
// "Ordem Bancária nº", "Conta-corrente: Unica" / "Única") — preservar Banco, Agência e Ordem Bancária
export const PUBLIC_REPASSE_SECTION_START_RE =
  /\b(?:Dados\s+d[eo]\s+repasse(?:\s+de\s+recursos)?|Repasse\s+de\s+recursos|Ordem\s+Banc[áa]ria|Conta[-\s]*corrente\s*:\s*[ÚU]nica\b|Conta\s+[ÚU]nica\s+do\s+Tesouro)\b/i;
const PUBLIC_REPASSE_SECTION_END_RE =
  /^\s*(?:(?:I{3}|IV|V|VI{1,3}|IX|X)\s*[.\-–—]\s+\S|(?:[-–—•]\s*)?\d+\s+(?:Docentes?|Discentes?|Bolsistas?|Estudantes?|Entidades?)\b)|\b(?:Dados\s+d[oa](?:\(a\))?\s+(?:Bolsista|Estagi[áa]ri[oa]|Cursista|Benefici[áa]ri[oa]|Candidat[oa]|Docente|Professor(?:a)?|Prestador(?:a)?)|Dados\s+Pessoais|Dados\s+Cadastrais\s+d[oa]|Dados\s+Banc[áa]rios\s+d[oa]|Identifica[çc][ãa]o\s+d[oa](?:\(a\))?\s+(?:Bolsista|Docente)|Ficha\s+Cadastral|Cadastro\s+de\s+(?:Bolsistas?|Professores?|Docentes?))\b/i;

export function updatePublicRepasseSection(text: string, current: boolean): boolean {
  const t = text.trim();
  if (!t) return current;
  if (PUBLIC_REPASSE_SECTION_START_RE.test(t)) return true;
  if (PUBLIC_REPASSE_SECTION_END_RE.test(t)) return false;
  return current;
}

/**
 * Limita o fim de um valor capturado em ficha cadastral à mesma linha, antes do próximo rótulo
 * inline conhecido e (em campos de endereço) antes de qualquer subitem numerado (ex.: `1.3.3`).
 */
function clampFormFieldValueEnd(
  paragraphText: string,
  start: number,
  end: number,
  isFinancial: boolean,
  stopAtNumberedSubitem = false
): number {
  if (end <= start) return start;
  const raw = paragraphText.slice(start, end);
  let cut = raw.length;

  const brIdx = raw.search(/[\r\n]/);
  if (brIdx >= 0 && brIdx < cut) {
    cut = brIdx;
  }

  const stopMatch = EXTRA_INLINE_STOP_LABEL_RE.exec(raw);
  if (stopMatch && stopMatch.index < cut) {
    cut = stopMatch.index;
  }

  if (stopAtNumberedSubitem) {
    const subitemMatch = NUMBERED_SUBITEM_STOP_RE.exec(raw);
    if (subitemMatch && subitemMatch.index < cut) {
      cut = subitemMatch.index;
    }
  }

  if (isFinancial) {
    const finHeading = FINANCIAL_HEADING_STOP_RE.exec(raw);
    if (finHeading && finHeading.index < cut) {
      cut = finHeading.index;
    }
    const finGeneric = FINANCIAL_GENERIC_LABEL_STOP_RE.exec(raw);
    if (finGeneric && finGeneric.index < cut) {
      cut = finGeneric.index;
    }
  }

  const clamped = raw.slice(0, cut).replace(/(?:\s+[-–—])?[\s,;|]+$/, '');
  if (clamped.trim().length === 0) return start;
  return start + clamped.length;
}

/**
 * Ignora `Endereço:` quando se trata de campo web/eletrônico de publicação (ex.: seguido de
 * `Número de acessos:`, URL pública) ou valor inválido/1 dígito/vazio (`1`, `-`, etc.).
 */
function isInvalidOrWebAddressValue(
  trimmedVal: string,
  trailingSameLine: string,
  nextLineTexts: string[] = []
): boolean {
  if (!trimmedVal) return true;
  if (trimmedVal.length < 3 || /^\d{1,2}$/.test(trimmedVal)) return true;
  if (BLANK_CELL_RE.test(trimmedVal)) return true;
  if (/^(?:eletr[ôo]nic[oa]|de\s+e-?mail)\b/i.test(trimmedVal)) return true;
  if (NUMERO_DE_ACESSOS_RE.test(trailingSameLine)) return true;
  if (nextLineTexts.some((nl) => NUMERO_DE_ACESSOS_RE.test(nl))) return true;
  if (/^(?:https?:\/\/|www\.)/i.test(trimmedVal)) {
    const low = trimmedVal.toLowerCase();
    const isPersonalSocial = PERSONAL_SOCIAL_HOSTS.some((h) => low.includes(h));
    if (!isPersonalSocial) return true;
  }
  return false;
}

/**
 * Restringe o disparo da regra "Número:" / "Nº:" exclusivamente a contexto de endereço
 * (precedido por Endereço/Logradouro/Residente ou seguido de Bairro/Complemento/CEP),
 * ignorando ocorrências como "Professores (número: 12)".
 */
function isNumeroInAddressContext(
  paragraphText: string,
  labelStart: number,
  valStart: number,
  inRecentAddressContext: boolean
): boolean {
  const beforeLabel = paragraphText.slice(0, Math.max(0, labelStart));
  const afterValStart = paragraphText.slice(valStart);
  if (ADDRESS_PRECEDING_CONTEXT_RE.test(beforeLabel)) return true;
  if (ADDRESS_FOLLOWING_CONTEXT_RE.test(afterValStart)) return true;
  if (inRecentAddressContext) {
    const trimmedBefore = beforeLabel.trim();
    if (trimmedBefore.length === 0 || /^[-–—•|:,;\/]+$/.test(trimmedBefore)) {
      return true;
    }
  }
  return false;
}

export function isPlausibleStandaloneCep(raw: string, fullText: string, index: number): boolean {
  const beforeImmediate = fullText.slice(Math.max(0, index - 40), index);
  if (/https?:\/\/\S*$/i.test(beforeImmediate)) return false;
  // Formato com ponto de milhar (XX.XXX-XXX) ou imediatamente precedido por "CEP" é inequívoco
  if (raw.includes('.') || /\bC\.?E\.?P\.?\s*[:\-]?\s*$/i.test(beforeImmediate)) {
    return true;
  }
  const surrounding = fullText.slice(
    Math.max(0, index - 28),
    Math.min(fullText.length, index + raw.length + 12)
  );
  if (
    /\b(?:ISSN|ISBN|DOI|ORCID|Processo|Edital|Portaria|Protocolo|CNPq|CAPES|FAPEMIG|Lei|Decreto|Resolu[çc][ãa]o|Conta|Ag[êe]ncia)\b/i.test(
      surrounding
    )
  ) {
    return false;
  }
  return true;
}

export function isPlausiblePhoneMatch(raw: string, fullText: string, index: number): boolean {
  if (isYearRange(raw)) return false;
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 13) return false;
  // Never confuse a formatted/bare valid CPF or YYYYMMDD date with a phone
  if (digits.length === 11 && isValidBrCpfDigits(digits)) return false;
  if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(raw.trim())) return false;
  // Never match digits inside a URL
  const beforeImmediate = fullText.slice(Math.max(0, index - 40), index);
  if (/https?:\/\/\S*$/i.test(beforeImmediate)) return false;
  const surrounding = fullText.slice(Math.max(0, index - 28), Math.min(fullText.length, index + raw.length + 12));
  if (/\b(?:ISSN|ISBN|DOI|ORCID|Processo|Edital|Portaria|CEP|Lattes|CNPJ|SIAPE|Lei|Decreto|Resolu[çc][ãa]o|Protocolo|Ordem\s+Banc[áa]ria|Conv[êe]nio|Repasse|SIAFI|Banco|Ag[êe]ncia|Conta[-\s]*corrente)\b/i.test(surrounding)) {
    return false;
  }
  if (digits.length >= 10) {
    const ddd = digits.startsWith('55') && digits.length >= 12
      ? digits.slice(2, 4)
      : digits.startsWith('0') && digits.length >= 11
        ? digits.slice(1, 3)
        : digits.slice(0, 2);
    if (!VALID_BR_DDDS.has(ddd)) return false;
  }
  return true;
}

export function isInstitutionalPhoneAt(fullText: string, index: number): boolean {
  const before = fullText.slice(Math.max(0, index - 64), index);
  return INSTITUTIONAL_PHONE_CTX_RE.test(before);
}

export type HorizontalTableColRole =
  | 'discente_name'
  | 'docente_name'
  | 'document_id'
  | 'contact'
  | 'sensitive_data'
  | 'minor_context'
  | 'other';

// ---------------------------------------------------------------------------
// 2.6. DETECÇÃO DE CABEÇALHO DISCENTE EM RELATÓRIOS/FICHAS INDIVIDUAIS (MV-DOC-062)
// ---------------------------------------------------------------------------

const INDIVIDUAL_DISCENTE_CURSO_LINE_RE = /^\s*(?:1\s*[-–—.)]\s*)?Curso\s*:/i;
const INDIVIDUAL_DISCENTE_INTRO_LINE_RE =
  /^\s*(?:a[íi]\s+v[ãa]o\s+(?:os\s+)?meus\s+dados|dados\s+pessoais|meus\s+dados|identifica[çc][ãa]o\s+d[oa]\s+(?:bolsista|discente|estudante|alun[oa]))\s*:?\s*$/i;
const INDIVIDUAL_DISCENTE_HEADER_STOP_RE =
  /\b(?:UFMG|UEMG|MEC|FNDE|FUNDEP|UNIAFRO|PROEX|PRPQ|CENEX|CNPQ|CAPES|FAE|UNIVERSIDADE|FACULDADE|INSTITUTO|DEPARTAMENTO|SECRETARIA|MINIST[EÉ]RIO|RELAT[ÓO]RIO|PROJETO|PROGRAMA|PLANO|TERMO|FICHA|CADASTRO|MONITORAMENTO|CURSO|DISCIPLINA|TURMA|ANEXO|SE[ÇC][ÃA]O|DADOS|ENDERE[ÇC]O|TELEFONE|CONTATO|OBSERVA[ÇC][ÕO]ES|BOLSISTA|DISCENTE|ESTUDANTE|CURSISTA|ALUN[OA]|DOCENTE|PROFESSOR|COORDENA[ÇC][ÃA]O|ATIVIDADES|PER[ÍI]ODO|SEMESTRE|MEUS\s+DADOS|A[ÍI]\s+V[ÃA]O)\b/i;

const CONTEXT_NAME_PARTICLES = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

/**
 * Detecta relatórios/fichas individuais de bolsista/discente (ex.: cabeçalho nominal seguido de
 * `1- Curso:`, `2- Período:`, `Atividades`, etc.), excluindo explicitamente documentos docentes.
 */
export function isIndividualDiscenteFormDocument(
  docPreviewText: string,
  isDocenteDocument: boolean
): boolean {
  if (isDocenteDocument || !docPreviewText) return false;
  const hasCursoField = /(?:^|\s)(?:1\s*[-–—.)]\s*)?Curso\s*:/i.test(docPreviewText);
  if (!hasCursoField) return false;
  return (
    /\b(?:Per[íi]odo|Bolsista|Discente|Estudante|Cursista|Semestre|Turno|Orientador(?:a)?|Atividades|Matr[íi]cula|Modalidade|Bolsa|E-?mail|Telefone|Endere[çc]o|Meus\s+dados|Dados\s+pessoais)\b/i.test(
      docPreviewText
    ) || /(?:^|\s)2\s*[-–—.)]\s*[A-ZÀ-Ý]/i.test(docPreviewText)
  );
}

function isIndividualDiscenteHeaderNameCandidate(
  rawCandidate: string,
  preservedDocenteSet: Set<string>
): boolean {
  const cleaned = rawCandidate.trim().replace(/[\s.,;]+$/, '').trim();
  if (cleaned.length < 5 || cleaned.length > 80) return false;
  if (/[\d:@/?!;()[\]{}<>|\\]/.test(cleaned)) return false;
  if (DOCENTE_TITLE_PREFIX_RE.test(cleaned)) return false;
  if (INDIVIDUAL_DISCENTE_HEADER_STOP_RE.test(cleaned)) return false;
  if (preservedDocenteSet.has(foldAscii(stripNameAnnotations(cleaned)))) return false;

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 8) return false;

  let capitalizedCount = 0;
  for (const tok of tokens) {
    if (!/^[A-ZÀ-Ýa-zà-ÿ'.-]+$/.test(tok)) return false;
    const folded = foldAscii(tok.replace(/\.$/, ''));
    if (CONTEXT_NAME_PARTICLES.has(folded) || /^d['’][a-zà-ÿ]+$/i.test(tok)) {
      continue;
    }
    if (!/^[A-ZÀ-Ý]/.test(tok)) return false;
    capitalizedCount++;
  }
  return capitalizedCount >= 2;
}

export function matchIndividualDiscenteHeaderParagraph(
  paragraphText: string,
  options: {
    isIndividualDiscenteDoc: boolean;
    isLeadParagraph: boolean;
    nextLineTexts: string[];
    isDocenteDocument: boolean;
    preservedDocenteSet: Set<string>;
  }
): {
  kind: 'colon' | 'isolated';
  name: string;
  replaceStart: number;
  replaceEnd: number;
} | null {
  if (options.isDocenteDocument || !paragraphText) return null;
  const trimmed = paragraphText.trim();
  if (trimmed.length < 5 || trimmed.length > 90) return null;

  const next0 = options.nextLineTexts[0]?.trim() ?? '';
  const next1 = options.nextLineTexts[1]?.trim() ?? '';
  const nextLineIsCurso =
    INDIVIDUAL_DISCENTE_CURSO_LINE_RE.test(next0) ||
    (INDIVIDUAL_DISCENTE_INTRO_LINE_RE.test(next0) && INDIVIDUAL_DISCENTE_CURSO_LINE_RE.test(next1));

  // Caso 1: Parágrafo consolidado no formato `^\s*:\s*([A-ZÀ-Ý][^\r\n]{4,80})$`
  // (ex.: `<w:r><w:t>:</w:t></w:r><w:r><w:t>Nome Completo da Bolsista</w:t></w:r>`)
  const colonMatch = paragraphText.match(/^\s*:\s*([A-ZÀ-Ý][^\r\n]{4,80})$/);
  if (
    colonMatch &&
    ((options.isIndividualDiscenteDoc && options.isLeadParagraph) || nextLineIsCurso)
  ) {
    const candidate = colonMatch[1].trim();
    if (isIndividualDiscenteHeaderNameCandidate(candidate, options.preservedDocenteSet)) {
      return {
        kind: 'colon',
        name: candidate,
        replaceStart: 0,
        replaceEnd: paragraphText.length,
      };
    }
  }

  // Caso 2: Nome próprio isolado imediatamente acima de `1- Curso:` / `Curso:`
  if (nextLineIsCurso && isIndividualDiscenteHeaderNameCandidate(trimmed, options.preservedDocenteSet)) {
    const startIdx = paragraphText.indexOf(trimmed);
    return {
      kind: 'isolated',
      name: trimmed,
      replaceStart: startIdx >= 0 ? startIdx : 0,
      replaceEnd: (startIdx >= 0 ? startIdx : 0) + trimmed.length,
    };
  }

  return null;
}

/**
 * Recorta um candidato a nome capturado por contexto (ex.: após "cursista " ou "menor de 16 anos:")
 * removendo partículas ou palavras institucionais/de prosa na cauda.
 */
function trimContextualNameCandidate(rawCandidate: string): string {
  const rawTokens = rawCandidate.trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];

  for (const tok of rawTokens) {
    const cleanFold = foldAscii(tok.replace(/[.,;:()]+$/, ''));
    if (DOCENTE_TITLE_PREFIX_RE.test(tok)) {
      if (kept.length === 0) return '';
      break;
    }
    if (CONTEXT_NAME_PARTICLES.has(cleanFold)) {
      if (kept.length === 0) break;
      kept.push(tok);
      continue;
    }
    if (TAIL_NON_SURNAME_WORDS.has(cleanFold)) {
      break;
    }
    // Rejeita siglas todas em maiúsculas com >= 2 letras (ex.: UFMG, UEMG, MG, UNIAFRO)
    if (/^[A-ZÀ-Ú]{2,}$/.test(tok) && tok.length <= 6) {
      break;
    }
    kept.push(tok);
  }

  while (kept.length > 0 && CONTEXT_NAME_PARTICLES.has(foldAscii(kept[kept.length - 1]))) {
    kept.pop();
  }

  const nonParticles = kept.filter((t) => !CONTEXT_NAME_PARTICLES.has(foldAscii(t)));
  if (nonParticles.length < 2) return '';
  return kept.join(' ');
}

export function isPersonalDiscenteTargetUrl(url: string): boolean {
  const low = url.trim().toLowerCase();
  if (low.startsWith('mailto:')) return true;
  if (PERSONAL_SOCIAL_HOSTS.some((h) => low.includes(h))) return true;
  if (INSTITUTIONAL_SAFE_HOSTS.some((h) => low.includes(h))) return false;
  return false;
}

export type RoleSectionContext = 'docente' | 'discente' | 'unknown';

export function updateRoleSectionContext(text: string, current: RoleSectionContext): RoleSectionContext {
  const trimmed = text.trim();
  if (!trimmed) return current;
  const hasDocente = DOCENTE_LATTES_CONTEXT_RE.test(trimmed);
  const hasDiscente = DISCENTE_LATTES_CONTEXT_RE.test(trimmed);
  if (hasDiscente && !hasDocente) return 'discente';
  if (hasDocente && !hasDiscente) return 'docente';
  if (hasDocente && hasDiscente) {
    // Em títulos como "Coordenação / Docentes do Curso", priorizar docente quando não inicia por discente
    return /^\s*(?:Discentes|Cursistas|Alun[oa]s|Bolsistas|Estudantes|Egress[oa]s)/i.test(trimmed)
      ? 'discente'
      : 'docente';
  }
  return current;
}

export function computeInDocenteLattesContext(
  paragraphText: string,
  recentParagraphs: string[],
  sectionRole: RoleSectionContext,
  isDocenteDocument: boolean,
  preservedDocenteSet: Set<string>
): boolean {
  if (DISCENTE_LATTES_CONTEXT_RE.test(paragraphText)) return false;
  if (DOCENTE_LATTES_CONTEXT_RE.test(paragraphText)) return true;
  if (isDocenteDocument || sectionRole === 'docente') return true;
  for (let i = recentParagraphs.length - 1; i >= 0; i--) {
    const prev = recentParagraphs[i];
    if (DISCENTE_LATTES_CONTEXT_RE.test(prev) && !DOCENTE_LATTES_CONTEXT_RE.test(prev)) {
      return false;
    }
    if (DOCENTE_LATTES_CONTEXT_RE.test(prev)) return true;
    if (preservedDocenteSet.size > 0) {
      const foldedPrev = foldAscii(prev);
      for (const docName of preservedDocenteSet) {
        if (docName.length >= 6 && foldedPrev.includes(docName)) return true;
      }
    }
  }
  return false;
}

function resolveTag(
  category: LegalRedactionCategory,
  mode: 'legal' | 'bar',
  barMask: string
): string {
  return mode === 'bar' ? barMask : LEGAL_REDACTION_CATALOG[category].cellTag;
}

// ---------------------------------------------------------------------------
// 3. MOTOR DE SUBSTITUIÇÃO POR PARÁGRAFO (TEXTO RECONSTRUÍDO)
// ---------------------------------------------------------------------------

export interface ParagraphSpanReplacement {
  start: number;
  end: number;
  replacement: string;
  category: LegalRedactionCategory;
  original: string;
}

function isInsideExistingTag(text: string, start: number, end: number): boolean {
  const openIdx = text.lastIndexOf('[OCULTADO:', start);
  if (openIdx !== -1) {
    const closeIdx = text.indexOf(']', openIdx);
    if (closeIdx !== -1 && end <= closeIdx + 1) return true;
  }
  const listIdx = text.lastIndexOf('[LISTA OCULTADA:', start);
  if (listIdx !== -1) {
    const closeIdx = text.indexOf(']', listIdx);
    if (closeIdx !== -1 && end <= closeIdx + 1) return true;
  }
  return false;
}

function overlapsDocenteName(
  text: string,
  start: number,
  end: number,
  preservedDocenteSet: Set<string>
): boolean {
  if (preservedDocenteSet.size === 0) return false;
  const windowStart = Math.max(0, start - 40);
  const windowEnd = Math.min(text.length, end + 40);
  const windowText = foldAscii(text.slice(windowStart, windowEnd));
  const localStart = start - windowStart;
  const localEnd = end - windowStart;

  for (const docName of preservedDocenteSet) {
    if (docName.length < 5) continue;
    let idx = windowText.indexOf(docName);
    while (idx !== -1) {
      const docEnd = idx + docName.length;
      if (localStart < docEnd && localEnd > idx) return true;
      idx = windowText.indexOf(docName, idx + 1);
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// 1.5. FECHAMENTO E ASSINATURA DISCENTE EM CORRESPONDÊNCIAS DE E-MAIL (MV-DOC-149)
// ---------------------------------------------------------------------------

export const EMAIL_CLOSING_FORMULA_RE =
  /^(?:(?:um\s+)?(?:grande\s+)?abra[çc]os?(?:\s+a\s+tod[oa]s)?|atenciosamente|att\.?|cordialmente|sauda[çc][õo]es(?:\s+[a-zà-öø-ÿ]{2,18})?|(?:muito\s+)?obrigad[oa]s?(?:\s+pel[oa]\s+aten[çc][ãa]o)?|grat[oa]|(?:um\s+)?beijos?|bjs?)[\s,!.:;—–\-]*$/i;

export function isEmailClosingFormula(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 60) return false;
  return EMAIL_CLOSING_FORMULA_RE.test(trimmed);
}

export const EMAIL_SIGNATURE_NON_NAME_WORDS = new Set([
  'ufmg', 'uemg', 'fae', 'laseb', 'uniafro', 'mec', 'cnpq', 'capes', 'fapemig', 'fnde',
  'proex', 'prograd', 'prpq', 'cenex', 'neab', 'sme', 'paa', 'lgpd', 'lai',
  'coordenacao', 'secretaria', 'diretoria', 'reitoria', 'departamento', 'faculdade',
  'universidade', 'escola', 'instituto', 'nucleo', 'programa', 'projeto', 'curso',
  'equipe', 'comissao', 'colegiado', 'camara', 'setor', 'grupo', 'turma', 'acoes',
  'afirmativas', 'afirmacao', 'memoria', 'viva', 'educacao', 'ensino', 'pesquisa',
  'extensao', 'graduacao', 'pos', 'mestrado', 'doutorado', 'aperfeicoamento',
  'anexo', 'anexos', 'segue', 'encaminho', 'envio', 'obrigado', 'obrigada', 'abracos',
  'abraco', 'atenciosamente', 'att', 'cordialmente', 'saudacoes', 'beijos', 'bjs',
  'bom', 'dia', 'boa', 'tarde', 'noite', 'ola', 'oi', 'caro', 'cara', 'prezados', 'prezadas',
  'todos', 'todas', 'tudo', 'bem', 'favor', 'confirmar', 'aguardo', 'retorno', 'contato',
  'belo', 'horizonte', 'minas', 'gerais', 'brasil', 'pampulha', 'campus',
  'telefone', 'email', 'site', 'portal', 'endereco', 'sala', 'bloco',
  'bolsista', 'cursista', 'discente', 'docente', 'professor', 'professora', 'prof', 'profa',
  'coordenador', 'coordenadora', 'orientador', 'orientadora', 'secretario',
  'monitor', 'monitora', 'tutor', 'tutora', 'estagiario', 'estagiaria', 'doutor', 'doutora',
  'forum', 'seminario', 'oficina', 'pro-reitoria', 'proreitoria', 'relacoes', 'etnico',
  'raciais', 'racial', 'afro', 'brasileira', 'historia', 'cultura', 'pedagogia', 'letras',
]);

const SIGNATURE_NAME_PARTICLES = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

/**
 * Detecta assinatura nominal/primeiro nome isolado de discente ao final de e-mail
 * (ex.: parágrafo `Daisy` imediatamente após `Um grande abraço!`, ou primeiro nome do remetente
 * discente isolado como assinatura), preservando docentes, títulos docentes e termos institucionais.
 */
export function matchEmailClosingSignatureParagraph(
  paragraphText: string,
  options: {
    prevParagraphWasEmailClosing: boolean;
    emailDiscenteFirstNames?: Set<string>;
    preservedDocenteSet: Set<string>;
  }
): { replaceStart: number; replaceEnd: number } | null {
  const { prevParagraphWasEmailClosing, emailDiscenteFirstNames, preservedDocenteSet } = options;
  if (!prevParagraphWasEmailClosing && (!emailDiscenteFirstNames || emailDiscenteFirstNames.size === 0)) {
    return null;
  }

  const trimmed = paragraphText.trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 60) return null;
  if (/\d|@|:\/\/|\[OCULTADO:|\[TARJADO:|█/.test(trimmed)) return null;
  if (DOCENTE_TITLE_PREFIX_RE.test(trimmed)) return null;
  if (isEmailClosingFormula(trimmed)) return null;

  // Permite no máximo ponto final opcional (ex.: "Daisy."); rejeita pontuação de frase/lista
  const cleanedBody = trimmed.replace(/\.$/, '').trim();
  if (!cleanedBody || cleanedBody.length < 3) return null;
  if (/[?!;:,.\(\)\[\]\/\\\-–—"'<>]/.test(cleanedBody)) return null;

  const words = cleanedBody.split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 4) return null;

  // Validar estrutura puramente alfabética (partículas apenas no meio de nomes compostos)
  const nonParticleWords: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const f = foldAscii(w);
    if (SIGNATURE_NAME_PARTICLES.has(f)) {
      if (i === 0 || i === words.length - 1) return null;
      continue;
    }
    if (!/^[A-Za-zÀ-ÖØ-öø-ÿ]{2,}(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]{1,})?$/.test(w)) {
      return null;
    }
    if (EMAIL_SIGNATURE_NON_NAME_WORDS.has(f) || TAIL_NON_SURNAME_WORDS.has(f)) {
      return null;
    }
    nonParticleWords.push(w);
  }
  if (nonParticleWords.length < 1) return null;

  const foldedFull = foldAscii(cleanedBody);
  const foldedFirst = foldAscii(nonParticleWords[0]);
  if (words.length === 1 && foldedFirst.length < 3) return null;

  // Nunca tarjar docente preservado (nome completo, primeiro+último ou primeiro nome isolado)
  if (preservedDocenteSet.size > 0) {
    if (preservedDocenteSet.has(foldedFull)) return null;
    const firstLast =
      nonParticleWords.length >= 2
        ? foldAscii(`${nonParticleWords[0]} ${nonParticleWords[nonParticleWords.length - 1]}`)
        : '';
    for (const docName of preservedDocenteSet) {
      if (docName === foldedFull || (words.length >= 2 && docName.includes(foldedFull))) {
        return null;
      }
      const docSig = docName
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !SIGNATURE_NAME_PARTICLES.has(w));
      if (docSig.length === 0) continue;
      if (words.length === 1 && docSig[0] === foldedFirst) {
        return null;
      }
      if (firstLast && docSig.length >= 2 && `${docSig[0]} ${docSig[docSig.length - 1]}` === firstLast) {
        return null;
      }
    }
  }

  const allCapitalizedOrUpper = nonParticleWords.every(
    (w) => /^[A-ZÀ-Ú][a-zà-öø-ÿ]+(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]+)?$/.test(w) || /^[A-ZÀ-Ú]{3,}$/.test(w)
  );
  const matchesKnownDiscenteFirst = Boolean(
    emailDiscenteFirstNames && emailDiscenteFirstNames.has(foldedFirst)
  );

  // Trigger A: imediatamente após fórmula de despedida/fechamento em e-mail
  const triggeredByClosing =
    prevParagraphWasEmailClosing && (allCapitalizedOrUpper || matchesKnownDiscenteFirst);

  // Trigger B: primeiro nome do remetente discente (ou lista de bolsistas) isolado como assinatura (1-2 palavras)
  const triggeredByKnownSenderFirst =
    matchesKnownDiscenteFirst &&
    (words.length === 1 || (words.length === 2 && allCapitalizedOrUpper));

  if (!triggeredByClosing && !triggeredByKnownSenderFirst) return null;

  const replaceStart = paragraphText.indexOf(cleanedBody);
  if (replaceStart < 0) return null;
  return {
    replaceStart,
    replaceEnd: replaceStart + cleanedBody.length,
  };
}

/**
 * Aplica todas as regras de tarjamento (contatos privados, documentos civis, URLs discentes,
 * nomes discentes NFD + absorção de cauda e termos extras) sobre o texto reconstruído de um parágrafo.
 */
export function redactDocxParagraphText(
  paragraphText: string,
  context: {
    profile: RedactionProfile;
    redactionMode: 'legal' | 'bar';
    barMask: string;
    preserveInstitutionalPhones: boolean;
    discentePatterns: DiscenteNamePattern[];
    preservedDocenteSet: Set<string>;
    customTerms: string[];
    isDocenteDocument?: boolean;
    inDocenteLattesContext?: boolean;
    inUfmgFooter?: boolean;
    inInstitutionalCepContext?: boolean;
    inInstitutionalAddressSection?: boolean;
    inRecentAddressContext?: boolean;
    inDiscenteListSection?: boolean;
    inPublicRepasseSection?: boolean;
    isIndividualDiscenteDoc?: boolean;
    isEmailCorrespondenceDoc?: boolean;
    emailDiscenteFirstNames?: Set<string>;
    prevParagraphWasEmailClosing?: boolean;
    isLeadParagraph?: boolean;
    nextLineTexts?: string[];
    tableLabel?: string;
    horizontalColRole?: HorizontalTableColRole;
    rowHasMinorSignal?: boolean;
  }
): {
  redactedText: string;
  replacements: ParagraphSpanReplacement[];
  changed: boolean;
} {
  if (!paragraphText || paragraphText.trim().length === 0) {
    return { redactedText: paragraphText, replacements: [], changed: false };
  }

  const {
    profile,
    redactionMode,
    barMask,
    preserveInstitutionalPhones,
    discentePatterns,
    preservedDocenteSet,
    customTerms,
    isDocenteDocument = false,
    inDocenteLattesContext = false,
    inUfmgFooter = false,
    inInstitutionalCepContext,
    inInstitutionalAddressSection = false,
    inRecentAddressContext = false,
    inDiscenteListSection = false,
    inPublicRepasseSection = false,
    isIndividualDiscenteDoc = false,
    isEmailCorrespondenceDoc = false,
    emailDiscenteFirstNames,
    prevParagraphWasEmailClosing = false,
    isLeadParagraph = false,
    nextLineTexts = [],
    tableLabel,
    horizontalColRole,
    rowHasMinorSignal = false,
  } = context;
  const isPublicRepasseCtx =
    inPublicRepasseSection || PUBLIC_REPASSE_SECTION_START_RE.test(paragraphText);
  const skipCepRedaction =
    inInstitutionalAddressSection ||
    (inInstitutionalCepContext ?? isInstitutionalCepContext(paragraphText, [], false));

  const isPublic = profile === 'PUBLICO_ANONIMIZADO';
  const contactTag = resolveTag('PRIVATE_CONTACT', redactionMode, barMask);
  const docIdTag = resolveTag('SENSITIVE_DOCUMENT_ID', redactionMode, barMask);
  const discenteTag = resolveTag('DISCENTE_IDENTITY', redactionMode, barMask);
  const minorTag = resolveTag('MINOR_PROTECTION', redactionMode, barMask);
  const indirectTag = resolveTag('DISCENTE_INDIRECT_ID', redactionMode, barMask);

  const candidates: Array<ParagraphSpanReplacement & { priority: number }> = [];

  const pushSpan = (
    start: number,
    end: number,
    replacement: string,
    category: LegalRedactionCategory,
    priority: number
  ) => {
    if (end <= start) return;
    if (isInsideExistingTag(paragraphText, start, end)) return;
    candidates.push({
      start,
      end,
      replacement,
      category,
      original: paragraphText.slice(start, end),
      priority,
    });
  };

  // 0.15) Cabeçalho nominal em relatório/ficha individual de discente/bolsista avaliado no texto
  //       consolidado do parágrafo `<w:p>` (ex.: `<w:r><w:t>:</w:t></w:r><w:r><w:t>Nome</w:t></w:r>`
  //       ou nome próprio isolado imediatamente acima de `1- Curso:`)
  if (isPublic && !isDocenteDocument && !horizontalColRole && !tableLabel) {
    const headerMatch = matchIndividualDiscenteHeaderParagraph(paragraphText, {
      isIndividualDiscenteDoc,
      isLeadParagraph,
      nextLineTexts,
      isDocenteDocument,
      preservedDocenteSet,
    });
    if (headerMatch) {
      pushSpan(
        headerMatch.replaceStart,
        headerMatch.replaceEnd,
        headerMatch.kind === 'colon' ? `Nome: ${discenteTag}` : discenteTag,
        'DISCENTE_IDENTITY',
        100
      );
    }
  }

  // 0.18) Assinatura/primeiro nome discente ao final de e-mail (ex.: `Um grande abraço!` -> `Daisy`)
  //       em documentos de correspondência eletrônica (LGPD Art. 12 — prevenção de reidentificação indireta)
  if (isPublic && isEmailCorrespondenceDoc && !isDocenteDocument && !horizontalColRole && !tableLabel) {
    const sigMatch = matchEmailClosingSignatureParagraph(paragraphText, {
      prevParagraphWasEmailClosing,
      emailDiscenteFirstNames,
      preservedDocenteSet,
    });
    if (sigMatch) {
      pushSpan(
        sigMatch.replaceStart,
        sigMatch.replaceEnd,
        discenteTag,
        'DISCENTE_IDENTITY',
        100
      );
    }
  }

  // 0.25) Tarjamento por esquema em tabelas horizontais (listas de presença / cursistas)
  if (horizontalColRole && horizontalColRole !== 'other' && horizontalColRole !== 'minor_context') {
    const trimmed = paragraphText.trim();
    if (trimmed.length > 0 && !BLANK_CELL_RE.test(trimmed)) {
      const tStart = paragraphText.indexOf(trimmed);
      if (horizontalColRole === 'discente_name' && isPublic) {
        const isDocenteCell =
          DOCENTE_TITLE_PREFIX_RE.test(trimmed) ||
          preservedDocenteSet.has(foldAscii(stripNameAnnotations(trimmed)));
        const isSummaryRowCell = TABLE_SUMMARY_ROW_RE.test(trimmed);
        if (!isDocenteCell && !isSummaryRowCell) {
          const cat: LegalRedactionCategory = rowHasMinorSignal
            ? 'MINOR_PROTECTION'
            : 'DISCENTE_IDENTITY';
          pushSpan(
            tStart,
            tStart + trimmed.length,
            rowHasMinorSignal ? minorTag : discenteTag,
            cat,
            100
          );
        }
      } else if (horizontalColRole === 'document_id') {
        pushSpan(tStart, tStart + trimmed.length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 100);
      } else if (horizontalColRole === 'contact') {
        const isInst = preserveInstitutionalPhones && isInstitutionalPhoneAt(paragraphText, tStart);
        if (!isInst) {
          pushSpan(tStart, tStart + trimmed.length, contactTag, 'PRIVATE_CONTACT', 100);
        }
      } else if (horizontalColRole === 'sensitive_data') {
        pushSpan(
          tStart,
          tStart + trimmed.length,
          resolveTag('SENSITIVE_PERSONAL_DATA', redactionMode, barMask),
          'SENSITIVE_PERSONAL_DATA',
          100
        );
      }
    }
  }

  // 0.5) Campos de ficha cadastral (preservando rótulos antes de ":", com Dado Cadastral / Dado Pessoal Sensível para Cor/Raça)
  {
    const formSpans = findCadastralFormFieldSpans(paragraphText, {
      skipAddressAndPhone: inUfmgFooter,
    });
    for (const sp of formSpans) {
      if (inInstitutionalAddressSection && sp.category === 'address') {
        continue;
      }
      if (isPublicRepasseCtx && sp.category === 'financial') {
        continue;
      }
      if (sp.category === 'address' && NUMERO_FIELD_LABEL_RE.test(sp.label.trim())) {
        if (isPublicRepasseCtx) continue;
        const foundIdx = paragraphText.lastIndexOf(sp.label, sp.start);
        const labelStart = foundIdx >= 0 ? foundIdx : Math.max(0, sp.start - sp.label.length - 2);
        if (!isNumeroInAddressContext(paragraphText, labelStart, sp.start, inRecentAddressContext)) {
          continue;
        }
      }
      const clampedEnd = clampFormFieldValueEnd(
        paragraphText,
        sp.start,
        sp.end,
        sp.category === 'financial',
        sp.category === 'address'
      );
      if (clampedEnd <= sp.start) continue;
      if (sp.category === 'address' && ENDERECO_LABEL_ONLY_RE.test(sp.label.trim())) {
        const trimmedVal = paragraphText.slice(sp.start, clampedEnd).trim();
        const trailingSameLine = paragraphText.slice(clampedEnd);
        if (isInvalidOrWebAddressValue(trimmedVal, trailingSameLine, nextLineTexts)) {
          continue;
        }
        const isExplicitPersonalLabel = /\b(?:Residencial|Domiciliar|Pessoal)\b/i.test(sp.label);
        if (!isExplicitPersonalLabel && KNOWN_PUBLIC_INSTITUTION_RE.test(trimmedVal)) {
          continue;
        }
      }
      pushSpan(
        sp.start,
        clampedEnd,
        resolveTag(sp.legalCategory, redactionMode, barMask),
        sp.legalCategory,
        99
      );
    }

    // Endereço: mesmo colado à palavra anterior (ex.: "EndereçoEndereço: RUA ... Número: ...")
    // Limitado estritamente à mesma linha, antes de subitens numerados e ignorando campos web ("Número de acessos:") ou 1 dígito ("1")
    if (!inUfmgFooter && !inInstitutionalAddressSection) {
      const r = new RegExp(GLUED_ENDERECO_LABELED_RE.source, GLUED_ENDERECO_LABELED_RE.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        const valStart = m.index + m[0].length;
        const remainder = paragraphText.slice(valStart);
        const lineEndRel = remainder.search(/[\r\n|]/);
        const lineEnd = lineEndRel >= 0 ? valStart + lineEndRel : paragraphText.length;
        const clampedEnd = clampFormFieldValueEnd(paragraphText, valStart, lineEnd, false, true);
        const trimmedVal = paragraphText.slice(valStart, clampedEnd).trim();
        const trailingSameLine = paragraphText.slice(clampedEnd);
        const isExplicitPersonalLabel = /\b(?:Residencial|Domiciliar|Pessoal)\b/i.test(m[0]);
        if (
          !isInvalidOrWebAddressValue(trimmedVal, trailingSameLine, nextLineTexts) &&
          (isExplicitPersonalLabel || !KNOWN_PUBLIC_INSTITUTION_RE.test(trimmedVal))
        ) {
          pushSpan(valStart, clampedEnd, docIdTag, 'SENSITIVE_DOCUMENT_ID', 99);
        }
      }
    }

    // Data Expedição / Data de Emissão (com ou sem preposição de/da) e Matrícula SIAPE
    for (const re of [DATA_EXPEDICAO_LABELED_RE, MATRICULA_SIAPE_LABELED_RE]) {
      const r = new RegExp(re.source, re.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        const valStart = m.index + m[1].length;
        const clampedEnd = clampFormFieldValueEnd(
          paragraphText,
          valStart,
          valStart + m[2].length,
          false
        );
        const trimmedVal = paragraphText.slice(valStart, clampedEnd).trim();
        if (trimmedVal.length >= 2 && /\d/.test(trimmedVal) && !BLANK_CELL_RE.test(trimmedVal)) {
          pushSpan(valStart, clampedEnd, docIdTag, 'SENSITIVE_DOCUMENT_ID', 99);
        }
      }
    }

    if (
      tableLabel &&
      !horizontalColRole &&
      paragraphText.trim().length > 0 &&
      !BLANK_CELL_RE.test(paragraphText.trim())
    ) {
      const normalizedTableLabel = tableLabel
        .trim()
        .replace(/^\d+(?:\.\d+)*\s*[-–—.)]?\s*/, '')
        .replace(/^(?:Endere[çc]o)+(?=\s*:?$)/i, 'Endereço');
      const isNumeroTableLabel =
        NUMERO_FIELD_LABEL_RE.test(normalizedTableLabel) ||
        /\b(?:N[úu]mero|N[º°o.]|N\.º)\s*:?$/i.test(normalizedTableLabel);
      const isPublicRepasseLabel =
        isPublicRepasseCtx && PUBLIC_REPASSE_SECTION_START_RE.test(normalizedTableLabel);
      const tableVerdict =
        isPublicRepasseLabel ||
        (isNumeroTableLabel && (!inRecentAddressContext || isPublicRepasseCtx))
          ? null
          : classifyCadastralTableLabel(normalizedTableLabel, paragraphText);
      const trimmedCell = paragraphText.trim();
      const skipTableAddress =
        tableVerdict?.category === 'address' &&
        ENDERECO_LABEL_ONLY_RE.test(normalizedTableLabel) &&
        (isInvalidOrWebAddressValue(trimmedCell, '', nextLineTexts) ||
          (!/\b(?:Residencial|Domiciliar|Pessoal)\b/i.test(normalizedTableLabel) &&
            KNOWN_PUBLIC_INSTITUTION_RE.test(trimmedCell)));
      if (
        tableVerdict &&
        !(inUfmgFooter && (tableVerdict.category === 'address' || tableVerdict.category === 'contact')) &&
        !(inInstitutionalAddressSection && tableVerdict.category === 'address') &&
        !(isPublicRepasseCtx && tableVerdict.category === 'financial') &&
        !skipTableAddress
      ) {
        const tStart = paragraphText.indexOf(trimmedCell);
        pushSpan(
          tStart,
          tStart + trimmedCell.length,
          resolveTag(tableVerdict.legalCategory, redactionMode, barMask),
          tableVerdict.legalCategory,
          100
        );
      } else if (
        !tableVerdict &&
        inDiscenteListSection &&
        isPublic &&
        /^Nome(?:\s+Completo)?\s*:?$/i.test(normalizedTableLabel)
      ) {
        const isDocenteCell =
          DOCENTE_TITLE_PREFIX_RE.test(trimmedCell) ||
          preservedDocenteSet.has(foldAscii(stripNameAnnotations(trimmedCell)));
        if (!isDocenteCell && !TABLE_SUMMARY_ROW_RE.test(trimmedCell) && trimmedCell.length >= 2) {
          const tStart = paragraphText.indexOf(trimmedCell);
          pushSpan(tStart, tStart + trimmedCell.length, discenteTag, 'DISCENTE_IDENTITY', 100);
        }
      } else if (!tableVerdict && EXTRA_DOC_ID_TABLE_LABEL_RE.test(tableLabel.trim())) {
        if (trimmedCell.length >= 2 && /\d/.test(trimmedCell) && !BLANK_CELL_RE.test(trimmedCell)) {
          const tStart = paragraphText.indexOf(trimmedCell);
          pushSpan(tStart, tStart + trimmedCell.length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 100);
        }
      }
    }
  }

  // 1) Mailto URIs & E-mails completos e incompletos (ex.: usuario@hotmail sem TLD)
  for (const re of [MAILTO_URI_RE, EMAIL_RE, INCOMPLETE_EMAIL_RE]) {
    const r = new RegExp(re.source, re.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      pushSpan(m.index, m.index + m[0].length, contactTag, 'PRIVATE_CONTACT', 100);
    }
  }

  // 2) CPFs (formatados, rotulados ou 11 dígitos limpos matematicamente válidos)
  {
    const r = new RegExp(CPF_FORMATTED_RE.source, CPF_FORMATTED_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      pushSpan(m.index, m.index + m[0].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 98);
    }
  }
  {
    const r = new RegExp(CPF_LABELED_RE.source, CPF_LABELED_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      const valStart = m.index + m[1].length;
      pushSpan(valStart, valStart + m[2].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 99);
    }
  }
  {
    const r = new RegExp(CPF_BARE_11_RE.source, CPF_BARE_11_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      if (!isValidBrCpfDigits(m[0])) continue;
      pushSpan(m.index, m.index + m[0].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 96);
    }
  }

  // 3) RGs (inclusive padrão MG M.XXXXXXX), NIS/PIS/PASEP (rotulado ou avulso), Matrícula/MASP/RA
  for (const re of [RG_LABELED_RE, NIS_LABELED_RE, MATRICULA_LABELED_RE]) {
    const r = new RegExp(re.source, re.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      const valStart = m.index + m[1].length;
      pushSpan(valStart, valStart + m[2].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 95);
    }
  }
  {
    const r = new RegExp(PIS_PASEP_STANDALONE_RE.source, PIS_PASEP_STANDALONE_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      pushSpan(m.index, m.index + m[0].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 96);
    }
  }
  {
    const r = new RegExp(RG_UF_PREFIX_RE.source, RG_UF_PREFIX_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      pushSpan(m.index, m.index + m[0].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 94);
    }
  }

  // 4) Endereços ("Residente à/na/no...", "Endereço Completo:", logradouro + complementos) & CEP global (com/sem ponto de milhar)
  //    Preserva rodapé UFMG, blocos institucionais (Local da atividade / Vínculo Institucional) e instituições públicas conhecidas
  if (!inUfmgFooter && !inInstitutionalAddressSection) {
    {
      const r = new RegExp(
        RESIDENTE_OR_FULL_ADDRESS_LINE_RE.source,
        RESIDENTE_OR_FULL_ADDRESS_LINE_RE.flags
      );
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        const valStart = m.index + m[1].length;
        let tail = m[2];
        const stopMatch = RESIDENTE_INLINE_STOP_LABEL_RE.exec(tail);
        if (stopMatch && stopMatch.index > 0) {
          tail = tail.slice(0, stopMatch.index);
        }
        const subitemStop = NUMBERED_SUBITEM_STOP_RE.exec(tail);
        if (subitemStop && subitemStop.index > 0) {
          tail = tail.slice(0, subitemStop.index);
        }
        const trimmedTail = tail.replace(/[\s,;\-–—]+$/, '');
        if (trimmedTail.trim().length >= 3) {
          pushSpan(
            valStart,
            valStart + trimmedTail.length,
            docIdTag,
            'SENSITIVE_DOCUMENT_ID',
            100
          );
        }
      }
    }
    {
      const r = new RegExp(ADDRESS_RE.source, ADDRESS_RE.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        const snippet = paragraphText.slice(
          Math.max(0, m.index - 40),
          Math.min(paragraphText.length, m.index + m[0].length + 55)
        );
        if (
          /\b(?:UFMG|UEMG|FAE|Campus\s+Pampulha|Reitoria|Minist[ée]rio\s+da\s+Educa[çc][ãa]o)\b/i.test(
            snippet
          ) ||
          KNOWN_PUBLIC_INSTITUTION_RE.test(snippet)
        ) {
          continue;
        }
        pushSpan(m.index, m.index + m[0].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 86);
      }
    }
  }

  // 4.5) CEP global (rotulado ou em texto livre / linha separada): (?:\bCEP\s*:?\s*)?\b\d{2}\.?\d{3}-\d{3}\b
  //      Avaliado de forma dedicada para não ser isentado por "Belo Horizonte - MG - CEP:" em linhas residenciais
  if (!skipCepRedaction) {
    {
      const r = new RegExp(CEP_LABELED_RE.source, CEP_LABELED_RE.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        const valStart = m.index + m[1].length;
        pushSpan(valStart, valStart + m[2].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 96);
      }
    }
    {
      const r = new RegExp(CEP_STANDALONE_RE.source, CEP_STANDALONE_RE.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        if (!isPlausibleStandaloneCep(m[0], paragraphText, m.index)) continue;
        pushSpan(m.index, m.index + m[0].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 93);
      }
    }
  }

  // 5) Telefones privados (7 a 11 dígitos, inclusive DD-XXXXXXXX "31-99751364", DD-XXXX-XXXX "31-3409-5323", pares espaçados "97 45 95 80")
  if (!inUfmgFooter) {
    {
      const r = new RegExp(PHONE_7_TO_11_LABELED_RE.source, PHONE_7_TO_11_LABELED_RE.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        const valStart = m.index + m[1].length;
        if (preserveInstitutionalPhones && isInstitutionalPhoneAt(paragraphText, valStart)) {
          continue;
        }
        pushSpan(valStart, valStart + m[2].length, contactTag, 'PRIVATE_CONTACT', 94);
      }
    }
    const phoneRegexes = isPublicRepasseCtx
      ? [PHONE_WITH_DDD_RE, SPACED_PAIR_PHONE_RE]
      : [PHONE_WITH_DDD_RE, PHONE_LOCAL_HYPHEN_RE, SPACED_PAIR_PHONE_RE, PHONE_8_9_BARE_RE];
    for (const re of phoneRegexes) {
      const r = new RegExp(re.source, re.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        if (!isPlausiblePhoneMatch(m[0], paragraphText, m.index)) continue;
        if (preserveInstitutionalPhones && isInstitutionalPhoneAt(paragraphText, m.index)) {
          continue;
        }
        pushSpan(m.index, m.index + m[0].length, contactTag, 'PRIVATE_CONTACT', 88);
      }
    }
  }

  // 6) URLs pessoais de discentes no perfil público (preservando Currículo Lattes público de docentes/coordenadores)
  if (isPublic) {
    const r = new RegExp(PERSONAL_PROFILE_URL_RE.source, PERSONAL_PROFILE_URL_RE.flags);
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      const matchedUrl = m[0];
      const nearText = foldAscii(
        paragraphText.slice(
          Math.max(0, m.index - 80),
          Math.min(paragraphText.length, m.index + matchedUrl.length + 40)
        )
      );
      let belongsToPreservedDocente = false;
      for (const docName of preservedDocenteSet) {
        if (docName.length >= 6 && nearText.includes(docName)) {
          belongsToPreservedDocente = true;
          break;
        }
      }
      if (belongsToPreservedDocente) continue;
      if (
        LATTES_URL_RE.test(matchedUrl) &&
        !DISCENTE_LATTES_CONTEXT_RE.test(paragraphText) &&
        (inDocenteLattesContext || DOCENTE_LATTES_CONTEXT_RE.test(paragraphText))
      ) {
        continue;
      }
      pushSpan(m.index, m.index + matchedUrl.length, indirectTag, 'DISCENTE_INDIRECT_ID', 93);
    }
  }

  // 7) Lista auxiliar / auto-coletada de nomes discentes (NFD accent-insensitive) no perfil público
  if (isPublic && discentePatterns.length > 0) {
    for (const pat of discentePatterns) {
      const r = new RegExp(pat.regex.source, pat.regex.flags);
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        if (
          overlapsDocenteName(
            paragraphText,
            m.index,
            m.index + m[0].length,
            preservedDocenteSet
          )
        ) {
          continue;
        }
        // Nunca ocultar nome imediatamente precedido por "Prof." / "Profa." / "Dr." / "Dra."
        const beforeMatch = paragraphText.slice(Math.max(0, m.index - 20), m.index);
        if (/(?:Prof(?:a|ª)?\.?|Professor(?:a)?|Dr(?:a|ª)?\.?)\s+$/i.test(beforeMatch)) {
          continue;
        }
        pushSpan(
          m.index,
          m.index + m[0].length,
          discenteTag,
          'DISCENTE_IDENTITY',
          pat.kind === 'full' ? 97 : 91
        );
      }
    }
  }

  // 7.25) Nomes em listas numeradas/corridas dentro de subseções discentes (ex.: "- 2 Discentes",
  //       "1. Nome: Fulano - Curso: ..."), sem afetar a subseção anterior ("- 1 Docentes")
  if (isPublic) {
    const inlineStartMatch = DISCENTE_LIST_SECTION_INLINE_START_RE.exec(paragraphText);
    const activeInDiscente = inDiscenteListSection || Boolean(inlineStartMatch);
    if (activeInDiscente) {
      const regionStart = inlineStartMatch
        ? inlineStartMatch.index + inlineStartMatch[0].length
        : 0;
      const tailAfterStart = paragraphText.slice(regionStart);
      const inlineEndMatch = DISCENTE_LIST_SECTION_INLINE_END_RE.exec(tailAfterStart);
      const regionEnd = inlineEndMatch
        ? regionStart + inlineEndMatch.index
        : paragraphText.length;

      const r = new RegExp(
        DISCENTE_SECTION_INLINE_NOME_RE.source,
        DISCENTE_SECTION_INLINE_NOME_RE.flags
      );
      let m: RegExpExecArray | null;
      while ((m = r.exec(paragraphText)) !== null) {
        const valStart = m.index + m[1].length;
        if (valStart < regionStart || valStart >= regionEnd) continue;
        const rawCandidate = m[2].replace(/[\s\-–—;,|]+$/, '');
        const trimmedName = rawCandidate.trim();
        if (
          trimmedName.length < 2 ||
          BLANK_CELL_RE.test(trimmedName) ||
          TABLE_SUMMARY_ROW_RE.test(trimmedName) ||
          DOCENTE_TITLE_PREFIX_RE.test(trimmedName)
        ) {
          continue;
        }
        const leadWs = rawCandidate.length - rawCandidate.trimStart().length;
        const spanStart = valStart + leadWs;
        const spanEnd = spanStart + trimmedName.length;
        if (overlapsDocenteName(paragraphText, spanStart, spanEnd, preservedDocenteSet)) {
          continue;
        }
        pushSpan(spanStart, spanEnd, discenteTag, 'DISCENTE_IDENTITY', 99);
      }
    }
  }

  // 7.5) Captura contextual em prosa corrida no perfil público:
  //      - Menor de idade ("menor de 16 anos: Fulano Silva" ou "Fulano Silva (menor de 16 anos)") -> MINOR_PROTECTION
  //      - Discente ("cursista/aluno/aluna/discente/bolsista Fulano de Tal") -> DISCENTE_IDENTITY (exceto Prof./Profa.)
  if (isPublic) {
    const minorAfterLabelRe =
      /\b((?:[Mm]enor|MENOR)(?:\s+de\s+(?:\d{1,2}\s+anos|idade))?(?:\s*,?\s*(?:[Aa]lun[oa]|[Cc]ursista|[Dd]iscente|[Ee]studante|[Jj]ovem|[Aa]dolescente|[Cc]rian[çc]a))?\s*[:\-–—]?\s+)([A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+(?:\s+(?:da|de|do|das|dos|e|[A-ZÀ-Ú]\.|[A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+)){1,5})(?=\s|$|[,.;:!?|)\(\[])/g;
    let mm: RegExpExecArray | null;
    while ((mm = minorAfterLabelRe.exec(paragraphText)) !== null) {
      const valStart = mm.index + mm[1].length;
      const cleanedName = trimContextualNameCandidate(mm[2]);
      if (!cleanedName) continue;
      const valEnd = valStart + cleanedName.length;
      if (overlapsDocenteName(paragraphText, valStart, valEnd, preservedDocenteSet)) continue;
      pushSpan(valStart, valEnd, minorTag, 'MINOR_PROTECTION', 98);
    }

    const minorBeforeParenRe =
      /([A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+(?:\s+(?:da|de|do|das|dos|e|[A-ZÀ-Ú]\.|[A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+)){1,5})(\s*[\(,]\s*(?:menor\s+de\s+(?:\d{1,2}\s+anos|idade)|1[0-7]\s*anos))/g;
    while ((mm = minorBeforeParenRe.exec(paragraphText)) !== null) {
      const beforeMatch = paragraphText.slice(Math.max(0, mm.index - 20), mm.index);
      if (/(?:Prof(?:a|ª)?\.?|Professor(?:a)?|Dr(?:a|ª)?\.?)\s+$/i.test(beforeMatch)) continue;
      const cleanedName = trimContextualNameCandidate(mm[1]);
      if (!cleanedName) continue;
      const valEnd = mm.index + cleanedName.length;
      if (overlapsDocenteName(paragraphText, mm.index, valEnd, preservedDocenteSet)) continue;
      pushSpan(mm.index, valEnd, minorTag, 'MINOR_PROTECTION', 98);
    }

    const discenteRoleContextRe =
      /\b((?:[Cc]ursista|[Aa]lun[oa]|[Dd]iscente|[Bb]olsista|CURSISTA|ALUN[OA]|DISCENTE|BOLSISTA)\s*[:\-]?\s+)([A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+(?:\s+(?:da|de|do|das|dos|e|[A-ZÀ-Ú]\.|[A-ZÀ-Ú][A-Za-zÀ-Úà-ú'’]+)){1,5})(?=\s|$|[,.;:!?|)\(\[])/g;
    let dm: RegExpExecArray | null;
    while ((dm = discenteRoleContextRe.exec(paragraphText)) !== null) {
      const valStart = dm.index + dm[1].length;
      const cleanedName = trimContextualNameCandidate(dm[2]);
      if (!cleanedName) continue;
      const valEnd = valStart + cleanedName.length;
      if (overlapsDocenteName(paragraphText, valStart, valEnd, preservedDocenteSet)) continue;
      const trailingCtx = paragraphText.slice(valEnd, Math.min(paragraphText.length, valEnd + 36));
      const isMinorCtx = DOCX_MINOR_SIGNAL_RE.test(trailingCtx);
      pushSpan(
        valStart,
        valEnd,
        isMinorCtx ? minorTag : discenteTag,
        isMinorCtx ? 'MINOR_PROTECTION' : 'DISCENTE_IDENTITY',
        isMinorCtx ? 98 : 94
      );
    }
  }

  // 8) Termos extras manuais
  for (const rawTerm of customTerms) {
    const term = rawTerm.trim();
    if (term.length < 2) continue;
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r = new RegExp(escaped, 'gi');
    let m: RegExpExecArray | null;
    while ((m = r.exec(paragraphText)) !== null) {
      pushSpan(m.index, m.index + m[0].length, docIdTag, 'SENSITIVE_DOCUMENT_ID', 96);
    }
  }

  // Resolver sobreposições (maior prioridade e maior comprimento vencem)
  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const lenDiff = (b.end - b.start) - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.start - b.start;
  });

  const accepted: ParagraphSpanReplacement[] = [];
  for (const c of candidates) {
    if (accepted.some((a) => c.start < a.end && c.end > a.start)) continue;
    accepted.push({
      start: c.start,
      end: c.end,
      replacement: c.replacement,
      category: c.category,
      original: c.original,
    });
  }
  accepted.sort((a, b) => a.start - b.start);

  let redactedText = paragraphText;
  if (accepted.length > 0) {
    let out = '';
    let cursor = 0;
    for (const rep of accepted) {
      out += paragraphText.slice(cursor, rep.start);
      out += rep.replacement;
      cursor = rep.end;
    }
    out += paragraphText.slice(cursor);
    redactedText = out;
  }

  // 9) Pós-regras públicas (remetente antes de <[OCULTADO: ... Contato Privado]>,
  //    pasta 'XXXX' em Orientações, "Nome completo confirmado na publicação:", absorção de cauda)
  //    Em documentos docentes sem lista auxiliar de discentes, não converter nome de docente em "Identidade Discente".
  if (isPublic && (!isDocenteDocument || discentePatterns.length > 0)) {
    const afterPost = applyPublicDiscenteFreeTextPostRules(
      redactedText,
      discenteTag,
      preservedDocenteSet
    );
    const afterTail = absorbDiscenteTagTails(
      afterPost,
      discenteTag,
      preservedDocenteSet
    );
    if (afterTail !== redactedText) {
      redactedText = afterTail;
    }
  }

  // 9.5) Evitar duplicação de rótulo "CPF: CPF:" antes da etiqueta legal
  redactedText = redactedText.replace(
    /\b(C\.?P\.?F\.?\s*:\s*)(?:C\.?P\.?F\.?\s*[:\-]?\s*)+(?=\[OCULTADO:|\[LISTA OCULTADA:|█)/gi,
    '$1'
  );

  return {
    redactedText,
    replacements: accepted,
    changed: redactedText !== paragraphText,
  };
}
