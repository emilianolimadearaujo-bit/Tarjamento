import JSZip from 'jszip';
import {
  applyPublicDiscenteFreeTextPostRules,
  buildDiscenteNamePatterns,
  extractLattesFormulaTarget,
  fixSummaryLattesFormula,
  isObservationsColumn,
  LEGAL_REDACTION_CATALOG,
  normalizeAsciiFilename,
  stripNameAnnotations,
  transformSummaryCoverCell,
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
  isBulkCcoSheet,
  isDiscenteIdentityColumn,
  isFullContactColumn,
  isProtectedMetadataColumn,
  isSummaryCoverSheet,
  matchesAnyPattern,
} from '../core/spreadsheetRules';
import { redactDocxParagraphText } from '../core/paragraphRedactor';
import {
  ensureXmlDeclaration,
  findZipPathCaseInsensitive,
  hasInvalidXml10Chars,
  sanitizeXml10,
} from './ooxmlPackaging';
import {
  classifyCadastralTableLabel,
  findCadastralFormFieldSpans,
  isDocenteWordDocument,
} from './wordCadastralRules';

export type OdfFormatKind = 'odt' | 'ods' | 'odp';

export interface OdfRedactionOptions {
  profile: RedactionProfile;
  redactionMode?: 'legal' | 'bar';
  /** Lista auxiliar opcional de nomes de discentes (insensível a acentos NFD) */
  discenteNames?: string[];
  /** Lista auxiliar opcional de docentes/coordenação a preservar */
  preservedDocenteNames?: string[];
  /** Termos extras manuais */
  customTerms?: string[];
  /** Preserva telefones precedidos por rótulo institucional (ex.: SME/UFMG) */
  preserveInstitutionalPhones?: boolean;
  /** Oculta integralmente a coluna Observacoes em planilhas .ods no perfil público */
  hideObservationsInPublic?: boolean;
  /** Higieniza meta.xml (dc:creator -> Autoria Ocultada, remove meta:initial-creator). Padrão: true */
  scrubMetadata?: boolean;
}

export interface OdfRedactionDetailedResult extends RedactionResult {
  bytes: Uint8Array;
  originalSha256: string;
  format: OdfFormatKind;
  picturesPreservedCount: number;
}

const ODF_MIME_BY_FORMAT: Record<OdfFormatKind, string> = {
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
};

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

function escapeXmlText(str: string): string {
  return sanitizeXml10(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}


function isPersonalOrMailtoHref(href: string): boolean {
  const low = href.trim().toLowerCase();
  return (
    low.startsWith('mailto:') ||
    low.includes('lattes.cnpq.br') ||
    low.includes('buscatextual.cnpq.br') ||
    low.includes('orcid.org') ||
    low.includes('escavador.com') ||
    low.includes('linkedin.com/in/') ||
    low.includes('instagram.com') ||
    low.includes('facebook.com') ||
    low.includes('wa.me') ||
    low.includes('api.whatsapp.com')
  );
}

function colIndexToLetters(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function formatCategoryTag(category: LegalRedactionCategory, mode: 'legal' | 'bar'): string {
  return mode === 'bar' ? DEFAULT_FIXED_MASK : LEGAL_REDACTION_CATALOG[category].cellTag;
}

/**
 * Converte uma fórmula OpenFormula (.ods) como `of:=COUNTIF(['1_Alunos_PAA'.K1:K500];"*lattes.cnpq.br*")`
 * para a forma canônica Excel (`COUNTIF('1_Alunos_PAA'!K1:K500,"*lattes.cnpq.br*")`) para reutilizar
 * integralmente `extractLattesFormulaTarget` e `fixSummaryLattesFormula`.
 */
function normalizeOdsFormulaForLattesCheck(rawFormula: string): string {
  const stripped = rawFormula.replace(/^(?:of|oooc):=/i, '').replace(/^=/, '').trim();
  // Converter referências ODF `['NomeAba'.K1:K99]`, `['NomeAba'.K1:.K99]`, `[NomeAba.K1:K99]` ou `['NomeAba'.K:K]` -> `'NomeAba'!K1:K99`
  const convertedRefs = stripped
    .replace(
      /\[\s*(?:'([^']+)'|([^.'[\]]+))\.\$?([A-Z]+\d*)(?::(?:(?:'[^']+'|[^.'[\]]+)?\.)?\$?([A-Z]+\d*))?\s*\]/gi,
      (_m, quotedSheet: string | undefined, plainSheet: string | undefined, c1: string, c2: string | undefined) => {
        const sheet = (quotedSheet ?? plainSheet ?? '').trim();
        return `'${sheet}'!${c1}${c2 ? `:${c2}` : ''}`;
      }
    )
    .replace(/;/g, ',');
  return convertedRefs;
}

// ---------------------------------------------------------------------------
// 1. EMPACOTAMENTO ODF ESTRITO (mimetype primeiro + STORE; demais DEFLATE)
// ---------------------------------------------------------------------------

/**
 * Reconstrói um arquivo OpenDocument (`.odt` | `.ods` | `.odp`) conforme a norma OASIS ODF 1.2/1.3:
 * 1) A PRIMEIRA entrada do ZIP é `mimetype`, gravada SEM compressão (`compression: 'STORE'`).
 * 2) Todos os demais arquivos são gravados com `compression: 'DEFLATE'` e `createFolders: false`
 *    (zero entradas de diretório vazias).
 */
export async function repackOdfZipCleanUint8Array(
  zip: JSZip,
  format?: OdfFormatKind
): Promise<Uint8Array> {
  const outZip = new JSZip();

  const existingMime = await zip.file('mimetype')?.async('string');
  let inferredMime = format ? ODF_MIME_BY_FORMAT[format] : undefined;
  if (!existingMime?.trim() && !inferredMime) {
    const contentXml = await zip.file('content.xml')?.async('string');
    if (contentXml?.includes('<office:spreadsheet')) {
      inferredMime = ODF_MIME_BY_FORMAT.ods;
    } else if (contentXml?.includes('<office:presentation')) {
      inferredMime = ODF_MIME_BY_FORMAT.odp;
    } else {
      inferredMime = ODF_MIME_BY_FORMAT.odt;
    }
  }
  const mimeStr = (existingMime?.trim() || inferredMime || ODF_MIME_BY_FORMAT.odt).replace(/[\r\n]+/g, '');
  const mimeBytes = new TextEncoder().encode(mimeStr);

  // OBRIGATÓRIO PELO PADRÃO ODF: `mimetype` deve ser o PRIMEIRO arquivo e SEM compressão (STORE)
  outZip.file('mimetype', mimeBytes, {
    compression: 'STORE',
    createFolders: false,
  });

  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir || path.endsWith('/')) continue;
    if (path === 'mimetype') continue;
    const data = await entry.async('uint8array');
    outZip.file(path, data, {
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
      createFolders: false,
    });
  }

  // Sem `compression` global para respeitar o `STORE` em `mimetype` e `DEFLATE` nos demais arquivos
  return await outZip.generateAsync({
    type: 'uint8array',
  });
}

/**
 * Inspeciona os headers locais brutos do ZIP para confirmar:
 * - Primeira entrada é exatamente `mimetype` com método 0 (`STORE`)
 * - `content.xml` utiliza método 8 (`DEFLATE`)
 */
