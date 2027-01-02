import JSZip from 'jszip';
import { isInstitutionalFacultySection, normalizeHeaderLabel } from './detector';
import { buildRedactedFileName } from './office';
import {
  findExposedSurnameTailAfterTag,
  findNominalSpansBeforeEmailAngle,
  LEGAL_REDACTION_CATALOG,
  stripNameAnnotations,
} from '../utils/legalRedactionCatalog';
import { computeSha256Hex } from '../core/hash';
import {
  RE_FULL_EMAIL,
  RE_INCOMPLETE_EMAIL,
  RE_INSTITUTIONAL_PHONE_CONTEXT,
  RE_PHONE_IN_TEXT,
  RE_PROTECTED_NUMBER_CONTEXT,
  RE_URL,
} from '../core/patterns';
import type { AuditIssue } from '../core/redactionTypes';
import { isSummaryCoverSheet } from '../core/spreadsheetRules';
import {
  auditDocxOoxmlIntegrity,
  auditXlsxOoxmlIntegrity,
} from '../utils/ooxmlPackaging';
import type { Finding, NormProfileId, ParsedDocument, TableCellData } from './types';

export { computeSha256Hex };
export type { AuditIssue };

export interface VerificationGateReport {
  passed: boolean;
  checkedAt: string;
  originalSha256: string;
  redactedSha256: string;
  originalBytes: number;
  exportedBytes: number;
  sizeRatio: number;
  compressionMethod: 'DEFLATE' | 'STORE' | 'TEXT';
  redactedCellsCount: number;
  emptiedSharedStringsCount: number;
  removedHyperlinksCount: number;
  residualPlaintextCount: number;
  residualPlaintextLocations: string[];
  residualHyperlinkCount: number;
  residualHyperlinkRefs: string[];
  metadataClean: boolean;
  uncertainPendingCount: number;
  approvedCount: number;
  totalFindingsCount: number;
  issues: AuditIssue[];
}

export interface VerificationOptions {
  preserveInstitutionalPhones?: boolean;
  profileId?: NormProfileId;
  outputFileName?: string;
}


function detectZipCompressionMethod(bytes: Uint8Array): 'DEFLATE' | 'STORE' {
  // Scan ZIP Local File Headers (signature PK\x03\x04 -> bytes +8..+9 = compression method).
  // Directory entries are 0-byte STORE; check actual file entries.
  let hasDeflate = false;
  for (let i = 0; i <= bytes.length - 30; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      const method = bytes[i + 8] | (bytes[i + 9] << 8);
      if (method === 8) {
        hasDeflate = true;
        break;
      }
    }
  }
  return hasDeflate ? 'DEFLATE' : 'STORE';
}

function decodeBasicXmlEntities(xml: string): string {
  return xml
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractXmlTextContent(xml: string): string {
  return decodeBasicXmlEntities(xml.replace(/<[^>]+>/g, ' '));
}

function extractXmlTextTagValues(xml: string): string[] {
  const values: string[] = [];
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const text = decodeBasicXmlEntities(m[1]).trim();
    if (text) values.push(text);
  }
  return values;
}

function extractSharedStringsArray(ssXml: string | undefined): string[] {
  if (!ssXml) return [];
  const out: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(ssXml)) !== null) {
    const inner = m[1];
    let text = '';
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner)) !== null) {
      text += decodeBasicXmlEntities(tm[1]);
    }
    out.push(text);
  }
  return out;
}

