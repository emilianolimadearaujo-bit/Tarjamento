import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import {
  absorbDiscenteTagTails,
  applyPublicDiscenteFreeTextPostRules,
  buildDiscenteNamePatterns,
  DISCENTE_LIST_TRIGGER_HEAD_RE,
  DOCENTE_OR_INSTITUTIONAL_LIST_TRIGGER_RE,
  extractLattesFormulaTarget,
  findExposedSurnameTailAfterTag,
  findNominalSpansBeforeEmailAngle,
  fixSummaryLattesFormula,
  isObservationsColumn,
  LEGAL_REDACTION_CATALOG,
  redactDiscenteNamesInFreeText,
  redactNominalDiscenteListSegment,
  sanitizePublicFilenameBase,
  stripNameAnnotations,
  TAIL_NON_SURNAME_WORDS,
  transformSummaryCoverCell,
  type DiscenteNamePattern,
  type LegalRedactionCategory,
} from './legalRedactionCatalog';
import {
  auditXlsxOoxmlIntegrity,
  ensureXmlDeclaration,
  repackZipCleanArrayBuffer,
  sanitizeXml10,
} from './ooxmlPackaging';

import { computeSha256Hex } from '../core/hash';
import {
  RE_CPF_FORMATTED,
  RE_FULL_EMAIL,
  RE_INCOMPLETE_EMAIL,
  RE_INSTITUTIONAL_PHONE_CONTEXT,
  RE_PHONE_IN_TEXT,
  RE_PROTECTED_NUMBER_CONTEXT,
  RE_RG_STATE,
  RE_URL,
  SIAFI_BUDGET_LABEL_RE,
  STOP_HANDLES,
} from '../core/patterns';
import {
  DEFAULT_FIXED_MASK,
  type AuditIssue,
  type RedactionAuditReport,
  type RedactionOptions,
  type RedactionProfile,
  type RedactionResult,
  type RedactionStyle,
} from '../core/redactionTypes';
import {
  BULK_CCO_SHEET_PATTERNS,
  DISCENTE_IDENTITY_COL_PATTERNS,
  DISCENTE_INDIRECT_ID_COL_PATTERNS,
  DISCENTE_NAME_COL_PATTERNS,
  FULL_CONTACT_COL_PATTERNS,
  INSTITUTIONAL_SHEET_PATTERNS,
  isBulkCcoSheet,
  isDiscenteIdentityColumn,
  isFullContactColumn,
  isProtectedMetadataColumn,
  isSummaryCoverSheet,
  matchesAnyPattern,
  PROTECTED_METADATA_COL_PATTERNS,
} from '../core/spreadsheetRules';

export {
  DEFAULT_FIXED_MASK,
  RE_CPF_FORMATTED,
  RE_FULL_EMAIL,
  RE_INCOMPLETE_EMAIL,
  RE_INSTITUTIONAL_PHONE_CONTEXT,
  RE_PHONE_IN_TEXT,
  RE_PROTECTED_NUMBER_CONTEXT,
  RE_RG_STATE,
  RE_URL,
  SIAFI_BUDGET_LABEL_RE,
  STOP_HANDLES,
  BULK_CCO_SHEET_PATTERNS,
  DISCENTE_IDENTITY_COL_PATTERNS,
  FULL_CONTACT_COL_PATTERNS,
  INSTITUTIONAL_SHEET_PATTERNS,
  PROTECTED_METADATA_COL_PATTERNS,
  isBulkCcoSheet,
  isDiscenteIdentityColumn,
  isFullContactColumn,
  isProtectedMetadataColumn,
  isSummaryCoverSheet,
  matchesAnyPattern,
};
export type {
  AuditIssue,
  RedactionAuditReport,
  RedactionOptions,
  RedactionProfile,
  RedactionResult,
  RedactionStyle,
};
/** Alias mantido para compatibilidade com roteador e testes existentes */
export type XlsxRedactionOptions = RedactionOptions;

// Padrões generalizados de planilhas-formulário (ex.: Plano de Trabalho FNDE, Termo de Cooperação MEC/FNDE TC-1/TC-2)
const FORM_SHEET_SIGNAL_RE =
  /\b(?:DADOS\s+D[OA]\s+[ÓO]RG[ÃA]O|CADASTRO\s+D[OA]\s+[ÓO]RG[ÃA]O|ENTIDADE\s+(?:PROPONENTE|CONCEDENTE|EXECUTOR[AO]?)|TERMO\s+DE\s+COOPERA[ÇC][ÃA]O|PLANO\s+DE\s+TRABALHO|DIRIGENTE\s+D[OA]\s+[ÓO]RG[ÃA]O|REPRESENTANTE\s+LEGAL\s+D[OA]\s+[ÓO]RG[ÃA]O)\b/i;

const FORM_NUMBERED_FIELD_SIGNAL_RE =
  /^\d{1,3}\s*[-–—.)]?\s*(?:CNPJ|RAZ[ÃA]O\s+SOCIAL|CPF|ENDERE[CÇ]O|BAIRRO|CEP|(?:N[ÚU]MERO|N[º°.]?)\s+DA\s+C[ÉE]DULA|C[ÉE]DULA\s+DE\s+IDENTIDADE|IDENTIDADE|RG|DATA\s+(?:D[AE]\s+)?EMISS[ÃA]O|[ÓO]RG[ÃA]O\s+(?:EXPEDIDOR|EMISSOR)|MATR[ÍI]CULA|TELEFONE|FAX|E-?\s*MAIL)\b/i;

const FORM_INSTITUTIONAL_SECTION_RE =
  /\b(?:CADASTRO\s+D[OA]\s+(?:[ÓO]RG[ÃA]O|ENTIDADE)|DADOS\s+D[OA]\s+(?:[ÓO]RG[ÃA]O|ENTIDADE|INSTITUI[ÇC][ÃA]O)|IDENTIFICA[ÇC][ÃA]O\s+D[OA]\s+(?:[ÓO]RG[ÃA]O|ENTIDADE|INSTITUI[ÇC][ÃA]O)|(?:[ÓO]RG[ÃA]O\s+(?:OU\s+)?ENTIDADE|ENTIDADE|[ÓO]RG[ÃA]O)\s+(?:PROPONENTE|CONCEDENTE|EXECUTOR[AO]?))\b/i;

const FORM_PERSONAL_SECTION_RE =
  /\b(?:DIRIGENTE(?:\s+D[OA]\s+(?:[ÓO]RG[ÃA]O|ENTIDADE)(?:\s+OU\s+ENTIDADE)?(?:\s+(?:PROPONENTE|CONCEDENTE|EXECUTOR[AO]?))?)?|REPRESENTANTE\s+LEGAL(?:\s+D[OA]\s+(?:[ÓO]RG[ÃA]O|ENTIDADE)(?:\s+OU\s+ENTIDADE)?(?:\s+(?:PROPONENTE|CONCEDENTE|EXECUTOR[AO]?))?)?|COORDENADOR(?:A)?|DADOS\s+PESSOAIS|BENEFICI[ÁA]RI[OA]|BOLSISTA|IDENTIFICA[ÇC][ÃA]O\s+DO\s+PROPONENTE\s+PESSOA\s+F[ÍI]SICA)\b/i;

const FORM_NEUTRAL_SECTION_RE =
  /\b(?:(?:\d{1,3}\s*[-–—.)]?\s*)?(?:OBJETO(?:\s+E\s+JUSTIFICATIVA)?|JUSTIFICATIVA|DESCRI[ÇC][ÃA]O\s+DO\s+PLANO(?:\s+DE\s+TRABALHO)?|DESCRI[ÇC][ÃA]O\s+DO\s+PROJETO)|DADOS\s+DO\s+PROJETO|IDENTIFICA[ÇC][ÃA]O\s+DO\s+PROJETO|PLANO\s+DE\s+APLICA[ÇC][ÃA]O|CRONOGRAMA\s+DE\s+(?:EXECU[ÇC][ÃA]O|DESEMBOLSO)|OR[ÇC]AMENTO|NATUREZA\s+DA\s+DESPESA|DETALHAMENTO\s+DE\s+DESPESAS|METAS\s+E\s+ETAPAS)\b/i;

/** Rótulos cadastrais verticais (linha r-1) que ocultam o valor da linha r como Dado Cadastral */
const FORM_CADASTRAL_LABEL_RE =
  /^(?:\d{1,3}\s*[-–—.)]?\s*)?(?:CPF|ENDERE[CÇ]O(?:\s+(?:RESIDENCIAL|COMPLETO|PESSOAL))?|BAIRRO(?:\s+OU\s+DISTRITO)?|CEP|(?:N[ÚU]MERO|N[º°.]?)\s+DA\s+C[ÉE]DULA(?:\s+DE\s+IDENTIDADE)?|C[ÉE]DULA(?:\s+DE\s+IDENTIDADE)?|IDENTIDADE|RG|DATA\s+(?:D[AE]\s+)?EMISS[ÃA]O|[ÓO]RG[ÃA]O\s+(?:EXPEDIDOR|EMISSOR)(?:\s*[\/\-]\s*UF)?|(?:N[º°.]?\s*)?MATR[ÍI]CULA(?:\s+(?:SIAPE|FUNCIONAL))?|PIS\s*\/\s*PASEP|CONTA\s+CORRENTE|AG[ÊE]NCIA)\s*:?$/i;

/** Subconjunto estritamente pessoal (nunca pertence a CNPJ de órgão público) */
const FORM_STRICT_PERSONAL_LABEL_RE =
  /^(?:\d{1,3}\s*[-–—.)]?\s*)?(?:CPF|(?:N[ÚU]MERO|N[º°.]?)\s+DA\s+C[ÉE]DULA(?:\s+DE\s+IDENTIDADE)?|C[ÉE]DULA(?:\s+DE\s+IDENTIDADE)?|IDENTIDADE|RG|DATA\s+(?:D[AE]\s+)?EMISS[ÃA]O|[ÓO]RG[ÃA]O\s+(?:EXPEDIDOR|EMISSOR)(?:\s*[\/\-]\s*UF)?|(?:N[º°.]?\s*)?MATR[ÍI]CULA(?:\s+(?:SIAPE|FUNCIONAL))?|PIS\s*\/\s*PASEP)\s*:?$/i;

/** Rótulos de contato verticais (linha r-1) em seção de pessoa física -> Contato Privado */
const FORM_CONTACT_LABEL_RE =
  /^(?:\d{1,3}\s*[-–—.)]?\s*)?(?:(?:\(?DDD\)?\s*[\/\-]?\s*)?(?:TELEFONE(?:\s*[\/\-]\s*FAX)?|FAX|CELULAR|FONE)|E-?\s*MAIL)\s*:?$/i;

const FORM_CEP_LABEL_RE = /^(?:\d{1,3}\s*[-–—.)]?\s*)?CEP\s*:?$/i;
const FORM_EMAIL_LABEL_RE = /^(?:\d{1,3}\s*[-–—.)]?\s*)?E-?\s*MAIL\s*:?$/i;
const RE_RESIDENTIAL_CEP_IN_PERSONAL = /(?<!\d)\d{2}\.?\d{3}[-–—]\d{3}(?!\d)/g;

const PERSONAL_WEBMAIL_DOMAIN_RE =
  /@(?:gmail|hotmail|yahoo|outlook|live|msn|uol|bol|ig|terra|oi|globo|uai|icloud|me|proton|protonmail|zipmail)\./i;

/** E-mails institucionais públicos que permanecem visíveis em formulários oficiais (ex.: reitor@gabi.ufmg.br) */
const PUBLIC_INSTITUTIONAL_EMAIL_DOMAIN_RE =
  /@(?:[A-Za-z0-9-]+\.)*(?:ufmg|uemg|usp|unicamp|unesp|gov|edu|leg|jus|mp)\.br\b/i;

type SheetFormSection = 'none' | 'institutional' | 'personal';


const INSTITUTIONAL_TAIL_WORDS = new Set([
  ...TAIL_NON_SURNAME_WORDS,
  'ufv', 'ufu', 'ufpr', 'ufam', 'ufes', 'ufpb', 'puc', 'unibh', 'univale',
  'sind-ute', 'see-mg', 'doe-mg', 'almg', 'faemg', 'peb', 'fae',
  'resultado', 'concluintes',
]);


// ---------------------------------------------------------------------------
// 3. UTILITÁRIOS DE EXCELJS, TEXTO, ACENTOS E NORMALIZAÇÃO
// ---------------------------------------------------------------------------

type ExcelJsModuleShape = typeof ExcelJS & { default?: typeof ExcelJS };

