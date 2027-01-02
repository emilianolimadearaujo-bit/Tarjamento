import JSZip from 'jszip';
import {
  applyPublicDiscenteFreeTextPostRules,
  buildDiscenteNamePatterns,
  LEGAL_REDACTION_CATALOG,
  normalizeAsciiFilename,
  stripNameAnnotations,
} from './legalRedactionCatalog';
import { computeSha256Hex } from '../core/hash';
import { isValidBrCpfDigits } from '../core/patterns';
import type {
  AuditIssue,
  RedactionAuditReport,
  RedactionProfile,
  RedactionResult,
} from '../core/redactionTypes';
import { redactDocxParagraphText } from '../core/paragraphRedactor';
import {
  ensureXmlDeclaration,
  findZipPathCaseInsensitive,
  hasInvalidXml10Chars,
  repackZipCleanUint8Array,
  sanitizeXml10,
} from './ooxmlPackaging';

export interface PptxRedactionOptions {
  profile: RedactionProfile;
  redactionMode?: 'legal' | 'bar';
  /** Lista auxiliar opcional de nomes completos de discentes (insensível a acentos NFD) */
  discenteNames?: string[];
  /** Lista auxiliar opcional de docentes/coordenação a preservar */
  preservedDocenteNames?: string[];
  /** Termos extras manuais */
  customTerms?: string[];
  /** Preserva telefones precedidos por rótulo institucional (ex.: SME/UFMG) */
  preserveInstitutionalPhones?: boolean;
  /** Limpa docProps/core.xml e docProps/app.xml. Padrão: true */
  scrubMetadata?: boolean;
}

export interface PptxRedactionDetailedResult extends RedactionResult {
  bytes: Uint8Array;
  originalSha256: string;
  slidesProcessed: number;
  notesProcessed: number;
  mediaPreservedCount: number;
}

const DEFAULT_BAR_MASK = '████████████';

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


function detectZipCompressionMethod(bytes: Uint8Array): 'DEFLATE' | 'STORE' {
  for (let i = 0; i <= bytes.length - 30; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      const method = bytes[i + 8] | (bytes[i + 9] << 8);
      if (method === 8) return 'DEFLATE';
    }
  }
  return 'STORE';
}

function isPersonalOrMailtoTarget(target: string): boolean {
  const low = target.trim().toLowerCase();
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

/**
 * Remove relacionamentos externos com `mailto:` ou URLs pessoais em `ppt/slides/_rels/*.rels`
 * (ou `ppt/notesSlides/_rels/*.rels`), retornando os `r:id` removidos para desembrulhar
 * os respectivos `<a:hlinkClick r:id="..."/>` nos slides sem deixar referências órfãs.
 */
async function scrubSlideRels(
  zip: JSZip,
  relsPath: string,
  profile: RedactionProfile
): Promise<{ removedIds: Set<string>; removedCount: number }> {
  const removedIds = new Set<string>();
  const actualPath = findZipPathCaseInsensitive(zip, relsPath);
  if (!actualPath) return { removedIds, removedCount: 0 };

  const relsXml = await zip.file(actualPath)!.async('string');
  let changed = false;

  const shouldRemoveTarget = (target: string): boolean => {
    const low = target.trim().toLowerCase();
    if (low.startsWith('mailto:')) return true;
    if (profile === 'PUBLICO_ANONIMIZADO' && isPersonalOrMailtoTarget(low)) return true;
    return false;
  };

  const updated = relsXml.replace(
    /<Relationship\b([^>]*?)\/?>(?:<\/Relationship>)?/gi,
    (full, attrs: string) => {
      const targetRaw = attrs.match(/\bTarget="([^"]*)"/i)?.[1] ?? '';
      const id = attrs.match(/\bId="([^"]+)"/i)?.[1] ?? '';
      const target = decodeXmlEntities(targetRaw);
      if (id && target && shouldRemoveTarget(target)) {
        removedIds.add(id);
        changed = true;
        return '';
      }
      return full;
    }
  );

  if (changed) {
    zip.file(actualPath, ensureXmlDeclaration(sanitizeXml10(updated)), {
      createFolders: false,
    });
  }

  return { removedIds, removedCount: removedIds.size };
}

