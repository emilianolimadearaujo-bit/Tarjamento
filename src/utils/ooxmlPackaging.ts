import JSZip from 'jszip';

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const XML_NS = 'http://www.w3.org/XML/1998/namespace';
export const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

export interface OoxmlIntegrityIssue {
  sheet: string;
  cell?: string;
  rule: string;
  message: string;
}

/**
 * Characters forbidden by XML 1.0 (control bytes such as \x00-\x08, \x0B, \x0C, \x0E-\x1F,
 * C1 controls \x7F-\x84, \x86-\x9F, and non-characters \uFFFE/\uFFFF).
 * Legacy .doc binary streams often leak \x03/\x04 which make Microsoft Word refuse to open the .docx.
 */
export const XML10_INVALID_CHARS_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uFFFE\uFFFF]/g;

const XML10_INVALID_CHAR_TEST_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uFFFE\uFFFF]/;

/**
 * Removes all characters illegal in XML 1.0 before writing text into any OOXML XML part.
 */
export function sanitizeXml10(str: string): string {
  if (!str) return str;
  return str.replace(XML10_INVALID_CHARS_RE, '');
}

/**
 * Returns true if the string contains any character illegal in XML 1.0.
 */
export function hasInvalidXml10Chars(str: string): boolean {
  return XML10_INVALID_CHAR_TEST_RE.test(str);
}

function validateXmlWellFormed(path: string, xml: string): OoxmlIntegrityIssue[] {
  const errs: OoxmlIntegrityIssue[] = [];
  if (hasInvalidXml10Chars(xml)) {
    const match = xml.match(XML10_INVALID_CHAR_TEST_RE);
    const codeHex = match ? `0x${match[0].charCodeAt(0).toString(16).padStart(2, '0')}` : 'ctrl';
    errs.push({
      sheet: path,
      rule: 'INVALID_XML10_CHAR',
      message: `Caractere de controle ilegal em XML 1.0 (${codeHex}) encontrado em ${path} (causa erro de abertura no Microsoft Office).`,
    });
  }
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(xml, 'application/xml');
    const parserErr = parsed.getElementsByTagName('parsererror')[0];
    if (parserErr) {
      const detail = (parserErr.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
      errs.push({
        sheet: path,
        rule: 'XML_PARSER_ERROR',
        message: `XML malformado detectado pelo DOMParser em ${path}${detail ? `: ${detail}` : ''}.`,
      });
    }
  }
  return errs;
}

/**
 * Ensures an XML string starts with a standard OOXML UTF-8 XML declaration.
 * Browser XMLSerializer often strips `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`.
 */
export function ensureXmlDeclaration(xml: string): string {
  const cleaned = xml.replace(/^\uFEFF/, '').trimStart();
  if (cleaned.startsWith('<?xml')) {
    return cleaned;
  }
  return `${XML_DECLARATION}${cleaned}`;
}

/**
 * Rebuilds a clean ZIP archive copying ONLY actual file entries (`!entry.dir` and not ending with `/`)
 * using `{ createFolders: false }` and DEFLATE compression.
 * Prevents empty directory entries (`xl/`, `word/`, `docProps/`, etc.) that trigger Office repair warnings.
 */