export function createExcelWorkbook(): ExcelJS.Workbook {
  const mod = ExcelJS as ExcelJsModuleShape;
  const WorkbookCtor = mod.Workbook ?? mod.default?.Workbook;
  if (!WorkbookCtor) {
    throw new Error('Não foi possível inicializar ExcelJS.Workbook no ambiente atual.');
  }
  return new WorkbookCtor();
}

function stripAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function resolveStyle(options: XlsxRedactionOptions): RedactionStyle {
  if (options.style) return options.style;
  if (options.redactionMode === 'bar') return 'CLASSIC_MASK';
  return 'LEGAL_TAG';
}

function getTag(
  category: LegalRedactionCategory,
  style: RedactionStyle,
  customMask?: string
): string {
  if (style === 'CLASSIC_MASK') {
    return customMask ?? DEFAULT_FIXED_MASK;
  }
  return LEGAL_REDACTION_CATALOG[category].cellTag;
}

export function normalizeAsciiFilename(
  originalName: string,
  profile: RedactionProfile
): string {
  const normalized = originalName
    .replace(/\.xlsx$/i, '')
    .replace(/\s*\(\d+\)\s*/g, '')
    .replace(/(?:_tarjado|_publico_anonimizado|_tarjado_interno)+$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_');

  const withoutClassification =
    profile === 'PUBLICO_ANONIMIZADO'
      ? sanitizePublicFilenameBase(normalized)
      : normalized.replace(/^(?:RESTRITO|CONFIDENCIAL|SIGILOSO|PRIVADO)[\s_\-]+/i, '');

  const base = withoutClassification
    .replace(/-{2,}/g, '-')
    .replace(/_+/g, '_')
    .replace(/_-|-_/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '');

  const suffix =
    profile === 'PUBLICO_ANONIMIZADO'
      ? '_publico_anonimizado'
      : '_tarjado_interno';
  return `${base || 'documento'}${suffix}.xlsx`;
}

interface WorksheetMergeIndex {
  slaveAddresses: Set<string>;
  masterSpanByAddress: Map<string, number>;
  masterBySlaveAddress: Map<string, string>;
}

function colLettersToNumber(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n;
}

function colNumberToLetters(col: number): string {
  let n = col;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildWorksheetMergeIndex(ws: ExcelJS.Worksheet): WorksheetMergeIndex {
  const slaveAddresses = new Set<string>();
  const masterSpanByAddress = new Map<string, number>();
  const masterBySlaveAddress = new Map<string, string>();
  const rawMerges = ((ws.model as { merges?: string[] } | undefined)?.merges ?? []) as string[];
  for (const range of rawMerges) {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(range.trim());
    if (!m) continue;
    const c1 = colLettersToNumber(m[1].toUpperCase());
    const r1 = Number(m[2]);
    const c2 = colLettersToNumber(m[3].toUpperCase());
    const r2 = Number(m[4]);
    const startCol = Math.min(c1, c2);
    const endCol = Math.max(c1, c2);
    const startRow = Math.min(r1, r2);
    const endRow = Math.max(r1, r2);
    const masterAddr = `${colNumberToLetters(startCol)}${startRow}`;
    masterSpanByAddress.set(masterAddr, Math.max(1, endCol - startCol + 1));
    for (let r = startRow; r <= endRow; r++) {
      for (let c = startCol; c <= endCol; c++) {
        if (r === startRow && c === startCol) continue;
        const addr = `${colNumberToLetters(c)}${r}`;
        slaveAddresses.add(addr);
        masterBySlaveAddress.set(addr, masterAddr);
      }
    }
  }
  return { slaveAddresses, masterSpanByAddress, masterBySlaveAddress };
}

function isSlaveMergedCell(cell: ExcelJS.Cell, mergeIndex?: WorksheetMergeIndex): boolean {
  if (mergeIndex?.slaveAddresses.has(cell.address.toUpperCase())) return true;
  return Boolean(
    cell.isMerged &&
      cell.master &&
      (cell.master !== cell || cell.master.address !== cell.address)
  );
}

/**
 * Detecta se a aba segue layout de planilha-formulário (Termo de Cooperação, Plano de Trabalho,
 * Cadastro de Órgão/Dirigente, etc.) sem nunca alterar planilhas tabulares como Diretório de Contatos.
 */
function detectFormSheetMode(
  ws: ExcelJS.Worksheet,
  mergeIndex: WorksheetMergeIndex,
  isTabularDataSheet: boolean
): boolean {
  if (isTabularDataSheet) return false;
  let hasFormHeaderSignal = false;
  let numberedLabelsCount = 0;

  ws.eachRow({ includeEmpty: false }, (row) => {
    if (hasFormHeaderSignal && numberedLabelsCount >= 2) return;
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (isSlaveMergedCell(cell, mergeIndex)) return;
      const raw = extractPlainText(cell.value);
      if (!raw) return;
      const clean = raw.replace(/\s+/g, ' ').trim();
      if (!clean) return;
      if (FORM_SHEET_SIGNAL_RE.test(clean)) {
        hasFormHeaderSignal = true;
      }
      if (FORM_NUMBERED_FIELD_SIGNAL_RE.test(clean)) {
        numberedLabelsCount++;
      }
    });
  });

  return hasFormHeaderSignal || numberedLabelsCount >= 2;
}

/**
 * Lê o texto da célula mestre posicionada imediatamente acima (linha r - 1, mesma coluna ou
 * coluna coberta pela mesma mesclagem horizontal), suportando formulários FNDE/MEC com rótulos mesclados.
 */
function getUpperRowMasterLabel(
  ws: ExcelJS.Worksheet,
  rowNumber: number,
  colNumber: number,
  cell?: ExcelJS.Cell,
  mergeIndex?: WorksheetMergeIndex
): string {
  if (rowNumber <= 1) return '';
  const readAt = (r: number, c: number): string => {
    const addr = `${colNumberToLetters(c)}${r}`;
    const mappedMaster = mergeIndex?.masterBySlaveAddress.get(addr);
    const aboveCell = mappedMaster ? ws.getCell(mappedMaster) : ws.getRow(r).getCell(c);
    const masterCell = aboveCell.isMerged && aboveCell.master ? aboveCell.master : aboveCell;
    const raw = extractPlainText(masterCell.value);
    return raw ? raw.replace(/\s+/g, ' ').trim() : '';
  };

  const direct = readAt(rowNumber - 1, colNumber);
  const directIsBareNumber = /^\d{1,3}\s*[-–—.)]?$/.test(direct);
  if (direct && !directIsBareNumber) return direct;

  // Se a célula acima está vazia ou contém apenas o índice numérico (ex.: "16" em A10 e "ENDEREÇO" em B10),
  // busca o rótulo textual nas colunas irmãs do mesmo span horizontal ou na coluna imediatamente adjacente
  const curRow = ws.getRow(rowNumber);
  let found = '';
  const spanWidth = cell ? (mergeIndex?.masterSpanByAddress.get(cell.address.toUpperCase()) ?? 1) : 1;
  if (spanWidth > 1) {
    for (let sibCol = colNumber + 1; sibCol < colNumber + spanWidth; sibCol++) {
      const candidate = readAt(rowNumber - 1, sibCol);
      if (candidate && !/^\d{1,3}\s*[-–—.)]?$/.test(candidate)) {
        found = candidate;
        break;
      }
    }
  }
  if (!found && cell && cell.isMerged) {
    curRow.eachCell({ includeEmpty: true }, (sibling, sibCol) => {
      if (found || sibCol <= colNumber) return;
      if (sibling.isMerged && sibling.master && sibling.master.address === cell.address) {
        const candidate = readAt(rowNumber - 1, sibCol);
        if (candidate && !/^\d{1,3}\s*[-–—.)]?$/.test(candidate)) {
          found = candidate;
        }
      }
    });
  }
  if (!found && directIsBareNumber) {
    const adjacent = readAt(rowNumber - 1, colNumber + 1);
    if (adjacent && !/^\d{1,3}\s*[-–—.)]?$/.test(adjacent)) {
      found = adjacent;
    }
  }
  if (found) {
    return directIsBareNumber ? `${direct} ${found}` : found;
  }

  return direct;
}

function isLikelyFormLabelOrSectionText(text: string): boolean {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  if (/^\[(?:OCULTADO|LISTA OCULTADA):/i.test(clean)) return true;
  if (
    FORM_CADASTRAL_LABEL_RE.test(clean) ||
    FORM_CONTACT_LABEL_RE.test(clean) ||
    FORM_INSTITUTIONAL_SECTION_RE.test(clean) ||
    FORM_PERSONAL_SECTION_RE.test(clean) ||
    FORM_NEUTRAL_SECTION_RE.test(clean)
  ) {
    return true;
  }
  // Evita confundir outro rótulo numerado de formulário (ex.: "15 NOME DO DIRIGENTE", "44 NOME DO REPRESENTANTE LEGAL", "29 CARGO") com valor
  if (/^\d{1,3}\s*[-–—.)]?\s+[A-ZÁÉÍÓÚÃÕÂÊÔÇ]{3,}(?:\s+[A-ZÁÉÍÓÚÃÕÂÊÔÇ\/]{2,})*$/.test(clean)) {
    return true;
  }
  return false;
}

function detectRowFormSectionTransition(
  row: ExcelJS.Row,
  currentSection: SheetFormSection,
  isTabularDataSheet: boolean,
  mergeIndex?: WorksheetMergeIndex
): SheetFormSection {
  if (isTabularDataSheet) return currentSection;
  const texts: string[] = [];
  row.eachCell({ includeEmpty: false }, (c) => {
    if (isSlaveMergedCell(c, mergeIndex)) return;
    const t = extractPlainText(c.value);
    if (t && t.trim()) texts.push(t.replace(/\s+/g, ' ').trim());
  });
  if (texts.length === 0) return currentSection;

  const joined = texts.join(' | ');

  // 1) Blocos neutros (59 OBJETO E JUSTIFICATIVA, 30 JUSTIFICATIVA, DESCRIÇÃO DO PLANO, Orçamento) encerram a seção pessoal
  if (FORM_NEUTRAL_SECTION_RE.test(joined)) return 'none';

  // 2) Seção PESSOA FÍSICA verificada ANTES de institucional, pois títulos oficiais do FNDE/MEC
  //    como "DIRIGENTE DO ÓRGÃO OU ENTIDADE PROPONENTE" ou "REPRESENTANTE LEGAL DO ÓRGÃO EXECUTOR"
  //    contêm ambas as expressões.
  if (
    FORM_PERSONAL_SECTION_RE.test(joined) &&
    !FORM_CADASTRAL_LABEL_RE.test(texts[0] ?? '') &&
    !FORM_CONTACT_LABEL_RE.test(texts[0] ?? '')
  ) {
    return 'personal';
  }

  // 3) Seção INSTITUCIONAL (suporta alternância entre múltiplos blocos na mesma aba, ex.: TC-1 Concedente <-> Executor):
  //    ativa em CADASTRO DO ÓRGÃO, DADOS DO ÓRGÃO, ENTIDADE PROPONENTE / CONCEDENTE / EXECUTOR(A)
  //    quando NÃO acompanhado de DIRIGENTE ou REPRESENTANTE LEGAL, ou em linha "CNPJ | RAZÃO SOCIAL".
  const hasInstitutionalBanner =
    FORM_INSTITUTIONAL_SECTION_RE.test(joined) &&
    !/\b(?:DIRIGENTE|REPRESENTANTE\s+LEGAL)\b/i.test(joined);
  const hasCnpjRazaoRow = /\bCNPJ\b/i.test(joined) && /\bRAZ[ÃA]O\s+SOCIAL\b/i.test(joined);

  if (hasInstitutionalBanner || hasCnpjRazaoRow) {
    return 'institutional';
  }

  return currentSection;
}

function isFormulaValue(
  val: ExcelJS.CellValue
): val is ExcelJS.CellFormulaValue | ExcelJS.CellSharedFormulaValue {
  return (
    typeof val === 'object' &&
    val !== null &&
    ('formula' in val || 'sharedFormula' in val)
  );
}

function isHyperlinkValue(val: ExcelJS.CellValue): val is ExcelJS.CellHyperlinkValue {
  return typeof val === 'object' && val !== null && 'hyperlink' in val;
}

function extractPlainText(val: ExcelJS.CellValue): string | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object') {
    if ('formula' in val || 'sharedFormula' in val) return null;
    if ('hyperlink' in val && 'text' in val) {
      return typeof val.text === 'string'
        ? val.text
        : extractPlainText(val.text as ExcelJS.CellValue);
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text ?? '').join('');
    }
    if ('error' in val) return null;
  }
  return null;
}

