import JSZip from 'jszip';
import { applyRedactionsToText, detectInText, formatReplacement } from './detector';
import type {
  DocumentBlock,
  DocumentMetadata,
  DocumentSection,
  Finding,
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
    case 'xlsx':
    case 'pptx':
    case 'odt':
    case 'csv':
    case 'html':
    case 'htm':
      return ext === 'htm' ? 'html' : (ext as SupportedFormat);
    case 'txt':
      return 'txt';
    case 'md':
    case 'markdown':
      return 'md';
    default:
      return null;
  }
}

export function getMimeType(format: SupportedFormat): string {
  switch (format) {
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'odt':
      return 'application/vnd.oasis.opendocument.text';
    case 'csv':
      return 'text/csv;charset=utf-8';
    case 'html':
      return 'text/html;charset=utf-8';
    case 'md':
      return 'text/markdown;charset=utf-8';
    case 'txt':
      return 'text/plain;charset=utf-8';
  }
}

export function buildRedactedFileName(originalName: string): string {
  const dot = originalName.lastIndexOf('.');
  if (dot <= 0) return `${originalName}_tarjado`;
  return `${originalName.slice(0, dot)}_tarjado${originalName.slice(dot)}`;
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
  return str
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
      /<dc:creator[^>]*>[\s\S]*?<\/dc:creator>/g,
      '<dc:creator>Autoria Ocultada</dc:creator>'
    )
    .replace(
      /<cp:lastModifiedBy[^>]*>[\s\S]*?<\/cp:lastModifiedBy>/g,
      '<cp:lastModifiedBy>Tarja Acadêmica BR</cp:lastModifiedBy>'
    )
    .replace(
      /<dc:description[^>]*>[\s\S]*?<\/dc:description>/g,
      '<dc:description></dc:description>'
    )
    .replace(
      /<dc:subject[^>]*>[\s\S]*?<\/dc:subject>/g,
      '<dc:subject></dc:subject>'
    )
    .replace(
      /<cp:keywords[^>]*>[\s\S]*?<\/cp:keywords>/g,
      '<cp:keywords></cp:keywords>'
    );
}

