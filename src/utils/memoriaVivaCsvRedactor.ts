import {
  applyPublicDiscenteFreeTextPostRules,
  buildDiscenteNamePatterns,
  isObservationsColumn,
  LEGAL_REDACTION_CATALOG,
  normalizeAsciiFilename,
  stripNameAnnotations,
  type LegalRedactionCategory,
} from './legalRedactionCatalog';
import { computeSha256Hex } from '../core/hash';
import { isValidBrCpfDigits } from '../core/patterns';
import {
  DEFAULT_FIXED_MASK,
  type AuditIssue,
  type RedactionAuditReport,
  type RedactionProfile,
  type RedactionResult,
} from '../core/redactionTypes';
import {
  INSTITUTIONAL_SHEET_PATTERNS,
  isDiscenteIdentityColumn,
  isBulkContactListColumn,
  isCadastralDataColumn,
  isFullContactColumn,
  isProtectedMetadataColumn,
  matchesAnyPattern,
} from '../core/spreadsheetRules';
import { redactDocxParagraphText } from '../core/paragraphRedactor';

export interface CsvRedactionOptions {
  profile: RedactionProfile;
  redactionMode?: 'legal' | 'bar';
  /** Lista auxiliar opcional de nomes de discentes */
  discenteNames?: string[];
  /** Lista auxiliar opcional de docentes/coordenação a preservar */
  preservedDocenteNames?: string[];
  /** Termos extras manuais */
  customTerms?: string[];
  /** Preserva telefones precedidos por rótulo institucional (ex.: SME/UFMG) */
  preserveInstitutionalPhones?: boolean;
  /** Oculta integralmente a coluna Observacoes no perfil público */
  hideObservationsInPublic?: boolean;
}

export interface CsvRedactionDetailedResult extends RedactionResult {
  bytes: Uint8Array;
  originalSha256: string;
  delimiter: ',' | ';' | '\t';
  rowsProcessed: number;
}

const INDIRECT_ID_COL_PATTERNS: RegExp[] = [
  /link_?lattes/i,
  /^lattes/i,
  /perfil_?acad/i,
  /^orcid/i,
  /^escavador/i,
  /^linkedin/i,
  /rede_?social/i,
];

const MINOR_ROW_INDICATOR_RE = /\bmenor\s+de\b|\b1[0-7]\s*anos\b|\b[1-9]\s*anos\b/i;

function foldAscii(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}


function formatCategoryTag(category: LegalRedactionCategory, mode: 'legal' | 'bar'): string {
  return mode === 'bar' ? DEFAULT_FIXED_MASK : LEGAL_REDACTION_CATALOG[category].cellTag;
}

/**
 * Decodifica bytes CSV/TSV tentando UTF-8 estrito (com remoção de BOM) e recorrendo a Windows-1252
 * quando o arquivo veio de exportação legada do Excel Windows.
 */
function decodeCsvInput(bytes: Uint8Array): string {
  // A12: Excel "Texto Unicode" gera UTF-16 LE/BE com BOM proprio.
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes).replace(/^\uFEFF/, '');
  }
  // Heuristica para UTF-16 sem BOM: muitos bytes nulos alternados no inicio.
  if (bytes.length >= 4) {
    let zeroOdd = 0;
    let zeroEven = 0;
    const sampleLen = Math.min(bytes.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (bytes[i] === 0) (i % 2 === 0 ? zeroEven++ : zeroOdd++);
    }
    if (zeroEven > sampleLen * 0.2 || zeroOdd > sampleLen * 0.2) {
      const enc = zeroOdd >= zeroEven ? 'utf-16le' : 'utf-16be';
      return new TextDecoder(enc).decode(bytes).replace(/^\uFEFF/, '');
    }
  }
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return decoded.replace(/^\uFEFF/, '');
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(bytes).replace(/^\uFEFF/, '');
    } catch {
      return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
    }
  }
}