function isCellNonEmpty(cell: ExcelJS.Cell, mergeIndex?: WorksheetMergeIndex): boolean {
  if (isSlaveMergedCell(cell, mergeIndex)) return false;
  const val = cell.value;
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (typeof val === 'number' || typeof val === 'boolean' || val instanceof Date) return true;
  if (isFormulaValue(val)) return true;
  if (isHyperlinkValue(val)) {
    const t = extractPlainText(val);
    return Boolean((t && t.trim().length > 0) || val.hyperlink);
  }
  if (typeof val === 'object' && 'richText' in val && Array.isArray(val.richText)) {
    return val.richText.map((r) => r.text ?? '').join('').trim().length > 0;
  }
  return false;
}

function countNonEmptyCells(workbook: ExcelJS.Workbook): number {
  let count = 0;
  workbook.eachSheet((ws) => {
    const mergeIndex = buildWorksheetMergeIndex(ws);
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (isCellNonEmpty(cell, mergeIndex)) count++;
      });
    });
  });
  return count;
}


function toArrayBuffer(input: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (input instanceof ArrayBuffer) return input;
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  return copy.buffer;
}

// ---------------------------------------------------------------------------
// 4. REGRAS DE TEXTO LIVRE E ABSORÇÃO DE CAUDAS NOMINAIS
// ---------------------------------------------------------------------------

function absorbDiscenteNameTails(
  text: string,
  idTag: string,
  preservedDocenteNames: string[]
): string {
  const escapedTag = escapeRegex(idTag);
  const preservedFirstWords = new Set(
    preservedDocenteNames
      .map((n) => stripAccents(n.trim().split(/\s+/)[0] ?? '').toLowerCase())
      .filter(Boolean)
  );

  let out = text;

  // 1) Absorve prenome solto antes da etiqueta quando precedido por "Homônimo "
  out = out.replace(
    new RegExp(
      `(Hom[oô]nim[oa]\\s+)[A-ZÁÉÍÓÚÃÕÂÊÔÇ][a-záéíóúãõâêôç]{2,}\\s+(${escapedTag})`,
      'g'
    ),
    '$1$2'
  );

  // 2) Absorve cauda de iniciais/sobrenomes imediatamente após a etiqueta (sem engolir termos institucionais; aceita apóstrofo como D'Ávila)
  const tailRe = new RegExp(
    `(${escapedTag})((?:\\s+(?:da|de|do|das|dos|[A-ZÁÉÍÓÚÃÕÂÊÔÇ]\\.|[A-ZÁÉÍÓÚÃÕÂÊÔÇ](?:[a-záéíóúãõâêôç]|['’][A-ZÁÉÍÓÚÃÕÂÊÔÇa-záéíóúãõâêôç]){2,}))+)`,
    'g'
  );

  out = out.replace(tailRe, (full, tagPart: string, tailPart: string) => {
    const words = tailPart.trim().split(/\s+/);
    const absorbed: string[] = [];
    const remaining: string[] = [];
    let stop = false;

    for (const w of words) {
      const cleanW = stripAccents(w.replace(/[.,;:()]/g, '')).toLowerCase();
      if (
        !stop &&
        !INSTITUTIONAL_TAIL_WORDS.has(cleanW) &&
        !preservedFirstWords.has(cleanW) &&
        (/^(da|de|do|das|dos)$/i.test(w) ||
          /^[A-ZÁÉÍÓÚÃÕÂÊÔÇ]\.$/.test(w) ||
          /^[A-ZÁÉÍÓÚÃÕÂÊÔÇ]/.test(w))
      ) {
        absorbed.push(w);
      } else {
        stop = true;
        remaining.push(w);
      }
    }

    while (
      absorbed.length > 0 &&
      /^(da|de|do|das|dos)$/i.test(absorbed[absorbed.length - 1])
    ) {
      remaining.unshift(absorbed.pop()!);
    }

    if (absorbed.length === 0) return full;
    return remaining.length > 0 ? `${tagPart} ${remaining.join(' ')}` : tagPart;
  });

  return out;
}

function redactFreeText(
  text: string,
  opts: {
    profile: RedactionProfile;
    style: RedactionStyle;
    customMask?: string;
    knownHandles: Set<string>;
    discenteNamePatterns: DiscenteNamePattern[];
    preservedDocenteNames: string[];
    preservedDocenteSet: Set<string>;
    preserveInstitutionalPhones: boolean;
    isProtectedMetadataCol: boolean;
    isAllowedMetaFreeText: boolean;
    customTerms: string[];
    isInstitutionalOrgSection?: boolean;
    isPersonalFormSection?: boolean;
    skipPhoneDetection?: boolean;
    preservePublicInstitutionalEmails?: boolean;
    preservePublicLattes?: boolean;
    preservedInstitutionalEmails?: Set<string>;
  }
): string {
  if (!text) return text;

  const contactTag = getTag('PRIVATE_CONTACT', opts.style, opts.customMask);
  const docIdTag = getTag('SENSITIVE_DOCUMENT_ID', opts.style, opts.customMask);
  const idTag = getTag('DISCENTE_IDENTITY', opts.style, opts.customMask);

  // Protege URLs temporariamente
  const urls: string[] = [];
  let work = text.replace(RE_URL, (u) => {
    const token = `__URL_TOKEN_${urls.length}__`;
    urls.push(u);
    return token;
  });

  // 1) E-mails completos e incompletos (preservando e-mails institucionais públicos do órgão/reitoria em formulários oficiais)
  work = work.replace(RE_FULL_EMAIL, (match) => {
    if (
      (opts.isInstitutionalOrgSection && !PERSONAL_WEBMAIL_DOMAIN_RE.test(match)) ||
      (opts.preservePublicInstitutionalEmails && PUBLIC_INSTITUTIONAL_EMAIL_DOMAIN_RE.test(match))
    ) {
      opts.preservedInstitutionalEmails?.add(match.toLowerCase());
      return match;
    }
    return contactTag;
  });
  work = work.replace(RE_INCOMPLETE_EMAIL, contactTag);

  if (!opts.isProtectedMetadataCol) {
    // 1.5) Fallback global de CPF formatado (000.000.000-00) e RG estadual/MG (nunca casa CNPJ nem natureza de despesa)
    work = work.replace(RE_CPF_FORMATTED, docIdTag);
    work = work.replace(RE_RG_STATE, docIdTag);

    // 1.55) Telefones rotulados em inglês (Telephone/Phone/Fax)
    work = work.replace(
      /\b(?:Telephone|Phone|Fax)\s*:\s*\(?\d{2}\)?[\s.-]*(?:9[\s.-]?)?\d{4}[-.\s]?\d{4}\b/gi,
      contactTag
    );

    // 1.6) Dentro de seção pessoal de formulário (ex.: abaixo de 19 UF / 20 CEP), oculta CEP residencial preservando sigla UF ("MG")
    if (opts.isPersonalFormSection) {
      work = work.replace(RE_RESIDENTIAL_CEP_IN_PERSONAL, docIdTag);
    }

    // 2) Telefones em texto livre (com DDI opcional +55/55 e 7-9 dígitos anômalos históricos)
    if (!opts.isInstitutionalOrgSection && !opts.skipPhoneDetection) {
      work = work.replace(RE_PHONE_IN_TEXT, (match, offset: number, fullStr: string) => {
        const digits = match.replace(/\D/g, '');
        const maxDigits = digits.startsWith('55') ? 13 : 11;
        if (digits.length < 7 || digits.length > maxDigits) return match;
        if (/^(1[0-9]|20)\d{2}\s*[-–—./]\s*(1[0-9]|20)\d{2}$/.test(match.trim())) return match;

        const before = fullStr.slice(Math.max(0, offset - 45), offset);
        if (RE_PROTECTED_NUMBER_CONTEXT.test(before)) return match;
        if (opts.preserveInstitutionalPhones && RE_INSTITUTIONAL_PHONE_CONTEXT.test(before)) {
          return match;
        }
        return contactTag;
      });
    }

    // 3) Prefixos isolados de e-mail conhecidos (Passada 2)
    if (!opts.isInstitutionalOrgSection) {
      for (const handle of opts.knownHandles) {
        const reHandle = new RegExp(
          `(?<![A-Za-z0-9._%+-])${escapeRegex(handle)}(?![A-Za-z0-9._%+-])`,
          'gi'
        );
        work = work.replace(reHandle, contactTag);
      }
    }
  }

  // 4) No perfil público, oculta nomes de discentes em texto livre (inclusive em Fonte_Drive e Situacao)
  if (
    opts.profile === 'PUBLICO_ANONIMIZADO' &&
    (!opts.isProtectedMetadataCol || opts.isAllowedMetaFreeText)
  ) {
    if (opts.discenteNamePatterns.length > 0) {
      work = redactDiscenteNamesInFreeText(work, opts.discenteNamePatterns, idTag);
    }

    // Regras pós-passada: remetente antes de <[OCULTADO...]>, Nome completo confirmado na publicação:,
    // pasta 'XXXX' em Orientações, e absorção segura de caudas nominais
    work = applyPublicDiscenteFreeTextPostRules(work, idTag, opts.preservedDocenteSet);
    work = absorbDiscenteNameTails(work, idTag, opts.preservedDocenteNames);
  }

  // 5) Termos manuais opcionais adicionados pelo usuário
  if (opts.customTerms.length > 0 && !opts.isProtectedMetadataCol) {
    for (const term of opts.customTerms) {
      const cleaned = term.trim();
      if (cleaned.length < 2) continue;
      const reTerm = new RegExp(
        `(?<![\\p{L}\\p{N}])${escapeRegex(cleaned)}(?![\\p{L}\\p{N}])`,
        'giu'
      );
      work = work.replace(reTerm, idTag);
    }
  }

  work = work.replace(/__URL_TOKEN_(\d+)__/g, (_, i) => {
    const url = urls[Number(i)] ?? '';
    if (
      opts.profile === 'PUBLICO_ANONIMIZADO' &&
      !opts.isProtectedMetadataCol &&
      !opts.preservePublicLattes &&
      /(?:lattes\.cnpq\.br|buscatextual\.cnpq\.br|orcid\.org|escavador\.com|linkedin\.com|instagram\.com|facebook\.com|wa\.me)/i.test(url)
    ) {
      return idTag;
    }
    return url;
  });
  return sanitizeXml10(work);
}