export function inspectOdfZipPackaging(bytes: Uint8Array): {
  firstEntryName: string | null;
  firstEntryMethod: number | null;
  contentXmlMethod: number | null;
  mimetypeStoredUncompressed: boolean;
  emptyDirEntries: string[];
  nonDeflateOtherEntries: Array<{ name: string; method: number }>;
} {
  let firstEntryName: string | null = null;
  let firstEntryMethod: number | null = null;
  let contentXmlMethod: number | null = null;
  const emptyDirEntries: string[] = [];
  const nonDeflateOtherEntries: Array<{ name: string; method: number }> = [];

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  let i = 0;
  while (i <= bytes.length - 30) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      const flags = dv.getUint16(i + 6, true);
      const method = dv.getUint16(i + 8, true);
      const compressedSize = dv.getUint32(i + 18, true);
      const nameLen = dv.getUint16(i + 26, true);
      const extraLen = dv.getUint16(i + 28, true);
      const nameStart = i + 30;
      const nameEnd = Math.min(bytes.length, nameStart + nameLen);
      const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
      if (firstEntryName === null) {
        firstEntryName = name;
        firstEntryMethod = method;
      }
      if (name === 'content.xml') {
        contentXmlMethod = method;
      }
      if (name.endsWith('/')) {
        emptyDirEntries.push(name);
      } else if (name !== 'mimetype' && method !== 8) {
        nonDeflateOtherEntries.push({ name, method });
      }
      const hasDataDescriptor = (flags & 0x08) !== 0;
      i = nameEnd + extraLen + (hasDataDescriptor ? 0 : compressedSize);
      continue;
    }
    i++;
  }

  return {
    firstEntryName,
    firstEntryMethod,
    contentXmlMethod,
    mimetypeStoredUncompressed: firstEntryName === 'mimetype' && firstEntryMethod === 0,
    emptyDirEntries,
    nonDeflateOtherEntries,
  };
}

// ---------------------------------------------------------------------------
// 2. UTILITÁRIOS DE EXTRAÇÃO/EDIÇÃO XML ODF
// ---------------------------------------------------------------------------

function extractBalancedElements(
  xml: string,
  tagName: string,
  topLevelOnly = true
): Array<{ start: number; end: number; openTag: string; inner: string; xml: string }> {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenRe = new RegExp(`<(\\/)?${escaped}(?=[\\s/>])([^>]*)>`, 'g');
  const stack: Array<{ start: number; openEnd: number; openTag: string }> = [];
  const results: Array<{ start: number; end: number; openTag: string; inner: string; xml: string }> = [];
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const attrs = m[2] ?? '';
    const isSelfClose = !isClose && /\/\s*$/.test(attrs);
    if (isSelfClose) {
      if (!topLevelOnly || stack.length === 0) {
        const end = m.index + m[0].length;
        results.push({
          start: m.index,
          end,
          openTag: m[0],
          inner: '',
          xml: m[0],
        });
      }
      continue;
    }
    if (!isClose) {
      stack.push({ start: m.index, openEnd: m.index + m[0].length, openTag: m[0] });
    } else if (stack.length > 0) {
      const open = stack.pop()!;
      if (!topLevelOnly || stack.length === 0) {
        const end = m.index + m[0].length;
        results.push({
          start: open.start,
          end,
          openTag: open.openTag,
          inner: xml.slice(open.openEnd, m.index),
          xml: xml.slice(open.start, end),
        });
      }
    }
  }
  results.sort((a, b) => a.start - b.start);
  return results;
}

function extractOdfPlainText(innerXml: string): string {
  const tokenRe = /(<[^>]+>)|([^<]+)/g;
  let out = '';
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(innerXml)) !== null) {
    if (m[1]) {
      const tag = m[1];
      if (/^<text:tab\b/i.test(tag)) out += ' ';
      else if (/^<text:line-break\b/i.test(tag)) out += '\n';
      else if (/^<text:s\b/i.test(tag)) {
        const cMatch = tag.match(/\btext:c="(\d+)"/i);
        out += ' '.repeat(cMatch ? Math.min(32, parseInt(cMatch[1], 10)) : 1);
      }
    } else if (m[2]) {
      out += decodeXmlEntities(m[2]);
    }
  }
  return out;
}

/**
 * Remove `<text:tracked-changes>...</text:tracked-changes>`, marcadores de alteração e
 * `<office:annotation>...</office:annotation>` (comentários) em XML ODF.
 */
function stripOdfTrackedChangesAndAnnotations(xml: string): {
  xml: string;
  removedCount: number;
} {
  let removedCount = 0;
  let out = xml;

  // 1) Remove balanced <text:tracked-changes>...</text:tracked-changes>
  for (const tag of ['text:tracked-changes', 'office:annotation']) {
    const blocks = extractBalancedElements(out, tag, true);
    if (blocks.length > 0) {
      let rebuilt = '';
      let cursor = 0;
      for (const b of blocks) {
        rebuilt += out.slice(cursor, b.start);
        cursor = b.end;
        removedCount++;
      }
      rebuilt += out.slice(cursor);
      out = rebuilt;
    }
  }

  // 2) Remove self-closing change & annotation markers
  out = out.replace(
    /<(?:text:change-start|text:change-end|text:change|office:annotation-end)\b[^>]*\/>/gi,
    () => {
      removedCount++;
      return '';
    }
  );

  return { xml: out, removedCount };
}

/**
 * Desembrulha `<text:a xlink:href="mailto:...">...</text:a>` e URLs pessoais em ODF,
 * preservando apenas o texto interno (que será substituído pela etiqueta legal).
 */
function unwrapPersonalOdfLinks(
  xml: string,
  profile: RedactionProfile
): { xml: string; removedLinksCount: number } {
  let removedLinksCount = 0;
  const links = extractBalancedElements(xml, 'text:a', true);
  if (links.length === 0) return { xml, removedLinksCount: 0 };

  let out = '';
  let cursor = 0;
  for (const link of links) {
    out += xml.slice(cursor, link.start);
    cursor = link.end;
    const hrefMatch = link.openTag.match(/\bxlink:href="([^"]*)"/i);
    const href = hrefMatch ? decodeXmlEntities(hrefMatch[1]) : '';
    const isMailto = href.trim().toLowerCase().startsWith('mailto:');
    const shouldUnwrap =
      isMailto || (profile === 'PUBLICO_ANONIMIZADO' && isPersonalOrMailtoHref(href));
    if (shouldUnwrap) {
      removedLinksCount++;
      out += link.inner;
    } else {
      out += link.xml;
    }
  }
  out += xml.slice(cursor);
  return { xml: out, removedLinksCount };
}

// ---------------------------------------------------------------------------
// 3. HIGIENIZAÇÃO DE `meta.xml` (dc:creator -> Autoria Ocultada; remove initial-creator)
// ---------------------------------------------------------------------------