function scrubAppMetadataXml(appXml: string): string {
  return appXml
    .replace(/<Company[^>]*>[\s\S]*?<\/Company>/g, '<Company></Company>')
    .replace(/<Manager[^>]*>[\s\S]*?<\/Manager>/g, '<Manager></Manager>');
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
          const leftLabel = cIdx > 0 ? rawRow[cIdx - 1]?.text.trim() : undefined;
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

        rowMap.set(colIdx, {
          id: `xlsx-s${sIdx}-r${rowIdx}-c${colIdx}`,
          text: value,
          isHeader: false,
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

    const firstRowTexts: string[] = [];
    if (rawRows.length > 0) {
      for (let c = 0; c < maxCols; c++) {
        firstRowTexts.push(rawRows[0].get(c)?.text ?? '');
      }
    }
    const keyValueMode = isKeyValueFirstRow(firstRowTexts);
    const headers: string[] = keyValueMode ? [] : firstRowTexts;

    const normalizedRows: TableCellData[][] = rawRows.map((rowMap, rIndex) => {
      const row: TableCellData[] = [];
      for (let c = 0; c < maxCols; c++) {
        const existing = rowMap.get(c);
        const isHeader = !keyValueMode && rIndex === 0;
        const leftLabel = c > 0 ? rowMap.get(c - 1)?.text.trim() : undefined;
        if (existing) {
          row.push({
            ...existing,
            isHeader,
            columnHeader: isHeader ? undefined : headers[c],
            rowLabel: !isHeader && leftLabel ? leftLabel : undefined,
          });
        } else {
          row.push({
            id: `xlsx-s${sIdx}-r${rIndex}-c${c}-empty`,
            text: '',
            isHeader,
            columnHeader: isHeader ? undefined : headers[c],
            rowLabel: !isHeader && leftLabel ? leftLabel : undefined,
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

async function parseOdt(
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(bytes);
  const contentXml = await zip.file('content.xml')?.async('string');
  if (!contentXml) {
    throw new Error('Arquivo .odt inválido: content.xml não encontrado.');
  }

  const metaXml = (await zip.file('meta.xml')?.async('string')) ?? null;
  const metadata = parseCoreMetadata(metaXml);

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

  return {
    fileName,
    format: 'odt',
    sizeBytes: bytes.byteLength,
    metadata,
    originalBytes: bytes,
    sections: [{ id: 'odt-main', title: 'Documento OpenDocument', blocks }],
  };
}

function detectCsvDelimiter(content: string): string {
  const firstLine = content.split(/\r?\n/)[0] ?? '';
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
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
      const leftLabel = cIdx > 0 ? rawRow[cIdx - 1]?.trim() : undefined;
      return {
        id: `csv-r${rIdx}-c${cIdx}`,
        text: val,
        isHeader,
        columnHeader: isHeader ? undefined : headers[cIdx],
        rowLabel: !isHeader && leftLabel ? leftLabel : undefined,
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

export async function parseDocumentBytes(
  bytes: Uint8Array,
  fileName: string
): Promise<ParsedDocument> {
  const format = detectFileFormat(fileName);
  if (!format) {
    throw new Error(
      `Formato não suportado (${fileName}). Utilize .docx, .xlsx, .pptx, .odt, .csv, .html, .md ou .txt.`
    );
  }

  switch (format) {
    case 'docx':
      return parseDocx(bytes, fileName);
    case 'xlsx':
      return parseXlsx(bytes, fileName);
    case 'pptx':
      return parsePptx(bytes, fileName);
    case 'odt':
      return parseOdt(bytes, fileName);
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
  scrubMetadata: boolean
): Promise<Uint8Array> {
  const findingsByUnit = new Map<string, Finding[]>();
  for (const f of findings) {
    if (!f.approved) continue;
    const list = findingsByUnit.get(f.unitId) ?? [];
    list.push(f);
    findingsByUnit.set(f.unitId, list);
  }

  const approvedAll = findings.filter((f) => f.approved);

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

    return await zip.generateAsync({ type: 'uint8array' });
  }

  if (doc.format === 'xlsx') {
    const zip = await JSZip.loadAsync(doc.originalBytes);

    const editsBySheet = new Map<string, Map<string, string>>();
    for (const section of doc.sections) {
      for (const block of section.blocks) {
        if (block.kind !== 'table') continue;
        for (const row of block.rows) {
          for (const cell of row) {
            const unitFindings = findingsByUnit.get(cell.id);
            if (!unitFindings?.length || !cell.xmlRef?.cellRef) continue;
            const redactedText = applyRedactionsToText(
              cell.text,
              unitFindings,
              style
            );
            const sheetMap =
              editsBySheet.get(cell.xmlRef.zipPath) ?? new Map<string, string>();
            sheetMap.set(cell.xmlRef.cellRef, redactedText);
            editsBySheet.set(cell.xmlRef.zipPath, sheetMap);
          }
        }
      }
    }

    for (const [sheetPath, cellEdits] of editsBySheet.entries()) {
      const sheetXml = await zip.file(sheetPath)?.async('string');
      if (!sheetXml) continue;

      const cellEls = findBalancedElements(sheetXml, 'c', false);
      const replacers = new Map<number, (elXml: string) => string>();

      cellEls.forEach((cel, idx) => {
        const openEnd = cel.xml.indexOf('>');
        const attrs = cel.xml.slice(2, openEnd);
        const refMatch = attrs.match(/r="([A-Z]+\d+)"/);
        if (!refMatch) return;
        const replacement = cellEdits.get(refMatch[1]);
        if (replacement === undefined) return;

        const cleanedAttrs = attrs.replace(/\s*t="[^"]*"/g, '').trim();
        replacers.set(
          idx,
          () =>
            `<c ${cleanedAttrs} t="inlineStr"><is><t xml:space="preserve">${encodeXmlEntities(
              replacement
            )}</t></is></c>`
        );
      });

      const updatedSheet = replaceBalancedElementsByIndex(sheetXml, 'c', replacers);
      zip.file(sheetPath, updatedSheet);
    }

    // CRITICAL PRIVACY FIX: Wipe any unreferenced entries from xl/sharedStrings.xml so redacted PII
    // does NOT remain in plaintext inside the XLSX shared string table!
    const ssXml = await zip.file('xl/sharedStrings.xml')?.async('string');
    if (ssXml && editsBySheet.size > 0) {
      const stillReferenced = new Set<number>();
      const allSheetPaths = Object.keys(zip.files).filter((p) =>
        /^xl\/worksheets\/sheet\d+\.xml$/i.test(p)
      );
      for (const sp of allSheetPaths) {
        const sXml = await zip.file(sp)?.async('string');
        if (!sXml) continue;
        const cells = findBalancedElements(sXml, 'c', false);
        for (const cel of cells) {
          const openEnd = cel.xml.indexOf('>');
          const attrs = cel.xml.slice(2, openEnd);
          if (/t="s"/.test(attrs)) {
            const vMatch = cel.xml.match(/<v>(\d+)<\/v>/);
            if (vMatch) {
              stillReferenced.add(parseInt(vMatch[1], 10));
            }
          }
        }
      }

      const siElements = findBalancedElements(ssXml, 'si', true);
      const siReplacers = new Map<number, (elXml: string) => string>();
      siElements.forEach((_, idx) => {
        if (!stillReferenced.has(idx)) {
          siReplacers.set(idx, () => '<si><t></t></si>');
        }
      });

      if (siReplacers.size > 0) {
        const cleanedSs = replaceBalancedElementsByIndex(ssXml, 'si', siReplacers);
        zip.file('xl/sharedStrings.xml', cleanedSs);
      }
    }

    await scrubZipRelationships(zip, approvedAll);

    if (scrubMetadata) {
      await scrubOoxmlMetadata(zip);
    }

    return await zip.generateAsync({ type: 'uint8array' });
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

    return await zip.generateAsync({ type: 'uint8array' });
  }

  if (doc.format === 'odt') {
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

    return await zip.generateAsync({ type: 'uint8array' });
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