export async function repackZipCleanUint8Array(zip: JSZip): Promise<Uint8Array> {
  const cleanZip = new JSZip();
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir || path.endsWith('/')) continue;
    const data = await entry.async('uint8array');
    cleanZip.file(path, data, { createFolders: false });
  }
  return await cleanZip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export async function repackZipCleanArrayBuffer(zip: JSZip): Promise<ArrayBuffer> {
  const bytes = await repackZipCleanUint8Array(zip);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Helper to find a ZIP entry path case-insensitively (ignoring directories).
 */
export function findZipPathCaseInsensitive(zip: JSZip, targetPath: string): string | null {
  const lower = targetPath.toLowerCase();
  for (const [p, entry] of Object.entries(zip.files)) {
    if (entry.dir || p.endsWith('/')) continue;
    if (p.toLowerCase() === lower) return p;
  }
  return null;
}

/**
 * Cleanly removes `xl/calcChain.xml` and all references to it in `[Content_Types].xml`
 * and `xl/_rels/workbook.xml.rels`. Microsoft Excel silently rebuilds the calculation
 * chain on open with zero corruption/repair warnings.
 */
export async function removeCalcChainFromXlsxZip(zip: JSZip): Promise<boolean> {
  let removed = false;

  const calcChainPath = findZipPathCaseInsensitive(zip, 'xl/calcChain.xml');
  if (calcChainPath) {
    zip.remove(calcChainPath);
    removed = true;
  }

  const contentTypesPath = findZipPathCaseInsensitive(zip, '[Content_Types].xml');
  if (contentTypesPath) {
    const ctXml = await zip.file(contentTypesPath)!.async('string');
    const updatedCt = ctXml.replace(
      /<Override\b[^>]*\bPartName="\/?xl\/calcChain\.xml"[^>]*\/?>/gi,
      () => {
        removed = true;
        return '';
      }
    );
    if (updatedCt !== ctXml) {
      zip.file(contentTypesPath, ensureXmlDeclaration(updatedCt), { createFolders: false });
    }
  }

  const wbRelsPath = findZipPathCaseInsensitive(zip, 'xl/_rels/workbook.xml.rels');
  if (wbRelsPath) {
    const relsXml = await zip.file(wbRelsPath)!.async('string');
    const updatedRels = relsXml.replace(
      /<Relationship\b[^>]*\bTarget="(?:\/?xl\/)?calcChain\.xml"[^>]*\/?>/gi,
      () => {
        removed = true;
        return '';
      }
    );
    if (updatedRels !== relsXml) {
      zip.file(wbRelsPath, ensureXmlDeclaration(updatedRels), { createFolders: false });
    }
  }

  return removed;
}

/**
 * Safe non-DOM fallback scanner for `<c .../>` and `<c ...>...</c>` cells in worksheet XML
 * (used only in Node test environments where `DOMParser` is unavailable).
 * Stops strictly at the first `>` of each `<c>` tag so self-closing cells like
 * `<c r="B1" s="19"/>` can NEVER swallow the following `<c r="A2" t="s"><v>1</v></c>`.
 */
function scanWorksheetCellsFallback(
  sXml: string
): Array<{ ref: string; type: string; vText: string | null; hasFormula: boolean }> {
  const results: Array<{ ref: string; type: string; vText: string | null; hasFormula: boolean }> = [];
  const openRe = /<c\b([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(sXml)) !== null) {
    const rawAttrs = m[1];
    const trimmed = rawAttrs.trimEnd();
    const isSelfClosing = trimmed.endsWith('/');
    const attrs = isSelfClosing ? trimmed.slice(0, -1) : rawAttrs;
    const ref = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1] ?? '';
    const type = attrs.match(/\bt="([^"]+)"/i)?.[1] ?? '';

    if (isSelfClosing) {
      results.push({ ref, type, vText: null, hasFormula: false });
      continue;
    }

    const closeIdx = sXml.indexOf('</c>', openRe.lastIndex);
    if (closeIdx === -1) break;
    const inner = sXml.slice(openRe.lastIndex, closeIdx);
    openRe.lastIndex = closeIdx + 4;

    const vMatch = inner.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/i);
    const hasFormula = /<f(?:\s|>|\/)/i.test(inner);
    results.push({
      ref,
      type,
      vText: vMatch ? vMatch[1].trim() : null,
      hasFormula,
    });
  }
  return results;
}

/**
 * Extracts all `<c>` cells from a worksheet XML using real `DOMParser` in the browser
 * (never regex) and the safe non-swallowing scanner in Node.
 */
function extractWorksheetCells(
  sXml: string
): Array<{ ref: string; type: string; vText: string | null; hasFormula: boolean }> {
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const sheetDoc = parser.parseFromString(sXml, 'application/xml');
    if (sheetDoc.getElementsByTagName('parsererror').length === 0) {
      const cells = sheetDoc.getElementsByTagName('c');
      const out: Array<{ ref: string; type: string; vText: string | null; hasFormula: boolean }> = [];
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const vNode = cell.getElementsByTagName('v')[0];
        out.push({
          ref: cell.getAttribute('r') ?? '',
          type: cell.getAttribute('t') ?? '',
          vText: vNode?.textContent?.trim() ?? null,
          hasFormula: cell.getElementsByTagName('f').length > 0,
        });
      }
      return out;
    }
  }
  return scanWorksheetCellsFallback(sXml);
}

