import JSZip from 'jszip';
import {
  applyRedactionsToText,
  detectInText,
  formatReplacement,
  isInstitutionalFacultySection,
} from './detector';
import {
  applyPublicDiscenteFreeTextPostRules,
  extractLattesFormulaTarget,
  fixSummaryLattesFormula,
  LEGAL_REDACTION_CATALOG,
  sanitizePublicFilenameBase,
  stripNameAnnotations,
  transformSummaryCoverCell,
} from '../utils/legalRedactionCatalog';
import {
  isDiscenteIdentityColumn,
  isFullContactColumn,
  isProtectedMetadataColumn,
  isSummaryCoverSheet,
} from '../core/spreadsheetRules';
import { createExcelWorkbook } from '../utils/memoriaVivaXlsxRedactor';
import {
  repackZipCleanUint8Array,
  sanitizeXml10,
} from '../utils/ooxmlPackaging';
import { repackOdfZipCleanUint8Array } from '../utils/memoriaVivaOdfRedactor';
import {
  detectLegacyOle2Kind,
  exportLegacyDocAsCleanDocx,
  exportLegacyPptAsCleanPptx,
  exportLegacyXlsAsCleanXlsx,
  parseLegacyDoc,
  parseLegacyPpt,
  parseLegacyXls,
} from './legacyOffice';
import type {
  DocumentBlock,
  DocumentMetadata,
  DocumentSection,
  Finding,
  NormProfileId,
  ParsedDocument,
  RedactionStyle,
  StyledSegment,
  SupportedFormat,
  TableBlock,
  TableCellData,
} from './types';

export function detectFileFormat(fileName: string): SupportedFormat | null {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'docx':
    case 'docm':
    case 'dotx':
    case 'dotm':
      return 'docx';
    case 'xlsx':
    case 'xlsm':
    case 'xltx':
    case 'xltm':
      return 'xlsx';
    case 'pptx':
    case 'pptm':
    case 'ppsx':
    case 'ppsm':
    case 'potx':
      return 'pptx';
    case 'rtf':
      return 'rtf';
    case 'odt':
      return 'odt';
    case 'ods':
      return 'ods';
    case 'odp':
      return 'odp';
    case 'csv':
    case 'tsv':
      return 'csv';
    case 'html':
    case 'htm':
      return 'html';
    case 'txt':
      return 'txt';
    case 'md':
    case 'markdown':
      return 'md';
    default:
      return null;
  }
}

export function getExportFormat(format: SupportedFormat): SupportedFormat {
  if (format === 'doc') return 'docx';
  if (format === 'xls') return 'xlsx';
  if (format === 'ppt') return 'pptx';
  return format;
}

export function getMimeType(format: SupportedFormat, fileName?: string): string {
  const effectiveFormat = getExportFormat(format);
  const ext = fileName?.split('.').pop()?.toLowerCase();
  if (ext === 'docm') return 'application/vnd.ms-word.document.macroEnabled.12';
  if (ext === 'xlsm') return 'application/vnd.ms-excel.sheet.macroEnabled.12';
  if (ext === 'pptm') return 'application/vnd.ms-powerpoint.presentation.macroEnabled.12';
  switch (effectiveFormat) {
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'rtf':
      return 'application/rtf';
    case 'odt':
      return 'application/vnd.oasis.opendocument.text';
    case 'ods':
      return 'application/vnd.oasis.opendocument.spreadsheet';
    case 'odp':
      return 'application/vnd.oasis.opendocument.presentation';
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'html':
      return 'text/html;charset=utf-8';
    case 'md':
      return 'text/markdown;charset=utf-8';
    case 'txt':
      return 'text/plain;charset=utf-8';
    default:
      return 'application/octet-stream';
  }
}

export function buildRedactedFileName(
  originalName: string,
  profileId?: NormProfileId,
  docFormat?: SupportedFormat
): string {
  const dot = originalName.lastIndexOf('.');
  const rawBase = dot > 0 ? originalName.slice(0, dot) : originalName;
  const rawExt = dot > 0 ? originalName.slice(dot).toLowerCase() : '';

  const targetExt =
    docFormat === 'doc'
      ? '.docx'
      : docFormat === 'xls'
        ? '.xlsx'
        : docFormat === 'ppt'
          ? '.pptx'
          : rawExt;

  const normalizedBase = rawBase
    // Strip repeated browser download suffixes like "(1)", "(2)" and duplicate redaction suffixes
    .replace(/(?:[_\-\s]*(?:tarjado(?:_interno)?|publico_anonimizado)|\s*\(\d+\))+$/gi, '')
    // Normalize accents to pure ASCII
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Replace spaces and non-canonical characters with underscores (preserving dots/hyphens)
    .replace(/[^A-Za-z0-9.\-]+/g, '_');

  const withoutClassification =
    profileId === 'memoria_viva_publico'
      ? sanitizePublicFilenameBase(normalizedBase)
      : normalizedBase.replace(/^(?:RESTRITO|CONFIDENCIAL|SIGILOSO)[_\-\s]+/i, '');

  const cleanedBase = withoutClassification
    .replace(/-{2,}/g, '-')
    .replace(/_+/g, '_')
    .replace(/_-|-_/g, '_')
    .replace(/^[_.\-]+|[_.\-]+$/g, '');

  const safeBase = cleanedBase || 'documento';
  const suffix =
    profileId === 'memoria_viva_publico'
      ? '_publico_anonimizado'
      : profileId === 'memoria_viva_interno'
        ? '_tarjado_interno'
        : '_tarjado';
  return `${safeBase}${suffix}${targetExt}`;
}

export function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

export function encodeXmlEntities(str: string): string {
  return sanitizeXml10(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

interface BalancedMatch {
  start: number;
  end: number;
  xml: string;
}

/**
 * Safely finds all non-self-closing balanced occurrences of <tagName ...>...</tagName>.
 * Handles self-closing <tagName .../> and nested occurrences without corrupting boundaries.
 */
function findBalancedElements(
  xml: string,
  tagName: string,
  topLevelOnly = false
): BalancedMatch[] {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenRe = new RegExp(`<(\\/)?${escaped}(?=[\\s/>])([^>]*)>`, 'g');
  const stack: number[] = [];
  const results: BalancedMatch[] = [];

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const attrs = m[2] ?? '';
    const isSelfClosing = !isClose && attrs.trimEnd().endsWith('/');

    if (isSelfClosing) {
      continue;
    }

    if (!isClose) {
      stack.push(m.index);
    } else if (stack.length > 0) {
      const openStart = stack.pop()!;
      const closeEnd = m.index + m[0].length;
      if (!topLevelOnly || stack.length === 0) {
        results.push({
          start: openStart,
          end: closeEnd,
          xml: xml.slice(openStart, closeEnd),
        });
      }
    }
  }

  results.sort((a, b) => a.start - b.start);
  return results;
}

interface XmlTextToken {
  kind: 'text' | 'virtual';
  fullStart: number;
  fullEnd: number;
  openTag: string;
  closeTag: string;
  decodedText: string;
  textStart: number;
  textEnd: number;
}

/**
 * Extracts text tokens inside an XML paragraph (<w:p> or <a:p>), properly honoring
 * <w:tab/>, <w:br/>, <w:cr/>, and <w:noBreakHyphen/> so words/CPFs/phones never smash together.
 */
function extractParagraphTokens(
  xmlFragment: string,
  textTagName: string
): XmlTextToken[] {
  const escaped = textTagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isWord = textTagName === 'w:t';
  const tokenRegex = isWord
    ? new RegExp(
        `(<${escaped}(?:\\s[^>]*[^/])?>)([\\s\\S]*?)(<\\/${escaped}>)|<(w:tab|w:br|w:cr|w:noBreakHyphen)(?:\\s[^>]*)?\\/>`,
        'g'
      )
    : new RegExp(
        `(<${escaped}(?:\\s[^>]*[^/])?>)([\\s\\S]*?)(<\\/${escaped}>)|<(a:br)(?:\\s[^>]*)?\\/>`,
        'g'
      );

  const tokens: XmlTextToken[] = [];
  let cursor = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRegex.exec(xmlFragment)) !== null) {
    if (m[1] !== undefined) {
      const decoded = decodeXmlEntities(m[2] ?? '');
      tokens.push({
        kind: 'text',
        fullStart: m.index,
        fullEnd: m.index + m[0].length,
        openTag: m[1],
        closeTag: m[3],
        decodedText: decoded,
        textStart: cursor,
        textEnd: cursor + decoded.length,
      });
      cursor += decoded.length;
    } else if (m[4]) {
      const vTag = m[4];
      const decoded =
        vTag === 'w:tab'
          ? ' '
          : vTag === 'w:noBreakHyphen'
          ? '-'
          : '\n';
      tokens.push({
        kind: 'virtual',
        fullStart: m.index,
        fullEnd: m.index + m[0].length,
        openTag: m[0],
        closeTag: '',
        decodedText: decoded,
        textStart: cursor,
        textEnd: cursor + decoded.length,
      });
      cursor += decoded.length;
    }
  }

  return tokens;
}

/**
 * Replaces approved finding spans inside an XML fragment's text tokens (<w:t> or <a:t>)
 * while preserving every surrounding run property (<w:rPr>, <a:rPr>), font, style, and structure.
 */