async function scrubOdfMetaXmlInZip(zip: JSZip): Promise<void> {
  const metaPath = findZipPathCaseInsensitive(zip, 'meta.xml');
  if (!metaPath) return;

  let metaXml = await zip.file(metaPath)!.async('string');

  // Remove <meta:initial-creator> completely (conforme requisito ODF)
  metaXml = metaXml
    .replace(/<meta:initial-creator\b[^>]*>[\s\S]*?<\/meta:initial-creator>/gi, '')
    .replace(/<meta:initial-creator\b[^>]*\/>/gi, '');

  // Replace or insert <dc:creator>Autoria Ocultada</dc:creator>
  if (/<dc:creator\b[^>]*>[\s\S]*?<\/dc:creator>/i.test(metaXml)) {
    metaXml = metaXml.replace(
      /<dc:creator\b[^>]*>[\s\S]*?<\/dc:creator>/gi,
      '<dc:creator>Autoria Ocultada</dc:creator>'
    );
  } else if (/<dc:creator\b[^>]*\/>/i.test(metaXml)) {
    metaXml = metaXml.replace(
      /<dc:creator\b[^>]*\/>/gi,
      '<dc:creator>Autoria Ocultada</dc:creator>'
    );
  } else if (/<\/office:meta>/i.test(metaXml)) {
    metaXml = metaXml.replace(
      /<\/office:meta>/i,
      '<dc:creator>Autoria Ocultada</dc:creator></office:meta>'
    );
  }

  // Clear other potentially identifying metadata
  metaXml = metaXml
    .replace(/<dc:subject\b[^>]*>[\s\S]*?<\/dc:subject>/gi, '<dc:subject></dc:subject>')
    .replace(
      /<dc:description\b[^>]*>[\s\S]*?<\/dc:description>/gi,
      '<dc:description></dc:description>'
    )
    .replace(/<dc:title\b[^>]*>[\s\S]*?<\/dc:title>/gi, '<dc:title></dc:title>')
    .replace(/<dc:title\b[^>]*\/>/gi, '')
    .replace(/<meta:keyword\b[^>]*>[\s\S]*?<\/meta:keyword>/gi, '')
    .replace(/<meta:user-defined\b[^>]*>[\s\S]*?<\/meta:user-defined>/gi, '')
    .replace(/<meta:user-defined\b[^>]*\/>/gi, '');

  zip.file(metaPath, ensureXmlDeclaration(sanitizeXml10(metaXml)), { createFolders: false });
}

async function stripOdfThumbnailsInZip(zip: JSZip): Promise<void> {
  const thumbPaths = Object.keys(zip.files).filter(
    (k) => !zip.files[k].dir && /^Thumbnails\//i.test(k)
  );
  if (thumbPaths.length === 0) return;
  for (const tp of thumbPaths) zip.remove(tp);
  const manifestPath = findZipPathCaseInsensitive(zip, 'META-INF/manifest.xml');
  if (manifestPath) {
    const manifestXml = await zip.file(manifestPath)!.async('string');
    const cleaned = manifestXml.replace(
      /<manifest:file-entry\b[^>]*manifest:full-path="Thumbnails(?:\/[^"]*)?"[^>]*(?:\/>|>[\s\S]*?<\/manifest:file-entry>)/gi,
      ''
    );
    zip.file(manifestPath, ensureXmlDeclaration(sanitizeXml10(cleaned)), { createFolders: false });
  }
}

// ---------------------------------------------------------------------------
// 4. TARJAMENTO DE TEXTO ODT / ODP (content.xml e styles.xml)
// ---------------------------------------------------------------------------

interface OdfTextContext {
  profile: RedactionProfile;
  redactionMode: 'legal' | 'bar';
  barMask: string;
  preserveInstitutionalPhones: boolean;
  discentePatterns: ReturnType<typeof buildDiscenteNamePatterns>;
  preservedDocenteSet: Set<string>;
  customTerms: string[];
  isDocenteDoc: boolean;
}

function redactOdfParagraphString(
  text: string,
  ctx: OdfTextContext
): { redactedText: string; changed: boolean } {
  if (!text.trim()) return { redactedText: text, changed: false };
  const detected = redactDocxParagraphText(text, {
    profile: ctx.profile,
    redactionMode: ctx.redactionMode,
    barMask: ctx.barMask,
    preserveInstitutionalPhones: ctx.preserveInstitutionalPhones,
    discentePatterns: ctx.discentePatterns,
    preservedDocenteSet: ctx.preservedDocenteSet,
    customTerms: ctx.customTerms,
  });

  let out = detected.redactedText;

  // Apply inline cadastral rules (RG MG, Banco/Agência/Conta, Cor/Raça, etc.) if still present
  const cadastralSpans = findCadastralFormFieldSpans(out);
  if (cadastralSpans.length > 0) {
    const sorted = [...cadastralSpans].sort((a, b) => a.start - b.start);
    let rebuilt = '';
    let pos = 0;
    for (const sp of sorted) {
      if (sp.start < pos) continue;
      const slice = out.slice(sp.start, sp.end);
      if (slice.includes('[OCULTADO:') || slice.includes(ctx.barMask)) continue;
      rebuilt += out.slice(pos, sp.start) + formatCategoryTag(sp.legalCategory, ctx.redactionMode);
      pos = sp.end;
    }
    rebuilt += out.slice(pos);
    out = rebuilt;
  }

  if (ctx.profile === 'PUBLICO_ANONIMIZADO') {
    const discenteTag = formatCategoryTag('DISCENTE_IDENTITY', ctx.redactionMode);
    out = applyPublicDiscenteFreeTextPostRules(out, discenteTag, ctx.preservedDocenteSet);
  }
  out = sanitizeXml10(out);
  return { redactedText: out, changed: out !== text };
}

function encodeOdfPlaceholderIndex(idx: number): string {
  let n = idx;
  let out = '';
  do {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  } while (n > 0);
  return out;
}

function extractTopLevelBalancedOdf(
  xml: string,
  tagName: string
): Array<{ start: number; end: number; openTag: string; inner: string; xml: string }> {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagRe = new RegExp(`<(\\/?)${escaped}(?=\\s|\\/|>)[^>]*>`, 'gi');
  const results: Array<{ start: number; end: number; openTag: string; inner: string; xml: string }> = [];
  let depth = 0;
  let openStart = -1;
  let openTagEnd = -1;
  let openTag = '';
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(xml)) !== null) {
    const full = m[0];
    const isClose = m[1] === '/';
    const isSelfClosing = !isClose && full.endsWith('/>');
    if (isSelfClosing) {
      if (depth === 0) {
        results.push({ start: m.index, end: m.index + full.length, openTag: full, inner: '', xml: full });
      }
      continue;
    }
    if (!isClose) {
      if (depth === 0) {
        openStart = m.index;
        openTagEnd = m.index + full.length;
        openTag = full;
      }
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && openStart !== -1) {
        const end = m.index + full.length;
        results.push({
          start: openStart,
          end,
          openTag,
          inner: xml.slice(openTagEnd, m.index),
          xml: xml.slice(openStart, end),
        });
        openStart = -1;
      }
    }
  }
  return results;
}