/**
 * Extracts `<sst count="..." uniqueCount="...">` attributes and `<si>` plain-text values
 * using real `DOMParser` in the browser and a safe tag scanner in Node.
 */
function parseSharedStringsTable(ssXml: string): {
  values: string[];
  countAttr: string | null;
  uniqueCountAttr: string | null;
} {
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const ssDoc = parser.parseFromString(ssXml, 'application/xml');
    if (ssDoc.getElementsByTagName('parsererror').length === 0) {
      const root = ssDoc.documentElement;
      const siNodes = ssDoc.getElementsByTagName('si');
      const values: string[] = [];
      for (let i = 0; i < siNodes.length; i++) {
        const ts = siNodes[i].getElementsByTagName('t');
        let txt = '';
        for (let j = 0; j < ts.length; j++) {
          txt += ts[j].textContent ?? '';
        }
        values.push(txt);
      }
      return {
        values,
        countAttr: root.getAttribute('count'),
        uniqueCountAttr: root.getAttribute('uniqueCount'),
      };
    }
  }

  const sstOpenMatch = ssXml.match(/<sst\b([^>]*)>/i);
  const sstAttrs = sstOpenMatch?.[1] ?? '';
  const countAttr = sstAttrs.match(/\bcount="(\d+)"/i)?.[1] ?? null;
  const uniqueCountAttr = sstAttrs.match(/\buniqueCount="(\d+)"/i)?.[1] ?? null;

  const values: string[] = [];
  const siOpenRe = /<si(?:\s[^>]*)?>/gi;
  let m: RegExpExecArray | null;
  while ((m = siOpenRe.exec(ssXml)) !== null) {
    const rawTag = m[0];
    if (rawTag.endsWith('/>')) {
      values.push('');
      continue;
    }
    const closeIdx = ssXml.indexOf('</si>', siOpenRe.lastIndex);
    if (closeIdx === -1) break;
    const inner = ssXml.slice(siOpenRe.lastIndex, closeIdx);
    siOpenRe.lastIndex = closeIdx + 5;
    let txt = '';
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      txt += tm[1];
    }
    values.push(txt);
  }

  return { values, countAttr, uniqueCountAttr };
}

/**
 * Counts ALL real `<c ... t="s">` shared-string cell references across every worksheet
 * using real `DOMParser` (`sheetDoc.getElementsByTagName('c')`, never regex) and returns
 * the exact total reference count (`sst/@count`) and the set of referenced `<si>` indices.
 */
export async function countSharedStringReferencesInZip(zip: JSZip): Promise<{
  totalCellRefs: number;
  referencedIndices: Set<number>;
}> {
  let totalCellRefs = 0;
  const referencedIndices = new Set<number>();

  const sheetPaths = Object.keys(zip.files).filter(
    (p) =>
      !zip.files[p].dir &&
      /^xl\/worksheets\/[^/]+\.xml$/i.test(p)
  );

  for (const sp of sheetPaths) {
    const sXml = await zip.file(sp)?.async('string');
    if (!sXml) continue;
    const cells = extractWorksheetCells(sXml);
    for (const cell of cells) {
      if (cell.type === 's' && cell.vText !== null && /^\d+$/.test(cell.vText)) {
        referencedIndices.add(Number(cell.vText));
        totalCellRefs++;
      }
    }
  }

  return { totalCellRefs, referencedIndices };
}

/**
 * Updates `count` and `uniqueCount` attributes on the `<sst ...>` root tag of `xl/sharedStrings.xml`,
 * keeping all existing XML namespaces intact and preserving the XML declaration.
 */
export function updateSharedStringsCounts(
  ssXml: string,
  totalCellRefs: number,
  uniqueCount: number
): string {
  const updated = ssXml.replace(/<sst\b([^>]*?)(\/?)>/i, (_full, rawAttrs: string, selfClose: string) => {
    let attrs = rawAttrs;
    if (/\bcount="/i.test(attrs)) {
      attrs = attrs.replace(/\bcount="[^"]*"/i, `count="${totalCellRefs}"`);
    } else {
      attrs = `${attrs} count="${totalCellRefs}"`;
    }
    if (/\buniqueCount="/i.test(attrs)) {
      attrs = attrs.replace(/\buniqueCount="[^"]*"/i, `uniqueCount="${uniqueCount}"`);
    } else {
      attrs = `${attrs} uniqueCount="${uniqueCount}"`;
    }
    return `<sst${attrs}${selfClose}>`;
  });
  return ensureXmlDeclaration(updated);
}