function redactXmlTextSpans(
  xmlFragment: string,
  tagName: string,
  unitFindings: Finding[],
  style: RedactionStyle,
  baseOffset = 0
): string {
  const approved = unitFindings
    .filter((f) => f.approved)
    .map((f) => ({
      ...f,
      start: f.start - baseOffset,
      end: f.end - baseOffset,
    }))
    .filter((f) => f.end > 0)
    .sort((a, b) => a.start - b.start);

  if (approved.length === 0) return xmlFragment;

  const tokens = extractParagraphTokens(xmlFragment, tagName);
  if (tokens.length === 0) return xmlFragment;

  let out = '';
  let lastXmlPos = 0;
  const emittedIds = new Set<string>();

  for (const token of tokens) {
    out += xmlFragment.slice(lastXmlPos, token.fullStart);

    const tStart = token.textStart;
    const tEnd = token.textEnd;

    if (token.kind === 'virtual') {
      // If a finding completely covers this virtual token (like <w:noBreakHyphen/> inside a CPF), omit it
      const covered = approved.some((f) => f.start <= tStart && f.end >= tEnd);
      if (!covered) {
        out += token.openTag;
      }
      lastXmlPos = token.fullEnd;
      continue;
    }

    let newText = '';
    let localPos = tStart;

    for (const f of approved) {
      if (f.end <= tStart) continue;
      if (f.start >= tEnd) break;

      if (f.start > localPos) {
        newText += token.decodedText.slice(localPos - tStart, f.start - tStart);
      }

      // Emit the full replacement on the FIRST text token overlapped by this finding
      // (even if the finding started on a virtual token like <w:tab/> or <w:noBreakHyphen/>),
      // while skipping findings that already started in an earlier paragraph (f.start < 0).
      if (f.start >= 0 && !emittedIds.has(f.id)) {
        newText += formatReplacement(f, style);
        emittedIds.add(f.id);
      }

      localPos = Math.min(tEnd, f.end);
    }

    if (localPos < tEnd) {
      newText += token.decodedText.slice(localPos - tStart);
    }

    let openTag = token.openTag;
    if (
      (newText.startsWith(' ') || newText.endsWith(' ')) &&
      !openTag.includes('xml:space')
    ) {
      openTag = openTag.replace(/>$/, ' xml:space="preserve">');
    }

    out += `${openTag}${encodeXmlEntities(newText)}${token.closeTag}`;
    lastXmlPos = token.fullEnd;
  }

  out += xmlFragment.slice(lastXmlPos);
  return out;
}

function parseCoreMetadata(coreXml: string | null): DocumentMetadata {
  if (!coreXml) return {};
  const grab = (tag: string) => {
    const m = coreXml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`));
    return m ? decodeXmlEntities(m[1]).trim() : undefined;
  };
  return {
    title: grab('dc:title'),
    author: grab('dc:creator'),
    lastModifiedBy: grab('cp:lastModifiedBy'),
    created: grab('dcterms:created'),
  };
}

function scrubCoreMetadataXml(coreXml: string): string {
  return coreXml
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?creator)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}>Autoria Ocultada</${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?lastModifiedBy)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}>Programa Memória Viva</${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?title)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?description)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?subject)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?keywords)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?category)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    );
}

function scrubAppMetadataXml(appXml: string): string {
  return appXml
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?Company)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?Manager)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?HyperlinkBase)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /(<((?:[A-Za-z0-9_-]+:)?TitlesOfParts)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi,
      (_m, openTag: string, _tagName: string, inner: string, closeTag: string) => {
        if (/<(?:[A-Za-z0-9_-]+:)?lpstr\b/i.test(inner)) {
          const cleanedInner = inner.replace(
            /<((?:[A-Za-z0-9_-]+:)?lpstr)\b[^>]*>[\s\S]*?<\/\1>/gi,
            (_lm, lpTag: string) => `<${lpTag}></${lpTag}>`
          );
          return `${openTag}${cleanedInner}${closeTag}`;
        }
        return `${openTag}${closeTag}`;
      }
    );
}

function scrubOdtMetaXml(metaXml: string): string {
  return metaXml
    .replace(
      /<dc:creator[^>]*>[\s\S]*?<\/dc:creator>/g,
      '<dc:creator>Autoria Ocultada</dc:creator>'
    )
    .replace(
      /<meta:initial-creator[^>]*>[\s\S]*?<\/meta:initial-creator>/g,
      '<meta:initial-creator>Autoria Ocultada</meta:initial-creator>'
    )
    .replace(/<dc:subject[^>]*>[\s\S]*?<\/dc:subject>/g, '<dc:subject></dc:subject>')
    .replace(
      /<dc:description[^>]*>[\s\S]*?<\/dc:description>/g,
      '<dc:description></dc:description>'
    )
    .replace(/<meta:keyword[^>]*>[\s\S]*?<\/meta:keyword>/g, '');
}

/**
 * Scrubs any hyperlink targets (e.g. mailto:email@..., Lattes/ORCID URLs) inside OOXML .rels files
 * that contain redacted sensitive strings so links cannot leak scrubbed PII on hover.
 */
async function scrubZipRelationships(
  zip: JSZip,
  approvedFindings: Finding[]
): Promise<void> {
  const needles = approvedFindings
    .map((f) => f.matchedText.trim().toLowerCase())
    .filter((s) => s.length >= 4);
  if (needles.length === 0) return;

  const relsPaths = Object.keys(zip.files).filter((p) => /\.rels$/i.test(p));
  for (const relPath of relsPaths) {
    const relXml = await zip.file(relPath)?.async('string');
    if (!relXml || !relXml.includes('Target=')) continue;

    let changed = false;
    const updated = relXml.replace(
      /(Target=")([^"]+)(")/gi,
      (full, prefix: string, rawTarget: string, suffix: string) => {
        const decoded = decodeXmlEntities(rawTarget).toLowerCase();
        const decodedUri = (() => {
          try {
            return decodeURIComponent(decoded);
          } catch {
            return decoded;
          }
        })();
        const matchesRedacted = needles.some(
          (n) => decoded.includes(n) || decodedUri.includes(n)
        );
        if (matchesRedacted) {
          changed = true;
          return `${prefix}#tarjado${suffix}`;
        }
        return full;
      }
    );

    if (changed) {
      zip.file(relPath, updated);
    }
  }
}

async function scrubOoxmlMetadata(zip: JSZip): Promise<void> {
  const coreXml = await zip.file('docProps/core.xml')?.async('string');
  if (coreXml) {
    zip.file('docProps/core.xml', scrubCoreMetadataXml(coreXml));
  }
  const appXml = await zip.file('docProps/app.xml')?.async('string');
  if (appXml) {
    zip.file('docProps/app.xml', scrubAppMetadataXml(appXml));
  }
}

function extractWordParagraphText(pXml: string): {
  text: string;
  runs: StyledSegment[];
} {
  const tokens = extractParagraphTokens(pXml, 'w:t');
  const fullText = tokens.map((t) => t.decodedText).join('');

  // Lightweight run styling extraction for visual fidelity in mirrored preview
  const runMatches = findBalancedElements(pXml, 'w:r', true);
  const runs: StyledSegment[] = [];
  for (const rm of runMatches) {
    const runXml = rm.xml;
    const bold =
      /<w:b(?:\s[^>]*)?\/>|<w:b(?:\s+w:val="(?:true|1)")?\s*>/i.test(runXml) &&
      !/<w:b\s+w:val="(?:false|0)"/i.test(runXml);
    const italic =
      /<w:i(?:\s[^>]*)?\/>|<w:i(?:\s+w:val="(?:true|1)")?\s*>/i.test(runXml) &&
      !/<w:i\s+w:val="(?:false|0)"/i.test(runXml);
    const underline = /<w:u\s+[^>]*w:val="(?!none)/i.test(runXml);
    const runText = extractParagraphTokens(runXml, 'w:t')
      .map((t) => t.decodedText)
      .join('');
    if (runText.length > 0) {
      runs.push({
        text: runText,
        style: bold || italic || underline ? { bold, italic, underline } : undefined,
      });
    }
  }

  return { text: fullText, runs };
}

function detectWordHeadingLevel(pXml: string): 1 | 2 | 3 | undefined {
  const styleMatch = pXml.match(/<w:pStyle\s+w:val="([^"]+)"/i);
  if (!styleMatch) return undefined;
  const val = styleMatch[1].toLowerCase();
  if (
    val.includes('title') ||
    val.includes('heading1') ||
    val.includes('titulo1') ||
    val.includes('ttulo1') ||
    val === '1'
  ) {
    return 1;
  }
  if (
    val.includes('heading2') ||
    val.includes('titulo2') ||
    val.includes('ttulo2') ||
    val === '2'
  ) {
    return 2;
  }
  if (
    val.includes('heading3') ||
    val.includes('titulo3') ||
    val.includes('ttulo3') ||
    val === '3'
  ) {
    return 3;
  }
  return undefined;
}

/**
 * Decides if row 0 of a table is a key-value data row (e.g., "CPF | 12345678901" or "Nome | João Silva")
 * rather than column headers ("Participante | CPF | Nota").
 */
function isKeyValueFirstRow(firstRowTexts: string[]): boolean {
  if (firstRowTexts.length !== 2) return false;
  const left = firstRowTexts[0].trim();
  const right = firstRowTexts[1].trim();
  if (!left || !right) return false;
  if (
    /\b(nome|cpf|rg|identidade|endere[çc]o|cep|telefone|celular|e-?mail|matr[íi]cula|ra|nota|m[ée]dia|nascimento|autor|discente|alun[oa]|participante)\b/i.test(
      left
    )
  ) {
    // Check if right side looks like a value (contains digits, @, multiple words, or matches PII)
    if (
      /\d/.test(right) ||
      right.includes('@') ||
      detectInText(right, { rowLabel: left }).length > 0
    ) {
      return true;
    }
  }
  return false;
}