function extractSheetCellTextByRef(
  sheetXml: string,
  cellRef: string,
  sstValues: string[]
): string | null {
  const escapedRef = cellRef.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cellRe = new RegExp(
    `<c\\b[^>]*\\br="${escapedRef}"[^>]*>([\\s\\S]*?)<\\/c>`,
    'i'
  );
  const m = cellRe.exec(sheetXml);
  if (!m) return null;
  const openTag = m[0].slice(0, m[0].indexOf('>') + 1);
  const body = m[1];
  if (/\bt="s"/.test(openTag)) {
    const vM = /<v>(\d+)<\/v>/.exec(body);
    if (!vM) return null;
    return sstValues[parseInt(vM[1], 10)] ?? '';
  }
  if (/\bt="inlineStr"/.test(openTag)) {
    let text = '';
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(body)) !== null) {
      text += decodeBasicXmlEntities(tm[1]);
    }
    return text;
  }
  const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
  return vM ? decodeBasicXmlEntities(vM[1]) : null;
}

function foldAsciiLower(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function countNonEmptySharedStrings(ssXml: string | undefined): number {
  if (!ssXml) return 0;
  let count = 0;
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(ssXml)) !== null) {
    const inner = extractXmlTextContent(m[1]).trim();
    if (inner.length > 0) count += 1;
  }
  return count;
}

function countHyperlinksInXml(xml: string | undefined): number {
  if (!xml) return 0;
  const matches = xml.match(/<hyperlink\b/gi);
  return matches ? matches.length : 0;
}

function maskEmailPreview(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const head = local.slice(0, 2);
  return `${head}***@${domain}`;
}