export function detectCsvOrTsvDelimiter(
  content: string,
  fileName?: string
): ',' | ';' | '\t' {
  if (fileName && /\.tsv$/i.test(fileName.trim())) {
    return '\t';
  }
  const sampleLines = content
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 5);
  const firstLine = sampleLines[0] ?? '';

  const countOutsideQuotes = (line: string, delim: string): number => {
    let inQ = false;
    let count = 0;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') inQ = !inQ;
      else if (!inQ && ch === delim) count++;
    }
    return count;
  };

  const tabCount = countOutsideQuotes(firstLine, '\t');
  const semiCount = countOutsideQuotes(firstLine, ';');
  const commaCount = countOutsideQuotes(firstLine, ',');

  if (tabCount > semiCount && tabCount > commaCount && tabCount > 0) return '\t';
  if (semiCount >= commaCount && semiCount > 0) return ';';
  return ',';
}

export function parseCsvMatrix(content: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

function serializeCsvMatrix(rows: string[][], delimiter: string): string {
  return rows
    .map((row) =>
      row
        .map((val) => {
          if (
            val.includes(delimiter) ||
            val.includes('"') ||
            val.includes('\n') ||
            val.includes('\r')
          ) {
            return `"${val.replace(/"/g, '""')}"`;
          }
          return val;
        })
        .join(delimiter)
    )
    .join('\r\n');
}

export async function auditRedactedCsv(
  redactedBytes: Uint8Array,
  options: {
    profile: RedactionProfile;
    outputFileName?: string;
    discenteNames?: string[];
    redactedCellsCount: number;
  }
): Promise<RedactionAuditReport> {
  const issues: AuditIssue[] = [];
  const isPublic = options.profile === 'PUBLICO_ANONIMIZADO';
  const sha256 = await computeSha256Hex(redactedBytes);

  if (
    isPublic &&
    options.outputFileName &&
    /(?<![A-Za-z0-9])(?:RESTRITO|CONFIDENCIAL|SIGILOSO)(?![A-Za-z0-9])/i.test(
      options.outputFileName
    )
  ) {
    issues.push({
      severity: 'error',
      sheet: 'Arquivo',
      rule: 'RESTRICTED_FILENAME',
      message: `O nome de saída "${options.outputFileName}" ainda contém rótulo restrito no perfil público.`,
    });
  }

  // Verificar UTF-8 BOM (\uFEFF -> 0xEF 0xBB 0xBF) obrigatório para Excel e LibreOffice Calc
  const hasUtf8Bom =
    redactedBytes.length >= 3 &&
    redactedBytes[0] === 0xef &&
    redactedBytes[1] === 0xbb &&
    redactedBytes[2] === 0xbf;
  if (!hasUtf8Bom) {
    issues.push({
      severity: 'error',
      sheet: 'CSV',
      rule: 'CSV_MISSING_UTF8_BOM',
      message: 'Arquivo CSV/TSV exportado sem assinatura UTF-8 com BOM (acentos podem corromper no Excel).',
    });
  }

  const text = new TextDecoder('utf-8').decode(redactedBytes).replace(/^\uFEFF/, '');
  if (/mailto:/i.test(text)) {
    issues.push({
      severity: 'error',
      sheet: 'CSV',
      rule: 'CSV_MAILTO_LEAK',
      message: 'Link mailto: residual encontrado no arquivo CSV/TSV exportado.',
    });
  }
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(text)) {
    issues.push({
      severity: 'error',
      sheet: 'CSV',
      rule: 'CSV_EMAIL_LEAK',
      message: 'E-mail residual encontrado no arquivo CSV/TSV exportado.',
    });
  }
  const cpfM = text.match(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/);
  if (cpfM && isValidBrCpfDigits(cpfM[0].replace(/\D/g, ''))) {
    issues.push({
      severity: 'error',
      sheet: 'CSV',
      rule: 'CSV_CPF_LEAK',
      message: 'CPF residual encontrado no arquivo CSV/TSV exportado.',
    });
  }

  if (isPublic && options.discenteNames && options.discenteNames.length > 0) {
    const folded = foldAscii(text);
    for (const rawName of options.discenteNames) {
      const clean = stripNameAnnotations(rawName);
      if (clean.length < 6) continue;
      if (folded.includes(foldAscii(clean))) {
        issues.push({
          severity: 'error',
          sheet: 'CSV',
          rule: 'CSV_DISCENTE_LEAK',
          message: 'Nome de discente permaneceu em texto claro no CSV/TSV exportado.',
        });
        break;
      }
    }
  }

  return {
    passed: !issues.some((i) => i.severity === 'error'),
    profile: options.profile,
    sha256,
    outputSizeBytes: redactedBytes.byteLength,
    redactedCellsCount: options.redactedCellsCount,
    emptiedSharedStringsCount: 0,
    removedHyperlinksCount: 0,
    issues,
  };
}