/**
 * Remove `<a:hlinkClick r:id="..."/>` e `<a:hlinkMouseOver r:id="..."/>` referentes aos
 * links removidos no `.rels`, mantendo intactos `<a:rPr>`, `<a:t>`, coordenadas `<a:xfrm>` e layout.
 */
function stripRemovedHlinkClicksFromXml(xml: string, removedIds: Set<string>): string {
  if (removedIds.size === 0) return xml;
  return xml.replace(
    /<a:(?:hlinkClick|hlinkMouseOver)\b([^>]*?)(?:\/>|>[\s\S]*?<\/a:(?:hlinkClick|hlinkMouseOver)>)/gi,
    (full, attrs: string) => {
      const rId = attrs.match(/\b(?:r:|[A-Za-z0-9_-]+:)id="([^"]+)"/i)?.[1];
      if (rId && removedIds.has(rId)) {
        return '';
      }
      return full;
    }
  );
}

/**
 * Encontra todos os `<a:p>...</a:p>` balanceados em uma string XML de slide/nota.
 */
function findBalancedParagraphs(xml: string): Array<{ start: number; end: number; xml: string }> {
  const results: Array<{ start: number; end: number; xml: string }> = [];
  const tokenRe = /<(\/?)a:p(?=[\s/>])([^>]*)>/g;
  const stack: number[] = [];
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const isSelfClose = !isClose && /\/\s*$/.test(m[2] ?? '');
    if (isSelfClose) continue;
    if (!isClose) {
      stack.push(m.index);
    } else if (stack.length > 0) {
      const start = stack.pop()!;
      if (stack.length === 0) {
        const end = m.index + m[0].length;
        results.push({ start, end, xml: xml.slice(start, end) });
      }
    }
  }
  return results;
}

interface SlideTextContext {
  profile: RedactionProfile;
  redactionMode: 'legal' | 'bar';
  barMask: string;
  preserveInstitutionalPhones: boolean;
  discentePatterns: ReturnType<typeof buildDiscenteNamePatterns>;
  preservedDocenteSet: Set<string>;
  customTerms: string[];
}

function redactSlideParagraphString(text: string, ctx: SlideTextContext): {
  redactedText: string;
  changed: boolean;
} {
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
  if (ctx.profile === 'PUBLICO_ANONIMIZADO') {
    const discenteTag =
      ctx.redactionMode === 'bar'
        ? ctx.barMask
        : LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;
    out = applyPublicDiscenteFreeTextPostRules(out, discenteTag, ctx.preservedDocenteSet);
  }
  out = sanitizeXml10(out);
  return { redactedText: out, changed: out !== text };
}

/**
 * Edita IN-PLACE apenas os nós `<a:t>` dentro de cada `<a:p>` em `ppt/slides/slide*.xml`
 * ou `ppt/notesSlides/notesSlide*.xml`, consolidando split runs (`<a:r><a:t>`) na detecção
 * e preservando 100% de `<a:pPr>`, `<a:rPr>`, `<a:xfrm>`, imagens, layouts e tema.
 */