function redactOdfSubtree(
  xml: string,
  ctx: OdfTextContext
): { xml: string; redactedUnitsCount: number } {
  let working = xml;
  let redactedUnitsCount = 0;
  const placeholderMap = new Map<string, string>();

  for (const containerTag of ['text:note', 'draw:frame']) {
    const els = extractTopLevelBalancedOdf(working, containerTag);
    if (els.length === 0) continue;
    let rebuilt = '';
    let cursor = 0;
    for (const el of els) {
      rebuilt += working.slice(cursor, el.start);
      cursor = el.end;
      if (el.openTag.endsWith('/>')) {
        rebuilt += el.xml;
        continue;
      }
      const sub = redactOdfSubtree(el.inner, ctx);
      redactedUnitsCount += sub.redactedUnitsCount;
      const token = `\uE000odfph${encodeOdfPlaceholderIndex(placeholderMap.size)}\uE001`;
      placeholderMap.set(token, `${el.openTag}${sub.xml}</${containerTag}>`);
      rebuilt += token;
    }
    rebuilt += working.slice(cursor);
    working = rebuilt;
  }

  const svgAltRe = /<(svg:(?:title|desc))(\s[^>]*[^/])?>([\s\S]*?)<\/\1>/gi;
  working = working.replace(svgAltRe, (full, tagName: string, attrs = '', inner: string) => {
    const plain = extractOdfPlainText(inner);
    if (!plain.trim()) return full;
    const { redactedText, changed } = redactOdfParagraphString(plain, ctx);
    if (!changed) return full;
    redactedUnitsCount++;
    return `<${tagName}${attrs}>${escapeXmlText(redactedText)}</${tagName}>`;
  });

  const pAndHRe = /<(text:(?:p|h))(\s[^>]*[^/])?>([\s\S]*?)<\/\1>/g;
  working = working.replace(pAndHRe, (full, tagName: string, attrs = '', inner: string) => {
    const plain = extractOdfPlainText(inner);
    if (!plain.trim()) return full;
    const { redactedText, changed } = redactOdfParagraphString(plain, ctx);
    if (!changed) return full;
    redactedUnitsCount++;
    const firstSpanOpen = inner.match(/<text:span\b[^>]*>/i)?.[0];
    if (firstSpanOpen && !firstSpanOpen.endsWith('/>')) {
      return `<${tagName}${attrs}>${firstSpanOpen}${escapeXmlText(redactedText)}</text:span></${tagName}>`;
    }
    return `<${tagName}${attrs}>${escapeXmlText(redactedText)}</${tagName}>`;
  });

  if (placeholderMap.size > 0) {
    working = working.replace(/\uE000odfph[a-z]+\uE001/g, (tok) => placeholderMap.get(tok) ?? '');
  }

  return { xml: working, redactedUnitsCount };
}

function redactOdfTextXmlPart(
  xml: string,
  format: 'odt' | 'odp',
  ctx: OdfTextContext
): { xml: string; redactedUnitsCount: number; removedLinksCount: number } {
  let redactedUnitsCount = 0;
  let removedLinksCount = 0;

  // 1) Strip tracked changes and comments (<office:annotation>)
  const stripped = stripOdfTrackedChangesAndAnnotations(xml);
  let working = stripped.xml;

  // 2) Unwrap personal/mailto <text:a>
  const unlinked = unwrapPersonalOdfLinks(working, ctx.profile);
  working = unlinked.xml;
  removedLinksCount += unlinked.removedLinksCount;

  // 3) For ODT 2-column cadastral tables, redact key-value pairs first
  if (format === 'odt' && working.includes('<table:table')) {
    const rows = extractBalancedElements(working, 'table:table-row', true);
    if (rows.length > 0) {
      let rebuilt = '';
      let cursor = 0;
      for (const row of rows) {
        rebuilt += working.slice(cursor, row.start);
        cursor = row.end;
        const cells = extractBalancedElements(row.inner, 'table:table-cell', true);
        if (cells.length === 2) {
          const leftText = extractOdfPlainText(cells[0].inner).trim();
          const rightText = extractOdfPlainText(cells[1].inner).trim();
          const cat = classifyCadastralTableLabel(leftText, rightText);
          if (cat && rightText && !rightText.includes('[OCULTADO:') && !rightText.includes(ctx.barMask)) {
            const tag = formatCategoryTag(cat.legalCategory, ctx.redactionMode);
            const newRightInner = `<text:p>${escapeXmlText(tag)}</text:p>`;
            const newRightCell = cells[1].openTag.endsWith('/>')
              ? cells[1].xml
              : `${cells[1].openTag}${newRightInner}</table:table-cell>`;
            const updatedRowInner =
              row.inner.slice(0, cells[1].start) +
              newRightCell +
              row.inner.slice(cells[1].end);
            rebuilt += `${row.openTag}${updatedRowInner}</table:table-row>`;
            redactedUnitsCount++;
            continue;
          }
        }
        rebuilt += row.xml;
      }
      rebuilt += working.slice(cursor);
      working = rebuilt;
    }
  }

  // 4) Tarjar recursivamente notas (<text:note>), quadros (<draw:frame>), alt text (<svg:title>/<svg:desc>) e <text:p>/<text:h> (A9)
  const subRes = redactOdfSubtree(working, ctx);
  working = subRes.xml;
  redactedUnitsCount += subRes.redactedUnitsCount;

  return {
    xml: ensureXmlDeclaration(sanitizeXml10(working)),
    redactedUnitsCount,
    removedLinksCount,
  };
}

// ---------------------------------------------------------------------------
// 5. TARJAMENTO DE PLANILHAS .ODS (esquema de colunas + Passada 2 + fórmulas)
// ---------------------------------------------------------------------------

interface ParsedOdsCell {
  start: number;
  end: number;
  openTag: string;
  inner: string;
  xml: string;
  colIndex: number;
  repeatCount: number;
  text: string;
  formula: string | null;
  numericValue: number | null;
}

interface ParsedOdsRow {
  start: number;
  end: number;
  openTag: string;
  inner: string;
  xml: string;
  cells: ParsedOdsCell[];
}

function parseOdsRowsInTable(tableInner: string): ParsedOdsRow[] {
  const rowEls = extractBalancedElements(tableInner, 'table:table-row', true);
  const rows: ParsedOdsRow[] = [];

  for (const rEl of rowEls) {
    const cellEls = extractBalancedElements(rEl.inner, 'table:table-cell', true);
    const cells: ParsedOdsCell[] = [];
    let colIdx = 0;

    for (const cEl of cellEls) {
      const repM = cEl.openTag.match(/\btable:number-columns-repeated="(\d+)"/i);
      const repeatCount = repM ? parseInt(repM[1], 10) : 1;
      const formulaM = cEl.openTag.match(/\btable:formula="([^"]*)"/i);
      const formula = formulaM ? decodeXmlEntities(formulaM[1]) : null;
      const valM = cEl.openTag.match(/\boffice:value="([^"]*)"/i);
      const numericValue = valM && valM[1] !== '' && Number.isFinite(Number(valM[1])) ? Number(valM[1]) : null;

      // Combine all <text:p> inside the cell
      const pEls = extractBalancedElements(cEl.inner, 'text:p', true);
      const text =
        pEls.length > 0
          ? pEls.map((p) => extractOdfPlainText(p.inner)).join('\n')
          : extractOdfPlainText(cEl.inner);

      cells.push({
        start: cEl.start,
        end: cEl.end,
        openTag: cEl.openTag,
        inner: cEl.inner,
        xml: cEl.xml,
        colIndex: colIdx,
        repeatCount,
        text,
        formula,
        numericValue,
      });

      colIdx += Math.min(repeatCount, 1024);
    }

    rows.push({
      start: rEl.start,
      end: rEl.end,
      openTag: rEl.openTag,
      inner: rEl.inner,
      xml: rEl.xml,
      cells,
    });
  }

  return rows;
}

function buildUpdatedOdsStringCell(openTag: string, newText: string): string {
  // Remove stale formula/value attributes and ensure office:value-type="string"
  let tag = openTag.replace(/\/\s*>$/, '>');
  tag = tag
    .replace(/\s+office:value-type="[^"]*"/gi, '')
    .replace(/\s+office:value="[^"]*"/gi, '')
    .replace(/\s+office:string-value="[^"]*"/gi, '')
    .replace(/\s+calcext:value-type="[^"]*"/gi, '');
  tag = tag.replace(/>$/, ' office:value-type="string">');

  const lines = sanitizeXml10(newText).split('\n');
  const pXml = lines.map((ln) => `<text:p>${escapeXmlText(ln)}</text:p>`).join('');
  return `${tag}${pXml}</table:table-cell>`;
}