function parseWordXmlPart(
  xml: string,
  zipPath: string,
  sectionPrefix: string
): DocumentBlock[] {
  // Index ALL balanced <w:p> elements across this XML file in exact document order
  const allParagraphs = findBalancedElements(xml, 'w:p', false);
  const pIndexByStart = new Map<number, number>();
  allParagraphs.forEach((p, idx) => {
    pIndexByStart.set(p.start, idx);
  });

  const bodyMatch = xml.match(/<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/);
  const containerXml = bodyMatch ? bodyMatch[1] : xml;
  const containerOffset = bodyMatch ? xml.indexOf(bodyMatch[1]) : 0;

  // Find top-level tables and paragraphs inside the container
  const topTables = findBalancedElements(containerXml, 'w:tbl', true);
  const consumedRanges: Array<{ start: number; end: number }> = [];
  const items: Array<{ order: number; block: DocumentBlock }> = [];
  let blockCounter = 1;

  for (const tbl of topTables) {
    const tblAbsStart = containerOffset + tbl.start;
    const tblAbsEnd = containerOffset + tbl.end;
    consumedRanges.push({ start: tblAbsStart, end: tblAbsEnd });

    const trMatches = findBalancedElements(tbl.xml, 'w:tr', true);
    const rawGrid: Array<
      Array<{
        text: string;
        pRefs: Array<{ index: number; start: number; end: number }>;
      }>
    > = [];

    for (const tr of trMatches) {
      const trAbsStart = tblAbsStart + tr.start;
      const tcMatches = findBalancedElements(tr.xml, 'w:tc', true);
      const rowCells: Array<{
        text: string;
        pRefs: Array<{ index: number; start: number; end: number }>;
      }> = [];

      for (const tc of tcMatches) {
        const tcAbsStart = trAbsStart + tc.start;
        const cellPs = findBalancedElements(tc.xml, 'w:p', false);
        const pRefs: Array<{ index: number; start: number; end: number }> = [];
        let combinedText = '';

        for (const cp of cellPs) {
          const pAbsStart = tcAbsStart + cp.start;
          const pIndex = pIndexByStart.get(pAbsStart) ?? -1;
          const { text } = extractWordParagraphText(cp.xml);
          if (combinedText.length > 0 && text.length > 0) {
            combinedText += '\n';
          }
          const segStart = combinedText.length;
          combinedText += text;
          const segEnd = combinedText.length;
          if (pIndex >= 0 && text.length > 0) {
            pRefs.push({ index: pIndex, start: segStart, end: segEnd });
          }
        }

        rowCells.push({ text: combinedText, pRefs });
      }

      if (rowCells.length > 0) {
        rawGrid.push(rowCells);
      }
    }

    if (rawGrid.length > 0) {
      const firstRowTexts = rawGrid[0].map((c) => c.text);
      const keyValueMode = isKeyValueFirstRow(firstRowTexts);
      const columnHeaders = keyValueMode ? [] : firstRowTexts;

      const rows: TableCellData[][] = rawGrid.map((rawRow, rIdx) =>
        rawRow.map((cell, cIdx) => {
          const isHeader = !keyValueMode && rIdx === 0;
          // Only treat left cell as rowLabel in genuine 2-column key-value tables (never bleed sibling data cells!)
          const leftLabel =
            keyValueMode && cIdx === 1 ? rawRow[0]?.text.trim() : undefined;
          return {
            id: `${sectionPrefix}-t${blockCounter}-r${rIdx}-c${cIdx}`,
            text: cell.text,
            isHeader,
            columnHeader: isHeader ? undefined : columnHeaders[cIdx],
            rowLabel: leftLabel || undefined,
            xmlRef: {
              zipPath,
              paragraphIndex: cell.pRefs[0]?.index ?? -1,
              paragraphIndices: cell.pRefs,
            },
          };
        })
      );

      items.push({
        order: tblAbsStart,
        block: {
          kind: 'table',
          id: `${sectionPrefix}-tbl-${blockCounter++}`,
          rows,
        },
      });
    }
  }

  // Add all paragraphs NOT already inside a top-level table (covers regular paragraphs, SDTs, and text boxes!)
  for (let i = 0; i < allParagraphs.length; i++) {
    const p = allParagraphs[i];
    const insideTable = consumedRanges.some(
      (r) => p.start >= r.start && p.end <= r.end
    );
    if (insideTable) continue;

    // Skip outer wrapper paragraphs that contain a nested <w:txbxContent> (whose inner <w:p>s are already processed)
    if (p.xml.includes('<w:txbxContent')) {
      const withoutTxbx = p.xml.replace(
        /<w:txbxContent[\s\S]*?<\/w:txbxContent>/g,
        ''
      );
      const { text } = extractWordParagraphText(withoutTxbx);
      if (!text.trim()) continue;
    }

    const { text, runs } = extractWordParagraphText(p.xml);
    if (text.trim().length === 0) continue;

    items.push({
      order: p.start,
      block: {
        kind: 'paragraph',
        id: `${sectionPrefix}-p-${blockCounter++}`,
        text,
        runs,
        headingLevel: detectWordHeadingLevel(p.xml),
        listItem: /<w:numPr>/.test(p.xml),
        xmlRef: {
          zipPath,
          paragraphIndex: i,
        },
      },
    });
  }

  items.sort((a, b) => a.order - b.order);
  return items.map((x) => x.block);
}

async function parseDocx(
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const docXml = await zip.file('word/document.xml')?.async('string');
  if (!docXml) {
    throw new Error('Arquivo .docx inválido: word/document.xml não encontrado.');
  }

  const coreXml = (await zip.file('docProps/core.xml')?.async('string')) ?? null;
  const metadata = parseCoreMetadata(coreXml);

  const sections: DocumentSection[] = [];

  // Parse headers if they have text
  const headerPaths = Object.keys(zip.files)
    .filter((p) => /^word\/header\d*\.xml$/i.test(p))
    .sort();
  for (let i = 0; i < headerPaths.length; i++) {
    const hXml = await zip.file(headerPaths[i])?.async('string');
    if (!hXml) continue;
    const hBlocks = parseWordXmlPart(hXml, headerPaths[i], `docx-hdr${i}`);
    if (hBlocks.length > 0) {
      sections.push({
        id: `docx-header-${i}`,
        title: `Cabeçalho (${headerPaths[i].split('/').pop()})`,
        blocks: hBlocks,
      });
    }
  }

  // Main document body
  const mainBlocks = parseWordXmlPart(docXml, 'word/document.xml', 'docx-main');
  sections.push({
    id: 'docx-main',
    title: metadata.title || 'Documento Principal',
    blocks: mainBlocks,
  });

  // Parse footers, footnotes, endnotes, and comments if they contain text
  const extraPaths = Object.keys(zip.files)
    .filter((p) => /^word\/(footer\d*|footnotes|endnotes|comments)\.xml$/i.test(p))
    .sort();
  for (let i = 0; i < extraPaths.length; i++) {
    const eXml = await zip.file(extraPaths[i])?.async('string');
    if (!eXml) continue;
    const eBlocks = parseWordXmlPart(eXml, extraPaths[i], `docx-ext${i}`);
    if (eBlocks.length > 0) {
      const label = extraPaths[i].includes('footer')
        ? 'Rodapé'
        : extraPaths[i].includes('footnotes')
        ? 'Notas de Rodapé'
        : extraPaths[i].includes('comments')
        ? 'Comentários'
        : 'Notas Finais';
      sections.push({
        id: `docx-extra-${i}`,
        title: label,
        blocks: eBlocks,
      });
    }
  }

  return {
    fileName,
    format: 'docx',
    sizeBytes: bytes.byteLength,
    metadata,
    originalBytes: bytes,
    sections,
  };
}

function columnLettersToIndex(col: string): number {
  let idx = 0;
  for (let i = 0; i < col.length; i++) {
    idx = idx * 26 + (col.charCodeAt(i) - 64);
  }
  return idx - 1;
}