function redactPresentationXmlPartInPlace(
  xml: string,
  removedRelIds: Set<string>,
  ctx: SlideTextContext
): { xml: string; redactedParagraphsCount: number } {
  let redactedParagraphsCount = 0;

  // Browser path: real DOMParser + XMLSerializer modifying existing <a:t> nodes in-place (0 xmlns="" risk!)
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length === 0) {
      // 1) Remove <a:hlinkClick> / <a:hlinkMouseOver> for removed .rels entries
      if (removedRelIds.size > 0) {
        const toRemove: Element[] = [];
        for (const tag of ['a:hlinkClick', 'a:hlinkMouseOver']) {
          const nodes = doc.getElementsByTagName(tag);
          for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            const rId =
              el.getAttribute('r:id') ??
              el.getAttributeNS(
                'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
                'id'
              );
            if (rId && removedRelIds.has(rId)) {
              toRemove.push(el);
            }
          }
        }
        for (const el of toRemove) {
          el.parentNode?.removeChild(el);
        }
      }

      // 2) Reconstruct & redact each <a:p> paragraph in-place
      const paragraphs = doc.getElementsByTagName('a:p');
      for (let i = 0; i < paragraphs.length; i++) {
        const p = paragraphs[i];
        const tNodes = p.getElementsByTagName('a:t');
        if (tNodes.length === 0) continue;

        let combined = '';
        for (let j = 0; j < tNodes.length; j++) {
          combined += tNodes[j].textContent ?? '';
        }
        if (!combined.trim()) continue;

        const { redactedText, changed } = redactSlideParagraphString(combined, ctx);
        if (!changed) continue;

        // Place full redacted paragraph text into the first <a:t> (preserving its <a:rPr> font/color/size)
        // and empty the remaining <a:t> nodes so all XML structure & coordinates stay untouched.
        tNodes[0].textContent = redactedText;
        for (let j = 1; j < tNodes.length; j++) {
          tNodes[j].textContent = '';
        }
        redactedParagraphsCount++;
      }

      const serialized = new XMLSerializer().serializeToString(doc);
      return {
        xml: ensureXmlDeclaration(sanitizeXml10(serialized)),
        redactedParagraphsCount,
      };
    }
  }

  // Node / fallback path: balanced <a:p> scanner modifying ONLY <a:t> contents in-place
  const cleanedLinksXml = stripRemovedHlinkClicksFromXml(xml, removedRelIds);
  const paragraphs = findBalancedParagraphs(cleanedLinksXml);
  if (paragraphs.length === 0) {
    return { xml: ensureXmlDeclaration(sanitizeXml10(cleanedLinksXml)), redactedParagraphsCount: 0 };
  }

  let out = '';
  let cursor = 0;
  for (const para of paragraphs) {
    out += cleanedLinksXml.slice(cursor, para.start);
    cursor = para.end;

    const tMatches: Array<{ start: number; end: number; openTag: string; closeTag: string; text: string }> = [];
    const tRe = /(<a:t(?:\s[^>]*)?>)([\s\S]*?)(<\/a:t>)/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(para.xml)) !== null) {
      tMatches.push({
        start: tm.index,
        end: tm.index + tm[0].length,
        openTag: tm[1],
        closeTag: tm[3],
        text: decodeXmlEntities(tm[2]),
      });
    }

    if (tMatches.length === 0) {
      out += para.xml;
      continue;
    }

    const combined = tMatches.map((t) => t.text).join('');
    const { redactedText, changed } = redactSlideParagraphString(combined, ctx);
    if (!changed) {
      out += para.xml;
      continue;
    }

    let rebuiltPara = '';
    let pCursor = 0;
    tMatches.forEach((tmItem, idx) => {
      rebuiltPara += para.xml.slice(pCursor, tmItem.start);
      pCursor = tmItem.end;
      const content = idx === 0 ? escapeXmlText(redactedText) : '';
      rebuiltPara += `${tmItem.openTag}${content}${tmItem.closeTag}`;
    });
    rebuiltPara += para.xml.slice(pCursor);

    out += rebuiltPara;
    redactedParagraphsCount++;
  }
  out += cleanedLinksXml.slice(cursor);

  return {
    xml: ensureXmlDeclaration(sanitizeXml10(out)),
    redactedParagraphsCount,
  };
}