function buildFrozenOdsNumericCell(openTag: string, value: number): string {
  let tag = openTag.replace(/\/\s*>$/, '>');
  tag = tag
    .replace(/\s+table:formula="[^"]*"/gi, '')
    .replace(/\s+office:value-type="[^"]*"/gi, '')
    .replace(/\s+office:value="[^"]*"/gi, '')
    .replace(/\s+office:string-value="[^"]*"/gi, '')
    .replace(/\s+calcext:value-type="[^"]*"/gi, '');
  tag = tag.replace(/>$/, ` office:value-type="float" office:value="${value}">`);
  return `${tag}<text:p>${value}</text:p></table:table-cell>`;
}

function redactOdsContentXml(
  contentXml: string,
  options: OdfRedactionOptions
): { xml: string; redactedUnitsCount: number; removedLinksCount: number } {
  const isPublic = options.profile === 'PUBLICO_ANONIMIZADO';
  const mode = options.redactionMode ?? 'legal';
  const preserveInstPhones = options.preserveInstitutionalPhones ?? true;
  const hideObsInPublic = options.hideObservationsInPublic ?? false;

  const stripped = stripOdfTrackedChangesAndAnnotations(contentXml);
  let working = stripped.xml;
  const unlinked = unwrapPersonalOdfLinks(working, options.profile);
  working = unlinked.xml;
  const removedLinksCount = unlinked.removedLinksCount;

  const tables = extractBalancedElements(working, 'table:table', true);
  if (tables.length === 0) {
    return {
      xml: ensureXmlDeclaration(sanitizeXml10(working)),
      redactedUnitsCount: 0,
      removedLinksCount,
    };
  }

  // Passada 1: identificar abas, cabeçalhos, coletar nomes de discentes/docentes e pré-contar lattes.cnpq.br
  const discenteNames: string[] = [...(options.discenteNames ?? [])];
  const docenteNames: string[] = [...(options.preservedDocenteNames ?? [])];
  const lattesCountBySheetAndCol = new Map<string, Map<string, number>>();
  const lattesCountBySheetTotal = new Map<string, number>();
  const sheetNamesLower = new Set<string>();

  const parsedTables = tables.map((tbl, idx) => {
    const nameM = tbl.openTag.match(/\btable:name="([^"]*)"/i);
    const sheetName = nameM ? decodeXmlEntities(nameM[1]) : `Planilha_${idx + 1}`;
    const rows = parseOdsRowsInTable(tbl.inner);

    // Detectar linha de cabeçalho (0 ou 1..3 se linha 0 for banner de título)
    let headerRowIdx = 0;
    if (rows.length > 1) {
      const r0Count = rows[0].cells.filter((c) => c.text.trim().length > 0).length;
      if (r0Count <= 1) {
        for (let p = 1; p < Math.min(4, rows.length); p++) {
          if (rows[p].cells.filter((c) => c.text.trim().length > 0).length >= 2) {
            headerRowIdx = p;
            break;
          }
        }
      }
    }
    const headersByCol = new Map<number, string>();
    if (rows[headerRowIdx]) {
      for (const c of rows[headerRowIdx].cells) {
        if (c.text.trim()) headersByCol.set(c.colIndex, c.text.trim());
      }
    }

    const isInstSheet = matchesAnyPattern(sheetName, INSTITUTIONAL_SHEET_PATTERNS);
    const isCoverSheet = isSummaryCoverSheet(sheetName);
    const isCcoSheet = isBulkCcoSheet(sheetName);

    const sheetKey = sheetName.trim().toLowerCase();
    sheetNamesLower.add(sheetKey);
    const colLattesMap = new Map<string, number>();
    lattesCountBySheetAndCol.set(sheetKey, colLattesMap);
    lattesCountBySheetTotal.set(sheetKey, 0);

    for (let rIdx = headerRowIdx + 1; rIdx < rows.length; rIdx++) {
      for (const cell of rows[rIdx].cells) {
        const val = cell.text.trim();
        if (!val) continue;
        if (/lattes\.cnpq\.br/i.test(val)) {
          const colLetter = colIndexToLetters(cell.colIndex);
          colLattesMap.set(colLetter, (colLattesMap.get(colLetter) ?? 0) + 1);
          lattesCountBySheetTotal.set(sheetKey, (lattesCountBySheetTotal.get(sheetKey) ?? 0) + 1);
        }
        const header = headersByCol.get(cell.colIndex);
        if (header && isDiscenteIdentityColumn(header)) {
          const cleanName = stripNameAnnotations(val);
          if (cleanName.length >= 4) {
            if (isInstSheet) docenteNames.push(cleanName);
            else discenteNames.push(cleanName);
          }
        }
      }
    }

    return {
      tbl,
      sheetName,
      rows,
      headerRowIdx,
      headersByCol,
      isInstSheet,
      isCoverSheet,
      isCcoSheet,
    };
  });

  const preservedDocenteSet = new Set(docenteNames.map((n) => foldAscii(stripNameAnnotations(n))));
  const discentePatterns =
    isPublic && discenteNames.length > 0
      ? buildDiscenteNamePatterns(discenteNames, docenteNames)
      : [];

  // Passada 2: reescrever apenas as células alteradas preservando estilos e fórmulas intactas
  let redactedUnitsCount = 0;
  let outXml = '';
  let tblCursor = 0;

  for (const pt of parsedTables) {
    outXml += working.slice(tblCursor, pt.tbl.start);
    tblCursor = pt.tbl.end;

    let rebuiltTableInner = '';
    let rowCursor = 0;

    for (let rIdx = 0; rIdx < pt.rows.length; rIdx++) {
      const row = pt.rows[rIdx];
      rebuiltTableInner += pt.tbl.inner.slice(rowCursor, row.start);
      rowCursor = row.end;

      const isHeaderRow = !pt.isCoverSheet && rIdx === pt.headerRowIdx;
      const leftLabel = row.cells[0]?.text.trim() ?? '';

      // Verificar se a linha discente menciona menor de idade (LGPD Art. 14 / ECA Art. 17)
      let rowIsMinor = false;
      if (isPublic && !pt.isInstSheet && !pt.isCoverSheet && !isHeaderRow) {
        for (const c of row.cells) {
          const h = pt.headersByCol.get(c.colIndex) ?? '';
          if (
            isObservationsColumn(h) ||
            /^situa[çc][ãa]o/i.test(h) ||
            /status/i.test(h)
          ) {
            if (MINOR_ROW_INDICATOR_RE.test(c.text)) {
              rowIsMinor = true;
              break;
            }
          }
        }
      }

      let rebuiltRowInner = '';
      let cellCursor = 0;

      for (const cell of row.cells) {
        rebuiltRowInner += row.inner.slice(cellCursor, cell.start);
        cellCursor = cell.end;

        const colLetter = colIndexToLetters(cell.colIndex);
        const cellRef = `${colLetter}${rIdx + 1}`;
        const header = pt.headersByCol.get(cell.colIndex);

        // 1) Preservar fórmulas `table:formula` — congelando APENAS COUNTIF de Lattes discente na capa pública
        if (cell.formula) {
          if (isPublic && pt.isCoverSheet) {
            const normFormula = normalizeOdsFormulaForLattesCheck(cell.formula);
            let fallbackCount: number | undefined;
            if (cell.numericValue === null) {
              const target = extractLattesFormulaTarget(normFormula);
              if (target) {
                const targetKey = target.sheetName.trim().toLowerCase();
                if (sheetNamesLower.has(targetKey)) {
                  const colMap = lattesCountBySheetAndCol.get(targetKey);
                  fallbackCount = target.colLetter
                    ? (colMap?.get(target.colLetter) ?? 0)
                    : (lattesCountBySheetTotal.get(targetKey) ?? 0);
                }
              }
            }
            const decision = fixSummaryLattesFormula(
              normFormula,
              cell.numericValue,
              fallbackCount
            );
            if (!decision.keepAsFormula && decision.frozenValue !== undefined) {
              rebuiltRowInner += buildFrozenOdsNumericCell(cell.openTag, decision.frozenValue);
              redactedUnitsCount++;
              continue;
            }
          }
          // Demais fórmulas permanecem 100% vivas!
          rebuiltRowInner += cell.xml;
          continue;
        }

        const rawText = cell.text;
        if (!rawText.trim() || isHeaderRow) {
          rebuiltRowInner += cell.xml;
          continue;
        }

        let nextText = rawText;

        // 2) Capa / resumo
        if (pt.isCoverSheet) {
          const coverOverride = transformSummaryCoverCell(
            cellRef,
            nextText,
            leftLabel,
            options.profile
          );
          if (coverOverride !== null) {
            nextText = coverOverride;
          }
        }

        // 3) Aba Cco (disparo em massa)
        if (pt.isCcoSheet && rIdx > pt.headerRowIdx) {
          if (
            rawText.includes('@') ||
            (header && isFullContactColumn(header))
          ) {
            nextText = formatCategoryTag('BULK_CONTACT_LIST', mode);
          }
        }

        // 4) Regras por esquema de coluna (quando não é capa nem Cco já tratado)
        if (nextText === rawText && !pt.isCoverSheet && header) {
          const isProtectedMeta = isProtectedMetadataColumn(header);
          const isAllowedMetaFreeText =
            /^fonte_drive$/i.test(header) || /^situa[çc][ãa]o/i.test(header);

          if (!isProtectedMeta && isFullContactColumn(header)) {
            if (
              preserveInstPhones &&
              /\b(?:institucional|sme|ufmg|uemg|fae|fale|secretaria|reitoria)\b/i.test(rawText) &&
              !rawText.includes('@')
            ) {
              nextText = rawText;
            } else {
              nextText = formatCategoryTag('PRIVATE_CONTACT', mode);
            }
          } else if (isPublic && !pt.isInstSheet && isDiscenteIdentityColumn(header)) {
            nextText = formatCategoryTag(
              rowIsMinor ? 'MINOR_PROTECTION' : 'DISCENTE_IDENTITY',
              mode
            );
          } else if (
            isPublic &&
            !pt.isInstSheet &&
            matchesAnyPattern(header, INDIRECT_ID_COL_PATTERNS)
          ) {
            nextText = formatCategoryTag('DISCENTE_INDIRECT_ID', mode);
          } else if (
            isPublic &&
            !pt.isInstSheet &&
            hideObsInPublic &&
            isObservationsColumn(header)
          ) {
            nextText = formatCategoryTag('DISCENTE_INDIRECT_ID', mode);
          } else if (!isProtectedMeta || isAllowedMetaFreeText) {
            // Passada 2 em texto livre (e-mails, telefones, CPFs, RGs, URLs pessoais e nomes discentes)
            const isFacultyIdentity = pt.isInstSheet && isDiscenteIdentityColumn(header);
            const isFacultyLink = pt.isInstSheet && matchesAnyPattern(header, INDIRECT_ID_COL_PATTERNS);
            if (!isFacultyIdentity && !isFacultyLink) {
              const res = redactDocxParagraphText(nextText, {
                profile: options.profile,
                redactionMode: mode,
                barMask: DEFAULT_FIXED_MASK,
                preserveInstitutionalPhones: preserveInstPhones,
                discentePatterns,
                preservedDocenteSet,
                customTerms: options.customTerms ?? [],
              });
              nextText = res.redactedText;
              if (isPublic) {
                nextText = applyPublicDiscenteFreeTextPostRules(
                  nextText,
                  formatCategoryTag('DISCENTE_IDENTITY', mode),
                  preservedDocenteSet
                );
              }
            }
          }
        } else if (nextText === rawText && !header) {
          // Células sem cabeçalho (ex.: capa ou notas) passam pela Passada 2
          const res = redactDocxParagraphText(nextText, {
            profile: options.profile,
            redactionMode: mode,
            barMask: DEFAULT_FIXED_MASK,
            preserveInstitutionalPhones: preserveInstPhones,
            discentePatterns,
            preservedDocenteSet,
            customTerms: options.customTerms ?? [],
          });
          nextText = res.redactedText;
          if (isPublic) {
            nextText = applyPublicDiscenteFreeTextPostRules(
              nextText,
              formatCategoryTag('DISCENTE_IDENTITY', mode),
              preservedDocenteSet
            );
          }
        }

        if (nextText !== rawText) {
          rebuiltRowInner += buildUpdatedOdsStringCell(cell.openTag, nextText);
          redactedUnitsCount++;
        } else {
          rebuiltRowInner += cell.xml;
        }
      }

      rebuiltRowInner += row.inner.slice(cellCursor);
      rebuiltTableInner += row.openTag.endsWith('/>')
        ? row.xml
        : `${row.openTag}${rebuiltRowInner}</table:table-row>`;
    }

    rebuiltTableInner += pt.tbl.inner.slice(rowCursor);
    outXml += pt.tbl.openTag.endsWith('/>')
      ? pt.tbl.xml
      : `${pt.tbl.openTag}${rebuiltTableInner}</table:table>`;
  }

  outXml += working.slice(tblCursor);

  return {
    xml: ensureXmlDeclaration(sanitizeXml10(outXml)),
    redactedUnitsCount,
    removedLinksCount,
  };
}