/**
 * Tarja arquivos `.csv` e `.tsv` aplicando as mesmas regras de esquema de colunas e Passada 2
 * do módulo `.xlsx`, exportando sempre em UTF-8 com BOM (`\uFEFF`) para abertura limpa com acentos
 * no Microsoft Excel e no LibreOffice Calc.
 */
export async function redactMemoriaVivaCsv(
  input: File | Blob | ArrayBuffer | Uint8Array,
  originalFileName: string,
  options: CsvRedactionOptions
): Promise<CsvRedactionDetailedResult> {
  const inputBytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(await input.arrayBuffer());

  const originalSha256 = await computeSha256Hex(inputBytes);
  const decoded = decodeCsvInput(inputBytes);
  if (decoded.includes('\0')) {
    throw new Error('Arquivo CSV/TSV contem bytes nulos (binario ou codificacao nao suportada): exportacao bloqueada.');
  }
  const delimiter = detectCsvOrTsvDelimiter(decoded, originalFileName);
  const matrix = parseCsvMatrix(decoded, delimiter);

  const isPublic = options.profile === 'PUBLICO_ANONIMIZADO';
  const mode = options.redactionMode ?? 'legal';
  const preserveInstPhones = options.preserveInstitutionalPhones ?? true;
  const hideObsInPublic = options.hideObservationsInPublic ?? false;
  const isInstFile = matchesAnyPattern(originalFileName, INSTITUTIONAL_SHEET_PATTERNS);

  const headers = matrix[0] ?? [];
  const discenteNames: string[] = [...(options.discenteNames ?? [])];
  const docenteNames: string[] = [...(options.preservedDocenteNames ?? [])];

  // Passada 1: coletar nomes de discentes / docentes a partir das colunas nominais
  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    for (let c = 0; c < row.length; c++) {
      const header = headers[c]?.trim();
      const val = row[c]?.trim() ?? '';
      if (!header || !val) continue;
      if (isDiscenteIdentityColumn(header)) {
        const clean = stripNameAnnotations(val);
        if (clean.length >= 4) {
          if (isInstFile) docenteNames.push(clean);
          else discenteNames.push(clean);
        }
      }
    }
  }

  const preservedDocenteSet = new Set(docenteNames.map((n) => foldAscii(stripNameAnnotations(n))));
  const discentePatterns =
    isPublic && discenteNames.length > 0
      ? buildDiscenteNamePatterns(discenteNames, docenteNames)
      : [];

  // Passada 2: tarjar por esquema de coluna + texto livre
  let redactedCellsCount = 0;
  const outMatrix: string[][] = matrix.map((row, rIdx) => {
    if (rIdx === 0) return [...row];

    let rowIsMinor = false;
    if (isPublic && !isInstFile) {
      for (let c = 0; c < row.length; c++) {
        const h = headers[c]?.trim() ?? '';
        if (isObservationsColumn(h) || /^situa[çc][ãa]o/i.test(h) || /status/i.test(h)) {
          if (MINOR_ROW_INDICATOR_RE.test(row[c] ?? '')) {
            rowIsMinor = true;
            break;
          }
        }
      }
    }

    return row.map((rawVal, cIdx) => {
      if (!rawVal || !rawVal.trim()) return rawVal;
      const header = headers[cIdx]?.trim() ?? '';
      let nextVal = rawVal;

      const isProtectedMeta = header ? isProtectedMetadataColumn(header) : false;
      const isAllowedMetaFreeText =
        /^fonte_drive$/i.test(header) || /^situa[çc][ãa]o/i.test(header);

      if (header && !isProtectedMeta && isFullContactColumn(header)) {
        if (isBulkContactListColumn(header)) {
          nextVal = formatCategoryTag('BULK_CONTACT_LIST', mode);
        } else if (isCadastralDataColumn(header)) {
          nextVal = formatCategoryTag('SENSITIVE_DOCUMENT_ID', mode);
        } else if (
          preserveInstPhones &&
          /\b(?:institucional|sme|ufmg|uemg|fae|fale|secretaria|reitoria)\b/i.test(rawVal) &&
          !rawVal.includes('@')
        ) {
          nextVal = rawVal;
        } else {
          nextVal = formatCategoryTag('PRIVATE_CONTACT', mode);
        }
      } else if (isPublic && !isInstFile && header && isDiscenteIdentityColumn(header)) {
        nextVal = formatCategoryTag(rowIsMinor ? 'MINOR_PROTECTION' : 'DISCENTE_IDENTITY', mode);
      } else if (
        isPublic &&
        !isInstFile &&
        header &&
        matchesAnyPattern(header, INDIRECT_ID_COL_PATTERNS)
      ) {
        nextVal = formatCategoryTag('DISCENTE_INDIRECT_ID', mode);
      } else if (
        isPublic &&
        !isInstFile &&
        hideObsInPublic &&
        header &&
        isObservationsColumn(header)
      ) {
        nextVal = formatCategoryTag('DISCENTE_INDIRECT_ID', mode);
      } else if (!isProtectedMeta || isAllowedMetaFreeText) {
        const isFacultyIdentity = isInstFile && Boolean(header) && isDiscenteIdentityColumn(header);
        const isFacultyLink =
          isInstFile && Boolean(header) && matchesAnyPattern(header, INDIRECT_ID_COL_PATTERNS);
        if (!isFacultyIdentity && !isFacultyLink) {
          const res = redactDocxParagraphText(nextVal, {
            profile: options.profile,
            redactionMode: mode,
            barMask: DEFAULT_FIXED_MASK,
            preserveInstitutionalPhones: preserveInstPhones,
            discentePatterns,
            preservedDocenteSet,
            customTerms: options.customTerms ?? [],
          });
          nextVal = res.redactedText;
          if (isPublic) {
            nextVal = applyPublicDiscenteFreeTextPostRules(
              nextVal,
              formatCategoryTag('DISCENTE_IDENTITY', mode),
              preservedDocenteSet
            );
          }
        }
      }

      if (nextVal !== rawVal) redactedCellsCount++;
      return nextVal;
    });
  });

  // Exportar em UTF-8 com BOM (\uFEFF) para Excel e LibreOffice Calc
  const csvBody = serializeCsvMatrix(outMatrix, delimiter);
  const bodyBytes = new TextEncoder().encode(csvBody);
  const outputBytes = new Uint8Array(3 + bodyBytes.length);
  outputBytes[0] = 0xef;
  outputBytes[1] = 0xbb;
  outputBytes[2] = 0xbf;
  outputBytes.set(bodyBytes, 3);

  const targetExt = /\.tsv$/i.test(originalFileName.trim()) ? 'tsv' : 'csv';
  const suggestedFileName = normalizeAsciiFilename(originalFileName, options.profile, targetExt);

  const audit = await auditRedactedCsv(outputBytes, {
    profile: options.profile,
    outputFileName: suggestedFileName,
    discenteNames: isInstFile ? [] : discenteNames,
    redactedCellsCount,
  });

  const blobBytes = new Uint8Array(outputBytes.byteLength);
  blobBytes.set(outputBytes);
  const blob = new Blob([blobBytes.buffer], {
    type: targetExt === 'tsv' ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8',
  });

  return {
    blob,
    bytes: outputBytes,
    originalSha256,
    suggestedFileName,
    audit,
    delimiter,
    rowsProcessed: outMatrix.length,
  };
}