async function parseXlsx(
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const coreXml = (await zip.file('docProps/core.xml')?.async('string')) ?? null;
  const metadata = parseCoreMetadata(coreXml);

  const sharedStrings: string[] = [];
  const ssXml = await zip.file('xl/sharedStrings.xml')?.async('string');
  if (ssXml) {
    const siItems = findBalancedElements(ssXml, 'si', true);
    for (const si of siItems) {
      const tTokens = extractParagraphTokens(si.xml, 't');
      sharedStrings.push(tTokens.map((t) => t.decodedText).join(''));
    }
  }

  const wbXml = await zip.file('xl/workbook.xml')?.async('string');
  const sheetNames: string[] = [];
  if (wbXml) {
    const sheetRegex = /<sheet\s+[^>]*name="([^"]+)"[^>]*>/g;
    let sm: RegExpExecArray | null;
    while ((sm = sheetRegex.exec(wbXml)) !== null) {
      sheetNames.push(decodeXmlEntities(sm[1]));
    }
  }

  const sheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/sheet(\d+)\.xml/i)?.[1] ?? '0', 10);
      const nb = parseInt(b.match(/sheet(\d+)\.xml/i)?.[1] ?? '0', 10);
      return na - nb;
    });

  if (sheetPaths.length === 0) {
    throw new Error('Arquivo .xlsx inválido: nenhuma planilha encontrada.');
  }

  const sections: DocumentSection[] = [];

  for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
    const sheetPath = sheetPaths[sIdx];
    const sheetXml = await zip.file(sheetPath)?.async('string');
    if (!sheetXml) continue;

    // Extract cell hyperlinks from sheet XML + its worksheet _rels file
    const sheetFileName = sheetPath.split('/').pop() ?? '';
    const sheetRelsPath = `xl/worksheets/_rels/${sheetFileName}.rels`;
    const sheetRelsXml = await zip.file(sheetRelsPath)?.async('string');
    const relTargetById = new Map<string, string>();
    if (sheetRelsXml) {
      const relRe = /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"[^>]*\/?>/gi;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(sheetRelsXml)) !== null) {
        relTargetById.set(rm[1], decodeXmlEntities(rm[2]));
      }
      // Also handle Target before Id attribute order
      const relReAlt = /<Relationship\b[^>]*\bTarget="([^"]+)"[^>]*\bId="([^"]+)"[^>]*\/?>/gi;
      while ((rm = relReAlt.exec(sheetRelsXml)) !== null) {
        if (!relTargetById.has(rm[2])) {
          relTargetById.set(rm[2], decodeXmlEntities(rm[1]));
        }
      }
    }
    const hyperlinkByCellRef = new Map<string, string>();
    const hlRe = /<hyperlink\b([^>]*)\/?>/gi;
    let hm: RegExpExecArray | null;
    while ((hm = hlRe.exec(sheetXml)) !== null) {
      const attrs = hm[1] ?? '';
      const refM = attrs.match(/\bref="([A-Z]+\d+)(?::[A-Z]+\d+)?"/i);
      const ridM = attrs.match(/\br:id="([^"]+)"/i);
      if (refM && ridM) {
        const target = relTargetById.get(ridM[1]);
        if (target) {
          hyperlinkByCellRef.set(refM[1].toUpperCase(), target);
        }
      }
    }

    const rawRows: Array<Map<number, TableCellData>> = [];
    let maxCols = 0;

    const rowElements = findBalancedElements(sheetXml, 'row', true);
    let rowIdx = 0;

    for (const rowEl of rowElements) {
      const rowMap = new Map<number, TableCellData>();
      const cellElements = findBalancedElements(rowEl.xml, 'c', true);
      let fallbackCol = 0;

      for (const cellEl of cellElements) {
        const openEnd = cellEl.xml.indexOf('>');
        const attrs = cellEl.xml.slice(2, openEnd);
        const inner = cellEl.xml.slice(openEnd + 1, -4);
        const refMatch = attrs.match(/r="([A-Z]+)(\d+)"/);
        const cellRef = refMatch ? `${refMatch[1]}${refMatch[2]}` : `C${rowIdx + 1}`;
        const colIdx = refMatch ? columnLettersToIndex(refMatch[1]) : fallbackCol;
        fallbackCol = colIdx + 1;
        maxCols = Math.max(maxCols, colIdx + 1);

        const typeMatch = attrs.match(/t="([^"]+)"/);
        const cellType = typeMatch ? typeMatch[1] : 'n';

        let value = '';
        let sharedStringIndex: number | undefined;
        let isNumeric = false;

        if (cellType === 's') {
          const vMatch = inner.match(/<v>(\d+)<\/v>/);
          if (vMatch) {
            sharedStringIndex = parseInt(vMatch[1], 10);
            value = sharedStrings[sharedStringIndex] ?? '';
          }
        } else if (cellType === 'inlineStr') {
          const tTokens = extractParagraphTokens(inner, 't');
          value = tTokens.map((t) => t.decodedText).join('');
        } else if (cellType === 'str') {
          const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
          value = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        } else {
          const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
          value = vMatch ? decodeXmlEntities(vMatch[1]) : '';
          isNumeric = true;
        }

        const hyperlinkUrl = hyperlinkByCellRef.get(cellRef.toUpperCase());

        rowMap.set(colIdx, {
          id: `xlsx-s${sIdx}-r${rowIdx}-c${colIdx}`,
          text: value,
          isHeader: false,
          hyperlinkUrl,
          xmlRef: {
            zipPath: sheetPath,
            cellRef,
            sharedStringIndex,
            isNumeric,
          },
        });
      }

      if (rowMap.size > 0) {
        rawRows.push(rowMap);
        rowIdx++;
      }
    }

    // Smart header row detection: if row 0 is a single-cell title banner and row 1..3 has multiple header cells, pick that header row
    let headerRowIndex = 0;
    if (rawRows.length > 1) {
      const r0NonEmpty = Array.from(rawRows[0].values()).filter((c) => c.text.trim().length > 0).length;
      if (r0NonEmpty <= 1 && maxCols >= 3) {
        for (let probe = 1; probe < Math.min(4, rawRows.length); probe++) {
          const probeNonEmpty = Array.from(rawRows[probe].values()).filter(
            (c) => c.text.trim().length > 0
          ).length;
          if (probeNonEmpty >= 2) {
            headerRowIndex = probe;
            break;
          }
        }
      }
    }

    const headerRowTexts: string[] = [];
    if (rawRows.length > headerRowIndex) {
      for (let c = 0; c < maxCols; c++) {
        headerRowTexts.push(rawRows[headerRowIndex].get(c)?.text ?? '');
      }
    }
    const keyValueMode = headerRowIndex === 0 && isKeyValueFirstRow(headerRowTexts);
    const headers: string[] = keyValueMode ? [] : headerRowTexts;

    const normalizedRows: TableCellData[][] = rawRows.map((rowMap, rIndex) => {
      const row: TableCellData[] = [];
      for (let c = 0; c < maxCols; c++) {
        const existing = rowMap.get(c);
        const isHeader = !keyValueMode && rIndex === headerRowIndex;
        const isAboveHeader = !keyValueMode && rIndex < headerRowIndex;
        // Only treat left cell as rowLabel in genuine 2-column key-value tables (never bleed sibling data cells!)
        const leftLabel =
          keyValueMode && c === 1 ? rowMap.get(0)?.text.trim() : undefined;
        if (existing) {
          row.push({
            ...existing,
            isHeader,
            columnHeader: isHeader || isAboveHeader ? undefined : headers[c],
            rowLabel: leftLabel || undefined,
          });
        } else {
          row.push({
            id: `xlsx-s${sIdx}-r${rIndex}-c${c}-empty`,
            text: '',
            isHeader,
            columnHeader: isHeader || isAboveHeader ? undefined : headers[c],
            rowLabel: leftLabel || undefined,
          });
        }
      }
      return row;
    });

    const tableBlock: TableBlock = {
      kind: 'table',
      id: `xlsx-tbl-${sIdx}`,
      caption: sheetNames[sIdx] || `Planilha ${sIdx + 1}`,
      rows: normalizedRows,
    };

    sections.push({
      id: `xlsx-sheet-${sIdx}`,
      title: sheetNames[sIdx] || `Planilha ${sIdx + 1}`,
      blocks: [tableBlock],
    });
  }

  return {
    fileName,
    format: 'xlsx',
    sizeBytes: bytes.byteLength,
    metadata,
    originalBytes: bytes,
    sections,
  };
}

async function parsePptx(
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const coreXml = (await zip.file('docProps/core.xml')?.async('string')) ?? null;
  const metadata = parseCoreMetadata(coreXml);

  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
      return na - nb;
    });

  if (slidePaths.length === 0) {
    throw new Error('Arquivo .pptx inválido: nenhum slide encontrado.');
  }

  const sections: DocumentSection[] = [];

  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const slideXml = await zip.file(slidePath)?.async('string');
    if (!slideXml) continue;

    const blocks: DocumentBlock[] = [];
    const pMatches = findBalancedElements(slideXml, 'a:p', false);
    let visibleIdx = 0;

    pMatches.forEach((pm, pIndex) => {
      const tokens = extractParagraphTokens(pm.xml, 'a:t');
      const text = tokens.map((s) => s.decodedText).join('');
      if (text.trim().length > 0) {
        blocks.push({
          kind: 'paragraph',
          id: `pptx-s${i + 1}-p${pIndex}`,
          text,
          headingLevel: visibleIdx === 0 ? 2 : undefined,
          xmlRef: {
            zipPath: slidePath,
            paragraphIndex: pIndex,
          },
        });
        visibleIdx++;
      }
    });

    sections.push({
      id: `pptx-slide-${i + 1}`,
      title: `Slide ${i + 1}`,
      blocks,
    });
  }

  return {
    fileName,
    format: 'pptx',
    sizeBytes: bytes.byteLength,
    metadata,
    originalBytes: bytes,
    sections,
  };
}

function extractOdtParagraphText(innerXml: string): string {
  const tokenRe = /(<[^>]+>)|([^<]+)/g;
  let out = '';
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(innerXml)) !== null) {
    if (m[1]) {
      const tag = m[1];
      if (/^<text:tab\b/i.test(tag)) out += ' ';
      else if (/^<text:line-break\b/i.test(tag)) out += '\n';
      else if (/^<text:s\b/i.test(tag)) {
        const cMatch = tag.match(/text:c="(\d+)"/i);
        out += ' '.repeat(cMatch ? parseInt(cMatch[1], 10) : 1);
      }
    } else if (m[2]) {
      out += decodeXmlEntities(m[2]);
    }
  }
  return out;
}

function redactOdtParagraphXml(
  innerXml: string,
  unitFindings: Finding[],
  style: RedactionStyle
): string {
  const approved = unitFindings
    .filter((f) => f.approved)
    .sort((a, b) => a.start - b.start);
  if (approved.length === 0) return innerXml;

  const needles = approved
    .map((f) => f.matchedText.trim().toLowerCase())
    .filter((s) => s.length >= 4);

  const tokenRe = /(<[^>]+>)|([^<]+)/g;
  const emittedIds = new Set<string>();
  let cursor = 0;
  let out = '';
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(innerXml)) !== null) {
    if (m[1]) {
      let tag = m[1];
      // Scrub xlink:href="mailto:..." or sensitive URLs inside <text:a>
      if (/xlink:href="/i.test(tag) && needles.length > 0) {
        tag = tag.replace(/(xlink:href=")([^"]+)(")/gi, (full, p, raw, s) => {
          const decoded = decodeXmlEntities(raw).toLowerCase();
          return needles.some((n) => decoded.includes(n)) ? `${p}#tarjado${s}` : full;
        });
      }

      let vLen = 0;
      if (/^<text:tab\b/i.test(tag) || /^<text:line-break\b/i.test(tag)) {
        vLen = 1;
      } else if (/^<text:s\b/i.test(tag)) {
        const cMatch = tag.match(/text:c="(\d+)"/i);
        vLen = cMatch ? parseInt(cMatch[1], 10) : 1;
      }

      if (vLen > 0) {
        const vStart = cursor;
        const vEnd = cursor + vLen;
        cursor = vEnd;
        const covered = approved.some((f) => f.start <= vStart && f.end >= vEnd);
        if (!covered) out += tag;
      } else {
        out += tag;
      }
    } else if (m[2]) {
      const decoded = decodeXmlEntities(m[2]);
      const tStart = cursor;
      const tEnd = cursor + decoded.length;
      cursor = tEnd;

      let newText = '';
      let localPos = tStart;
      for (const f of approved) {
        if (f.end <= tStart) continue;
        if (f.start >= tEnd) break;
        if (f.start > localPos) {
          newText += decoded.slice(localPos - tStart, f.start - tStart);
        }
        if (!emittedIds.has(f.id)) {
          newText += formatReplacement(f, style);
          emittedIds.add(f.id);
        }
        localPos = Math.min(tEnd, f.end);
      }
      if (localPos < tEnd) {
        newText += decoded.slice(localPos - tStart);
      }
      out += encodeXmlEntities(newText);
    }
  }

  return out;
}