/**
 * Finds stale formula references in `xl/calcChain.xml` (cells listed in calcChain that no longer
 * contain `<f>` in their worksheet).
 */
export async function findStaleCalcChainEntries(
  zip: JSZip
): Promise<Array<{ sheet: string; cell: string; message: string }>> {
  const stale: Array<{ sheet: string; cell: string; message: string }> = [];
  const calcPath = findZipPathCaseInsensitive(zip, 'xl/calcChain.xml');
  if (!calcPath) return stale;

  const calcXml = await zip.file(calcPath)!.async('string');
  const wbPath = findZipPathCaseInsensitive(zip, 'xl/workbook.xml');
  const wbRelsPath = findZipPathCaseInsensitive(zip, 'xl/_rels/workbook.xml.rels');
  if (!wbPath || !wbRelsPath) return stale;

  const wbXml = await zip.file(wbPath)!.async('string');
  const wbRelsXml = await zip.file(wbRelsPath)!.async('string');

  const relIdToPath = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*)\/?>/gi;
  let rm: RegExpExecArray | null;
  while ((rm = relRe.exec(wbRelsXml)) !== null) {
    const id = rm[1].match(/\bId="([^"]+)"/i)?.[1];
    const target = rm[1].match(/\bTarget="([^"]+)"/i)?.[1];
    if (id && target) {
      const normalized = target.replace(/^\/+/, '');
      relIdToPath.set(id, normalized.toLowerCase().startsWith('xl/') ? normalized : `xl/${normalized}`);
    }
  }

  const sheetIdToInfo = new Map<string, { name: string; path: string }>();
  let firstSheetId = '';
  const sheetRe = /<sheet\b([^>]*)\/?>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = sheetRe.exec(wbXml)) !== null) {
    const attrs = sm[1];
    const sheetId = attrs.match(/\bsheetId="([^"]+)"/i)?.[1] ?? '';
    const name = attrs.match(/\bname="([^"]+)"/i)?.[1] ?? sheetId;
    const rId = attrs.match(/\b(?:r:)?id="([^"]+)"/i)?.[1] ?? '';
    const path = relIdToPath.get(rId) ?? '';
    if (sheetId && path) {
      if (!firstSheetId) firstSheetId = sheetId;
      sheetIdToInfo.set(sheetId, { name, path });
    }
  }

  const formulaRefsBySheetPath = new Map<string, Set<string>>();
  const getSheetFormulaRefs = async (sheetPath: string): Promise<Set<string>> => {
    const cached = formulaRefsBySheetPath.get(sheetPath);
    if (cached) return cached;
    const realPath = findZipPathCaseInsensitive(zip, sheetPath);
    const refs = new Set<string>();
    if (realPath) {
      const sXml = await zip.file(realPath)!.async('string');
      const cells = extractWorksheetCells(sXml);
      for (const cell of cells) {
        if (cell.hasFormula && cell.ref) {
          refs.add(cell.ref.toUpperCase());
        }
      }
    }
    formulaRefsBySheetPath.set(sheetPath, refs);
    return refs;
  };

  let currentSheetId = firstSheetId;
  const calcEntryRe = /<c\b([^>]*)\/?>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = calcEntryRe.exec(calcXml)) !== null) {
    const attrs = cm[1];
    const ref = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1]?.toUpperCase();
    const sheetIdAttr = attrs.match(/\bi="(\d+)"/i)?.[1];
    if (sheetIdAttr) currentSheetId = sheetIdAttr;
    if (!ref || !currentSheetId) continue;

    const info = sheetIdToInfo.get(currentSheetId);
    if (!info) {
      stale.push({
        sheet: `sheetId=${currentSheetId}`,
        cell: ref,
        message: `xl/calcChain.xml referencia a célula ${ref} em aba inexistente (sheetId=${currentSheetId}).`,
      });
      continue;
    }
    const formulaRefs = await getSheetFormulaRefs(info.path);
    if (!formulaRefs.has(ref)) {
      stale.push({
        sheet: info.name,
        cell: ref,
        message: `xl/calcChain.xml referencia ${info.name}!${ref}, mas essa célula não possui fórmula <f> (causa erro de recuperação no Excel).`,
      });
    }
  }

  return stale;
}