function maskDigitsPreview(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return '****';
  return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`;
}

function isYearRangeLike(text: string): boolean {
  return /^(1[0-9]|20)\d{2}\s*[-–—./]\s*(1[0-9]|20)\d{2}$/.test(text.trim());
}

function getEffectiveExportFormat(
  format: ParsedDocument['format']
): ParsedDocument['format'] {
  if (format === 'doc') return 'docx';
  if (format === 'xls') return 'xlsx';
  if (format === 'ppt') return 'pptx';
  return format;
}

function hasZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function isZipFormat(format: ParsedDocument['format']): boolean {
  const effective = getEffectiveExportFormat(format);
  return (
    effective === 'docx' ||
    effective === 'xlsx' ||
    effective === 'pptx' ||
    effective === 'odt' ||
    effective === 'ods' ||
    effective === 'odp'
  );
}

export async function verifyRedactedArtifact(
  doc: ParsedDocument,
  findings: Finding[],
  exportedBytes: Uint8Array,
  scrubMetadata: boolean,
  options?: VerificationOptions
): Promise<VerificationGateReport> {
  const preserveInstitutionalPhones = options?.preserveInstitutionalPhones ?? true;
  const profileId = options?.profileId;
  const isStrictEmailGate =
    profileId === 'memoria_viva_publico' || profileId === 'memoria_viva_interno';
  const isStrictPublicDiscenteGate = profileId === 'memoria_viva_publico';

  const [originalSha256, redactedSha256] = await Promise.all([
    computeSha256Hex(doc.originalBytes),
    computeSha256Hex(exportedBytes),
  ]);

  const approvedFindings = findings.filter((f) => f.approved);
  const keptFindings = findings.filter((f) => !f.approved);
  const uncertainPendingCount = findings.filter((f) => f.confidence === 'média').length;

  // Build exact set of texts intentionally kept unredacted (strict exact match — never loose substrings!)
  const keptValueSet = new Set(
    keptFindings.map((f) => f.matchedText.trim().toLowerCase()).filter(Boolean)
  );
  const isIntentionallyKept = (candidate: string): boolean => {
    const lower = candidate.trim().toLowerCase();
    if (!lower) return false;
    return keptValueSet.has(lower);
  };

  // Also collect unredacted document cell/paragraph texts (outside approved spans)
  // so common substrings that appear legitimately in untouched prose don't cause false failures
  const approvedByUnit = new Map<string, Finding[]>();
  for (const f of approvedFindings) {
    const list = approvedByUnit.get(f.unitId) ?? [];
    list.push(f);
    approvedByUnit.set(f.unitId, list);
  }
  const redactedCellsCount = approvedByUnit.size;

  const allCellsById = new Map<string, TableCellData>();
  const untouchedCorpusParts: string[] = [];
  const collectUntouchedSegments = (text: string, unitApproved?: Finding[]) => {
    if (!unitApproved || unitApproved.length === 0) {
      untouchedCorpusParts.push(text.toLowerCase());
      return;
    }
    const sorted = [...unitApproved].sort((a, b) => a.start - b.start);
    let cursor = 0;
    let remaining = '';
    for (const f of sorted) {
      if (f.start > cursor) {
        remaining += text.slice(cursor, f.start) + ' ';
      }
      cursor = Math.max(cursor, f.end);
    }
    if (cursor < text.length) {
      remaining += text.slice(cursor);
    }
    if (remaining.trim()) {
      untouchedCorpusParts.push(remaining.toLowerCase());
    }
  };

  for (const section of doc.sections) {
    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        collectUntouchedSegments(block.text, approvedByUnit.get(block.id));
      } else {
        for (const row of block.rows) {
          for (const cell of row) {
            allCellsById.set(cell.id, cell);
            collectUntouchedSegments(cell.text, approvedByUnit.get(cell.id));
          }
        }
      }
    }
  }
  const untouchedCorpus = untouchedCorpusParts.join('\n');

  // Unique approved PII values (>= 5 chars) that do NOT appear legitimately in untouched units or kept findings
  const valuesToVerify = new Map<string, { raw: string; section: string; category: string }>();
  for (const f of approvedFindings) {
    const trimmed = f.matchedText.trim();
    if (trimmed.length < 5) continue;
    const lower = trimmed.toLowerCase();
    if (keptValueSet.has(lower)) continue;
    if (untouchedCorpus.includes(lower)) continue;
    if (!valuesToVerify.has(lower)) {
      valuesToVerify.set(lower, {
        raw: trimmed,
        section: f.sectionTitle,
        category: f.category,
      });
    }
  }

  const residualPlaintextLocations: string[] = [];
  const residualHyperlinkRefs: string[] = [];
  const issues: AuditIssue[] = [];
  let metadataClean = true;
  let compressionMethod: 'DEFLATE' | 'STORE' | 'TEXT' = 'TEXT';
  let emptiedSharedStringsCount = 0;
  let removedHyperlinksCount = 0;

  const effectiveOutputFileName =
    options?.outputFileName ?? buildRedactedFileName(doc.fileName, profileId, doc.format);

  // Public filename gate: must NEVER retain "RESTRITO" in any position
  if (
    isStrictPublicDiscenteGate &&
    /(?<![A-Za-z0-9])RESTRITO(?![A-Za-z0-9])/i.test(effectiveOutputFileName)
  ) {
    issues.push({
      severity: 'error',
      sheet: 'Nome do arquivo',
      rule: 'RESTRICTED_FILENAME',
      message: `O nome do arquivo público ainda contém o termo "RESTRITO": ${effectiveOutputFileName}`,
    });
  }

  const effectiveFormat = getEffectiveExportFormat(doc.format);

  if (isZipFormat(effectiveFormat)) {
    compressionMethod = detectZipCompressionMethod(exportedBytes);
    const zip = await JSZip.loadAsync(exportedBytes);
    const origZip = hasZipSignature(doc.originalBytes)
      ? await JSZip.loadAsync(doc.originalBytes)
      : null;

    const xmlPartPaths = Object.keys(zip.files).filter((path) => {
      if (effectiveFormat === 'xlsx') {
        return path === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/i.test(path);
      }
      if (effectiveFormat === 'docx') {
        return /^word\/(document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml$/i.test(path);
      }
      if (effectiveFormat === 'pptx') {
        return /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/i.test(path);
      }
      return path === 'content.xml' || path === 'styles.xml';
    });

    const xmlTexts: Array<{ path: string; rawXml: string; textLower: string }> = [];
    for (const path of xmlPartPaths) {
      const xml = await zip.file(path)?.async('string');
      if (xml) {
        xmlTexts.push({
          path,
          rawXml: xml,
          textLower: extractXmlTextContent(xml).toLowerCase(),
        });
      }
    }

    for (const [lowerVal, meta] of valuesToVerify.entries()) {
      for (const part of xmlTexts) {
        if (part.textLower.includes(lowerVal)) {
          const loc = `${part.path} (${meta.section} · ${meta.category})`;
          residualPlaintextLocations.push(loc);
          issues.push({
            severity: 'error',
            sheet: meta.section,
            rule: 'RESIDUAL_PLAINTEXT',
            message: `Dado aprovado para tarjamento ainda encontrado em ${part.path} (${meta.category}).`,
          });
          break;
        }
      }
    }

    // Check residual mailto: links across all XML / .rels parts
    const allXmlAndRels = Object.keys(zip.files).filter((p) => /\.(xml|rels)$/i.test(p));
    for (const p of allXmlAndRels) {
      const content = await zip.file(p)?.async('string');
      if (!content) continue;
      const mailtoRe = /mailto:([^"'\s<>]+)/gi;
      let mm: RegExpExecArray | null;
      while ((mm = mailtoRe.exec(content)) !== null) {
        const targetEmail = decodeBasicXmlEntities(mm[1]).trim();
        if (targetEmail && !isIntentionallyKept(targetEmail)) {
          residualHyperlinkRefs.push(`${p} (mailto:)`);
          issues.push({
            severity: 'error',
            sheet: p,
            rule: 'MAILTO_LEAK',
            message: `Link mailto: ativo encontrado no pacote interno (${maskEmailPreview(targetEmail)}).`,
          });
          break;
        }
      }
    }

    // Strict Microsoft Office OOXML openability checks (fail gate if any structural issue exists)
    if (effectiveFormat === 'xlsx') {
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
    } else if (effectiveFormat === 'docx') {
      const ooxmlIssues = await auditDocxOoxmlIntegrity(zip);
      for (const oi of ooxmlIssues) {
        issues.push({
          severity: 'error',
          sheet: oi.sheet,
          cell: oi.cell,
          rule: oi.rule,
          message: oi.message,
        });
      }
    }

    // XLSX-specific forensic checks: sharedStrings emptied count, hyperlink stripping, residual email & phone scans
    if (effectiveFormat === 'xlsx') {
      if (origZip) {
        const origSsXml = await origZip.file('xl/sharedStrings.xml')?.async('string');
        const outSsXml = await zip.file('xl/sharedStrings.xml')?.async('string');
        const origNonEmptySs = countNonEmptySharedStrings(origSsXml);
        const outNonEmptySs = countNonEmptySharedStrings(outSsXml);
        emptiedSharedStringsCount = Math.max(0, origNonEmptySs - outNonEmptySs);

        // Count total hyperlinks removed across all sheets
        const origSheetPaths = Object.keys(origZip.files).filter((p) =>
          /^xl\/worksheets\/sheet\d+\.xml$/i.test(p)
        );
        let origHlCount = 0;
        for (const sp of origSheetPaths) {
          origHlCount += countHyperlinksInXml(await origZip.file(sp)?.async('string'));
        }
        const outSheetPaths = Object.keys(zip.files).filter((p) =>
          /^xl\/worksheets\/sheet\d+\.xml$/i.test(p)
        );
        let outHlCount = 0;
        for (const sp of outSheetPaths) {
          outHlCount += countHyperlinksInXml(await zip.file(sp)?.async('string'));
        }
        removedHyperlinksCount = Math.max(0, origHlCount - outHlCount);
      }

      // Map sheet XML path -> human sheet name from ParsedDocument
      const sheetNameByPath = new Map<string, string>();
      for (const section of doc.sections) {
        const blk = section.blocks[0];
        if (blk?.kind === 'table') {
          for (const row of blk.rows) {
            const firstPath = row.find((c) => c.xmlRef?.zipPath)?.xmlRef?.zipPath;
            if (firstPath) {
              sheetNameByPath.set(firstPath, section.title);
              break;
            }
          }
        }
      }

      // Confirm every redacted cell lost its <hyperlink ref="..."/> and .rels target
      const redactedCellsBySheet = new Map<string, Set<string>>();
      const redactedUrlsBySheet = new Map<string, Set<string>>();

      for (const f of approvedFindings) {
        const cell = allCellsById.get(f.unitId);
        if (!cell?.xmlRef?.zipPath || !cell.xmlRef.cellRef) continue;
        const sheetPath = cell.xmlRef.zipPath;
        const refSet = redactedCellsBySheet.get(sheetPath) ?? new Set<string>();
        refSet.add(cell.xmlRef.cellRef.toUpperCase());
        redactedCellsBySheet.set(sheetPath, refSet);

        if (cell.hyperlinkUrl) {
          const urlSet = redactedUrlsBySheet.get(sheetPath) ?? new Set<string>();
          urlSet.add(cell.hyperlinkUrl.trim().toLowerCase());
          redactedUrlsBySheet.set(sheetPath, urlSet);
        }
      }

      for (const [sheetPath, refSet] of redactedCellsBySheet.entries()) {
        const sheetLabel = sheetNameByPath.get(sheetPath) ?? sheetPath;
        const sheetXml = await zip.file(sheetPath)?.async('string');
        if (sheetXml) {
          const hlRegex = /<hyperlink\b[^>]*\bref="([^"]+)"[^>]*\/?>/gi;
          let m: RegExpExecArray | null;
          while ((m = hlRegex.exec(sheetXml)) !== null) {
            const ref = m[1].toUpperCase();
            if (refSet.has(ref)) {
              residualHyperlinkRefs.push(`${sheetPath}!${ref}`);
              issues.push({
                severity: 'error',
                sheet: sheetLabel,
                cell: ref,
                rule: 'ACTIVE_HYPERLINK',
                message: `Hyperlink ativo mantido na célula tarjada ${ref}.`,
              });
            }
          }
        }

        const urlSet = redactedUrlsBySheet.get(sheetPath);
        if (urlSet && urlSet.size > 0) {
          const fileName = sheetPath.split('/').pop() ?? '';
          const relsPath = `xl/worksheets/_rels/${fileName}.rels`;
          const relsXml = await zip.file(relsPath)?.async('string');
          if (relsXml) {
            const relsLower = decodeBasicXmlEntities(relsXml).toLowerCase();
            for (const url of urlSet) {
              if (relsLower.includes(url)) {
                residualHyperlinkRefs.push(`${relsPath} (Target ativo)`);
                issues.push({
                  severity: 'error',
                  sheet: sheetLabel,
                  rule: 'ACTIVE_HYPERLINK_REL',
                  message: `Destino externo de hyperlink ainda presente em ${relsPath}.`,
                });
              }
            }
          }
        }
      }

      // Collect all discente full names (Abas 1-3) and preserved docentes (Aba 4) for strict PUBLICO_ANONIMIZADO XML leak gate
      const discenteFullNamesForGate: Array<{ name: string; folded: string; sheet: string }> = [];
      const preservedDocenteSet = new Set<string>();
      if (isStrictPublicDiscenteGate) {
        const seenNames = new Set<string>();
        for (const section of doc.sections) {
          const isInst = isInstitutionalFacultySection(section.title);
          for (const block of section.blocks) {
            if (block.kind !== 'table') continue;
            for (const row of block.rows) {
              for (const cell of row) {
                if (cell.isHeader || !cell.columnHeader) continue;
                const colNorm = foldAsciiLower(normalizeHeaderLabel(cell.columnHeader));
                if (!/^(?:nome(?:\s+completo|\s+cursista|\s+aluno|\s+discente|\s+bolsista|\s+docente)?)$/.test(colNorm)) {
                  continue;
                }
                const val = stripNameAnnotations(cell.text.trim());
                const folded = foldAsciiLower(val);
                if (val.length < 6) continue;
                if (isInst) {
                  preservedDocenteSet.add(folded);
                } else if (!seenNames.has(folded)) {
                  seenNames.add(folded);
                  discenteFullNamesForGate.push({ name: val, folded, sheet: section.title });
                }
              }
            }
          }
        }
      }

      const outSsXmlForCells = await zip.file('xl/sharedStrings.xml')?.async('string');
      const outSstValues = extractSharedStringsArray(outSsXmlForCells);
      const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;

      // Raw XML email, discente full-name, cover title, sender-before-email, tail & suspicious phone scan
      const seenEmailIssues = new Set<string>();
      const seenDiscenteLeaks = new Set<string>();
      const seenNominalEmailLeaks = new Set<string>();
      const seenTailLeaks = new Set<string>();
      const seenPhoneWarnings = new Set<string>();

      for (const part of xmlTexts) {
        const partLabel =
          part.path === 'xl/sharedStrings.xml'
            ? 'sharedStrings.xml'
            : sheetNameByPath.get(part.path) ?? part.path;

        // Public cover A1 check: must NOT keep "RESTRITO" in 0_INSTRUCOES_E_RESUMO!A1
        if (
          isStrictPublicDiscenteGate &&
          part.path !== 'xl/sharedStrings.xml' &&
          isSummaryCoverSheet(partLabel)
        ) {
          const a1Text = extractSheetCellTextByRef(part.rawXml, 'A1', outSstValues);
          if (a1Text && /\bRESTRITO\b/i.test(a1Text)) {
            issues.push({
              severity: 'error',
              sheet: partLabel,
              cell: 'A1',
              rule: 'RESTRICTED_COVER_TITLE',
              message: `A célula ${partLabel}!A1 ainda contém a palavra "RESTRITO" na cópia pública anonimizada.`,
            });
          }
        }

        const textNodes = extractXmlTextTagValues(part.rawXml);

        for (const nodeText of textNodes) {
          // 1) Residual full or incomplete emails (HARD BLOCKER in Memória Viva profiles — zero exceptions)
          for (const emailRe of [RE_FULL_EMAIL, RE_INCOMPLETE_EMAIL]) {
            const re = new RegExp(emailRe.source, emailRe.flags);
            let em: RegExpExecArray | null;
            while ((em = re.exec(nodeText)) !== null) {
              const found = em[0];
              if (!isStrictEmailGate && isIntentionallyKept(found)) continue;
              const dedupKey = `${partLabel}:${found.toLowerCase()}`;
              if (seenEmailIssues.has(dedupKey)) continue;
              seenEmailIssues.add(dedupKey);
              residualPlaintextLocations.push(`${part.path} (e-mail residual)`);
              issues.push({
                severity: 'error',
                sheet: partLabel,
                rule: 'EMAIL_LEAK_XML',
                message: `E-mail com parte local + @ ainda presente no XML (${maskEmailPreview(found)}) — download bloqueado.`,
              });
            }
          }

          // 1b) Hard gate for discente full names (accent-insensitive) in PUBLICO_ANONIMIZADO
          if (isStrictPublicDiscenteGate && discenteFullNamesForGate.length > 0) {
            const nodeFolded = foldAsciiLower(nodeText);
            for (const entry of discenteFullNamesForGate) {
              if (!nodeFolded.includes(entry.folded)) continue;
              const dedupKey = `${partLabel}:${entry.folded}`;
              if (seenDiscenteLeaks.has(dedupKey)) continue;
              seenDiscenteLeaks.add(dedupKey);
              residualPlaintextLocations.push(`${part.path} (nome discente residual)`);
              issues.push({
                severity: 'error',
                sheet: partLabel,
                rule: 'DISCENTE_NAME_LEAK_XML',
                message: `Nome completo de discente (origem ${entry.sheet}) permaneceu em texto claro no XML — download bloqueado.`,
              });
            }
          }

          // 1c) Public autoaudit: nominal text before "<[OCULTADO: ..." (e.g. sender name before redacted email)
          if (isStrictPublicDiscenteGate && nodeText.includes('<[OCULTADO:')) {
            const senderLeaks = findNominalSpansBeforeEmailAngle(nodeText, preservedDocenteSet);
            for (const sp of senderLeaks) {
              const dedupKey = `${partLabel}:${foldAsciiLower(sp.matchedText)}`;
              if (seenNominalEmailLeaks.has(dedupKey)) continue;
              seenNominalEmailLeaks.add(dedupKey);
              residualPlaintextLocations.push(`${part.path} (remetente antes de <[OCULTADO:)`);
              issues.push({
                severity: 'error',
                sheet: partLabel,
                rule: 'NOMINAL_BEFORE_REDACTED_EMAIL',
                message: `Texto nominal imediatamente antes de "<[OCULTADO: ..." detectado em ${partLabel} — download bloqueado.`,
              });
            }
          }

          // 1d) Public autoaudit: loose surname or initial immediately after Identidade Discente tag
          if (isStrictPublicDiscenteGate && nodeText.includes(discenteTag)) {
            const exposedTail = findExposedSurnameTailAfterTag(
              nodeText,
              discenteTag,
              preservedDocenteSet
            );
            if (exposedTail) {
              const dedupKey = `${partLabel}:${foldAsciiLower(exposedTail)}`;
              if (!seenTailLeaks.has(dedupKey)) {
                seenTailLeaks.add(dedupKey);
                residualPlaintextLocations.push(`${part.path} (cauda de sobrenome após etiqueta)`);
                issues.push({
                  severity: 'error',
                  sheet: partLabel,
                  rule: 'EXPOSED_SURNAME_TAIL',
                  message: `Sobrenome ou inicial solta ("${exposedTail}") permaneceu imediatamente após a etiqueta de Identidade Discente em ${partLabel} — download bloqueado.`,
                });
              }
            }
          }

          // 2) Suspicious residual phone numbers (warning only; skips URLs, protected IDs, year ranges, kept values, and institutional phones)
          const textWithoutUrls = nodeText.replace(
            new RegExp(RE_URL.source, RE_URL.flags),
            (u) => ' '.repeat(u.length)
          );
          const phoneRe = new RegExp(RE_PHONE_IN_TEXT.source, RE_PHONE_IN_TEXT.flags);
          let pm: RegExpExecArray | null;
          while ((pm = phoneRe.exec(textWithoutUrls)) !== null) {
            const found = pm[0];
            if (isYearRangeLike(found)) continue;
            if (isIntentionallyKept(found)) continue;

            const startIdx = pm.index;
            // Skip decimal fragments (e.g. ".12345678")
            if (startIdx > 0 && textWithoutUrls[startIdx - 1] === '.') continue;

            const ctxBeforeProtected = textWithoutUrls.slice(
              Math.max(0, startIdx - 40),
              startIdx
            );
            if (RE_PROTECTED_NUMBER_CONTEXT.test(ctxBeforeProtected)) continue;

            if (preserveInstitutionalPhones) {
              const ctxBeforeInst = textWithoutUrls.slice(
                Math.max(0, startIdx - 60),
                startIdx
              );
              if (RE_INSTITUTIONAL_PHONE_CONTEXT.test(ctxBeforeInst)) continue;
            }

            const dedupKey = `${partLabel}:${found.replace(/\D/g, '')}`;
            if (seenPhoneWarnings.has(dedupKey)) continue;
            seenPhoneWarnings.add(dedupKey);
            issues.push({
              severity: 'warning',
              sheet: partLabel,
              rule: 'POSSIBLE_PHONE_LEAK',
              message: `Sequência numérica semelhante a telefone permaneceu visível (${maskDigitsPreview(found)}).`,
            });
          }
        }
      }
    }

    // Metadata cleanliness audit
    if (scrubMetadata) {
      const metaPath =
        effectiveFormat === 'odt' || effectiveFormat === 'ods' || effectiveFormat === 'odp'
          ? 'meta.xml'
          : 'docProps/core.xml';
      const metaXml = await zip.file(metaPath)?.async('string');
      if (metaXml) {
        const origAuthor = doc.metadata.author?.trim();
        if (
          origAuthor &&
          origAuthor.length >= 3 &&
          origAuthor.toLowerCase() !== 'autoria ocultada' &&
          metaXml.toLowerCase().includes(origAuthor.toLowerCase())
        ) {
          metadataClean = false;
        }
        if (metaXml.includes('Tarja Acadêmica BR')) {
          metadataClean = false;
        }
      }
      if (!metadataClean) {
        issues.push({
          severity: 'error',
          sheet: metaPath,
          rule: 'METADATA_LEAK',
          message: 'Metadados de autoria originais ou rótulo legado ainda presentes.',
        });
      }
    }

    if (compressionMethod === 'STORE') {
      issues.push({
        severity: 'error',
        sheet: 'ZIP',
        rule: 'ZIP_UNCOMPRESSED',
        message: 'Pacote gerado sem compressão DEFLATE.',
      });
    }
  } else {
    const exportedRaw = new TextDecoder().decode(exportedBytes);
    const exportedTextLower = exportedRaw.toLowerCase();
    for (const [lowerVal, meta] of valuesToVerify.entries()) {
      if (exportedTextLower.includes(lowerVal)) {
        residualPlaintextLocations.push(
          `${doc.format.toUpperCase()} (${meta.section} · ${meta.category})`
        );
        issues.push({
          severity: 'error',
          sheet: meta.section,
          rule: 'RESIDUAL_PLAINTEXT',
          message: `Dado aprovado para tarjamento ainda encontrado na saída (${meta.category}).`,
        });
      }
    }
    if (doc.format === 'rtf' && scrubMetadata) {
      const origAuthor = doc.metadata.author?.trim();
      if (
        origAuthor &&
        origAuthor.length >= 3 &&
        origAuthor.toLowerCase() !== 'autoria ocultada' &&
        exportedTextLower.includes(origAuthor.toLowerCase())
      ) {
        metadataClean = false;
        issues.push({
          severity: 'error',
          sheet: 'RTF info',
          rule: 'METADATA_LEAK',
          message: 'Metadados de autoria originais ainda presentes no cabeçalho RTF.',
        });
      }
    }
  }

  if (uncertainPendingCount > 0) {
    issues.push({
      severity: 'warning',
      sheet: 'Revisão humana',
      rule: 'HUMAN_REVIEW_PENDING',
      message: `${uncertainPendingCount} ocorrência(s) sinalizada(s) para conferência humana (docentes/institucionais ou padrões incertos).`,
    });
  }

  const sizeRatio =
    doc.originalBytes.byteLength > 0
      ? Number((exportedBytes.byteLength / doc.originalBytes.byteLength).toFixed(2))
      : 1;

  const passed =
    !issues.some((i) => i.severity === 'error') &&
    residualPlaintextLocations.length === 0 &&
    residualHyperlinkRefs.length === 0 &&
    metadataClean &&
    (compressionMethod !== 'STORE' || !isZipFormat(effectiveFormat));

  return {
    passed,
    checkedAt: new Date().toISOString(),
    originalSha256,
    redactedSha256,
    originalBytes: doc.originalBytes.byteLength,
    exportedBytes: exportedBytes.byteLength,
    sizeRatio,
    compressionMethod,
    redactedCellsCount,
    emptiedSharedStringsCount,
    removedHyperlinksCount,
    residualPlaintextCount: residualPlaintextLocations.length,
    residualPlaintextLocations,
    residualHyperlinkCount: residualHyperlinkRefs.length,
    residualHyperlinkRefs,
    metadataClean,
    uncertainPendingCount,
    approvedCount: approvedFindings.length,
    totalFindingsCount: findings.length,
    issues,
  };
}