async function parseOdfZip(
  bytes: Uint8Array,
  fileName: string,
  format: 'odt' | 'ods' | 'odp'
): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const contentXml = await zip.file('content.xml')?.async('string');
  if (!contentXml) {
    throw new Error(`Arquivo .${format} inválido: content.xml não encontrado.`);
  }

  const metaXml = (await zip.file('meta.xml')?.async('string')) ?? null;
  const metadata = parseCoreMetadata(metaXml);

  if (format === 'ods') {
    const tables = findBalancedElements(contentXml, 'table:table', true);
    const sections: DocumentSection[] = [];

    tables.forEach((tbl, tIdx) => {
      const nameMatch = tbl.xml.match(/table:name="([^"]+)"/i);
      const sheetName = nameMatch ? decodeXmlEntities(nameMatch[1]) : `Planilha ${tIdx + 1}`;
      const rowEls = findBalancedElements(tbl.xml, 'table:table-row', true);
      const rawRows: string[][] = [];
      let maxCols = 0;

      for (const rowEl of rowEls) {
        const rowRepeatMatch = rowEl.xml.match(/<table:table-row\b[^>]*table:number-rows-repeated="(\d+)"/i);
        const rowRepeat = rowRepeatMatch ? Math.min(20, parseInt(rowRepeatMatch[1], 10)) : 1;
        const cellEls = findBalancedElements(rowEl.xml, 'table:table-cell', true);
        const cells: string[] = [];

        for (const cellEl of cellEls) {
          const repMatch = cellEl.xml.match(/<table:table-cell\b[^>]*table:number-columns-repeated="(\d+)"/i);
          const rep = repMatch ? Math.min(50, parseInt(repMatch[1], 10)) : 1;
          const pMatches = findBalancedElements(cellEl.xml, 'text:p', false);
          const text = pMatches.map((p) => extractOdtParagraphText(p.xml)).join('\n').trim();
          if (text.length === 0 && rep > 16) continue;
          for (let r = 0; r < rep; r++) {
            cells.push(text);
          }
        }

        if (cells.some((c) => c.length > 0)) {
          maxCols = Math.max(maxCols, cells.length);
          for (let r = 0; r < rowRepeat; r++) {
            rawRows.push([...cells]);
          }
        }
      }

      if (rawRows.length > 0 && maxCols > 0) {
        const headers = rawRows[0] ?? [];
        const rows: TableCellData[][] = rawRows.map((rawRow, rIdx) => {
          const isHeader = rIdx === 0;
          const rowOut: TableCellData[] = [];
          for (let cIdx = 0; cIdx < maxCols; cIdx++) {
            rowOut.push({
              id: `ods-s${tIdx}-r${rIdx}-c${cIdx}`,
              text: rawRow[cIdx] ?? '',
              isHeader,
              columnHeader: isHeader ? undefined : headers[cIdx],
            });
          }
          return rowOut;
        });

        sections.push({
          id: `ods-sheet-${tIdx}`,
          title: sheetName,
          blocks: [{ kind: 'table', id: `ods-tbl-${tIdx}`, caption: sheetName, rows }],
        });
      }
    });

    if (sections.length > 0) {
      return {
        fileName,
        format,
        sizeBytes: bytes.byteLength,
        metadata,
        originalBytes: bytes,
        sections,
      };
    }
  }

  if (format === 'odp') {
    const pages = findBalancedElements(contentXml, 'draw:page', true);
    if (pages.length > 0) {
      const sections: DocumentSection[] = [];
      let globalIdx = 0;
      pages.forEach((pg, sIdx) => {
        const nameMatch = pg.xml.match(/draw:name="([^"]+)"/i);
        const slideTitle = nameMatch ? decodeXmlEntities(nameMatch[1]) : `Slide ${sIdx + 1}`;
        const blocks: DocumentBlock[] = [];
        const pRegex = /<text:(h|p)(?:\s[^>]*[^/])?>([\s\S]*?)<\/text:\1>/g;
        let m: RegExpExecArray | null;
        while ((m = pRegex.exec(pg.xml)) !== null) {
          const plain = extractOdtParagraphText(m[2]);
          if (plain.trim().length > 0) {
            blocks.push({
              kind: 'paragraph',
              id: `odp-s${sIdx + 1}-p-${globalIdx}`,
              text: plain,
              headingLevel: m[1] === 'h' || blocks.length === 0 ? 2 : undefined,
              xmlRef: { zipPath: 'content.xml', paragraphIndex: globalIdx },
            });
          }
          globalIdx++;
        }
        sections.push({
          id: `odp-slide-${sIdx + 1}`,
          title: slideTitle,
          blocks,
        });
      });

      return {
        fileName,
        format,
        sizeBytes: bytes.byteLength,
        metadata,
        originalBytes: bytes,
        sections,
      };
    }
  }

  const blocks: DocumentBlock[] = [];
  const pRegex = /<text:(h|p)(?:\s[^>]*[^/])?>([\s\S]*?)<\/text:\1>/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = pRegex.exec(contentXml)) !== null) {
    const plain = extractOdtParagraphText(m[2]);
    if (plain.trim().length > 0) {
      blocks.push({
        kind: 'paragraph',
        id: `odt-p-${idx}`,
        text: plain,
        headingLevel: m[1] === 'h' ? 2 : undefined,
        xmlRef: { zipPath: 'content.xml', paragraphIndex: idx },
      });
    }
    idx++;
  }

  const sectionTitle =
    format === 'ods'
      ? 'Planilha OpenDocument (.ods)'
      : format === 'odp'
        ? 'Apresentação OpenDocument (.odp)'
        : 'Documento OpenDocument (.odt)';

  return {
    fileName,
    format,
    sizeBytes: bytes.byteLength,
    metadata,
    originalBytes: bytes,
    sections: [{ id: `${format}-main`, title: sectionTitle, blocks }],
  };
}

interface RtfCharSpan {
  char: string;
  rawStart: number;
  rawEnd: number;
}

interface RtfParagraphEntry {
  text: string;
  spans: RtfCharSpan[];
}

const RTF_SKIP_DESTINATIONS = new Set([
  'fonttbl',
  'colortbl',
  'stylesheet',
  'info',
  'pict',
  'object',
  'header',
  'footer',
  'headerl',
  'headerr',
  'headerf',
  'footerl',
  'footerr',
  'footerf',
  'listtable',
  'listoverridetable',
  'rsidtbl',
  'mmathPr',
  'themedata',
  'colorschememapping',
  'datastore',
  'latentstyles',
  'generator',
  'xmlnstbl',
  'fldinst',
  'datafield',
]);

function decodeWindows1252Byte(byteVal: number): string {
  try {
    return new TextDecoder('windows-1252').decode(new Uint8Array([byteVal]));
  } catch {
    return String.fromCharCode(byteVal);
  }
}

export function encodeRtfText(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    if (ch === '\\' || ch === '{' || ch === '}') {
      out += `\\${ch}`;
    } else if (code < 128) {
      out += ch;
    } else {
      const signed = code > 32767 ? code - 65536 : code;
      out += `\\u${signed}?`;
    }
  }
  return out;
}

function extractRtfParagraphs(raw: string): {
  paragraphs: RtfParagraphEntry[];
  metadata: DocumentMetadata;
} {
  const metadata: DocumentMetadata = {};
  const authorMatch = raw.match(/\{\\author\s+([^{}]+)\}/i);
  if (authorMatch) metadata.author = authorMatch[1].trim();
  const opMatch = raw.match(/\{\\operator\s+([^{}]+)\}/i);
  if (opMatch) metadata.lastModifiedBy = opMatch[1].trim();
  const titleMatch = raw.match(/\{\\title\s+([^{}]+)\}/i);
  if (titleMatch) metadata.title = titleMatch[1].trim();

  const paragraphs: RtfParagraphEntry[] = [];
  let currentSpans: RtfCharSpan[] = [];

  const flushParagraph = () => {
    const text = currentSpans.map((s) => s.char).join('');
    if (text.trim().length > 0) {
      paragraphs.push({ text, spans: currentSpans });
    }
    currentSpans = [];
  };

  interface GroupState {
    skip: boolean;
    uc: number;
  }
  const stack: GroupState[] = [{ skip: false, uc: 1 }];
  let skipFallbackChars = 0;

  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw[i];
    const state = stack[stack.length - 1];

    if (ch === '{') {
      stack.push({ skip: state.skip, uc: state.uc });
      i++;
      continue;
    }
    if (ch === '}') {
      if (stack.length > 1) stack.pop();
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    if (ch === '\\') {
      const start = i;
      i++;
      if (i >= len) break;
      const next = raw[i];

      // Ignorable destination marker \*
      if (next === '*') {
        state.skip = true;
        i++;
        continue;
      }

      // Escaped literal characters \\ \{ \}
      if (next === '\\' || next === '{' || next === '}') {
        i++;
        if (!state.skip) {
          if (skipFallbackChars > 0) {
            skipFallbackChars--;
          } else {
            currentSpans.push({ char: next, rawStart: start, rawEnd: i });
          }
        }
        continue;
      }

      // Non-breaking space \~ or non-breaking hyphen \_
      if (next === '~' || next === '_') {
        i++;
        if (!state.skip && skipFallbackChars === 0) {
          currentSpans.push({
            char: next === '~' ? ' ' : '-',
            rawStart: start,
            rawEnd: i,
          });
        } else if (skipFallbackChars > 0) {
          skipFallbackChars--;
        }
        continue;
      }

      // Hex-encoded Windows-1252 character \'xx
      if (next === "'" && i + 2 < len && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 1, i + 3))) {
        const byteVal = parseInt(raw.slice(i + 1, i + 3), 16);
        i += 3;
        if (!state.skip) {
          if (skipFallbackChars > 0) {
            skipFallbackChars--;
          } else {
            currentSpans.push({
              char: decodeWindows1252Byte(byteVal),
              rawStart: start,
              rawEnd: i,
            });
          }
        }
        continue;
      }

      // Control word \word[num][optional single space delimiter]
      if (/[a-zA-Z]/.test(next)) {
        const wordStart = i;
        while (i < len && /[a-zA-Z]/.test(raw[i])) i++;
        const word = raw.slice(wordStart, i);

        let numStr = '';
        if (i < len && (raw[i] === '-' || /\d/.test(raw[i]))) {
          const numStart = i;
          if (raw[i] === '-') i++;
          while (i < len && /\d/.test(raw[i])) i++;
          numStr = raw.slice(numStart, i);
        }
        if (i < len && raw[i] === ' ') i++;

        if (RTF_SKIP_DESTINATIONS.has(word)) {
          state.skip = true;
          continue;
        }
        if (word === 'uc' && numStr) {
          const parsedUc = parseInt(numStr, 10);
          if (!Number.isNaN(parsedUc) && parsedUc >= 0) state.uc = parsedUc;
          continue;
        }
        if (state.skip) continue;

        if (word === 'u' && numStr) {
          let code = parseInt(numStr, 10);
          if (code < 0) code += 65536;
          currentSpans.push({
            char: String.fromCharCode(code),
            rawStart: start,
            rawEnd: i,
          });
          skipFallbackChars = state.uc;
          continue;
        }
        if (word === 'par' || word === 'line' || word === 'row') {
          flushParagraph();
          continue;
        }
        if (word === 'tab' || word === 'cell') {
          currentSpans.push({ char: ' ', rawStart: start, rawEnd: i });
          continue;
        }
        if (word === 'endash' || word === 'emdash') {
          currentSpans.push({ char: '-', rawStart: start, rawEnd: i });
          continue;
        }
        if (word === 'lquote' || word === 'rquote') {
          currentSpans.push({ char: "'", rawStart: start, rawEnd: i });
          continue;
        }
        if (word === 'ldblquote' || word === 'rdblquote') {
          currentSpans.push({ char: '"', rawStart: start, rawEnd: i });
          continue;
        }
        continue;
      }

      // Unknown single control symbol (e.g. \- or \r)
      i++;
      continue;
    }

    // Plain ASCII character
    const charStart = i;
    i++;
    if (!state.skip) {
      if (skipFallbackChars > 0) {
        skipFallbackChars--;
      } else {
        currentSpans.push({ char: ch, rawStart: charStart, rawEnd: i });
      }
    }
  }

  flushParagraph();
  return { paragraphs, metadata };
}