async function scrubExcelJsMetadataXml(
  zip: JSZip,
  modifiedByLabel: string
): Promise<void> {
  const safeMod = sanitizeXml10(modifiedByLabel)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const coreFile = zip.file('docProps/core.xml');
  if (coreFile) {
    let coreXml = await coreFile.async('string');
    coreXml = coreXml
      .replace(/<dc:creator[^>]*>[\s\S]*?<\/dc:creator>/gi, '<dc:creator>Autoria Ocultada</dc:creator>')
      .replace(/<cp:lastModifiedBy[^>]*>[\s\S]*?<\/cp:lastModifiedBy>/gi, `<cp:lastModifiedBy>${safeMod}</cp:lastModifiedBy>`)
      .replace(/<dc:subject[^>]*>[\s\S]*?<\/dc:subject>/gi, '<dc:subject></dc:subject>')
      .replace(/<dc:description[^>]*>[\s\S]*?<\/dc:description>/gi, '<dc:description></dc:description>')
      .replace(/<cp:keywords[^>]*>[\s\S]*?<\/cp:keywords>/gi, '<cp:keywords></cp:keywords>');
    zip.file('docProps/core.xml', sanitizeXml10(coreXml));
  }

  const appFile = zip.file('docProps/app.xml');
  if (appFile) {
    let appXml = await appFile.async('string');
    appXml = appXml
      .replace(/<Company[^>]*>[\s\S]*?<\/Company>/gi, '<Company></Company>')
      .replace(/<Manager[^>]*>[\s\S]*?<\/Manager>/gi, '<Manager></Manager>');
    zip.file('docProps/app.xml', sanitizeXml10(appXml));
  }

  const customPath = Object.keys(zip.files).find((k) => !zip.files[k].dir && k.toLowerCase() === 'docprops/custom.xml');
  if (customPath) {
    zip.file(
      customPath,
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>'
    );
  }

  const thumbPaths = Object.keys(zip.files).filter((k) => !zip.files[k].dir && /^docProps\/thumbnail\./i.test(k));
  if (thumbPaths.length > 0) {
    for (const tp of thumbPaths) zip.remove(tp);
    const rootRels = zip.file('_rels/.rels');
    if (rootRels) {
      const rXml = await rootRels.async('string');
      zip.file('_rels/.rels', rXml.replace(/<Relationship\b[^>]*Target="[^"]*thumbnail\.[^"]*"[^>]*\/>/gi, ''));
    }
    const ct = zip.file('[Content_Types].xml');
    if (ct) {
      const ctXml = await ct.async('string');
      zip.file('[Content_Types].xml', ctXml.replace(/<Override\b[^>]*PartName="\/docProps\/thumbnail\.[^"]*"[^>]*\/>/gi, ''));
    }
  }
}

const SENSITIVE_URL_PARAM_RE =
  /[?&#](?:cpf|rg|e-?mail|mail|telefone|tel|cel|celular|whatsapp|nome|aluno|discente|bolsista|cursista)=/i;

function hasSensitiveHyperlinkTarget(rawUrl: string): boolean {
  if (!rawUrl) return false;
  if (/^mailto:/i.test(rawUrl)) return true;
  const qIdx = rawUrl.search(/[?#]/);
  if (qIdx === -1) return false;
  const queryPart = rawUrl.slice(qIdx);
  let decoded = queryPart;
  try {
    decoded = decodeURIComponent(queryPart);
  } catch {
    // keep raw
  }
  return (
    SENSITIVE_URL_PARAM_RE.test(decoded) ||
    Boolean(decoded.match(RE_FULL_EMAIL)) ||
    Boolean(decoded.match(RE_CPF_FORMATTED))
  );
}

async function stripXlsxAuxiliaryArtifacts(zip: JSZip): Promise<void> {
  // 1) Comentarios (xl/comments*.xml, xl/threadedComments/*, xl/persons/*)
  const commentPaths = Object.keys(zip.files).filter(
    (k) => !zip.files[k].dir && /^xl\/(?:comments\d*\.xml|threadedComments\/|persons\/)/i.test(k)
  );
  if (commentPaths.length > 0) {
    for (const cp of commentPaths) zip.remove(cp);
    for (const relPath of Object.keys(zip.files)) {
      if (zip.files[relPath].dir || !/\.rels$/i.test(relPath)) continue;
      const rXml = await zip.file(relPath)!.async('string');
      const cleaned = rXml.replace(
        /<Relationship\b[^>]*Target="[^"]*(?:comments\d*\.xml|threadedComments\/|persons\/)[^"]*"[^>]*\/>/gi,
        ''
      );
      if (cleaned !== rXml) zip.file(relPath, sanitizeXml10(cleaned));
    }
    const ct = zip.file('[Content_Types].xml');
    if (ct) {
      const ctXml = await ct.async('string');
      const cleaned = ctXml.replace(
        /<Override\b[^>]*PartName="\/xl\/(?:comments\d*\.xml|threadedComments\/|persons\/)[^"]*"[^>]*\/>/gi,
        ''
      );
      if (cleaned !== ctXml) zip.file('[Content_Types].xml', sanitizeXml10(cleaned));
    }
  }

  // 2) Listas literais ou sensiveis em <dataValidations> nas planilhas
  for (const wsPath of Object.keys(zip.files)) {
    if (zip.files[wsPath].dir || !/^xl\/worksheets\/sheet\d+\.xml$/i.test(wsPath)) continue;
    const wsXml = await zip.file(wsPath)!.async('string');
    if (!/<dataValidations\b/i.test(wsXml)) continue;
    const updated = wsXml.replace(
      /<dataValidations\b[^>]*>([\s\S]*?)<\/dataValidations>/gi,
      (_full, inner: string) => {
        const kept = inner.replace(
          /<dataValidation\b[^>]*>[\s\S]*?<\/dataValidation>/gi,
          (dv) => {
            const hasLiteralList = /<formula1[^>]*>\s*(?:&quot;|")/i.test(dv);
            if (hasLiteralList || Boolean(dv.match(RE_FULL_EMAIL)) || Boolean(dv.match(RE_CPF_FORMATTED))) return '';
            return dv;
          }
        );
        const count = (kept.match(/<dataValidation\b/gi) ?? []).length;
        return count === 0 ? '' : `<dataValidations count="${count}">${kept}</dataValidations>`;
      }
    );
    if (updated !== wsXml) zip.file(wsPath, sanitizeXml10(updated));
  }

  // 3) <definedNames> nao estruturais com texto literal, CPF ou e-mail
  const wbFile = zip.file('xl/workbook.xml');
  if (wbFile) {
    const wbXml = await wbFile.async('string');
    if (/<definedNames\b/i.test(wbXml)) {
      const updated = wbXml.replace(
        /<definedNames\b[^>]*>([\s\S]*?)<\/definedNames>/gi,
        (_full, inner: string) => {
          const kept = inner.replace(
            /<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/gi,
            (dn, attrs: string, body: string) => {
              if (/\bname="_xlnm\./i.test(attrs)) return dn;
              if (/"|&quot;/.test(body) || Boolean(body.match(RE_FULL_EMAIL)) || Boolean(body.match(RE_CPF_FORMATTED))) {
                return '';
              }
              return dn;
            }
          );
          return /<definedName\b/i.test(kept) ? `<definedNames>${kept}</definedNames>` : '';
        }
      );
      if (updated !== wbXml) zip.file('xl/workbook.xml', sanitizeXml10(updated));
    }
  }
}

const EMBEDDED_MEDIA_PATH_RE = /^xl\/media\//i;
const EMBEDDED_DRAWING_PATH_RE = /^xl\/drawings\//i;
const EMBEDDED_MEDIA_EXT_RE = /^(?:png|jpe?g|gif|bmp|emf|wmf|tiff?|webp|vml)$/i;

/**
 * Remove de forma limpa e OOXML-válida todas as imagens e desenhos embutidos de um pacote `.xlsx`
 * (`xl/media/*`, `xl/drawings/*`, `<drawing>` / `<legacyDrawing>` / `<picture>` nas planilhas,
 * relacionamentos correspondentes em `xl/worksheets/_rels/*.rels` e `<Override>` / `<Default>`
 * órfãos em `[Content_Types].xml`), impedindo vazamento de imagens escaneadas de discentes (MV-DOC-166).
 */
async function stripEmbeddedMediaAndDrawingsFromXlsxZip(zip: JSZip): Promise<{
  strippedMediaPaths: string[];
  strippedDrawingPaths: string[];
  totalStripped: number;
}> {
  const strippedMediaPaths: string[] = [];
  const strippedDrawingPaths: string[] = [];

  for (const [entryPath, entry] of Object.entries(zip.files)) {
    if (entry.dir || entryPath.endsWith('/')) continue;
    if (EMBEDDED_MEDIA_PATH_RE.test(entryPath)) {
      strippedMediaPaths.push(entryPath);
      zip.remove(entryPath);
    } else if (EMBEDDED_DRAWING_PATH_RE.test(entryPath)) {
      strippedDrawingPaths.push(entryPath);
      zip.remove(entryPath);
    }
  }

  let removedSheetDrawingRefs = 0;

  // Limpa referências <drawing>, <legacyDrawing>, <legacyDrawingHF> e <picture> em cada sheet*.xml
  const sheetPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^xl\/worksheets\/[^/]+\.xml$/i.test(p)
  );
  for (const sp of sheetPaths) {
    const sXml = await zip.file(sp)!.async('string');
    const updated = sXml
      .replace(/<drawing\b[^>]*\/>|<drawing\b[^>]*>[\s\S]*?<\/drawing>/gi, () => {
        removedSheetDrawingRefs++;
        return '';
      })
      .replace(/<legacyDrawing\b[^>]*\/>|<legacyDrawing\b[^>]*>[\s\S]*?<\/legacyDrawing>/gi, () => {
        removedSheetDrawingRefs++;
        return '';
      })
      .replace(/<legacyDrawingHF\b[^>]*\/>|<legacyDrawingHF\b[^>]*>[\s\S]*?<\/legacyDrawingHF>/gi, () => {
        removedSheetDrawingRefs++;
        return '';
      })
      .replace(/<picture\b[^>]*\/>|<picture\b[^>]*>[\s\S]*?<\/picture>/gi, () => {
        removedSheetDrawingRefs++;
        return '';
      });
    if (updated !== sXml) {
      zip.file(sp, ensureXmlDeclaration(sanitizeXml10(updated)), { createFolders: false });
    }
  }

  // Limpa relações drawing / vmlDrawing / image em xl/worksheets/_rels/sheet*.xml.rels
  const sheetRelsPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^xl\/worksheets\/_rels\/[^/]+\.rels$/i.test(p)
  );
  for (const rp of sheetRelsPaths) {
    const relXml = await zip.file(rp)!.async('string');
    const updated = relXml.replace(/<Relationship\b[^>]*\/?>/gi, (tag) => {
      const typeAttr = tag.match(/\bType="([^"]+)"/i)?.[1] ?? '';
      const targetAttr = tag.match(/\bTarget="([^"]+)"/i)?.[1] ?? '';
      if (
        /(?:\/drawing|\/vmlDrawing|\/image)$/i.test(typeAttr) ||
        /(?:^|\/)(?:drawings|media)\//i.test(targetAttr)
      ) {
        return '';
      }
      return tag;
    });
    if (updated !== relXml) {
      zip.file(rp, ensureXmlDeclaration(sanitizeXml10(updated)), { createFolders: false });
    }
  }

  // Limpa <Override PartName="/xl/drawings/..."> e <Default Extension="..."> órfãos em [Content_Types].xml
  const contentTypesPath = Object.keys(zip.files).find(
    (p) => !zip.files[p].dir && p.toLowerCase() === '[content_types].xml'
  );
  if (contentTypesPath && (strippedMediaPaths.length > 0 || strippedDrawingPaths.length > 0 || removedSheetDrawingRefs > 0)) {
    const remainingExts = new Set<string>();
    for (const [p, entry] of Object.entries(zip.files)) {
      if (entry.dir || p.endsWith('/')) continue;
      const extMatch = p.match(/\.([A-Za-z0-9]+)$/);
      if (extMatch) remainingExts.add(extMatch[1].toLowerCase());
    }

    const ctXml = await zip.file(contentTypesPath)!.async('string');
    let updatedCt = ctXml.replace(
      /<Override\b[^>]*\bPartName="\/?xl\/(?:drawings|media)\/[^"]*"[^>]*\/?>/gi,
      ''
    );
    updatedCt = updatedCt.replace(/<Default\b[^>]*\/?>/gi, (tag) => {
      const ext = tag.match(/\bExtension="([^"]+)"/i)?.[1]?.toLowerCase() ?? '';
      if (ext && EMBEDDED_MEDIA_EXT_RE.test(ext) && !remainingExts.has(ext)) {
        return '';
      }
      return tag;
    });
    if (updatedCt !== ctXml) {
      zip.file(contentTypesPath, ensureXmlDeclaration(sanitizeXml10(updatedCt)), { createFolders: false });
    }
  }

  const nonRelDrawings = strippedDrawingPaths.filter((p) => !/\/_rels\//i.test(p));
  const totalStripped =
    strippedMediaPaths.length > 0
      ? strippedMediaPaths.length
      : Math.max(nonRelDrawings.length, removedSheetDrawingRefs);

  return {
    strippedMediaPaths,
    strippedDrawingPaths,
    totalStripped,
  };
}

// ---------------------------------------------------------------------------
// 4.5. RASTREAMENTO DE NOTAS DE RODAPÉ NOMINAIS DE DISCENTES (MV-DOC-166)
// ---------------------------------------------------------------------------

const FOOTNOTE_DISCENTE_CUE_RE =
  /\b(?:obs\.?|observa[çc][õo]es?|nota|aprovad[oa]s?|reprovad[oa]s?|desistentes?|bolsistas?|cursistas?|discentes?|alunos?|alunas?)\b/i;

const FOOTNOTE_DISCENTE_CONTEXT_RE =
  /\b(?:alunos?|alunas?|discentes?|cursistas?|bolsistas?|aprovad[oa]s?|reprovad[oa]s?|desistentes?|exame|profici[êe]ncia)\b/i;

const FOOTNOTE_SUMMARY_OR_HEADING_STOP_RE =
  /^(?:total|subtotal|soma|m[ée]dia|resumo|assinatura|data\b)/i;

const PURE_NUMERIC_CELL_RE = /^[-+]?\d+(?:[.,]\d+)?%?$/;

function isDiscenteFootnoteTriggerText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || !trimmed.includes(':')) return false;
  if (DOCENTE_OR_INSTITUTIONAL_LIST_TRIGGER_RE.test(trimmed)) return false;
  if (!FOOTNOTE_DISCENTE_CUE_RE.test(trimmed)) return false;
  if (!FOOTNOTE_DISCENTE_CONTEXT_RE.test(trimmed)) return false;
  if (!DISCENTE_LIST_TRIGGER_HEAD_RE.test(trimmed)) return false;

  // Exige `:` após a menção discente (evita que apenas `Obs.: comentário genérico` sem lista dispare)
  const headMatch = DISCENTE_LIST_TRIGGER_HEAD_RE.exec(trimmed);
  if (!headMatch) return false;
  const colonAfterHead = trimmed.indexOf(':', headMatch.index + headMatch[0].length);
  return colonAfterHead >= 0;
}