async function scrubPptxMetadata(zip: JSZip): Promise<void> {
  const corePath = findZipPathCaseInsensitive(zip, 'docProps/core.xml');
  if (corePath) {
    let coreXml = await zip.file(corePath)!.async('string');
    if (/<dc:creator\b[^>]*>[\s\S]*?<\/dc:creator>/i.test(coreXml)) {
      coreXml = coreXml.replace(
        /<dc:creator\b[^>]*>[\s\S]*?<\/dc:creator>/gi,
        '<dc:creator>Autoria Ocultada</dc:creator>'
      );
    } else if (/<dc:creator\b[^>]*\/>/i.test(coreXml)) {
      coreXml = coreXml.replace(
        /<dc:creator\b[^>]*\/>/gi,
        '<dc:creator>Autoria Ocultada</dc:creator>'
      );
    } else {
      coreXml = coreXml.replace(
        /<\/cp:coreProperties>/i,
        '<dc:creator>Autoria Ocultada</dc:creator></cp:coreProperties>'
      );
    }

    coreXml = coreXml
      .replace(
        /<cp:lastModifiedBy\b[^>]*>[\s\S]*?<\/cp:lastModifiedBy>/gi,
        '<cp:lastModifiedBy>Programa Memória Viva</cp:lastModifiedBy>'
      )
      .replace(/<dc:subject\b[^>]*>[\s\S]*?<\/dc:subject>/gi, '<dc:subject></dc:subject>')
      .replace(
        /<dc:description\b[^>]*>[\s\S]*?<\/dc:description>/gi,
        '<dc:description></dc:description>'
      )
      .replace(/<cp:keywords\b[^>]*>[\s\S]*?<\/cp:keywords>/gi, '<cp:keywords></cp:keywords>');

    zip.file(corePath, ensureXmlDeclaration(sanitizeXml10(coreXml)), { createFolders: false });
  }

  const appPath = findZipPathCaseInsensitive(zip, 'docProps/app.xml');
  if (appPath) {
    const appXml = await zip.file(appPath)!.async('string');
    const cleanedApp = appXml
      .replace(/<Company\b[^>]*>[\s\S]*?<\/Company>/gi, '<Company></Company>')
      .replace(/<Manager\b[^>]*>[\s\S]*?<\/Manager>/gi, '<Manager></Manager>');
    zip.file(appPath, ensureXmlDeclaration(sanitizeXml10(cleanedApp)), { createFolders: false });
  }
}

/**
 * Autoauditoria pós-gravação obrigatória para `.pptx`:
 * - Verifica 0 pastas vazias no ZIP e compressão DEFLATE
 * - Valida XML 1.0 estrito, 0 `xmlns=""` e `DOMParser` sem `<parsererror>` em todos os XML/.rels
 * - Verifica 0 `mailto:`, 0 `<a:hlinkClick r:id="...">` órfãos, 0 e-mails/CPFs/discentes residuais
 * - Confirma preservação de `ppt/presentation.xml`, `ppt/slideMasters/*`, `ppt/slideLayouts/*`,
 *   `ppt/theme/*` e `ppt/media/*` quando presentes no original
 * - Confirma `docProps/core.xml` higienizado e gera SHA-256
 */