function parseRtf(bytes: Uint8Array, fileName: string): ParsedDocument {
  const raw = new TextDecoder('latin1').decode(bytes);
  const { paragraphs, metadata } = extractRtfParagraphs(raw);
  const blocks: DocumentBlock[] = paragraphs.map((p, idx) => ({
    kind: 'paragraph',
    id: `rtf-p-${idx}`,
    text: p.text,
    xmlRef: { zipPath: 'document.rtf', paragraphIndex: idx },
  }));

  return {
    fileName,
    format: 'rtf',
    sizeBytes: bytes.byteLength,
    metadata,
    originalBytes: bytes,
    sections: [{ id: 'rtf-main', title: 'Documento Rich Text (.rtf)', blocks }],
  };
}

function exportRedactedRtf(
  doc: ParsedDocument,
  findingsByUnit: Map<string, Finding[]>,
  style: RedactionStyle,
  scrubMetadata: boolean
): Uint8Array {
  const raw = new TextDecoder('latin1').decode(doc.originalBytes);
  const { paragraphs } = extractRtfParagraphs(raw);
  const edits: Array<{ start: number; end: number; replacement: string }> = [];

  paragraphs.forEach((p, idx) => {
    const unitFindings = findingsByUnit.get(`rtf-p-${idx}`);
    if (!unitFindings || unitFindings.length === 0) return;

    const sorted = [...unitFindings].sort((a, b) => a.start - b.start);
    for (const f of sorted) {
      const startIdx = Math.max(0, f.start);
      const endIdx = Math.min(p.spans.length, f.end);
      if (endIdx <= startIdx) continue;

      const replEncoded = encodeRtfText(formatReplacement(f, style));
      // Replace each individual character span cleanly without touching surrounding RTF group braces
      for (let c = startIdx; c < endIdx; c++) {
        const sp = p.spans[c];
        edits.push({
          start: sp.rawStart,
          end: sp.rawEnd,
          replacement: c === startIdx ? replEncoded : '',
        });
      }
    }
  });

  edits.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const ed of edits) {
    if (ed.start < cursor) continue;
    out += raw.slice(cursor, ed.start);
    out += ed.replacement;
    cursor = ed.end;
  }
  out += raw.slice(cursor);

  if (scrubMetadata) {
    out = out
      .replace(/\{\\author\s+[^{}]*\}/gi, '{\\author Autoria Ocultada}')
      .replace(/\{\\operator\s+[^{}]*\}/gi, '{\\operator Programa Memoria Viva}')
      .replace(/\{\\company\s+[^{}]*\}/gi, '{\\company }');
  }

  return new TextEncoder().encode(out);
}

function detectCsvDelimiter(content: string): string {
  const firstLine = content.replace(/^\uFEFF/, '').split(/\r?\n/)[0] ?? '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  if (tabCount > semiCount && tabCount > commaCount) return '\t';
  return semiCount > commaCount ? ';' : ',';
}

function parseCsvRows(content: string, delimiter: string): string[][] {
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
    } else if (ch === '\n') {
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

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function parseCsv(bytes: Uint8Array, fileName: string): ParsedDocument {
  const text = new TextDecoder('utf-8').decode(bytes);
  const delimiter = detectCsvDelimiter(text);
  const rawRows = parseCsvRows(text, delimiter);
  const firstRow = rawRows[0] ?? [];
  const keyValueMode = isKeyValueFirstRow(firstRow);
  const headers = keyValueMode ? [] : firstRow;

  const rows: TableCellData[][] = rawRows.map((rawRow, rIdx) =>
    rawRow.map((val, cIdx) => {
      const isHeader = !keyValueMode && rIdx === 0;
      const leftLabel =
        keyValueMode && cIdx === 1 ? rawRow[0]?.trim() : undefined;
      return {
        id: `csv-r${rIdx}-c${cIdx}`,
        text: val,
        isHeader,
        columnHeader: isHeader ? undefined : headers[cIdx],
        rowLabel: leftLabel || undefined,
      };
    })
  );

  return {
    fileName,
    format: 'csv',
    sizeBytes: bytes.byteLength,
    metadata: {},
    originalBytes: bytes,
    sections: [
      {
        id: 'csv-main',
        title: 'Tabela CSV',
        blocks: [{ kind: 'table', id: 'csv-tbl', caption: fileName, rows }],
      },
    ],
  };
}

function parsePlainText(
  bytes: Uint8Array,
  fileName: string,
  format: 'txt' | 'md' | 'html'
): ParsedDocument {
  const raw = new TextDecoder('utf-8').decode(bytes);
  const blocks: DocumentBlock[] = [];

  if (format === 'html') {
    const stripped = raw
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '');
    const blockRegex = /<(h1|h2|h3|p|li|td|th)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
    let m: RegExpExecArray | null;
    let idx = 0;
    while ((m = blockRegex.exec(stripped)) !== null) {
      const text = decodeXmlEntities(m[2].replace(/<[^>]+>/g, '')).trim();
      if (!text) continue;
      const tag = m[1].toLowerCase();
      blocks.push({
        kind: 'paragraph',
        id: `html-b-${idx++}`,
        text,
        headingLevel:
          tag === 'h1' ? 1 : tag === 'h2' ? 2 : tag === 'h3' ? 3 : undefined,
        listItem: tag === 'li',
      });
    }
  } else {
    const lines = raw.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (line.trim().length === 0) return;
      let headingLevel: 1 | 2 | 3 | undefined;
      let text = line;
      if (format === 'md') {
        if (line.startsWith('### ')) {
          headingLevel = 3;
          text = line.slice(4);
        } else if (line.startsWith('## ')) {
          headingLevel = 2;
          text = line.slice(3);
        } else if (line.startsWith('# ')) {
          headingLevel = 1;
          text = line.slice(2);
        }
      }
      blocks.push({
        kind: 'paragraph',
        id: `txt-l-${idx}`,
        text,
        headingLevel,
      });
    });
  }

  return {
    fileName,
    format,
    sizeBytes: bytes.byteLength,
    metadata: {},
    originalBytes: bytes,
    sections: [{ id: 'text-main', title: fileName, blocks }],
  };
}