function redactNominalTailAfterTriggerColon(
  text: string,
  discenteTag: string,
  preservedDocenteSet: Set<string>
): string {
  const headMatch = DISCENTE_LIST_TRIGGER_HEAD_RE.exec(text);
  if (!headMatch) return text;
  const colonIdx = text.indexOf(':', headMatch.index + headMatch[0].length);
  if (colonIdx < 0) return text;
  const prefix = text.slice(0, colonIdx + 1);
  const tail = text.slice(colonIdx + 1);
  if (!tail || tail.trim().length < 5) return text;
  const redactedTail = redactNominalDiscenteListSegment(tail, discenteTag, preservedDocenteSet);
  return redactedTail !== tail ? `${prefix}${redactedTail}` : text;
}

// ---------------------------------------------------------------------------
// 5. FUNÇÃO PRINCIPAL DE TARJAMENTO (.xlsx via ExcelJS)
// ---------------------------------------------------------------------------

const AUX_TABULAR_HEADER_RE =
  /^(?:n[º°o]\.?|#|ordem|matr[ií]cula|registro|ra|curso|turma|disciplina|frequ[êe]ncia|nota(?:\s+final)?|m[ée]dia|resultado|assinatura|data|uf|cidade|munic[íi]pio|escola|institui[çc][ãa]o|orientador(?:a)?|t[íi]tulo)\b/i;

function detectTabularHeaderRow(
  ws: ExcelJS.Worksheet,
  mergeIndex: WorksheetMergeIndex,
  isSummary: boolean
): { headerRowNumber: number; headersByCol: Map<number, string>; isTabularDataSheet: boolean } {
  const readRowHeaders = (rowNum: number) => {
    const map = new Map<number, string>();
    let recognized = 0;
    let sensitiveHeader = 0;
    let auxHeader = 0;
    let hasNumberedFormLabel = false;
    let hasPiiValue = false;
    ws.getRow(rowNum).eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (isSlaveMergedCell(cell, mergeIndex)) return;
      const val = (extractPlainText(cell.value) ?? '').trim();
      if (!val) return;
      map.set(colNumber, val);
      if (/^\d{1,2}\s+[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(val)) hasNumberedFormLabel = true;
      if (/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|@/.test(val)) hasPiiValue = true;
      const isContact = isFullContactColumn(val);
      const isDiscente = isDiscenteIdentityColumn(val);
      if (isContact || isDiscente) sensitiveHeader++;
      if (isContact || isDiscente || isProtectedMetadataColumn(val) || isObservationsColumn(val)) {
        recognized++;
      } else if (AUX_TABULAR_HEADER_RE.test(val)) {
        auxHeader++;
      }
    });
    return { map, recognized, sensitiveHeader, auxHeader, hasNumberedFormLabel, hasPiiValue };
  };

  const r1 = readRowHeaders(1);
  if (r1.recognized >= 2) {
    return { headerRowNumber: 1, headersByCol: r1.map, isTabularDataSheet: true };
  }
  if (!isSummary) {
    const maxProbe = Math.min(10, ws.rowCount || 10);
    for (let r = 1; r <= maxProbe; r++) {
      const info = r === 1 ? r1 : readRowHeaders(r);
      if (info.map.size < 2 || info.hasNumberedFormLabel || info.hasPiiValue) continue;
      if (info.recognized >= 2 || (info.sensitiveHeader >= 1 && info.recognized + info.auxHeader >= 2)) {
        return { headerRowNumber: r, headersByCol: info.map, isTabularDataSheet: true };
      }
    }
  }
  return { headerRowNumber: 1, headersByCol: r1.map, isTabularDataSheet: false };
}