export async function auditRedactedPptx(
  redactedBytes: Uint8Array,
  options: {
    profile: RedactionProfile;
    outputFileName?: string;
    discenteNames?: string[];
    scrubMetadata?: boolean;
    redactedUnitsCount: number;
    removedHyperlinksCount: number;
    expectedMediaPaths?: string[];
    hadSlideMasters?: boolean;
    hadSlideLayouts?: boolean;
    hadTheme?: boolean;
  }
): Promise<RedactionAuditReport> {
  const issues: AuditIssue[] = [];
  const isPublic = options.profile === 'PUBLICO_ANONIMIZADO';
  const scrubMeta = options.scrubMetadata ?? true;
  const sha256 = await computeSha256Hex(redactedBytes);

  // 1) Nome público sem rótulo restrito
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

  // 2) Compressão DEFLATE obrigatória
  const compression = detectZipCompressionMethod(redactedBytes);
  if (compression !== 'DEFLATE') {
    issues.push({
      severity: 'error',
      sheet: 'ZIP',
      rule: 'ZIP_UNCOMPRESSED',
      message: 'Pacote .pptx salvo sem compressão DEFLATE.',
    });
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(redactedBytes);
  } catch (err) {
    issues.push({
      severity: 'error',
      sheet: 'ZIP',
      rule: 'PPTX_ZIP_INVALID',
      message: `Falha ao reabrir o pacote .pptx: ${err instanceof Error ? err.message : String(err)}`,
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

  // 3) Zero pastas vazias no ZIP
  const dirEntries = Object.entries(zip.files)
    .filter(([p, entry]) => entry.dir || p.endsWith('/'))
    .map(([p]) => p);
  if (dirEntries.length > 0) {
    issues.push({
      severity: 'error',
      sheet: 'ZIP',
      rule: 'ZIP_DIRECTORY_ENTRY',
      message: `O pacote .pptx contém ${dirEntries.length} pasta(s) vazia(s) (${dirEntries.slice(0, 3).join(', ')}).`,
    });
  }

  // 4) Preservação estrutural do PowerPoint (presentation.xml, masters, layouts, theme, media)
  if (!findZipPathCaseInsensitive(zip, 'ppt/presentation.xml')) {
    issues.push({
      severity: 'error',
      sheet: 'ppt/presentation.xml',
      rule: 'PPTX_MISSING_PRESENTATION',
      message: 'ppt/presentation.xml ausente no pacote .pptx.',
    });
  }
  if (options.hadSlideMasters) {
    const hasMasters = Object.keys(zip.files).some(
      (p) => !zip.files[p].dir && /^ppt\/slideMasters\//i.test(p)
    );
    if (!hasMasters) {
      issues.push({
        severity: 'error',
        sheet: 'ppt/slideMasters/',
        rule: 'PPTX_MISSING_SLIDE_MASTERS',
        message: 'Os slideMasters originais foram perdidos no .pptx exportado.',
      });
    }
  }
  if (options.hadSlideLayouts) {
    const hasLayouts = Object.keys(zip.files).some(
      (p) => !zip.files[p].dir && /^ppt\/slideLayouts\//i.test(p)
    );
    if (!hasLayouts) {
      issues.push({
        severity: 'error',
        sheet: 'ppt/slideLayouts/',
        rule: 'PPTX_MISSING_SLIDE_LAYOUTS',
        message: 'Os slideLayouts originais foram perdidos no .pptx exportado.',
      });
    }
  }
  if (options.hadTheme) {
    const hasTheme = Object.keys(zip.files).some(
      (p) => !zip.files[p].dir && /^ppt\/theme\//i.test(p)
    );
    if (!hasTheme) {
      issues.push({
        severity: 'error',
        sheet: 'ppt/theme/',
        rule: 'PPTX_MISSING_THEME',
        message: 'O tema original (ppt/theme/) foi perdido no .pptx exportado.',
      });
    }
  }
  for (const mediaPath of options.expectedMediaPaths ?? []) {
    if (!findZipPathCaseInsensitive(zip, mediaPath)) {
      issues.push({
        severity: 'error',
        sheet: mediaPath,
        rule: 'PPTX_MISSING_MEDIA',
        message: `Mídia/imagem original "${mediaPath}" foi perdida no .pptx exportado.`,
      });
    }
  }

  // 5) Validação XML 1.0 estrita, 0 xmlns="" e DOMParser em todos os XML/.rels
  const allXmlPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /\.(?:xml|rels)$/i.test(p)
  );
  for (const p of allXmlPaths) {
    const xml = await zip.file(p)!.async('string');
    if (/\bxmlns=(?:"\s*"|'\s*')/.test(xml)) {
      issues.push({
        severity: 'error',
        sheet: p,
        rule: 'EMPTY_XMLNS_ATTRIBUTE',
        message: `Atributo inválido xmlns="" detectado em ${p}.`,
      });
    }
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
        rule: 'PPTX_MAILTO_LEAK',
        message: `Link mailto: residual encontrado em ${p}.`,
      });
    }
  }

  // 6) Varredura de slides e notas: zero links órfãos, zero e-mails/CPFs/discentes residuais
  const discenteCheckList = isPublic
    ? (options.discenteNames ?? [])
        .map(stripNameAnnotations)
        .filter((n) => n.length >= 6)
        .map((n) => ({ raw: n, folded: foldAscii(n) }))
    : [];

  const slideAndNotePaths = Object.keys(zip.files).filter(
    (p) =>
      !zip.files[p].dir &&
      /^ppt\/(?:slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/i.test(p)
  );

  for (const partPath of slideAndNotePaths) {
    const xml = await zip.file(partPath)!.async('string');
    const dir = partPath.slice(0, partPath.lastIndexOf('/'));
    const file = partPath.slice(partPath.lastIndexOf('/') + 1);
    const relsPath = findZipPathCaseInsensitive(zip, `${dir}/_rels/${file}.rels`);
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

    // 6a) Verificar <a:hlinkClick r:id="..."> órfão
    const hlRe = /<a:(?:hlinkClick|hlinkMouseOver)\b([^>]*)>/gi;
    let hm: RegExpExecArray | null;
    while ((hm = hlRe.exec(xml)) !== null) {
      const rId = hm[1].match(/\b(?:r:|[A-Za-z0-9_-]+:)id="([^"]+)"/i)?.[1];
      if (rId && !validRelIds.has(rId)) {
        issues.push({
          severity: 'error',
          sheet: partPath,
          rule: 'PPTX_ORPHAN_HLINK_RID',
          message: `Referência <a:hlinkClick r:id="${rId}"> aponta para relacionamento ausente em ${file}.rels.`,
        });
      }
    }

    // 6b) Reconstruir texto por parágrafo <a:p> para checar vazamentos
    const paras = findBalancedParagraphs(xml);
    for (const para of paras) {
      let plain = '';
      const tRe = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(para.xml)) !== null) {
        plain += decodeXmlEntities(tm[1]);
      }
      if (!plain.trim()) continue;

      if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(plain)) {
        issues.push({
          severity: 'error',
          sheet: partPath,
          rule: 'PPTX_EMAIL_LEAK',
          message: `E-mail residual detectado em ${partPath}.`,
        });
      }
      const cpfMatch = plain.match(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/);
      if (cpfMatch && isValidBrCpfDigits(cpfMatch[0].replace(/\D/g, ''))) {
        issues.push({
          severity: 'error',
          sheet: partPath,
          rule: 'PPTX_CPF_LEAK',
          message: `CPF residual detectado em ${partPath}.`,
        });
      }
      if (discenteCheckList.length > 0) {
        const foldedPlain = foldAscii(plain);
        for (const d of discenteCheckList) {
          if (foldedPlain.includes(d.folded)) {
            issues.push({
              severity: 'error',
              sheet: partPath,
              rule: 'PPTX_DISCENTE_LEAK',
              message: `Nome de discente da lista auxiliar permaneceu visível em ${partPath}.`,
            });
            break;
          }
        }
      }
    }
  }

  // 6.5) Portões A8: comentários/autores, gráficos/objetos, miniatura, custom.xml e SmartArt
  for (const p of Object.keys(zip.files)) {
    if (zip.files[p].dir) continue;
    if (/^ppt\/comments\//i.test(p) || /^ppt\/commentAuthors\.xml$/i.test(p)) {
      issues.push({ severity: 'error', sheet: p, rule: 'PPTX_COMMENTS_LEAK', message: `Comentários/autores residuais detectados (${p}).` });
    } else if (/^ppt\/charts\//i.test(p) || /^ppt\/embeddings\//i.test(p) || /^ppt\/activeX\//i.test(p) || /^ppt\/control\//i.test(p)) {
      issues.push({ severity: 'error', sheet: p, rule: 'PPTX_CHART_OR_OBJECT_LEAK', message: `Gráfico ou objeto embutido não auditável detectado (${p}).` });
    } else if (/^docProps\/thumbnail\./i.test(p)) {
      issues.push({ severity: 'error', sheet: p, rule: 'PPTX_THUMBNAIL_LEAK', message: `Miniatura residual detectada (${p}).` });
    }
  }
  const customPropsPath = findZipPathCaseInsensitive(zip, 'docProps/custom.xml');
  if (customPropsPath) {
    const cXml = await zip.file(customPropsPath)!.async('string');
    if (/<(?:[A-Za-z0-9_-]+:)?property\b/i.test(cXml)) {
      issues.push({ severity: 'error', sheet: customPropsPath, rule: 'PPTX_CUSTOM_PROPS_LEAK', message: 'Propriedades personalizadas residuais detectadas em docProps/custom.xml.' });
    }
  }
  const diagramPathsAudit = Object.keys(zip.files).filter((p) => !zip.files[p].dir && /^ppt\/diagrams\/.*\.xml$/i.test(p));
  for (const dp of diagramPathsAudit) {
    const rawD = await zip.file(dp)!.async('string');
    const plainD = rawD.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    if (/\b\d{3}\.?\d{3}\.?\d{3}-\d{2}\b/.test(plainD) || /[A-Za-z0-9._%+-]+@(?!.*(?:\.gov\.br|\.ufmg\.br|\.uemg\.br|\.edu\.br))[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i.test(plainD)) {
      issues.push({ severity: 'error', sheet: dp, rule: 'PPTX_SMARTART_LEAK', message: `Dado sensível (CPF/e-mail) detectado em ${dp}.` });
    }
  }

  // 7) Verificar docProps/core.xml
  if (scrubMeta) {
    const corePath = findZipPathCaseInsensitive(zip, 'docProps/core.xml');
    if (corePath) {
      const coreXml = await zip.file(corePath)!.async('string');
      const creatorM = coreXml.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i);
      const creatorVal = creatorM ? decodeXmlEntities(creatorM[1]).trim() : '';
      if (creatorVal && creatorVal !== 'Autoria Ocultada') {
        issues.push({
          severity: 'error',
          sheet: 'docProps/core.xml',
          rule: 'PPTX_METADATA_LEAK',
          message: `Campo dc:creator ainda contém autoria original ("${creatorVal}").`,
        });
      }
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

/**
 * Edita um arquivo `.pptx` nativo IN-PLACE (NUNCA reconstrói do zero):
 * - Preserva 100% de `ppt/media/*`, `ppt/slideMasters/*`, `ppt/slideLayouts/*`,
 *   `ppt/theme/*`, `ppt/presentation.xml` e todas as coordenadas `<a:xfrm>`
 * - Tarja apenas `<a:t>` em `ppt/slides/slide*.xml` e `ppt/notesSlides/notesSlide*.xml`
 * - Remove links `mailto:` e URLs pessoais em `.rels` desembrulhando `<a:hlinkClick>`
 * - Higieniza `docProps/core.xml`, salva com DEFLATE + `createFolders: false` e executa autoauditoria
 */
export async function redactMemoriaVivaPptx(
  input: File | Blob | ArrayBuffer | Uint8Array,
  originalFileName: string,
  options: PptxRedactionOptions
): Promise<PptxRedactionDetailedResult> {
  const inputBytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(await input.arrayBuffer());

  const originalSha256 = await computeSha256Hex(inputBytes);
  const zip = await JSZip.loadAsync(inputBytes);

  if (!findZipPathCaseInsensitive(zip, 'ppt/presentation.xml')) {
    throw new Error(
      `Arquivo "${originalFileName}" não é um pacote .pptx OOXML válido (ppt/presentation.xml ausente).`
    );
  }

  // Inventário original para autoauditoria de preservação 100%
  const expectedMediaPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^ppt\/media\//i.test(p)
  );
  const hadSlideMasters = Object.keys(zip.files).some(
    (p) => !zip.files[p].dir && /^ppt\/slideMasters\//i.test(p)
  );
  const hadSlideLayouts = Object.keys(zip.files).some(
    (p) => !zip.files[p].dir && /^ppt\/slideLayouts\//i.test(p)
  );
  const hadTheme = Object.keys(zip.files).some(
    (p) => !zip.files[p].dir && /^ppt\/theme\//i.test(p)
  );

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

  const ctx: SlideTextContext = {
    profile: options.profile,
    redactionMode: options.redactionMode ?? 'legal',
    barMask: DEFAULT_BAR_MASK,
    preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
    discentePatterns,
    preservedDocenteSet,
    customTerms: options.customTerms ?? [],
  };

  const slidePaths = Object.keys(zip.files)
    .filter((p) => !zip.files[p].dir && /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
      return na - nb;
    });

  const notePaths = Object.keys(zip.files)
    .filter((p) => !zip.files[p].dir && /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/notesSlide(\d+)\.xml/i)?.[1] ?? '0', 10);
      const nb = parseInt(b.match(/notesSlide(\d+)\.xml/i)?.[1] ?? '0', 10);
      return na - nb;
    });

  const masterLayoutPaths = Object.keys(zip.files)
    .filter((p) => !zip.files[p].dir && /^ppt\/(?:slideMasters\/slideMaster\d+|slideLayouts\/slideLayout\d+)\.xml$/i.test(p))
    .sort();
  const diagramPaths = Object.keys(zip.files)
    .filter((p) => !zip.files[p].dir && /^ppt\/diagrams\/.*\.xml$/i.test(p))
    .sort();

  let totalRedactedUnits = 0;
  let totalRemovedLinks = 0;

  const processPart = async (partPath: string) => {
    const dir = partPath.slice(0, partPath.lastIndexOf('/'));
    const file = partPath.slice(partPath.lastIndexOf('/') + 1);
    const relsPath = `${dir}/_rels/${file}.rels`;
    let removedIds: Set<string> = new Set();
    if (zip.file(relsPath)) {
      const r = await scrubSlideRels(zip, relsPath, options.profile);
      removedIds = r.removedIds;
      totalRemovedLinks += r.removedCount;
    }

    const xml = await zip.file(partPath)!.async('string');
    const { xml: updatedXml, redactedParagraphsCount } = redactPresentationXmlPartInPlace(
      xml,
      removedIds,
      ctx
    );
    totalRedactedUnits += redactedParagraphsCount;

    if (redactedParagraphsCount > 0 || removedIds.size > 0) {
      zip.file(partPath, updatedXml, { createFolders: false });
    }
  };

  for (const sp of slidePaths) {
    await processPart(sp);
  }
  for (const np of notePaths) {
    await processPart(np);
  }

  for (const ml of masterLayoutPaths) {
    await processPart(ml);
  }
  for (const dg of diagramPaths) {
    await processPart(dg);
  }

  if (options.scrubMetadata !== false) {
    await scrubPptxMetadata(zip);
  }

  // A8: remover comentários, autores e miniatura; limpar custom.xml
  const removePptxPart = async (re: RegExp) => {
    const victims = Object.keys(zip.files).filter((p) => !zip.files[p].dir && re.test(p));
    if (victims.length === 0) return;
    for (const v of victims) zip.remove(v);
    const relsPaths = Object.keys(zip.files).filter((p) => !zip.files[p].dir && /\.rels$/i.test(p));
    for (const rp of relsPaths) {
      const raw = await zip.file(rp)!.async('string');
      const cleaned = raw.replace(/<Relationship\b[^>]*Target="[^"]*(?:comments|commentAuthors|thumbnail)[^"]*"[^>]*\/>/gi, '');
      if (cleaned !== raw) zip.file(rp, cleaned, { createFolders: false });
    }
    const ctPath = findZipPathCaseInsensitive(zip, '[Content_Types].xml');
    if (ctPath) {
      const ct = await zip.file(ctPath)!.async('string');
      const cleanedCt = ct.replace(/<Override\b[^>]*PartName="[^"]*(?:\/ppt\/comments\/|\/ppt\/commentAuthors\.xml|\/docProps\/thumbnail\.)[^"]*"[^>]*\/>/gi, '');
      if (cleanedCt !== ct) zip.file(ctPath, cleanedCt, { createFolders: false });
    }
  };

  await removePptxPart(/^ppt\/comments\/|^ppt\/commentAuthors\.xml$|^docProps\/thumbnail\./i);

  if (options.scrubMetadata !== false) {
    const customPath = findZipPathCaseInsensitive(zip, 'docProps/custom.xml');
    if (customPath) {
      zip.file(
        customPath,
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>',
        { createFolders: false }
      );
    }
  }

  const outputBytes = await repackZipCleanUint8Array(zip);
  const extMatch = originalFileName.match(/\.(pptx|pptm|ppsx|ppsm|potx)$/i);
  const targetExt = extMatch ? extMatch[1].toLowerCase() : 'pptx';
  const suggestedFileName = normalizeAsciiFilename(originalFileName, options.profile, targetExt);

  const audit = await auditRedactedPptx(outputBytes, {
    profile: options.profile,
    outputFileName: suggestedFileName,
    discenteNames: discenteList,
    scrubMetadata: options.scrubMetadata ?? true,
    redactedUnitsCount: totalRedactedUnits,
    removedHyperlinksCount: totalRemovedLinks,
    expectedMediaPaths,
    hadSlideMasters,
    hadSlideLayouts,
    hadTheme,
  });

  const blobBytes = new Uint8Array(outputBytes.byteLength);
  blobBytes.set(outputBytes);
  const blob = new Blob([blobBytes.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  });

  return {
    blob,
    bytes: outputBytes,
    originalSha256,
    suggestedFileName,
    audit,
    slidesProcessed: slidePaths.length,
    notesProcessed: notePaths.length,
    mediaPreservedCount: expectedMediaPaths.length,
  };
}