function isOle2BinaryOffice(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function isZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

async function sniffFormatFromMagicBytes(
  bytes: Uint8Array
): Promise<SupportedFormat | null> {
  const headText = new TextDecoder('latin1')
    .decode(bytes.subarray(0, Math.min(bytes.length, 256)))
    .trimStart();

  if (/^\{\\rtf/i.test(headText)) {
    return 'rtf';
  }
  if (/^(?:<!doctype\s+html|<html\b|<head\b|<table\b|<meta\b)/i.test(headText)) {
    return 'html';
  }
  if (isZipSignature(bytes)) {
    try {
      const zip = await JSZip.loadAsync(bytes);
      if (zip.file('word/document.xml')) return 'docx';
      if (zip.file('xl/workbook.xml')) return 'xlsx';
      if (zip.file('ppt/presentation.xml')) return 'pptx';
      if (zip.file('content.xml')) {
        const mime = (await zip.file('mimetype')?.async('string'))?.trim() ?? '';
        if (mime.includes('spreadsheet')) return 'ods';
        if (mime.includes('presentation')) return 'odp';
        return 'odt';
      }
    } catch {
      return null;
    }
  }
  return null;
}

export async function parseDocumentBytes(
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedDocument> {
  let format = detectFileFormat(fileName);

  // Magic-byte sniffing: catches disguised .doc/.xls/.ppt files (RTF, HTML, OOXML ZIP)
  // AND genuine binary OLE2 Office 97–2003 files (.doc, .xls, .ppt)
  if (!format) {
    const sniffed = await sniffFormatFromMagicBytes(bytes);
    if (sniffed) {
      format = sniffed;
    } else if (isOle2BinaryOffice(bytes)) {
      const oleKind = detectLegacyOle2Kind(bytes);
      if (oleKind) {
        format = oleKind;
      } else {
        throw new Error(
          `O arquivo binário OLE2 "${fileName}" não contém um fluxo Word, Excel ou PowerPoint reconhecível (pode estar corrompido ou protegido por senha).`
        );
      }
    } else {
      throw new Error(
        `Formato não suportado (${fileName}). Utilize Microsoft Office (.docx, .doc, .docm, .xlsx, .xls, .xlsm, .pptx, .ppt, .ppsx, .rtf), LibreOffice (.odt, .ods, .odp), .csv, .html, .md ou .txt.`
      );
    }
  } else if (
    (format === 'docx' || format === 'xlsx' || format === 'pptx') &&
    !isZipSignature(bytes)
  ) {
    const sniffed = await sniffFormatFromMagicBytes(bytes);
    if (sniffed) {
      format = sniffed;
    } else if (isOle2BinaryOffice(bytes)) {
      const oleKind = detectLegacyOle2Kind(bytes);
      if (oleKind) format = oleKind;
    }
  }

  switch (format) {
    case 'docx':
      return parseDocx(bytes, fileName);
    case 'doc':
      return parseLegacyDoc(bytes, fileName);
    case 'xlsx':
      return parseXlsx(bytes, fileName);
    case 'xls':
      return parseLegacyXls(bytes, fileName);
    case 'pptx':
      return parsePptx(bytes, fileName);
    case 'ppt':
      return parseLegacyPpt(bytes, fileName);
    case 'rtf':
      return parseRtf(bytes, fileName);
    case 'odt':
    case 'ods':
    case 'odp':
      return parseOdfZip(bytes, fileName, format);
    case 'csv':
      return parseCsv(bytes, fileName);
    case 'html':
    case 'txt':
    case 'md':
      return parsePlainText(bytes, fileName, format);
  }
}

/**
 * Rewrites specific balanced elements (by index) inside an XML string without touching anything else.
 */
function replaceBalancedElementsByIndex(
  xml: string,
  tagName: string,
  replacerByIndex: Map<number, (elementXml: string) => string>
): string {
  if (replacerByIndex.size === 0) return xml;
  const elements = findBalancedElements(xml, tagName, false);
  // Filter to outermost replaced elements to avoid nested double-replacement
  const edits: Array<{ start: number; end: number; replacement: string }> = [];

  elements.forEach((el, idx) => {
    const fn = replacerByIndex.get(idx);
    if (!fn) return;
    edits.push({
      start: el.start,
      end: el.end,
      replacement: fn(el.xml),
    });
  });

  if (edits.length === 0) return xml;
  edits.sort((a, b) => a.start - b.start);

  let out = '';
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    out += xml.slice(cursor, edit.start);
    out += edit.replacement;
    cursor = edit.end;
  }
  out += xml.slice(cursor);
  return out;
}

/**
 * Exports the redacted document IN ITS ORIGINAL FORMAT while preserving
 * XML styles, layouts, tables, fonts, slides, headers/footers, and optionally scrubbing file metadata.
 */
export async function exportRedactedDocument(
  doc: ParsedDocument,
  findings: Finding[],
  style: RedactionStyle,
  scrubMetadata: boolean,
  profileId?: NormProfileId
): Promise<Uint8Array> {
  const findingsByUnit = new Map<string, Finding[]>();
  for (const f of findings) {
    if (!f.approved) continue;
    const list = findingsByUnit.get(f.unitId) ?? [];
    list.push(f);
    findingsByUnit.set(f.unitId, list);
  }

  const approvedAll = findings.filter((f) => f.approved);

  if (doc.format === 'doc') {
    return exportLegacyDocAsCleanDocx(doc, findingsByUnit, style, scrubMetadata);
  }
  if (doc.format === 'xls') {
    return exportLegacyXlsAsCleanXlsx(doc, findingsByUnit, style, scrubMetadata);
  }
  if (doc.format === 'ppt') {
    return exportLegacyPptAsCleanPptx(doc, findingsByUnit, style, scrubMetadata);
  }

  if (doc.format === 'docx') {
    const zip = await JSZip.loadAsync(doc.originalBytes);

    // Group edits by zipPath (document.xml, header*.xml, footer*.xml, footnotes.xml, comments.xml)
    const editsByZipPath = new Map<
      string,
      Map<number, Array<{ findings: Finding[]; baseOffset: number }>>
    >();

    const addEdit = (
      zipPath: string,
      pIdx: number,
      list: Finding[],
      baseOffset = 0
    ) => {
      if (pIdx < 0 || list.length === 0) return;
      let pathMap = editsByZipPath.get(zipPath);
      if (!pathMap) {
        pathMap = new Map();
        editsByZipPath.set(zipPath, pathMap);
      }
      const existing = pathMap.get(pIdx) ?? [];
      existing.push({ findings: list, baseOffset });
      pathMap.set(pIdx, existing);
    };

    for (const section of doc.sections) {
      for (const block of section.blocks) {
        if (block.kind === 'paragraph' && block.xmlRef) {
          const list = findingsByUnit.get(block.id);
          if (list?.length) {
            addEdit(block.xmlRef.zipPath, block.xmlRef.paragraphIndex, list, 0);
          }
        } else if (block.kind === 'table') {
          for (const row of block.rows) {
            for (const cell of row) {
              const list = findingsByUnit.get(cell.id);
              if (!list?.length || !cell.xmlRef) continue;
              if (cell.xmlRef.paragraphIndices && cell.xmlRef.paragraphIndices.length > 0) {
                for (const pRef of cell.xmlRef.paragraphIndices) {
                  const subFindings = list.filter(
                    (f) => f.start < pRef.end && f.end > pRef.start
                  );
                  if (subFindings.length > 0) {
                    addEdit(cell.xmlRef.zipPath, pRef.index, subFindings, pRef.start);
                  }
                }
              } else if (
                cell.xmlRef.paragraphIndex !== undefined &&
                cell.xmlRef.paragraphIndex >= 0
              ) {
                addEdit(cell.xmlRef.zipPath, cell.xmlRef.paragraphIndex, list, 0);
              }
            }
          }
        }
      }
    }

    for (const [zipPath, paraMap] of editsByZipPath.entries()) {
      const partXml = await zip.file(zipPath)?.async('string');
      if (!partXml) continue;

      const replacers = new Map<number, (elXml: string) => string>();
      for (const [pIdx, entries] of paraMap.entries()) {
        replacers.set(pIdx, (elXml) => {
          // Merge all findings targeting this paragraph into normalized 0-based spans
          const normalized: Finding[] = [];
          for (const entry of entries) {
            for (const f of entry.findings) {
              normalized.push({
                ...f,
                start: f.start - entry.baseOffset,
                end: f.end - entry.baseOffset,
              });
            }
          }
          return redactXmlTextSpans(elXml, 'w:t', normalized, style, 0);
        });
      }

      const updatedPart = replaceBalancedElementsByIndex(partXml, 'w:p', replacers);
      zip.file(zipPath, updatedPart);
    }

    // Scrub mailto: / Lattes / ORCID hyperlink targets in .rels so redacted emails never leak on hover
    await scrubZipRelationships(zip, approvedAll);

    if (scrubMetadata) {
      await scrubOoxmlMetadata(zip);
    }

    return await repackZipCleanUint8Array(zip);
  }

  if (doc.format === 'xlsx') {
    const editsBySheetPath = new Map<string, Map<string, string>>();
    const editsBySheetName = new Map<string, Map<string, string>>();
    const coverSheetNames = new Set<string>();
    const preservedDocenteSet = new Set<string>();

    if (profileId === 'memoria_viva_publico') {
      for (const section of doc.sections) {
        if (!isInstitutionalFacultySection(section.title)) continue;
        for (const block of section.blocks) {
          if (block.kind !== 'table') continue;
          for (const row of block.rows) {
            for (const cell of row) {
              if (cell.isHeader || !cell.columnHeader) continue;
              if (/^nome(?:_completo|_docente)?$/i.test(cell.columnHeader.trim())) {
                const cleaned = stripNameAnnotations(cell.text.trim())
                  .normalize('NFD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .toLowerCase();
                if (cleaned.length >= 4) preservedDocenteSet.add(cleaned);
              }
            }
          }
        }
      }
    }

    for (const section of doc.sections) {
      const isCoverSheet = isSummaryCoverSheet(section.title);
      if (isCoverSheet) {
        coverSheetNames.add(section.title);
      }
      const isInstitutionalSheet = isInstitutionalFacultySection(section.title);
      for (const block of section.blocks) {
        if (block.kind !== 'table') continue;
        for (const row of block.rows) {
          const leftLabel = row[0]?.text?.trim();
          for (const cell of row) {
            if (!cell.xmlRef?.cellRef) continue;
            const unitFindings = findingsByUnit.get(cell.id);
            let nextText = unitFindings?.length
              ? applyRedactionsToText(cell.text, unitFindings, style)
              : cell.text;
            let changed = Boolean(unitFindings?.length);

            if (
              profileId === 'memoria_viva_publico' &&
              style === 'legal' &&
              (!cell.isHeader || isCoverSheet)
            ) {
              const colHeader = cell.columnHeader?.trim() ?? '';
              const isProtectedMeta = isProtectedMetadataColumn(colHeader);
              const isAllowedMetaFreeText =
                /^fonte_drive$/i.test(colHeader) || /^situa[çc][ãa]o/i.test(colHeader);
              const isContactCol = !isProtectedMeta && isFullContactColumn(colHeader);
              const isFacultyIdentityCell =
                isInstitutionalSheet && isDiscenteIdentityColumn(colHeader);

              if (
                !isContactCol &&
                !isFacultyIdentityCell &&
                (!isProtectedMeta || isAllowedMetaFreeText)
              ) {
                const postText = applyPublicDiscenteFreeTextPostRules(
                  nextText,
                  LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag,
                  preservedDocenteSet
                );
                if (postText !== nextText) {
                  nextText = postText;
                  changed = true;
                }
              }
            }

            if (
              isCoverSheet &&
              (profileId === 'memoria_viva_interno' ||
                profileId === 'memoria_viva_publico')
            ) {
              const coverOverride = transformSummaryCoverCell(
                cell.xmlRef.cellRef,
                nextText,
                leftLabel,
                profileId === 'memoria_viva_publico'
                  ? 'PUBLICO_ANONIMIZADO'
                  : 'INTERNO_SEM_CONTATOS'
              );
              if (coverOverride !== null && coverOverride !== nextText) {
                nextText = coverOverride;
                changed = true;
              }
            }

            if (!changed) continue;
            const refUpper = cell.xmlRef.cellRef.toUpperCase();
            const pathMap =
              editsBySheetPath.get(cell.xmlRef.zipPath) ?? new Map<string, string>();
            pathMap.set(refUpper, nextText);
            editsBySheetPath.set(cell.xmlRef.zipPath, pathMap);

            const nameMap =
              editsBySheetName.get(section.title) ?? new Map<string, string>();
            nameMap.set(refUpper, nextText);
            editsBySheetName.set(section.title, nameMap);
          }
        }
      }
    }

    const inputBuf = new Uint8Array(doc.originalBytes.byteLength);
    inputBuf.set(doc.originalBytes);
    const workbook = createExcelWorkbook();
    await workbook.xlsx.load(inputBuf.buffer);

    // Pré-contagem programática de células com lattes.cnpq.br por aba e coluna (fallback quando formula.result é undefined)
    const wbSheetNamesLower = new Set<string>();
    const lattesBySheetAndCol = new Map<string, Map<string, number>>();
    const lattesBySheetTotal = new Map<string, number>();
    workbook.eachSheet((ws) => {
      const wsKey = ws.name.trim().toLowerCase();
      wbSheetNamesLower.add(wsKey);
      const colMap = new Map<string, number>();
      lattesBySheetAndCol.set(wsKey, colMap);
      lattesBySheetTotal.set(wsKey, 0);
      ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber <= 1) return;
        row.eachCell({ includeEmpty: false }, (cell) => {
          if (cell.isMerged && cell.master && cell.master.address !== cell.address) return;
          const v = cell.value;
          const rawStr =
            typeof v === 'string'
              ? v
              : v && typeof v === 'object' && 'hyperlink' in v
                ? `${typeof v.text === 'string' ? v.text : ''} ${v.hyperlink ?? ''}`
                : '';
          if (rawStr && /lattes\.cnpq\.br/i.test(rawStr)) {
            const colLetter = cell.address.replace(/\d+$/, '').toUpperCase();
            colMap.set(colLetter, (colMap.get(colLetter) ?? 0) + 1);
            lattesBySheetTotal.set(wsKey, (lattesBySheetTotal.get(wsKey) ?? 0) + 1);
          }
        });
      });
    });

    let wsIdx = 0;
    workbook.eachSheet((ws) => {
      wsIdx++;
      const fallbackPath = `xl/worksheets/sheet${wsIdx}.xml`;
      const cellEdits =
        editsBySheetName.get(ws.name) ?? editsBySheetPath.get(fallbackPath);
      const isCover = coverSheetNames.has(ws.name) || isSummaryCoverSheet(ws.name);

      ws.eachRow({ includeEmpty: false }, (row) => {
        row.eachCell({ includeEmpty: false }, (cell) => {
          if (cell.isMerged && cell.master && cell.master.address !== cell.address) {
            return;
          }
          const val = cell.value;
          if (val !== null && typeof val === 'object' && ('formula' in val || 'sharedFormula' in val)) {
            if (isCover && profileId === 'memoria_viva_publico' && 'formula' in val && val.formula) {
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
                  if (wbSheetNamesLower.has(targetKey)) {
                    const colMap = lattesBySheetAndCol.get(targetKey);
                    fallbackCount = target.colLetter
                      ? (colMap?.get(target.colLetter) ?? 0)
                      : (lattesBySheetTotal.get(targetKey) ?? 0);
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

          if (!cellEdits) return;
          const replacement = cellEdits.get(cell.address.toUpperCase());
          if (replacement !== undefined) {
            cell.value = sanitizeXml10(replacement);
          }
        });
      });
    });

    if (scrubMetadata) {
      workbook.creator = 'Autoria Ocultada';
      workbook.lastModifiedBy = 'Programa Memória Viva';
      workbook.subject = '';
      workbook.keywords = '';
      workbook.description = '';
      workbook.company = '';
      workbook.manager = '';
    }

    const excelOutBuffer = await workbook.xlsx.writeBuffer();
    const outZip = await JSZip.loadAsync(excelOutBuffer);
    await scrubZipRelationships(outZip, approvedAll);
    if (scrubMetadata) {
      await scrubOoxmlMetadata(outZip);
    }

    return await repackZipCleanUint8Array(outZip);
  }

  if (doc.format === 'pptx') {
    const zip = await JSZip.loadAsync(doc.originalBytes);

    const editsBySlide = new Map<string, Map<number, Finding[]>>();
    for (const section of doc.sections) {
      for (const block of section.blocks) {
        if (block.kind !== 'paragraph' || !block.xmlRef) continue;
        const unitFindings = findingsByUnit.get(block.id);
        if (!unitFindings?.length) continue;
        const slideMap =
          editsBySlide.get(block.xmlRef.zipPath) ?? new Map<number, Finding[]>();
        slideMap.set(block.xmlRef.paragraphIndex, unitFindings);
        editsBySlide.set(block.xmlRef.zipPath, slideMap);
      }
    }

    for (const [slidePath, paraEdits] of editsBySlide.entries()) {
      const slideXml = await zip.file(slidePath)?.async('string');
      if (!slideXml) continue;

      const replacers = new Map<number, (elXml: string) => string>();
      for (const [pIdx, list] of paraEdits.entries()) {
        replacers.set(pIdx, (elXml) =>
          redactXmlTextSpans(elXml, 'a:t', list, style, 0)
        );
      }
      const updatedSlide = replaceBalancedElementsByIndex(slideXml, 'a:p', replacers);
      zip.file(slidePath, updatedSlide);
    }

    await scrubZipRelationships(zip, approvedAll);

    if (scrubMetadata) {
      await scrubOoxmlMetadata(zip);
    }

    return await repackZipCleanUint8Array(zip);
  }

  if (doc.format === 'rtf') {
    return exportRedactedRtf(doc, findingsByUnit, style, scrubMetadata);
  }

  if (doc.format === 'odt' || doc.format === 'ods' || doc.format === 'odp') {
    const zip = await JSZip.loadAsync(doc.originalBytes);
    const contentXml = await zip.file('content.xml')?.async('string');
    if (contentXml) {
      const byIndex = new Map<number, Finding[]>();
      for (const section of doc.sections) {
        for (const block of section.blocks) {
          if (block.kind === 'paragraph' && block.xmlRef) {
            const list = findingsByUnit.get(block.id);
            if (list?.length) {
              byIndex.set(block.xmlRef.paragraphIndex, list);
            }
          }
        }
      }

      let idx = 0;
      const updated = contentXml.replace(
        /<text:(h|p)(\s[^>]*[^/])?>([\s\S]*?)<\/text:\1>/g,
        (fullMatch, tag: string, attrs = '', inner: string) => {
          const current = idx++;
          const list = byIndex.get(current);
          if (!list) return fullMatch;
          const replacedInner = redactOdtParagraphXml(inner, list, style);
          return `<text:${tag}${attrs}>${replacedInner}</text:${tag}>`;
        }
      );
      zip.file('content.xml', updated);
    }

    if (scrubMetadata) {
      const metaXml = await zip.file('meta.xml')?.async('string');
      if (metaXml) {
        zip.file('meta.xml', scrubOdtMetaXml(metaXml));
      }
    }

    return await repackOdfZipCleanUint8Array(zip);
  }

  if (doc.format === 'csv') {
    const raw = new TextDecoder('utf-8').decode(doc.originalBytes);
    const delimiter = detectCsvDelimiter(raw);
    const tbl = doc.sections[0]?.blocks[0];
    if (tbl && tbl.kind === 'table') {
      const lines = tbl.rows.map((row) =>
        row
          .map((cell) => {
            const list = findingsByUnit.get(cell.id) ?? [];
            const val = applyRedactionsToText(cell.text, list, style);
            if (
              val.includes(delimiter) ||
              val.includes('"') ||
              val.includes('\n')
            ) {
              return `"${val.replace(/"/g, '""')}"`;
            }
            return val;
          })
          .join(delimiter)
      );
      return new TextEncoder().encode(lines.join('\n'));
    }
  }

  let raw = new TextDecoder('utf-8').decode(doc.originalBytes);
  if (doc.format === 'html') {
    const needles = approvedAll
      .map((f) => f.matchedText.trim().toLowerCase())
      .filter((s) => s.length >= 4);

    // Replace only inside HTML text nodes and scrub mailto:/sensitive href attributes
    const htmlTokenRe = /(<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>)|([^<]+)/gi;
    const replacements = approvedAll.map((f) => ({
      target: f.matchedText,
      repl: formatReplacement(f, style),
    }));

    raw = raw.replace(htmlTokenRe, (full, tagOrScript: string | undefined, textNode: string | undefined) => {
      if (tagOrScript) {
        if (/href="/i.test(tagOrScript) && needles.length > 0) {
          return tagOrScript.replace(/(href=")([^"]+)(")/gi, (hFull, p, val, s) => {
            const dec = decodeXmlEntities(val).toLowerCase();
            return needles.some((n) => dec.includes(n)) ? `${p}#tarjado${s}` : hFull;
          });
        }
        return full;
      }
      if (!textNode) return full;
      let decoded = decodeXmlEntities(textNode);
      let modified = false;
      for (const item of replacements) {
        if (decoded.includes(item.target)) {
          decoded = decoded.split(item.target).join(item.repl);
          modified = true;
        }
      }
      return modified ? encodeXmlEntities(decoded) : textNode;
    });
  } else {
    const lines = raw.split(/\r?\n/);
    const updatedLines = lines.map((line, idx) => {
      const list = findingsByUnit.get(`txt-l-${idx}`);
      if (!list?.length) return line;
      const prefix =
        doc.format === 'md' ? line.match(/^(#{1,3}\s+)/)?.[1] ?? '' : '';
      const body = line.slice(prefix.length);
      return prefix + applyRedactionsToText(body, list, style);
    });
    raw = updatedLines.join('\n');
  }

  return new TextEncoder().encode(raw);
}