// ---------------------------------------------------------------------------
// 6. AUTOAUDITORIA PÓS-GRAVAÇÃO OBRIGATÓRIA PARA ODF (.odt / .ods / .odp)
// ---------------------------------------------------------------------------

export async function auditRedactedOdf(
  redactedBytes: Uint8Array,
  options: {
    format: OdfFormatKind;
    profile: RedactionProfile;
    outputFileName?: string;
    discenteNames?: string[];
    scrubMetadata?: boolean;
    redactedUnitsCount: number;
    removedHyperlinksCount: number;
    expectedPicturePaths?: string[];
  }
): Promise<RedactionAuditReport> {
  const issues: AuditIssue[] = [];
  const isPublic = options.profile === 'PUBLICO_ANONIMIZADO';
  const scrubMeta = options.scrubMetadata ?? true;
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

  // 1) Padrão ODF obrigatório: `mimetype` PRIMEIRO e SEM compressão (STORE = 0), content.xml DEFLATE = 8
  const pkgInfo = inspectOdfZipPackaging(redactedBytes);
  if (pkgInfo.firstEntryName !== 'mimetype' || pkgInfo.firstEntryMethod !== 0) {
    issues.push({
      severity: 'error',
      sheet: 'ZIP (ODF)',
      rule: 'ODF_MIMETYPE_PACKAGING_INVALID',
      message: `Padrão ODF violado: primeira entrada é "${pkgInfo.firstEntryName ?? 'ausente'}" (método=${pkgInfo.firstEntryMethod}); LibreOffice exige "mimetype" em primeiro lugar com STORE (0).`,
    });
  }
  if (pkgInfo.contentXmlMethod !== null && pkgInfo.contentXmlMethod !== 8) {
    issues.push({
      severity: 'error',
      sheet: 'ZIP (ODF)',
      rule: 'ZIP_UNCOMPRESSED',
      message: 'content.xml não foi salvo com compressão DEFLATE.',
    });
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(redactedBytes);
  } catch (err) {
    issues.push({
      severity: 'error',
      sheet: 'ZIP',
      rule: 'ODF_ZIP_INVALID',
      message: `Falha ao reabrir o pacote .${options.format}: ${err instanceof Error ? err.message : String(err)}`,
    });
    return {
      passed: false,
      profile: options.profile,
      sha256,
      outputSizeBytes: redactedBytes.byteLength,
      redactedCellsCount: options.redactedUnitsCount,
      emptiedSharedStringsCount: 0,
      removedHyperlinksCount: options.removedHyperlinksCount,
      issues,
    };
  }

  // 2) Zero pastas vazias
  const dirEntries = Object.entries(zip.files)
    .filter(([p, entry]) => entry.dir || p.endsWith('/'))
    .map(([p]) => p);
  if (dirEntries.length > 0) {
    issues.push({
      severity: 'error',
      sheet: 'ZIP',
      rule: 'ZIP_DIRECTORY_ENTRY',
      message: `O pacote .${options.format} contém ${dirEntries.length} pasta(s) vazia(s).`,
    });
  }

  // 3) Preservação de imagens em Pictures/
  for (const picPath of options.expectedPicturePaths ?? []) {
    if (!findZipPathCaseInsensitive(zip, picPath)) {
      issues.push({
        severity: 'error',
        sheet: picPath,
        rule: 'ODF_MISSING_PICTURE',
        message: `Imagem original "${picPath}" foi perdida no pacote .${options.format}.`,
      });
    }
  }

  // 4) XML 1.0 estrito + DOMParser + zero mailto: + zero tracked-changes/annotations
  const allXmlPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /\.xml$/i.test(p)
  );
  const discenteCheckList = isPublic
    ? (options.discenteNames ?? [])
        .map(stripNameAnnotations)
        .filter((n) => n.length >= 6)
        .map((n) => ({ raw: n, folded: foldAscii(n) }))
    : [];

  for (const p of allXmlPaths) {
    const xml = await zip.file(p)!.async('string');
    if (hasInvalidXml10Chars(xml)) {
      issues.push({
        severity: 'error',
        sheet: p,
        rule: 'INVALID_XML10_CHAR',
        message: `Caractere ilegal em XML 1.0 detectado em ${p}.`,
      });
    }
    if (typeof DOMParser !== 'undefined') {
      const parsed = new DOMParser().parseFromString(xml, 'application/xml');
      if (parsed.getElementsByTagName('parsererror').length > 0) {
        issues.push({
          severity: 'error',
          sheet: p,
          rule: 'XML_PARSER_ERROR',
          message: `XML malformado detectado pelo DOMParser em ${p}.`,
        });
      }
    }
    if (/mailto:/i.test(xml)) {
      issues.push({
        severity: 'error',
        sheet: p,
        rule: 'ODF_MAILTO_LEAK',
        message: `Link mailto: residual encontrado em ${p}.`,
      });
    }
    if (p === 'content.xml' || p === 'styles.xml') {
      if (/<text:tracked-changes\b/i.test(xml)) {
        issues.push({
          severity: 'error',
          sheet: p,
          rule: 'ODF_TRACKED_CHANGES_LEAK',
          message: `Histórico de alterações (<text:tracked-changes>) residual em ${p}.`,
        });
      }
      if (/<office:annotation\b/i.test(xml)) {
        issues.push({
          severity: 'error',
          sheet: p,
          rule: 'ODF_ANNOTATION_LEAK',
          message: `Comentário (<office:annotation>) residual em ${p}.`,
        });
      }
      const plain = extractOdfPlainText(xml);
      if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(plain)) {
        issues.push({
          severity: 'error',
          sheet: p,
          rule: 'ODF_EMAIL_LEAK',
          message: `E-mail residual detectado no texto de ${p}.`,
        });
      }
      const cpfM = plain.match(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/);
      if (cpfM && isValidBrCpfDigits(cpfM[0].replace(/\D/g, ''))) {
        issues.push({
          severity: 'error',
          sheet: p,
          rule: 'ODF_CPF_LEAK',
          message: `CPF residual detectado no texto de ${p}.`,
        });
      }
      if (discenteCheckList.length > 0) {
        const foldedPlain = foldAscii(plain);
        for (const d of discenteCheckList) {
          if (foldedPlain.includes(d.folded)) {
            issues.push({
              severity: 'error',
              sheet: p,
              rule: 'ODF_DISCENTE_LEAK',
              message: `Nome de discente da lista auxiliar permaneceu visível em ${p}.`,
            });
            break;
          }
        }
      }
    }
  }

  // 5) Verificar meta.xml (Autoria Ocultada e sem meta:initial-creator)
  if (scrubMeta) {
    const metaPath = findZipPathCaseInsensitive(zip, 'meta.xml');
    if (metaPath) {
      const metaXml = await zip.file(metaPath)!.async('string');
      if (/<meta:initial-creator\b/i.test(metaXml)) {
        issues.push({
          severity: 'error',
          sheet: 'meta.xml',
          rule: 'ODF_INITIAL_CREATOR_LEAK',
          message: 'Tag <meta:initial-creator> ainda presente em meta.xml.',
        });
      }
      const creatorM = metaXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
      const creatorVal = creatorM ? decodeXmlEntities(creatorM[1]).trim() : '';
      if (creatorVal && creatorVal !== 'Autoria Ocultada') {
        issues.push({
          severity: 'error',
          sheet: 'meta.xml',
          rule: 'ODF_METADATA_LEAK',
          message: `Campo dc:creator ainda contém autoria original ("${creatorVal}").`,
        });
      }
    }
  }

  if (scrubMeta) {
    const metaPathA9 = findZipPathCaseInsensitive(zip, 'meta.xml');
    if (metaPathA9) {
      const metaXmlA9 = await zip.file(metaPathA9)!.async('string');
      if (/<meta:user-defined\b/i.test(metaXmlA9)) {
        issues.push({
          severity: 'error',
          sheet: 'meta.xml',
          rule: 'ODF_USER_DEFINED_META_LEAK',
          message: 'Propriedade personalizada (<meta:user-defined>) residual em meta.xml.',
        });
      }
      const titleM = metaXmlA9.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i);
      if (titleM && decodeXmlEntities(titleM[1]).trim().length > 0) {
        issues.push({
          severity: 'error',
          sheet: 'meta.xml',
          rule: 'ODF_TITLE_META_LEAK',
          message: 'Campo dc:title residual detectado em meta.xml.',
        });
      }
    }
    for (const tp of Object.keys(zip.files)) {
      if (!zip.files[tp].dir && /^Thumbnails\//i.test(tp)) {
        issues.push({
          severity: 'error',
          sheet: tp,
          rule: 'ODF_THUMBNAIL_LEAK',
          message: `Miniatura residual detectada no pacote ODF (${tp}).`,
        });
      }
    }
  }

  for (const objPath of Object.keys(zip.files)) {
    if (!zip.files[objPath].dir && /^(?:Object(?:\s*\d+)?|ObjectReplacements)\//i.test(objPath)) {
      issues.push({
        severity: 'error',
        sheet: objPath,
        rule: 'ODF_EMBEDDED_OBJECT_LEAK',
        message: `Objeto embutido nao auditavel detectado no pacote ODF (${objPath}).`,
      });
    }
  }

  return {
    passed: !issues.some((i) => i.severity === 'error'),
    profile: options.profile,
    sha256,
    outputSizeBytes: redactedBytes.byteLength,
    redactedCellsCount: options.redactedUnitsCount,
    emptiedSharedStringsCount: 0,
    removedHyperlinksCount: options.removedHyperlinksCount,
    issues,
  };
}