/**
 * Finds all balanced `<tagName ...>...</tagName>` blocks at any nesting level (used for `<w:tc>` and `<w:tbl>`).
 */
export function findAllBalancedTagInner(xml: string, tagName: string): string[] {
  const results: string[] = [];
  const tokenRe = new RegExp(`<(\\/?)${tagName}(?=[\\s/>])([^>]*)>`, 'g');
  const stack: number[] = [];
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const attrs = m[2];
    const isSelfClose = !isClose && /\/\s*$/.test(attrs);
    if (isSelfClose) {
      results.push('');
      continue;
    }
    if (!isClose) {
      stack.push(tokenRe.lastIndex);
    } else if (stack.length > 0) {
      const innerStart = stack.pop()!;
      results.push(xml.slice(innerStart, m.index));
    }
  }
  return results;
}

/**
 * Removes balanced `<tagName ...>...</tagName>` blocks at the top level of a fragment
 * (used to strip nested `<w:tbl>...</w:tbl>` before checking whether a `<w:tc>` has a direct `<w:p>`).
 */
function stripTopLevelBalancedTag(xml: string, tagName: string): string {
  const tokenRe = new RegExp(`<(\\/?)${tagName}(?=[\\s/>])([^>]*)>`, 'g');
  let depth = 0;
  let cutStart = -1;
  let out = '';
  let lastPos = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const isSelfClose = !isClose && /\/\s*$/.test(m[2]);
    if (isSelfClose) {
      if (depth === 0) {
        out += xml.slice(lastPos, m.index);
        lastPos = tokenRe.lastIndex;
      }
      continue;
    }
    if (!isClose) {
      if (depth === 0) cutStart = m.index;
      depth++;
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && cutStart >= 0) {
        out += xml.slice(lastPos, cutStart);
        lastPos = tokenRe.lastIndex;
        cutStart = -1;
      }
    }
  }
  out += xml.slice(lastPos);
  return out;
}

/**
 * Strict Microsoft Excel OOXML openability checks:
 * - Zero directory entries in ZIP
 * - Zero `xmlns=""` in any XML/.rels part
 * - Zero stale `xl/calcChain.xml` entries (and zero orphan calcChain refs if removed)
 * - Exact synchronization of `<sst count="..." uniqueCount="...">` with real `t="s"` cells and `<si>` nodes
 */