export async function redactMemoriaVivaXlsx(
  inputFile: File | ArrayBuffer | Uint8Array,
  originalFileName: string,
  options: XlsxRedactionOptions
): Promise<RedactionResult> {
  const style = resolveStyle(options);
  const preserveInstitutionalPhones = options.preserveInstitutionalPhones ?? true;
  const hideObservationsInPublic = options.hideObservationsInPublic ?? false;
  const scrubMetadata = options.scrubMetadata ?? true;
  const modifiedByLabel = options.modifiedByLabel ?? 'Programa Memória Viva';
  const customTerms = options.customTerms ?? [];

  const contactTag = getTag('PRIVATE_CONTACT', style, options.mask);
  const docIdTag = getTag('SENSITIVE_DOCUMENT_ID', style, options.mask);
  const discenteNameTag = getTag('DISCENTE_IDENTITY', style, options.mask);
  const minorProtectionTag = getTag('MINOR_PROTECTION', style, options.mask);
  const discenteIndirectTag = getTag('DISCENTE_INDIRECT_ID', style, options.mask);
  const bulkListTag =
    style === 'CLASSIC_MASK'
      ? (options.mask ?? DEFAULT_FIXED_MASK)
      : LEGAL_REDACTION_CATALOG.BULK_CONTACT_LIST.cellTag;
  const MINOR_SIGNAL_RE = /\bmenor\s+de\b|\b1[0-7]\s*anos\b|\b[1-9]\s*anos\b/i;

  const rawBuffer =
    typeof File !== 'undefined' && inputFile instanceof File
      ? await inputFile.arrayBuffer()
      : toArrayBuffer(inputFile as ArrayBuffer | Uint8Array);

  const originalSha256 = await computeSha256Hex(rawBuffer);

  const workbook = createExcelWorkbook();
  await workbook.xlsx.load(rawBuffer);

  // PASSADA 1: Conta células não vazias, conta URLs Lattes por aba/coluna (fallback de COUNTIF sem result),
  // extrai prefixos de e-mail e indexa nomes de discentes/docentes
  const nonEmptyCellsBefore = countNonEmptyCells(workbook);
  const knownHandles = new Set<string>();
  const discenteNames: string[] = [];
  const docenteNames: string[] = [];
  const emailExtractRe = /([A-Za-z0-9._%+-]+)@[A-Za-z0-9.-]+/g;
  const workbookSheetNamesLower = new Set<string>();
  const lattesCountBySheetAndCol = new Map<string, Map<string, number>>();
  const lattesCountBySheetTotal = new Map<string, number>();

  workbook.eachSheet((ws) => {
    const wsKey = ws.name.trim().toLowerCase();
    workbookSheetNamesLower.add(wsKey);
    const colCounts = new Map<string, number>();
    lattesCountBySheetAndCol.set(wsKey, colCounts);
    lattesCountBySheetTotal.set(wsKey, 0);

    const isInstitutionalSheet = matchesAnyPattern(ws.name, INSTITUTIONAL_SHEET_PATTERNS);
    const isSummaryPass1 = isSummaryCoverSheet(ws.name);
    const mergeIndexPass1 = buildWorksheetMergeIndex(ws);
    const { headerRowNumber: pass1HeaderRow, headersByCol: pass1Headers } = detectTabularHeaderRow(
      ws,
      mergeIndexPass1,
      isSummaryPass1
    );
    const nameColIndices = new Set<number>();
    for (const [colNumber, headerTxt] of pass1Headers.entries()) {
      if (matchesAnyPattern(headerTxt, DISCENTE_NAME_COL_PATTERNS)) {
        nameColIndices.add(colNumber);
      }
    }

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (isSlaveMergedCell(cell)) return;
        const txt = extractPlainText(cell.value);
        const rawHyperlink = isHyperlinkValue(cell.value) ? cell.value.hyperlink : '';

        // Contagem programática de células com lattes.cnpq.br por aba e letra de coluna (ex.: K)
        if (
          rowNumber > pass1HeaderRow &&
          ((txt && /lattes\.cnpq\.br/i.test(txt)) ||
            (rawHyperlink && /lattes\.cnpq\.br/i.test(rawHyperlink)))
        ) {
          const colLetter = cell.address.replace(/\d+$/, '').toUpperCase();
          colCounts.set(colLetter, (colCounts.get(colLetter) ?? 0) + 1);
          lattesCountBySheetTotal.set(wsKey, (lattesCountBySheetTotal.get(wsKey) ?? 0) + 1);
        }

        if (!txt) return;

        // Extrai prefixos reais de e-mail para Passada 2
        emailExtractRe.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = emailExtractRe.exec(txt)) !== null) {
          const local = m[1].toLowerCase();
          if (
            (local.length >= 10 || (local.length >= 5 && /[0-9._-]/.test(local))) &&
            !STOP_HANDLES.has(local)
          ) {
            knownHandles.add(local);
          }
        }

        // Também extrai prefixos de links mailto:
        if (rawHyperlink && /^mailto:/i.test(rawHyperlink)) {
          const rawMail = rawHyperlink.replace(/^mailto:/i, '').split('?')[0];
          emailExtractRe.lastIndex = 0;
          let hm: RegExpExecArray | null;
          while ((hm = emailExtractRe.exec(rawMail)) !== null) {
            const local = hm[1].toLowerCase();
            if (
              (local.length >= 10 || (local.length >= 5 && /[0-9._-]/.test(local))) &&
              !STOP_HANDLES.has(local)
            ) {
              knownHandles.add(local);
            }
          }
        }

        if (
          options.profile === 'PUBLICO_ANONIMIZADO' &&
          rowNumber > pass1HeaderRow &&
          nameColIndices.has(colNumber)
        ) {
          const cleanName = stripNameAnnotations(txt.trim());
          if (cleanName.length >= 4) {
            if (isInstitutionalSheet) {
              docenteNames.push(cleanName);
            } else {
              discenteNames.push(cleanName);
            }
          }
        }
      });
    });
  });

  const preservedDocenteSet = new Set(
    docenteNames.map((n) => stripAccents(stripNameAnnotations(n)).toLowerCase())
  );
  const discenteNamePatterns: DiscenteNamePattern[] =
    options.profile === 'PUBLICO_ANONIMIZADO'
      ? buildDiscenteNamePatterns(discenteNames, docenteNames)
      : [];

  // PASSADA 2: Tarjamento célula a célula via ExcelJS (preservando estilos, larguras e fórmulas válidas)
  let redactedCellsCount = 0;
  let removedHyperlinksCount = 0;
  const preservedInstitutionalEmails = new Set<string>();

  workbook.eachSheet((ws) => {
    const isInstitutionalSheet = matchesAnyPattern(ws.name, INSTITUTIONAL_SHEET_PATTERNS);
    const isBulkCco = matchesAnyPattern(ws.name, BULK_CCO_SHEET_PATTERNS);
    const isSummary = isSummaryCoverSheet(ws.name);

    const mergeIndex = buildWorksheetMergeIndex(ws);
    const rowLabelByRow = new Map<number, string>();
    const { headerRowNumber, headersByCol, isTabularDataSheet } = detectTabularHeaderRow(
      ws,
      mergeIndex,
      isSummary
    );
    const isFormSheet = detectFormSheetMode(ws, mergeIndex, isTabularDataSheet);

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const firstCell = row.getCell(1);
      if (!isSlaveMergedCell(firstCell, mergeIndex)) {
        const label = extractPlainText(firstCell.value);
        if (label) rowLabelByRow.set(rowNumber, label.trim());
      }
    });

    let currentFormSection: SheetFormSection = 'none';
    let inDiscenteFootnoteList = false;
    let lastDiscenteFootnoteRowNumber = -1;

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      currentFormSection = detectRowFormSectionTransition(
        row,
        currentFormSection,
        isTabularDataSheet,
        mergeIndex
      );

      // Rastreamento de bloco de nota/rodapé nominal de discentes (MV-DOC-166)
      let isCurrentRowDiscenteFootnoteTrigger = false;
      let isCurrentRowDiscenteFootnoteContinuation = false;
      let triggerColNumber = 0;

      if (
        options.profile === 'PUBLICO_ANONIMIZADO' &&
        !isInstitutionalSheet &&
        !isSummary &&
        rowNumber > 1
      ) {
        const rowCellTexts: Array<{ col: number; text: string }> = [];
        let numericCellCount = 0;
        row.eachCell({ includeEmpty: false }, (probeCell, probeCol) => {
          if (isSlaveMergedCell(probeCell, mergeIndex)) return;
          if (isFormulaValue(probeCell.value)) return;
          const probeTxt = extractPlainText(probeCell.value);
          if (!probeTxt) return;
          const trimmedProbe = probeTxt.trim();
          if (!trimmedProbe) return;
          if (PURE_NUMERIC_CELL_RE.test(trimmedProbe)) {
            numericCellCount++;
          } else {
            rowCellTexts.push({ col: probeCol, text: probeTxt });
          }
        });

        const joinedRowText = rowCellTexts.map((c) => c.text.trim()).join(' ').trim();
        const triggerCell = rowCellTexts.find((c) => isDiscenteFootnoteTriggerText(c.text));

        if (triggerCell || (joinedRowText && isDiscenteFootnoteTriggerText(joinedRowText))) {
          isCurrentRowDiscenteFootnoteTrigger = true;
          triggerColNumber = triggerCell?.col ?? rowCellTexts[0]?.col ?? 0;
          inDiscenteFootnoteList = true;
          lastDiscenteFootnoteRowNumber = rowNumber;
        } else if (inDiscenteFootnoteList) {
          const hasTooManyBlankRows = rowNumber - lastDiscenteFootnoteRowNumber > 2;
          const hitsStopHeading =
            !joinedRowText ||
            numericCellCount >= 3 ||
            DOCENTE_OR_INSTITUTIONAL_LIST_TRIGGER_RE.test(joinedRowText) ||
            FORM_INSTITUTIONAL_SECTION_RE.test(joinedRowText) ||
            FORM_NEUTRAL_SECTION_RE.test(joinedRowText) ||
            FOOTNOTE_SUMMARY_OR_HEADING_STOP_RE.test(joinedRowText);

          if (hasTooManyBlankRows || hitsStopHeading) {
            inDiscenteFootnoteList = false;
          } else {
            const hasNominalContinuation = rowCellTexts.some(
              (c) =>
                redactNominalDiscenteListSegment(
                  c.text,
                  discenteNameTag,
                  preservedDocenteSet
                ) !== c.text
            );
            if (hasNominalContinuation) {
              isCurrentRowDiscenteFootnoteContinuation = true;
              lastDiscenteFootnoteRowNumber = rowNumber;
            } else {
              inDiscenteFootnoteList = false;
            }
          }
        }
      }

      // Detecta menção explícita a menor de idade em Situacao_Academica / Observacoes na linha discente
      let rowHasMinorSignal = false;
      if (
        options.profile === 'PUBLICO_ANONIMIZADO' &&
        !isInstitutionalSheet &&
        rowNumber > 1
      ) {
        row.eachCell({ includeEmpty: false }, (probeCell, probeCol) => {
          if (rowHasMinorSignal || isSlaveMergedCell(probeCell, mergeIndex)) return;
          const probeHeader = headersByCol.get(probeCol) ?? '';
          if (
            /^situa[çc][ãa]o|^situacao/i.test(probeHeader) ||
            isObservationsColumn(probeHeader)
          ) {
            const probeTxt = extractPlainText(probeCell.value);
            if (probeTxt && MINOR_SIGNAL_RE.test(probeTxt)) {
              rowHasMinorSignal = true;
            }
          }
        });
      }

      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        if (isSlaveMergedCell(cell, mergeIndex)) return;
        const val = cell.value;
        if (val === null || val === undefined) return;

        // 1) Fórmulas: congela indicadores Lattes de discentes na aba resumo em PUBLICO_ANONIMIZADO
        //    (inclusive quando cell.value.result é undefined, usando a contagem programática da Passada 1)
        if (isFormulaValue(val)) {
          if (isSummary && options.profile === 'PUBLICO_ANONIMIZADO' && 'formula' in val && val.formula) {
            const cachedVal =
              typeof val.result === 'number'
                ? val.result
                : val.result !== undefined && val.result !== null
                  ? String(val.result)
                  : null;
            let fallbackCount: number | undefined;
            if (typeof val.result !== 'number') {
              const target = extractLattesFormulaTarget(val.formula);
              if (target) {
                const targetKey = target.sheetName.trim().toLowerCase();
                if (workbookSheetNamesLower.has(targetKey)) {
                  const colMap = lattesCountBySheetAndCol.get(targetKey);
                  fallbackCount = target.colLetter
                    ? (colMap?.get(target.colLetter) ?? 0)
                    : (lattesCountBySheetTotal.get(targetKey) ?? 0);
                }
              }
            }
            const decision = fixSummaryLattesFormula(val.formula, cachedVal, fallbackCount);
            if (!decision.keepAsFormula && decision.frozenValue !== undefined) {
              cell.value = decision.frozenValue;
            }
          }
          return;
        }

        // Preserva cabeçalhos de coluna na linha de cabeçalho detectada das abas de dados
        if (rowNumber === headerRowNumber && !isSummary) {
          return;
        }

        const colHeader = rowNumber > headerRowNumber ? (headersByCol.get(colNumber) ?? '') : '';
        const originalText = extractPlainText(val);
        const hadHyperlink = isHyperlinkValue(val);
        const rawHyperlink = hadHyperlink ? val.hyperlink : '';

        if ((originalText === null || originalText.trim() === '') && !hadHyperlink) {
          return;
        }

        const textInput = originalText ?? '';
        const isProtectedMetaCol = isProtectedMetadataColumn(colHeader);
        const isContactCol = !isProtectedMetaCol && isFullContactColumn(colHeader);
        const isAllowedMetaFreeText =
          /^fonte_drive$/i.test(colHeader) || /^situa[çc][ãa]o/i.test(colHeader);
        const isDiscenteNameCol =
          options.profile === 'PUBLICO_ANONIMIZADO' &&
          !isInstitutionalSheet &&
          matchesAnyPattern(colHeader, DISCENTE_NAME_COL_PATTERNS);
        const isDiscenteIndirectCol =
          options.profile === 'PUBLICO_ANONIMIZADO' &&
          !isInstitutionalSheet &&
          matchesAnyPattern(colHeader, DISCENTE_INDIRECT_ID_COL_PATTERNS);
        const isHideObservationsCol =
          options.profile === 'PUBLICO_ANONIMIZADO' &&
          hideObservationsInPublic &&
          !isInstitutionalSheet &&
          isObservationsColumn(colHeader);

        let updatedText = textInput;
        let forceStripHyperlink = false;

        // Verifica rótulo vertical de planilha-formulário na linha imediatamente acima (r - 1, mesma coluna ou mesclagem correspondente)
        const allowFormVerticalRules = !isTabularDataSheet && (isFormSheet || currentFormSection !== 'none' || rowNumber > 1);
        const upperLabel =
          allowFormVerticalRules && rowNumber > 1
            ? getUpperRowMasterLabel(ws, rowNumber, colNumber, cell, mergeIndex)
            : '';
        const valueLooksLikeLabel = upperLabel ? isLikelyFormLabelOrSectionText(textInput) : false;
        const isFormStrictPersonalField =
          Boolean(upperLabel) &&
          !valueLooksLikeLabel &&
          FORM_STRICT_PERSONAL_LABEL_RE.test(upperLabel);
        const isFormCadastralField =
          Boolean(upperLabel) &&
          !valueLooksLikeLabel &&
          currentFormSection === 'personal' &&
          FORM_CADASTRAL_LABEL_RE.test(upperLabel);
        const isFormPersonalEmailField =
          Boolean(upperLabel) &&
          !valueLooksLikeLabel &&
          currentFormSection === 'personal' &&
          FORM_EMAIL_LABEL_RE.test(upperLabel);
        const isFormPersonalContactField =
          Boolean(upperLabel) &&
          !valueLooksLikeLabel &&
          currentFormSection === 'personal' &&
          FORM_CONTACT_LABEL_RE.test(upperLabel);

        // Também suporta células de formulário que trazem "RÓTULO\nVALOR" na mesma célula (ex.: "43 CPF\n123456789-01")
        let handledInlineFormCell = false;
        if (
          !isTabularDataSheet &&
          !isContactCol &&
          !isDiscenteNameCol &&
          !isDiscenteIndirectCol &&
          !isHideObservationsCol &&
          !isFormStrictPersonalField &&
          !isFormCadastralField &&
          !isFormPersonalEmailField &&
          !isFormPersonalContactField &&
          textInput.includes('\n')
        ) {
          const lines = textInput.split(/\r?\n/);
          const firstLine = (lines[0] ?? '').replace(/\s+/g, ' ').trim();
          const restLines = lines.slice(1).join('\n').trim();
          if (firstLine && restLines && !isLikelyFormLabelOrSectionText(restLines)) {
            if (
              FORM_STRICT_PERSONAL_LABEL_RE.test(firstLine) ||
              (currentFormSection === 'personal' && FORM_CADASTRAL_LABEL_RE.test(firstLine))
            ) {
              const ufCepMatch =
                FORM_CEP_LABEL_RE.test(firstLine) &&
                restLines.match(/^([A-Z]{2})([\s,\-–—\/]+)(\d{2}\.?\d{3}[-–—]\d{3})$/);
              updatedText = ufCepMatch
                ? `${lines[0]}\n${ufCepMatch[1]}${ufCepMatch[2]}${docIdTag}`
                : `${lines[0]}\n${docIdTag}`;
              forceStripHyperlink = true;
              handledInlineFormCell = true;
            } else if (currentFormSection === 'personal' && FORM_EMAIL_LABEL_RE.test(firstLine)) {
              RE_FULL_EMAIL.lastIndex = 0;
              if (
                Boolean(restLines.match(RE_FULL_EMAIL)) &&
                PUBLIC_INSTITUTIONAL_EMAIL_DOMAIN_RE.test(restLines) &&
                !PERSONAL_WEBMAIL_DOMAIN_RE.test(restLines)
              ) {
                RE_FULL_EMAIL.lastIndex = 0;
                for (const em of restLines.match(RE_FULL_EMAIL) ?? []) {
                  preservedInstitutionalEmails.add(em.toLowerCase());
                }
                updatedText = textInput;
                forceStripHyperlink = /^mailto:/i.test(rawHyperlink);
              } else {
                RE_FULL_EMAIL.lastIndex = 0;
                updatedText = `${lines[0]}\n${contactTag}`;
                forceStripHyperlink = true;
              }
              handledInlineFormCell = true;
            } else if (currentFormSection === 'personal' && FORM_CONTACT_LABEL_RE.test(firstLine)) {
              updatedText = `${lines[0]}\n${contactTag}`;
              forceStripHyperlink = true;
              handledInlineFormCell = true;
            }
          }
        }

        if (handledInlineFormCell) {
          // Já tratado pelo bloco de célula formulário multi-linha acima
        } else if (isBulkCco && isContactCol) {
          updatedText = bulkListTag;
          forceStripHyperlink = true;
        } else if (isContactCol) {
          updatedText = contactTag;
          forceStripHyperlink = true;
        } else if (isDiscenteNameCol) {
          updatedText = rowHasMinorSignal ? minorProtectionTag : discenteNameTag;
          forceStripHyperlink = true;
        } else if (isDiscenteIndirectCol) {
          updatedText = discenteIndirectTag;
          forceStripHyperlink = true;
        } else if (isHideObservationsCol) {
          updatedText = discenteIndirectTag;
          forceStripHyperlink = true;
        } else if (isFormStrictPersonalField || isFormCadastralField) {
          // Se for "20 CEP" / "49 CEP" contendo UF + CEP juntos (ex.: "MG 30.510-080"), preserva a sigla UF e oculta apenas o CEP
          const ufCepMatch =
            FORM_CEP_LABEL_RE.test(upperLabel) &&
            textInput.trim().match(/^([A-Z]{2})([\s,\-–—\/]+)(\d{2}\.?\d{3}[-–—]\d{3})$/);
          if (ufCepMatch) {
            updatedText = `${ufCepMatch[1]}${ufCepMatch[2]}${docIdTag}`;
          } else {
            updatedText = docIdTag;
          }
          forceStripHyperlink = true;
        } else if (isFormPersonalEmailField) {
          // Preserva e-mails institucionais públicos (.ufmg.br, .gov.br, .edu.br) como reitor@gabi.ufmg.br / @fnde.gov.br / @mec.gov.br
          const trimmedMail = textInput.trim();
          RE_FULL_EMAIL.lastIndex = 0;
          if (
            Boolean(trimmedMail.match(RE_FULL_EMAIL)) &&
            PUBLIC_INSTITUTIONAL_EMAIL_DOMAIN_RE.test(trimmedMail) &&
            !PERSONAL_WEBMAIL_DOMAIN_RE.test(trimmedMail)
          ) {
            RE_FULL_EMAIL.lastIndex = 0;
            const foundEmails = trimmedMail.match(RE_FULL_EMAIL) ?? [];
            for (const em of foundEmails) {
              preservedInstitutionalEmails.add(em.toLowerCase());
            }
            updatedText = trimmedMail;
            // Remove apenas o wrapper mailto: se houver, mantendo o texto institucional visível
            forceStripHyperlink = /^mailto:/i.test(rawHyperlink);
          } else {
            RE_FULL_EMAIL.lastIndex = 0;
            updatedText = contactTag;
            forceStripHyperlink = true;
          }
        } else if (isFormPersonalContactField) {
          updatedText = contactTag;
          forceStripHyperlink = true;
        } else {
          const budgetUpperLabel =
            upperLabel ||
            (rowNumber > 1 ? getUpperRowMasterLabel(ws, rowNumber, colNumber, cell, mergeIndex) : '');
          const isSiafiBudgetCell =
            SIAFI_BUDGET_LABEL_RE.test(colHeader) ||
            SIAFI_BUDGET_LABEL_RE.test(budgetUpperLabel) ||
            (textInput.includes('\n') &&
              SIAFI_BUDGET_LABEL_RE.test(textInput.split(/\r?\n/)[0] ?? ''));
          updatedText = redactFreeText(textInput, {
            profile: options.profile,
            style,
            customMask: options.mask,
            knownHandles,
            discenteNamePatterns,
            preservedDocenteNames: docenteNames,
            preservedDocenteSet,
            preserveInstitutionalPhones,
            isProtectedMetadataCol: isProtectedMetaCol,
            isAllowedMetaFreeText,
            customTerms,
            isInstitutionalOrgSection:
              !isTabularDataSheet && currentFormSection === 'institutional',
            isPersonalFormSection: !isTabularDataSheet && currentFormSection === 'personal',
            skipPhoneDetection: isSiafiBudgetCell,
            preservePublicInstitutionalEmails: !isTabularDataSheet,
            preservePublicLattes: isInstitutionalSheet,
            preservedInstitutionalEmails,
          });

          // Aplica tarjamento de lista nominal discente em linha-gatilho de rodapé (após `:`)
          // ou nas linhas consecutivas de continuação (MV-DOC-166)
          if (isCurrentRowDiscenteFootnoteTrigger) {
            if (isDiscenteFootnoteTriggerText(updatedText)) {
              updatedText = redactNominalTailAfterTriggerColon(
                updatedText,
                discenteNameTag,
                preservedDocenteSet
              );
            } else if (triggerColNumber > 0 && colNumber > triggerColNumber) {
              updatedText = redactNominalDiscenteListSegment(
                updatedText,
                discenteNameTag,
                preservedDocenteSet
              );
            }
          } else if (isCurrentRowDiscenteFootnoteContinuation) {
            const redactedList = redactNominalDiscenteListSegment(
              updatedText,
              discenteNameTag,
              preservedDocenteSet
            );
            if (redactedList !== updatedText) {
              updatedText = absorbDiscenteTagTails(
                redactedList,
                discenteNameTag,
                preservedDocenteSet
              );
            }
          }
        }

        if (isSummary) {
          const coverOverride = transformSummaryCoverCell(
            cell.address,
            updatedText,
            rowLabelByRow.get(rowNumber),
            options.profile
          );
          if (coverOverride !== null) {
            updatedText = coverOverride;
          }
        }

        updatedText = sanitizeXml10(updatedText);

        // Sempre neutraliza hyperlinks mailto:, URLs com parâmetros sensíveis (A11) ou células tarjadas
        const hasSensitiveHyperlink = hasSensitiveHyperlinkTarget(rawHyperlink);
        const shouldStripHyperlink =
          hadHyperlink &&
          (forceStripHyperlink ||
            hasSensitiveHyperlink ||
            updatedText !== textInput);

        if (updatedText !== textInput || shouldStripHyperlink) {
          if (hadHyperlink) {
            removedHyperlinksCount++;
          }
          cell.value = updatedText;
          redactedCellsCount++;
        }
      });
    });
  });

  // Em PUBLICO_ANONIMIZADO, insere nota discreta de rastreabilidade na célula-âncora livre de imagens
  // embutidas antes de removê-las do pacote OOXML (evita contagem 0 e sinaliza visualmente a supressão)
  let insertedEmbeddedMediaNotes = 0;
  if (options.profile === 'PUBLICO_ANONIMIZADO') {
    const mediaNoteText =
      style === 'CLASSIC_MASK'
        ? `${discenteNameTag} (imagem embutida suprimida)`
        : `${discenteNameTag} (imagem embutida suprimida)`;
    workbook.eachSheet((ws) => {
      const sheetImages = typeof ws.getImages === 'function' ? ws.getImages() : [];
      if (!sheetImages || sheetImages.length === 0) return;
      const sheetMergeIndex = buildWorksheetMergeIndex(ws);
      const placedAddresses = new Set<string>();
      for (const img of sheetImages) {
        const tl = img.range?.tl as
          | { nativeRow?: number; nativeCol?: number; row?: number; col?: number }
          | undefined;
        const rawRow = tl?.nativeRow ?? tl?.row ?? 0;
        const rawCol = tl?.nativeCol ?? tl?.col ?? 0;
        const startRow = Math.max(1, Math.floor(rawRow) + 1);
        const targetCol = Math.max(1, Math.floor(rawCol) + 1);

        // Localiza a primeira célula livre na coluna-âncora a partir da linha de ancoragem
        for (let r = startRow; r <= startRow + 5; r++) {
          const candidateCell = ws.getCell(r, targetCol);
          if (isSlaveMergedCell(candidateCell, sheetMergeIndex)) continue;
          if (isFormulaValue(candidateCell.value)) continue;
          const existingTxt = extractPlainText(candidateCell.value);
          if (existingTxt && existingTxt.trim().length > 0) continue;
          if (placedAddresses.has(candidateCell.address)) break;
          candidateCell.value = sanitizeXml10(mediaNoteText);
          placedAddresses.add(candidateCell.address);
          insertedEmbeddedMediaNotes++;
          redactedCellsCount++;
          break;
        }
      }
    });
  }

  // Limpeza de metadados internos do workbook
  if (scrubMetadata) {
    workbook.creator = 'Autoria Ocultada';
    workbook.lastModifiedBy = sanitizeXml10(modifiedByLabel);
    workbook.subject = '';
    workbook.keywords = '';
    workbook.description = '';
    workbook.company = '';
    workbook.manager = '';
  }

  // Remove notas/comentários de célula no modelo ExcelJS antes de serializar (A11)
  workbook.eachSheet((ws) => {
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (cell.note) (cell as unknown as { _comment?: unknown })._comment = undefined;
      });
    });
  });

  // Gera o pacote .xlsx limpo pelo ExcelJS e reempacota sem diretórios vazios com DEFLATE
  const rawExcelBuffer = await workbook.xlsx.writeBuffer();
  const repackZip = await JSZip.loadAsync(rawExcelBuffer);
  let strippedMediaPaths: string[] = [];
  let strippedDrawingPaths: string[] = [];
  if (options.profile === 'PUBLICO_ANONIMIZADO') {
    const mediaStrip = await stripEmbeddedMediaAndDrawingsFromXlsxZip(repackZip);
    strippedMediaPaths = mediaStrip.strippedMediaPaths;
    strippedDrawingPaths = mediaStrip.strippedDrawingPaths;
    if (mediaStrip.totalStripped > 0 && insertedEmbeddedMediaNotes === 0) {
      redactedCellsCount += mediaStrip.totalStripped;
    }
  }
  await stripXlsxAuxiliaryArtifacts(repackZip);
  if (scrubMetadata) {
    await scrubExcelJsMetadataXml(repackZip, modifiedByLabel);
  }
  const outputBuffer = await repackZipCleanArrayBuffer(repackZip);
  const outputBytes = new Uint8Array(outputBuffer);

  const blob = new Blob([outputBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const suggestedFileName = normalizeAsciiFilename(originalFileName, options.profile);
  const audit = await auditRedactedXlsx(outputBuffer, {
    profile: options.profile,
    redactedCellsCount,
    removedHyperlinksCount,
    nonEmptyCellsBefore,
    knownHandles,
    preserveInstitutionalPhones,
    suggestedFileName,
    preservedDocenteSet,
    preservedInstitutionalEmails,
    strippedMediaPaths,
    strippedDrawingPaths,
  });

  return {
    blob,
    bytes: outputBytes,
    originalSha256,
    suggestedFileName,
    audit,
  };
}

// ---------------------------------------------------------------------------
// 6. AUTOAUDITORIA BLOQUEANTE PÓS-GRAVAÇÃO (ZIP XML + RELEITURA EXCELJS)
// ---------------------------------------------------------------------------

export async function auditRedactedXlsx(
  buffer: ArrayBuffer,
  ctx: {
    profile: RedactionProfile;
    redactedCellsCount: number;
    emptiedSharedStringsCount?: number;
    removedHyperlinksCount: number;
    nonEmptyCellsBefore?: number;
    knownHandles: Set<string>;
    preserveInstitutionalPhones: boolean;
    suggestedFileName: string;
    preservedDocenteSet: Set<string>;
    preservedInstitutionalEmails?: Set<string>;
    sheetsMeta?: Array<{ name: string; path: string }>;
    strippedMediaPaths?: string[];
    strippedDrawingPaths?: string[];
  }
): Promise<RedactionAuditReport> {
  const zip = await JSZip.loadAsync(buffer);
  const issues: AuditIssue[] = [];
  const sha256 = await computeSha256Hex(buffer);

  // 0) Registro informativo quando imagens/desenhos embutidos foram suprimidos no perfil público
  const strippedMediaCount = ctx.strippedMediaPaths?.length ?? 0;
  const strippedDrawingCount = (ctx.strippedDrawingPaths ?? []).filter((p) => !/\/_rels\//i.test(p)).length;
  if (ctx.profile === 'PUBLICO_ANONIMIZADO' && (strippedMediaCount > 0 || strippedDrawingCount > 0)) {
    issues.push({
      severity: 'warning',
      sheet: 'xl/media',
      rule: 'EMBEDDED_MEDIA_STRIPPED',
      message: `Mídia/desenho embutido suprimido preventivamente no perfil público (${strippedMediaCount} arquivo(s) em xl/media, ${strippedDrawingCount} desenho(s) em xl/drawings).`,
    });
  }

  // 0.5) Gate bloqueante: zero imagens/desenhos residuais em xl/media/* ou xl/drawings/* no perfil público (MV-DOC-166)
  if (ctx.profile === 'PUBLICO_ANONIMIZADO') {
    const residualMediaOrDrawings = Object.keys(zip.files).filter(
      (p) =>
        !zip.files[p].dir &&
        (EMBEDDED_MEDIA_PATH_RE.test(p) || EMBEDDED_DRAWING_PATH_RE.test(p))
    );
    for (const residualPath of residualMediaOrDrawings) {
      issues.push({
        severity: 'error',
        sheet: residualPath,
        rule: 'EMBEDDED_MEDIA_LEAK',
        message: `Imagem ou desenho embutido residual detectado no pacote .xlsx público (${residualPath}).`,
      });
    }
  }

  // 1) Integridade estrutural OOXML (XML 1.0, DOMParser <parsererror>, calcChain, sharedStrings, ZIP sem pastas vazias)
  const ooxmlIssues = await auditXlsxOoxmlIntegrity(zip);
  for (const oi of ooxmlIssues) {
    issues.push({
      severity: 'error',
      sheet: oi.sheet,
      cell: oi.cell,
      rule: oi.rule,
      message: oi.message,
    });
  }

  // 2) Nome público não pode conter "RESTRITO"
  if (
    ctx.profile === 'PUBLICO_ANONIMIZADO' &&
    /(?<![A-Za-z0-9])RESTRITO(?![A-Za-z0-9])/i.test(ctx.suggestedFileName)
  ) {
    issues.push({
      severity: 'error',
      sheet: 'filename',
      rule: 'RESTRICTED_FILENAME',
      message: `O nome do arquivo público ainda contém o termo "RESTRITO": ${ctx.suggestedFileName}`,
    });
  }

  // 3) Varredura integral de todos os XMLs e .rels do pacote
  const xmlFiles = Object.keys(zip.files).filter(
    (f) => !zip.files[f].dir && /\.(xml|rels)$/i.test(f)
  );
  for (const path of xmlFiles) {
    const content = await zip.file(path)!.async('string');

    if (/mailto:/i.test(content)) {
      issues.push({
        severity: 'error',
        sheet: path,
        rule: 'MAILTO_LEAK',
        message: `Link mailto: encontrado em ${path}.`,
      });
    }

    const allowedOrgEmails = ctx.preservedInstitutionalEmails;
    const emailLeaks = (content.match(RE_FULL_EMAIL) ?? []).filter(
      (em) => !allowedOrgEmails?.has(em.toLowerCase())
    );
    const incompleteLeaks = content.match(RE_INCOMPLETE_EMAIL) ?? [];
    const totalLeaks = emailLeaks.length + incompleteLeaks.length;
    if (totalLeaks > 0) {
      issues.push({
        severity: 'error',
        sheet: path,
        rule: 'EMAIL_LEAK_XML',
        message: `${totalLeaks} endereço(s) de e-mail residual(is) detectado(s) no XML interno (${path}).`,
      });
    }
  }

  // 3.5) Portões A11: comentários, custom.xml, miniatura, objetos, abas ocultas, validações, definedNames e links com parâmetros
  for (const path of Object.keys(zip.files)) {
    if (zip.files[path].dir) continue;
    if (/^xl\/(?:comments\d*\.xml|threadedComments\/|persons\/)/i.test(path)) {
      issues.push({
        severity: 'error',
        sheet: path,
        rule: 'XLSX_COMMENTS_LEAK',
        message: `Comentário ou lista de autores residual detectada (${path}).`,
      });
    } else if (/^xl\/(?:embeddings|charts|activeX|externalLinks|pivotCache)\//i.test(path)) {
      issues.push({
        severity: 'error',
        sheet: path,
        rule: 'XLSX_EMBEDDED_OBJECT_LEAK',
        message: `Objeto, gráfico, cache dinâmico ou vínculo externo não auditável detectado (${path}).`,
      });
    } else if (/^docProps\/thumbnail\./i.test(path)) {
      issues.push({
        severity: 'error',
        sheet: path,
        rule: 'XLSX_THUMBNAIL_LEAK',
        message: `Miniatura residual detectada no pacote XLSX (${path}).`,
      });
    } else if (path.toLowerCase() === 'docprops/custom.xml') {
      const cXml = await zip.file(path)!.async('string');
      if (/<(?:[A-Za-z0-9_-]+:)?property\b/i.test(cXml)) {
        issues.push({
          severity: 'error',
          sheet: path,
          rule: 'XLSX_CUSTOM_PROPS_LEAK',
          message: 'Propriedades personalizadas residuais detectadas em docProps/custom.xml.',
        });
      }
    }
  }

  const wbAuditFile = zip.file('xl/workbook.xml');
  if (wbAuditFile) {
    const wbXml = await wbAuditFile.async('string');
    if (ctx.profile === 'PUBLICO_ANONIMIZADO') {
      const hiddenSheetRe = /<sheet\b[^>]*\bstate="(hidden|veryHidden)"[^>]*>/gi;
      let hm: RegExpExecArray | null;
      while ((hm = hiddenSheetRe.exec(wbXml)) !== null) {
        const nameM = hm[0].match(/\bname="([^"]+)"/i);
        issues.push({
          severity: 'error',
          sheet: nameM?.[1] ?? 'xl/workbook.xml',
          rule: 'XLSX_HIDDEN_SHEET_LEAK',
          message: `Aba oculta (${hm[1]}) detectada em cópia pública (${nameM?.[1] ?? 'sem nome'}); revise ou remova antes de exportar.`,
        });
      }
    }
    const defNameRe = /<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/gi;
    let dm: RegExpExecArray | null;
    while ((dm = defNameRe.exec(wbXml)) !== null) {
      if (/\bname="_xlnm\./i.test(dm[1])) continue;
      if (/"|&quot;/.test(dm[2]) || Boolean(dm[2].match(RE_FULL_EMAIL)) || Boolean(dm[2].match(RE_CPF_FORMATTED))) {
        issues.push({
          severity: 'error',
          sheet: 'xl/workbook.xml',
          rule: 'XLSX_DEFINED_NAME_LEAK',
          message: 'Nome definido (definedName) com texto literal ou dado sensível residual em xl/workbook.xml.',
        });
      }
    }
  }

  for (const path of xmlFiles) {
    const content = await zip.file(path)!.async('string');
    if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(path) && /<dataValidation\b/i.test(content)) {
      const dvRe = /<dataValidation\b[^>]*>[\s\S]*?<\/dataValidation>/gi;
      let vm: RegExpExecArray | null;
      while ((vm = dvRe.exec(content)) !== null) {
        if (/<formula1[^>]*>\s*(?:&quot;|")/i.test(vm[0]) || Boolean(vm[0].match(RE_FULL_EMAIL)) || Boolean(vm[0].match(RE_CPF_FORMATTED))) {
          issues.push({
            severity: 'error',
            sheet: path,
            rule: 'XLSX_DATA_VALIDATION_LEAK',
            message: `Validação de dados com lista literal ou dado sensível residual em ${path}.`,
          });
          break;
        }
      }
    }
    if (/^xl\/worksheets\/_rels\/.*\.rels$/i.test(path)) {
      const relRe = /<Relationship\b[^>]*Target="([^"]+)"[^>]*>/gi;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(content)) !== null) {
        if (!/hyperlink/i.test(rm[0])) continue;
        const target = rm[1].replace(/&amp;/g, '&');
        if (!/^mailto:/i.test(target) && hasSensitiveHyperlinkTarget(target)) {
          issues.push({
            severity: 'error',
            sheet: path,
            rule: 'XLSX_SENSITIVE_HYPERLINK_LEAK',
            message: `Hyperlink externo com parâmetros sensíveis detectado em ${path}.`,
          });
        }
      }
    }
  }

  // 4) Releitura independente via ExcelJS (garante que o arquivo abre sem erros e sem perda de células)
  let nonEmptyCellsAfter = 0;
  try {
    const verifyWb = createExcelWorkbook();
    await verifyWb.xlsx.load(buffer);
    nonEmptyCellsAfter = countNonEmptyCells(verifyWb);

    if (
      ctx.nonEmptyCellsBefore !== undefined &&
      ctx.nonEmptyCellsBefore > 0 &&
      nonEmptyCellsAfter < Math.floor(ctx.nonEmptyCellsBefore * 0.95)
    ) {
      issues.push({
        severity: 'error',
        sheet: 'workbook',
        rule: 'CELL_DATA_LOSS',
        message: `Perda inesperada de células detectada na releitura ExcelJS (antes: ${ctx.nonEmptyCellsBefore}, depois: ${nonEmptyCellsAfter}).`,
      });
    }

    const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;

    verifyWb.eachSheet((ws) => {
      const auditMergeIndex = buildWorksheetMergeIndex(ws);
      const isCover = isSummaryCoverSheet(ws.name);
      let auditTabularHeaders = 0;
      const auditHeadersByCol = new Map<number, string>();
      ws.getRow(1).eachCell({ includeEmpty: false }, (c, colNumber) => {
        if (isSlaveMergedCell(c, auditMergeIndex)) return;
        const h = (extractPlainText(c.value) ?? '').trim();
        if (h) auditHeadersByCol.set(colNumber, h);
        if (
          isFullContactColumn(h) ||
          isDiscenteIdentityColumn(h) ||
          isProtectedMetadataColumn(h) ||
          isObservationsColumn(h)
        ) {
          auditTabularHeaders++;
        }
      });
      const isAuditTabular = auditTabularHeaders >= 2;
      let auditSection: SheetFormSection = 'none';

      ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        auditSection = detectRowFormSectionTransition(
          row,
          auditSection,
          isAuditTabular,
          auditMergeIndex
        );

        row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
          if (isSlaveMergedCell(cell, auditMergeIndex)) return;
          const ref = cell.address;
          const txt = extractPlainText(cell.value);
          if (!txt) return;

          if (ctx.profile === 'PUBLICO_ANONIMIZADO') {
            if (isCover && ref.toUpperCase() === 'A1' && /\bRESTRITO\b/i.test(txt)) {
              issues.push({
                severity: 'error',
                sheet: ws.name,
                cell: ref,
                rule: 'RESTRICTED_COVER_TITLE',
                message: `A célula ${ws.name}!A1 ainda exibe o rótulo "RESTRITO" em cópia pública anonimizada.`,
              });
            }

            const nominalBeforeEmail = findNominalSpansBeforeEmailAngle(
              txt,
              ctx.preservedDocenteSet
            );
            if (nominalBeforeEmail.length > 0) {
              issues.push({
                severity: 'error',
                sheet: ws.name,
                cell: ref,
                rule: 'NOMINAL_BEFORE_REDACTED_EMAIL',
                message: `Texto nominal antes de "<[OCULTADO: ..." detectado em ${ws.name}!${ref}.`,
              });
            }

            const exposedTail = findExposedSurnameTailAfterTag(
              txt,
              discenteTag,
              ctx.preservedDocenteSet
            );
            if (exposedTail) {
              issues.push({
                severity: 'error',
                sheet: ws.name,
                cell: ref,
                rule: 'EXPOSED_SURNAME_TAIL',
                message: `Sobrenome ou inicial solta após etiqueta de Identidade Discente em ${ws.name}!${ref}.`,
              });
            }
          }

          const noUrls = txt.replace(RE_URL, '');

          // Vazamento residual de CPF formatado ou RG estadual/MG
          const cpfLeaks = noUrls.match(RE_CPF_FORMATTED) ?? [];
          const rgLeaks = noUrls.match(RE_RG_STATE) ?? [];
          if (cpfLeaks.length > 0 || rgLeaks.length > 0) {
            issues.push({
              severity: 'error',
              sheet: ws.name,
              cell: ref || undefined,
              rule: 'CPF_OR_RG_LEAK',
              message: `CPF/RG residual detectado em ${ws.name}!${ref} (${cpfLeaks[0] ?? rgLeaks[0]}).`,
            });
          }

          // Vazamento residual de CEP residencial dentro da seção pessoal (DIRIGENTE / DADOS PESSOAIS)
          if (auditSection === 'personal') {
            const cepLeaks = noUrls.match(RE_RESIDENTIAL_CEP_IN_PERSONAL) ?? [];
            if (cepLeaks.length > 0) {
              issues.push({
                severity: 'error',
                sheet: ws.name,
                cell: ref || undefined,
                rule: 'RESIDENTIAL_CEP_LEAK',
                message: `CEP residencial residual detectado na seção pessoal em ${ws.name}!${ref} (${cepLeaks[0]}).`,
              });
            }
          }

          const auditColHeader = auditHeadersByCol.get(colNumber) ?? '';
          const auditUpperLabel =
            rowNumber > 1
              ? getUpperRowMasterLabel(ws, rowNumber, colNumber, cell, auditMergeIndex)
              : '';
          const isAuditSiafiBudgetCell =
            SIAFI_BUDGET_LABEL_RE.test(auditColHeader) ||
            SIAFI_BUDGET_LABEL_RE.test(auditUpperLabel) ||
            (txt.includes('\n') && SIAFI_BUDGET_LABEL_RE.test(txt.split(/\r?\n/)[0] ?? ''));

          if (auditSection !== 'institutional' && !isAuditSiafiBudgetCell) {
            const phoneMatches = noUrls.match(RE_PHONE_IN_TEXT) ?? [];
            for (const m of phoneMatches) {
              const digits = m.replace(/\D/g, '');
              const maxDigits = digits.startsWith('55') ? 13 : 11;
              if (digits.length < 7 || digits.length > maxDigits) continue;
              const idx = noUrls.indexOf(m);
              const before = noUrls.slice(Math.max(0, idx - 45), idx);
              if (RE_PROTECTED_NUMBER_CONTEXT.test(before)) continue;
              if (
                ctx.preserveInstitutionalPhones &&
                RE_INSTITUTIONAL_PHONE_CONTEXT.test(before)
              ) {
                continue;
              }
              if (/^(1[0-9]|20)\d{2}\s*[-–—./]\s*(1[0-9]|20)\d{2}$/.test(m.trim())) continue;

              issues.push({
                severity: 'warning',
                sheet: ws.name,
                cell: ref || undefined,
                rule: 'POSSIBLE_PHONE_LEAK',
                message: `Sequência numérica suspeita de telefone encontrada em ${ws.name}!${ref}.`,
              });
            }
          }
        });
      });
    });
  } catch (err) {
    issues.push({
      severity: 'error',
      sheet: 'workbook',
      rule: 'EXCELJS_RELOAD_FAILED',
      message: `Falha ao reabrir o arquivo .xlsx gerado via ExcelJS: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    passed: !hasErrors,
    profile: ctx.profile,
    sha256,
    outputSizeBytes: buffer.byteLength,
    redactedCellsCount: ctx.redactedCellsCount,
    emptiedSharedStringsCount: ctx.emptiedSharedStringsCount ?? 0,
    removedHyperlinksCount: ctx.removedHyperlinksCount,
    nonEmptyCellsBefore: ctx.nonEmptyCellsBefore,
    nonEmptyCellsAfter,
    issues,
  };
}