// ---------------------------------------------------------------------------
// 7. PIPELINE PRINCIPAL ODF (.odt | .ods | .odp)
// ---------------------------------------------------------------------------

export async function redactMemoriaVivaOdf(
  input: File | Blob | ArrayBuffer | Uint8Array,
  originalFileName: string,
  options: OdfRedactionOptions
): Promise<OdfRedactionDetailedResult> {
  const inputBytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(await input.arrayBuffer());

  const originalSha256 = await computeSha256Hex(inputBytes);
  const zip = await JSZip.loadAsync(inputBytes);

  const contentPath = findZipPathCaseInsensitive(zip, 'content.xml');
  if (!contentPath) {
    throw new Error(`Arquivo OpenDocument inválido ("${originalFileName}"): content.xml ausente.`);
  }

  // Detectar subtipo ODF via extensão ou mimetype interno
  const extLower = originalFileName.split('.').pop()?.toLowerCase() ?? '';
  const mimeRaw = (await zip.file('mimetype')?.async('string'))?.trim().toLowerCase() ?? '';
  const format: OdfFormatKind =
    extLower === 'ods' || mimeRaw.includes('spreadsheet')
      ? 'ods'
      : extLower === 'odp' || mimeRaw.includes('presentation')
        ? 'odp'
        : 'odt';

  const expectedPicturePaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^Pictures\//i.test(p)
  );

  let totalRedactedUnits = 0;
  let totalRemovedLinks = 0;

  if (format === 'ods') {
    const contentXml = await zip.file(contentPath)!.async('string');
    const res = redactOdsContentXml(contentXml, options);
    totalRedactedUnits += res.redactedUnitsCount;
    totalRemovedLinks += res.removedLinksCount;
    zip.file(contentPath, res.xml, { createFolders: false });

    const stylesPath = findZipPathCaseInsensitive(zip, 'styles.xml');
    if (stylesPath) {
      const stylesXml = await zip.file(stylesPath)!.async('string');
      const discenteList = (options.discenteNames ?? [])
        .map(stripNameAnnotations)
        .filter((n) => n.length >= 4);
      const docenteList = (options.preservedDocenteNames ?? [])
        .map(stripNameAnnotations)
        .filter((n) => n.length >= 4);
      const ctx: OdfTextContext = {
        profile: options.profile,
        redactionMode: options.redactionMode ?? 'legal',
        barMask: DEFAULT_FIXED_MASK,
        preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
        discentePatterns:
          options.profile === 'PUBLICO_ANONIMIZADO' && discenteList.length > 0
            ? buildDiscenteNamePatterns(discenteList, docenteList)
            : [],
        preservedDocenteSet: new Set(docenteList.map(foldAscii)),
        customTerms: options.customTerms ?? [],
        isDocenteDoc: false,
      };
      const stRes = redactOdfTextXmlPart(stylesXml, 'odt', ctx);
      if (stRes.redactedUnitsCount > 0 || stRes.removedLinksCount > 0) {
        totalRedactedUnits += stRes.redactedUnitsCount;
        totalRemovedLinks += stRes.removedLinksCount;
        zip.file(stylesPath, stRes.xml, { createFolders: false });
      }
    }
  } else {
    const contentXml = await zip.file(contentPath)!.async('string');
    const stylesPath = findZipPathCaseInsensitive(zip, 'styles.xml');
    const stylesXml = stylesPath ? await zip.file(stylesPath)!.async('string') : null;

    const fullPlain = `${extractOdfPlainText(contentXml)} ${stylesXml ? extractOdfPlainText(stylesXml) : ''}`;
    const isDocenteDoc = format === 'odt' && isDocenteWordDocument(originalFileName, fullPlain);

    const discenteList = (options.discenteNames ?? [])
      .map(stripNameAnnotations)
      .filter((n) => n.length >= 4);
    const docenteList = (options.preservedDocenteNames ?? [])
      .map(stripNameAnnotations)
      .filter((n) => n.length >= 4);
    const preservedDocenteSet = new Set(docenteList.map(foldAscii));
    const discentePatterns =
      options.profile === 'PUBLICO_ANONIMIZADO' && discenteList.length > 0
        ? buildDiscenteNamePatterns(discenteList, docenteList)
        : [];

    const ctx: OdfTextContext = {
      profile: options.profile,
      redactionMode: options.redactionMode ?? 'legal',
      barMask: DEFAULT_FIXED_MASK,
      preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
      discentePatterns,
      preservedDocenteSet,
      customTerms: options.customTerms ?? [],
      isDocenteDoc,
    };

    const contentRes = redactOdfTextXmlPart(contentXml, format, ctx);
    totalRedactedUnits += contentRes.redactedUnitsCount;
    totalRemovedLinks += contentRes.removedLinksCount;
    zip.file(contentPath, contentRes.xml, { createFolders: false });

    if (stylesPath && stylesXml) {
      const stylesRes = redactOdfTextXmlPart(stylesXml, format, ctx);
      if (stylesRes.redactedUnitsCount > 0 || stylesRes.removedLinksCount > 0) {
        totalRedactedUnits += stylesRes.redactedUnitsCount;
        totalRemovedLinks += stylesRes.removedLinksCount;
        zip.file(stylesPath, stylesRes.xml, { createFolders: false });
      }
    }
  }

  if (options.scrubMetadata !== false) {
    await scrubOdfMetaXmlInZip(zip);
    await stripOdfThumbnailsInZip(zip);
  }

  const outputBytes = await repackOdfZipCleanUint8Array(zip, format);
  const suggestedFileName = normalizeAsciiFilename(originalFileName, options.profile, format);

  const audit = await auditRedactedOdf(outputBytes, {
    format,
    profile: options.profile,
    outputFileName: suggestedFileName,
    discenteNames: options.discenteNames,
    scrubMetadata: options.scrubMetadata ?? true,
    redactedUnitsCount: totalRedactedUnits,
    removedHyperlinksCount: totalRemovedLinks,
    expectedPicturePaths,
  });

  const blobBytes = new Uint8Array(outputBytes.byteLength);
  blobBytes.set(outputBytes);
  const blob = new Blob([blobBytes.buffer], {
    type: ODF_MIME_BY_FORMAT[format],
  });

  return {
    blob,
    bytes: outputBytes,
    originalSha256,
    suggestedFileName,
    audit,
    format,
    picturesPreservedCount: expectedPicturePaths.length,
  };
}