export async function auditXlsxOoxmlIntegrity(zip: JSZip): Promise<OoxmlIntegrityIssue[]> {
  const issues: OoxmlIntegrityIssue[] = [];

  // 1) Zero empty directory entries in ZIP
  const dirEntries = Object.entries(zip.files)
    .filter(([p, entry]) => entry.dir || p.endsWith('/'))
    .map(([p]) => p);
  if (dirEntries.length > 0) {
    issues.push({
      sheet: 'ZIP',
      rule: 'ZIP_DIRECTORY_ENTRY',
      message: `O pacote ZIP contém ${dirEntries.length} entrada(s) de diretório vazia(s) (${dirEntries.slice(0, 3).join(', ')}).`,
    });
  }

  // 2) Zero `xmlns=""`, zero XML 1.0 invalid chars, and valid DOMParser XML in any XML/.rels part
  const xmlPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /\.(?:xml|rels)$/i.test(p)
  );
  for (const p of xmlPaths) {
    const xml = await zip.file(p)!.async('string');
    if (/\bxmlns=(?:"\s*"|'\s*')/.test(xml)) {
      issues.push({
        sheet: p,
        rule: 'EMPTY_XMLNS_ATTRIBUTE',
        message: `Atributo inválido xmlns="" detectado em ${p} (impede abertura limpa no Microsoft Office).`,
      });
    }
    issues.push(...validateXmlWellFormed(p, xml));
  }

  // 3) Valid xl/calcChain.xml (no stale formula refs, no orphan refs)
  const calcPath = findZipPathCaseInsensitive(zip, 'xl/calcChain.xml');
  if (calcPath) {
    const staleEntries = await findStaleCalcChainEntries(zip);
    for (const s of staleEntries) {
      issues.push({
        sheet: s.sheet,
        cell: s.cell,
        rule: 'CALC_CHAIN_STALE_FORMULA_REF',
        message: s.message,
      });
    }
  } else {
    const ctPath = findZipPathCaseInsensitive(zip, '[Content_Types].xml');
    if (ctPath) {
      const ctXml = await zip.file(ctPath)!.async('string');
      if (/calcChain\.xml/i.test(ctXml)) {
        issues.push({
          sheet: ctPath,
          rule: 'CALC_CHAIN_ORPHAN_REF',
          message: '[Content_Types].xml ainda referencia /xl/calcChain.xml após sua remoção.',
        });
      }
    }
    const wbRelsPath = findZipPathCaseInsensitive(zip, 'xl/_rels/workbook.xml.rels');
    if (wbRelsPath) {
      const wbRelsXml = await zip.file(wbRelsPath)!.async('string');
      if (/calcChain\.xml/i.test(wbRelsXml)) {
        issues.push({
          sheet: wbRelsPath,
          rule: 'CALC_CHAIN_ORPHAN_REF',
          message: 'xl/_rels/workbook.xml.rels ainda referencia calcChain.xml após sua remoção.',
        });
      }
    }
  }

  // 4) Synchronized xl/sharedStrings.xml count & uniqueCount + zero t="s" refs to emptied <si>
  const ssPath = findZipPathCaseInsensitive(zip, 'xl/sharedStrings.xml');
  if (ssPath) {
    const ssXml = await zip.file(ssPath)!.async('string');
    const { values: siValues, countAttr, uniqueCountAttr } = parseSharedStringsTable(ssXml);

    const sheetPaths = Object.keys(zip.files).filter(
      (p) => !zip.files[p].dir && /^xl\/worksheets\/[^/]+\.xml$/i.test(p)
    );
    let totalSharedStringRefs = 0;
    let emptyRefErrorsReported = 0;

    for (const sp of sheetPaths) {
      const sXml = await zip.file(sp)?.async('string');
      if (!sXml) continue;
      const cells = extractWorksheetCells(sXml);
      for (const cell of cells) {
        if (cell.type !== 's') continue;
        if (cell.vText === null || !/^\d+$/.test(cell.vText)) continue;
        const idx = Number(cell.vText);
        totalSharedStringRefs++;
        const resolvedText = siValues[idx];
        if (resolvedText === undefined || resolvedText === '') {
          if (emptyRefErrorsReported < 25) {
            issues.push({
              sheet: sp,
              cell: cell.ref || undefined,
              rule: 'SHARED_STRING_EMPTY_REF',
              message: `A célula ${sp}!${cell.ref || '?'} (t="s") aponta para o índice sharedStrings[${idx}], cujo <si> está vazio ou inexistente (indício de perda de células válidas).`,
            });
          }
          emptyRefErrorsReported++;
        }
      }
    }

    if (emptyRefErrorsReported > 25) {
      issues.push({
        sheet: ssPath,
        rule: 'SHARED_STRING_EMPTY_REF',
        message: `Total de ${emptyRefErrorsReported} célula(s) com t="s" apontando para entradas vazias em xl/sharedStrings.xml.`,
      });
    }

    if (countAttr !== null && Number(countAttr) !== totalSharedStringRefs) {
      issues.push({
        sheet: ssPath,
        rule: 'SHARED_STRINGS_COUNT_MISMATCH',
        message: `xl/sharedStrings.xml informa count="${countAttr}", mas existem ${totalSharedStringRefs} célula(s) com t="s" contadas via DOM nas abas.`,
      });
    }
    if (uniqueCountAttr !== null && Number(uniqueCountAttr) !== siValues.length) {
      issues.push({
        sheet: ssPath,
        rule: 'SHARED_STRINGS_UNIQUE_COUNT_MISMATCH',
        message: `xl/sharedStrings.xml informa uniqueCount="${uniqueCountAttr}", mas existem ${siValues.length} nó(s) <si>.`,
      });
    }
  }

  return issues;
}

/**
 * Strict Microsoft Word OOXML openability checks:
 * - Zero directory entries in ZIP
 * - Zero `xmlns=""` in any XML/.rels part
 * - Zero `<w:hyperlink r:id="...">` pointing to an absent `r:id` in its part's `.rels`
 * - Zero `<w:tc>` table cells missing a `<w:p>` paragraph child
 * - XML declaration present on `word/document.xml`
 */
export async function auditDocxOoxmlIntegrity(zip: JSZip): Promise<OoxmlIntegrityIssue[]> {
  const issues: OoxmlIntegrityIssue[] = [];

  // 1) Zero empty directory entries in ZIP
  const dirEntries = Object.entries(zip.files)
    .filter(([p, entry]) => entry.dir || p.endsWith('/'))
    .map(([p]) => p);
  if (dirEntries.length > 0) {
    issues.push({
      sheet: 'ZIP',
      rule: 'ZIP_DIRECTORY_ENTRY',
      message: `O pacote ZIP (.docx) contém ${dirEntries.length} entrada(s) de diretório vazia(s) (${dirEntries.slice(0, 3).join(', ')}).`,
    });
  }

  // 2) Zero `xmlns=""`, zero XML 1.0 invalid chars, and valid DOMParser XML in every XML/.rels part
  const allXmlPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /\.(?:xml|rels)$/i.test(p)
  );
  for (const p of allXmlPaths) {
    const xml = await zip.file(p)!.async('string');
    if (/\bxmlns=(?:"\s*"|'\s*')/.test(xml)) {
      issues.push({
        sheet: p,
        rule: 'EMPTY_XMLNS_ATTRIBUTE',
        message: `Atributo inválido xmlns="" detectado em ${p} (Microsoft Word recusa a abertura).`,
      });
    }
    issues.push(...validateXmlWellFormed(p, xml));
  }

  // 3) XML declaration present on word/document.xml
  const mainDocPath = findZipPathCaseInsensitive(zip, 'word/document.xml');
  if (mainDocPath) {
    const mainDocXml = await zip.file(mainDocPath)!.async('string');
    if (!mainDocXml.replace(/^\uFEFF/, '').trimStart().startsWith('<?xml')) {
      issues.push({
        sheet: mainDocPath,
        rule: 'DOCX_MISSING_XML_DECL',
        message: 'word/document.xml está sem a declaração XML inicial <?xml version="1.0" ...?>.',
      });
    }
  }

  // 4) Check every word/*.xml part for orphan <w:hyperlink r:id="..."> and empty <w:tc>
  const wordXmlPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^word\/[^/]+\.xml$/i.test(p)
  );

  for (const xmlPath of wordXmlPaths) {
    const xml = await zip.file(xmlPath)!.async('string');
    const fileName = xmlPath.split('/').pop() ?? '';
    const relsPath = findZipPathCaseInsensitive(zip, `word/_rels/${fileName}.rels`);
    const validRelIds = new Set<string>();
    if (relsPath) {
      const relsXml = await zip.file(relsPath)!.async('string');
      const relRe = /<Relationship\b([^>]*)\/?>/gi;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(relsXml)) !== null) {
        const id = rm[1].match(/\bId="([^"]+)"/i)?.[1];
        if (id) validRelIds.add(id);
      }
    }

    // 4a) Orphan <w:hyperlink r:id="...">
    const hlRe = /<w:hyperlink\b([^>]*)>/gi;
    let hm: RegExpExecArray | null;
    while ((hm = hlRe.exec(xml)) !== null) {
      const rId = hm[1].match(/\b(?:r:|[A-Za-z0-9_-]+:)id="([^"]+)"/i)?.[1];
      if (rId && !validRelIds.has(rId)) {
        issues.push({
          sheet: xmlPath,
          rule: 'DOCX_ORPHAN_HYPERLINK_RID',
          message: `Hiperlink <w:hyperlink r:id="${rId}"> aponta para relacionamento ausente em word/_rels/${fileName}.rels.`,
        });
      }
    }

    // 4b) Every <w:tc> must contain at least one direct <w:p> (outside nested tables)
    if (xml.includes('<w:tc')) {
      const tcInners = findAllBalancedTagInner(xml, 'w:tc');
      for (let i = 0; i < tcInners.length; i++) {
        const withoutNestedTbl = stripTopLevelBalancedTag(tcInners[i], 'w:tbl');
        if (!/<w:p(?:\s|>|\/)/i.test(withoutNestedTbl)) {
          issues.push({
            sheet: xmlPath,
            cell: `TC${i + 1}`,
            rule: 'DOCX_EMPTY_TABLE_CELL',
            message: `Célula de tabela <w:tc> #${i + 1} sem nenhum parágrafo <w:p> em ${xmlPath} (Word rejeita o arquivo).`,
          });
        }
      }
    }
  }

  return issues;
}
