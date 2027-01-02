import { PDFDocument, StandardFonts, rgb, PageSizes, type PDFFont, type PDFPage } from 'pdf-lib';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { computeSha256Hex } from '../core/hash';
import { sanitizeOriginalFilenameForCertificate } from './legalRedactionCatalog';

export interface PdfExportMetadata {
  originalFileName: string;
  sourceFormat: 'xlsx' | 'docx' | 'pptx' | 'csv' | 'ods' | 'odt' | 'odp' | 'pdf';
  profile: 'INTERNO_SEM_CONTATOS' | 'PUBLICO_ANONIMIZADO';
  redactedCellsOrItems: number;
  sourceRedactedSha256: string;
  /** Anexa uma página final com certidão técnica de tarjamento (LGPD/LAI + SHA-256) */
  includeAuditCertificatePage?: boolean;
  /** Nomes discentes detectados para higienização do campo Documento de origem na Certidão */
  discenteNames?: string[];
  /** Nomes docentes preservados para evitar remoção indevida no nome do arquivo */
  preservedDocenteNames?: string[];
}

export interface PdfExportResult {
  blob: Blob;
  bytes: Uint8Array;
  suggestedFileName: string;
  sha256: string;
  pageCount: number;
  sizeBytes: number;
  /** Contagem real de etiquetas [OCULTADO: ...] / [LISTA OCULTADA: ...] renderizadas no PDF */
  redactedTagsCount: number;
}

const REDACTION_TAG_COUNT_RE =
  /\[(?:OCULTADO|LISTA OCULTADA)(?::[^\]]*)?\]|\[TARJADO(?::[^\]]*)?\]|\u2588{6,}/g;

/**
 * Conta exatamente quantas etiquetas/tarjas de anonimização aparecem em um trecho textual.
 * Garante que a Certidão Técnica reflita o número real de etiquetas inseridas no documento
 * (em vez de apenas o número de parágrafos/células modificados).
 */
export function countRedactionTagsInText(text: string): number {
  if (!text) return 0;
  const matches = text.match(REDACTION_TAG_COUNT_RE);
  return matches ? matches.length : 0;
}

// ---------------------------------------------------------------------------
// 1. SANITIZAÇÃO WINANSI (IMPEDE CRASH DO PDF-LIB COM █, →, ≠, ●, EMOJIS)
// ---------------------------------------------------------------------------

export function sanitizeWinAnsi(input: string): string {
  if (!input) return '';
  const s = input
    .replace(/\u2588+/g, '[OCULTADO]')
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2260/g, '!=')
    .replace(/[\u25CF\u25AA\u25AB\u25A0]/g, '\u2022')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n');

  // Mantém apenas caracteres suportados pelo WinAnsi (ASCII + Latin-1 + símbolos comuns)
  let safe = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (
      code === 10 ||
      (code >= 32 && code <= 126) ||
      (code >= 160 && code <= 255) ||
      code === 0x2013 || // en-dash –
      code === 0x2014 || // em-dash —
      code === 0x2022    // bullet •
    ) {
      safe += s[i];
    } else {
      safe += ' ';
    }
  }
  return safe;
}

export function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = sanitizeWinAnsi(text);
  const paragraphs = safe.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }

    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        // Quebra palavras muito longas (ex.: URLs ou hashes) para não vazar da margem
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth) {
              if (chunk) lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [''];
}


export function toPdfFileName(redactedFileName: string): string {
  return (
    redactedFileName.replace(/\.(xlsx|docx|pptx|csv|tsv|ods|odt|odp|pdf|jpg|jpeg|png|webp|bmp)$/i, '') +
    '.pdf'
  );
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

function extractBalancedElements(
  xml: string,
  tagName: string,
  topLevelOnly = true
): Array<{ openTag: string; inner: string; start: number; end: number }> {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tokenRe = new RegExp(`<(\\/)?${escaped}(?=[\\s/>])([^>]*)>`, 'g');
  const stack: Array<{ start: number; openEnd: number; openTag: string }> = [];
  const results: Array<{ openTag: string; inner: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const attrs = m[2] ?? '';
    const isSelfClose = !isClose && /\/\s*$/.test(attrs);
    if (isSelfClose) {
      if (!topLevelOnly || stack.length === 0) {
        results.push({ openTag: m[0], inner: '', start: m.index, end: m.index + m[0].length });
      }
      continue;
    }
    if (!isClose) {
      stack.push({ start: m.index, openEnd: m.index + m[0].length, openTag: m[0] });
    } else if (stack.length > 0) {
      const opened = stack.pop()!;
      if (!topLevelOnly || stack.length === 0) {
        results.push({
          openTag: opened.openTag,
          inner: xml.slice(opened.openEnd, m.index),
          start: opened.start,
          end: m.index + m[0].length,
        });
      }
    }
  }
  return results;
}

function drawFooter(
  page: PDFPage,
  font: PDFFont,
  pageNumber: number,
  totalPages: number,
  profile: PdfExportMetadata['profile']
): void {
  const { width } = page.getSize();
  const label =
    profile === 'PUBLICO_ANONIMIZADO'
      ? 'Projeto Memória Viva (UEMG/UFMG) — Cópia Derivada Anonimizada (LGPD/LAI)'
      : 'Projeto Memória Viva (UEMG/UFMG) — Uso Interno Controlado (Sem Contatos Diretos)';

  page.drawLine({
    start: { x: 36, y: 30 },
    end: { x: width - 36, y: 30 },
    thickness: 0.5,
    color: rgb(0.8, 0.8, 0.8),
  });
  page.drawText(sanitizeWinAnsi(label), {
    x: 36,
    y: 18,
    size: 7.5,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
  const pTxt = sanitizeWinAnsi(`Pág. ${pageNumber} / ${totalPages}`);
  const pWidth = font.widthOfTextAtSize(pTxt, 7.5);
  page.drawText(pTxt, {
    x: width - 36 - pWidth,
    y: 18,
    size: 7.5,
    font,
    color: rgb(0.4, 0.4, 0.4),
  });
}

// ---------------------------------------------------------------------------
// 2. RENDERIZADOR DE TABELAS LARGAS EM A4 PAISAGEM (COMPARTILHADO .xlsx/.csv/.ods)
// ---------------------------------------------------------------------------

function isDateValue(v: unknown): v is Date {
  return v instanceof Date || Object.prototype.toString.call(v) === '[object Date]';
}

function formatDateBrUtc(d: Date): string {
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getUTCFullYear());
  return `${dd}/${mm}/${yyyy}`;
}

const RAW_JS_DATE_STRING_RE =
  /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+GMT[+-]\d{4}\b/i;
const ISO_MIDNIGHT_DATE_STRING_RE = /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.000)?Z$/;

export function formatExcelCellValue(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (isDateValue(v)) {
    return formatDateBrUtc(v);
  }
  if (typeof v === 'string') {
    const trimmed = v.trim();
    const isoMatch = ISO_MIDNIGHT_DATE_STRING_RE.exec(trimmed);
    if (isoMatch) {
      return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
    }
    if (RAW_JS_DATE_STRING_RE.test(trimmed)) {
      const parsed = new Date(trimmed);
      if (!Number.isNaN(parsed.getTime())) {
        return formatDateBrUtc(parsed);
      }
    }
    return v;
  }
  if (typeof v === 'object') {
    if ('result' in v && v.result !== undefined && v.result !== null) {
      return formatExcelCellValue(v.result as ExcelJS.CellValue);
    }
    if ('formula' in v || 'sharedFormula' in v) {
      return '';
    }
    if ('text' in v) {
      const t = (v as { text: unknown }).text;
      if (typeof t === 'string' || isDateValue(t)) {
        return formatExcelCellValue(t as ExcelJS.CellValue);
      }
      if (t && typeof t === 'object' && 'richText' in (t as Record<string, unknown>)) {
        return (((t as { richText?: Array<{ text?: string }> }).richText) || [])
          .map((r) => r.text ?? '')
          .join('');
      }
      return String(t ?? '');
    }
    if ('richText' in v) {
      return ((v as { richText: Array<{ text?: string }> }).richText || [])
        .map((r) => r.text ?? '')
        .join('');
    }
    if ('error' in v) return '';
  }
  return String(v);
}

interface SheetPdfRow {
  cells: string[];
  fullWidthText?: string;
}

function renderSheetMatrixToPdf(
  pdfDoc: PDFDocument,
  sheetName: string,
  rows: string[][],
  font: PDFFont,
  fontBold: PDFFont,
  fullWidthRowIndices?: Set<number>
): number {
  const preparedRows: SheetPdfRow[] = [];
  rows.forEach((r, idx) => {
    const nonEmptyCells = r.filter((c) => c && c.trim().length > 0);
    if (nonEmptyCells.length === 0) return;
    if (fullWidthRowIndices?.has(idx) && nonEmptyCells.length === 1) {
      preparedRows.push({ cells: [], fullWidthText: nonEmptyCells[0].trim() });
    } else {
      preparedRows.push({ cells: r });
    }
  });

  if (preparedRows.length === 0) return 0;

  let tagsCount = 0;
  for (const row of preparedRows) {
    if (row.fullWidthText) {
      tagsCount += countRedactionTagsInText(row.fullWidthText);
    } else {
      for (const cell of row.cells) {
        if (cell) tagsCount += countRedactionTagsInText(cell);
      }
    }
  }

  // Remove colunas totalmente vazias antes de dividir em faixas horizontais
  const rawMaxCol = preparedRows.reduce((m, r) => Math.max(m, r.cells.length), 0);
  const activeCols: number[] = [];
  for (let c = 0; c < rawMaxCol; c++) {
    if (preparedRows.some((r) => !r.fullWidthText && (r.cells[c] ?? '').trim().length > 0)) {
      activeCols.push(c);
    }
  }

  const compactedRows: SheetPdfRow[] = preparedRows.map((r) =>
    r.fullWidthText
      ? r
      : { cells: activeCols.map((ci) => r.cells[ci] ?? '') }
  );

  const maxCol = activeCols.length;
  const pageWidth = PageSizes.A4[1]; // 841.89 (Paisagem)
  const pageHeight = PageSizes.A4[0]; // 595.28
  const marginX = 32;
  const marginTop = 44;
  const marginBottom = 42;
  const usableWidth = pageWidth - marginX * 2;
  const maxColsPerStrip = 6; // Mantém planilhas largas (ex.: 20 colunas) 100% legíveis

  // Divide colunas ativas em faixas horizontais (repetindo a coluna 0 como identificador)
  const strips: number[][] = [];
  if (maxCol === 0) {
    strips.push([]);
  } else if (maxCol <= maxColsPerStrip) {
    strips.push(Array.from({ length: maxCol }, (_, i) => i));
  } else {
    for (let start = 1; start < maxCol; start += maxColsPerStrip - 1) {
      const strip = [0];
      for (let c = start; c < Math.min(maxCol, start + maxColsPerStrip - 1); c++) {
        strip.push(c);
      }
      strips.push(strip);
    }
  }

  const firstRowIsTabularHeader = !compactedRows[0].fullWidthText && maxCol > 0;
  const headerRow = firstRowIsTabularHeader ? compactedRows[0].cells : null;
  const bodyRows = firstRowIsTabularHeader ? compactedRows.slice(1) : compactedRows;

  strips.forEach((colIndices, stripIdx) => {
    const colWidth = colIndices.length > 0 ? usableWidth / colIndices.length : usableWidth;
    const fontSize = 7.5;
    const lineHeight = 9.5;
    const cellPad = 3.5;

    let page = pdfDoc.addPage([pageWidth, pageHeight]);
    let y = pageHeight - marginTop;

    const drawSheetHeader = () => {
      const stripNote = strips.length > 1 ? ` (Bloco ${stripIdx + 1}/${strips.length})` : '';
      page.drawText(sanitizeWinAnsi(`Aba: ${sheetName}${stripNote}`), {
        x: marginX,
        y: y + 8,
        size: 10,
        font: fontBold,
        color: rgb(0.12, 0.31, 0.47),
      });
      y -= 6;

      if (headerRow && colIndices.length > 0) {
        // Cabeçalho azul institucional (#1F4E78)
        const hdrWrapped = colIndices.map((ci) =>
          wrapText(headerRow[ci] ?? '', fontBold, fontSize, colWidth - cellPad * 2)
        );
        const hdrMaxLines = Math.max(1, ...hdrWrapped.map((l) => l.length));
        const hdrH = hdrMaxLines * lineHeight + cellPad * 2;

        page.drawRectangle({
          x: marginX,
          y: y - hdrH,
          width: usableWidth,
          height: hdrH,
          color: rgb(0.12, 0.31, 0.47),
        });

        colIndices.forEach((_, idx) => {
          const x = marginX + idx * colWidth;
          hdrWrapped[idx].forEach((line, li) => {
            page.drawText(line, {
              x: x + cellPad,
              y: y - cellPad - (li + 1) * lineHeight + 2,
              size: fontSize,
              font: fontBold,
              color: rgb(1, 1, 1),
            });
          });
        });
        y -= hdrH;
      }
    };

    drawSheetHeader();

    bodyRows.forEach((rowObj, rIdx) => {
      // Linhas mescladas de ponta a ponta (títulos de bloco ou justificativas longas):
      // renderiza como parágrafo corrido na largura total da página (apenas no Bloco 1)
      if (rowObj.fullWidthText) {
        if (stripIdx > 0) return;
        const isShortBanner = rowObj.fullWidthText.length <= 110 && !rowObj.fullWidthText.includes('\n');
        const fwFont = isShortBanner ? fontBold : font;
        const fwSize = isShortBanner ? 8.5 : 8;
        const fwLineH = isShortBanner ? 11.5 : 10.8;
        const fwPad = 5;
        const allLines = wrapText(rowObj.fullWidthText, fwFont, fwSize, usableWidth - fwPad * 2);

        // Pagina automaticamente blocos narrativos longos sem truncar
        let cursor = 0;
        while (cursor < allLines.length) {
          const maxFitLines = Math.max(1, Math.floor((y - marginBottom - fwPad * 2) / fwLineH));
          if (y - (fwLineH + fwPad * 2) < marginBottom) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - marginTop;
            drawSheetHeader();
            continue;
          }
          const chunk = allLines.slice(cursor, cursor + maxFitLines);
          const boxH = chunk.length * fwLineH + fwPad * 2;
          page.drawRectangle({
            x: marginX,
            y: y - boxH,
            width: usableWidth,
            height: boxH,
            color: isShortBanner ? rgb(0.91, 0.94, 0.97) : rgb(0.985, 0.987, 0.992),
            borderColor: rgb(0.8, 0.84, 0.89),
            borderWidth: 0.45,
          });
          chunk.forEach((line, li) => {
            page.drawText(line, {
              x: marginX + fwPad,
              y: y - fwPad - (li + 1) * fwLineH + 2.5,
              size: fwSize,
              font: fwFont,
              color: isShortBanner ? rgb(0.12, 0.31, 0.47) : rgb(0.12, 0.12, 0.12),
            });
          });
          y -= boxH;
          cursor += chunk.length;
        }
        return;
      }

      if (colIndices.length === 0) return;

      const rowVals = rowObj.cells;
      const wrappedCells = colIndices.map((ci) =>
        wrapText(rowVals[ci] ?? '', font, fontSize, colWidth - cellPad * 2).slice(0, 10)
      );
      const maxLines = Math.max(1, ...wrappedCells.map((l) => l.length));
      const rowH = maxLines * lineHeight + cellPad * 2;

      if (y - rowH < marginBottom) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        y = pageHeight - marginTop;
        drawSheetHeader();
      }

      if (rIdx % 2 === 1) {
        page.drawRectangle({
          x: marginX,
          y: y - rowH,
          width: usableWidth,
          height: rowH,
          color: rgb(0.95, 0.96, 0.98),
        });
      }

      page.drawRectangle({
        x: marginX,
        y: y - rowH,
        width: usableWidth,
        height: rowH,
        borderColor: rgb(0.84, 0.86, 0.9),
        borderWidth: 0.4,
      });

      colIndices.forEach((_, idx) => {
        const x = marginX + idx * colWidth;
        wrappedCells[idx].forEach((line, li) => {
          page.drawText(line, {
            x: x + cellPad,
            y: y - cellPad - (li + 1) * lineHeight + 2,
            size: fontSize,
            font,
            color: rgb(0.1, 0.1, 0.1),
          });
        });
      });
      y -= rowH;
    });
  });

  return tagsCount;
}

function pdfColLettersToNumber(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n;
}

function pdfColNumberToLetters(col: number): string {
  let n = col;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildPdfSheetMergeIndex(ws: ExcelJS.Worksheet): {
  slaveAddresses: Set<string>;
  masterSpanByAddress: Map<string, number>;
} {
  const slaveAddresses = new Set<string>();
  const masterSpanByAddress = new Map<string, number>();
  const rawMerges = ((ws.model as { merges?: string[] } | undefined)?.merges ?? []) as string[];
  for (const range of rawMerges) {
    const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i.exec(range.trim());
    if (!m) continue;
    const c1 = pdfColLettersToNumber(m[1].toUpperCase());
    const r1 = Number(m[2]);
    const c2 = pdfColLettersToNumber(m[3].toUpperCase());
    const r2 = Number(m[4]);
    const startCol = Math.min(c1, c2);
    const endCol = Math.max(c1, c2);
    const startRow = Math.min(r1, r2);
    const endRow = Math.max(r1, r2);
    const masterAddr = `${pdfColNumberToLetters(startCol)}${startRow}`;
    masterSpanByAddress.set(masterAddr, Math.max(1, endCol - startCol + 1));
    for (let r = startRow; r <= endRow; r++) {
      for (let c = startCol; c <= endCol; c++) {
        if (r === startRow && c === startCol) continue;
        slaveAddresses.add(`${pdfColNumberToLetters(c)}${r}`);
      }
    }
  }
  return { slaveAddresses, masterSpanByAddress };
}

function createPdfExcelWorkbook(): ExcelJS.Workbook {
  const mod = ExcelJS as typeof ExcelJS & { default?: typeof ExcelJS };
  const WorkbookCtor = mod.Workbook ?? mod.default?.Workbook;
  if (!WorkbookCtor) {
    throw new Error('Não foi possível inicializar ExcelJS.Workbook para exportação em PDF.');
  }
  return new WorkbookCtor();
}

async function renderXlsxToPdf(
  pdfDoc: PDFDocument,
  buffer: ArrayBuffer,
  font: PDFFont,
  fontBold: PDFFont
): Promise<number> {
  const wb = createPdfExcelWorkbook();
  await wb.xlsx.load(buffer);

  let totalTags = 0;
  wb.eachSheet((ws) => {
    const mergeIndex = buildPdfSheetMergeIndex(ws);
    const rows: string[][] = [];
    const fullWidthRowIndices = new Set<number>();

    ws.eachRow({ includeEmpty: false }, (row) => {
      // Conta o alcance horizontal (colunas) de cada célula mestre nesta linha
      const spanByMasterAddr = new Map<string, number>();
      row.eachCell({ includeEmpty: true }, (cell) => {
        const mAddr = cell.isMerged && cell.master ? cell.master.address : cell.address;
        spanByMasterAddr.set(mAddr, (spanByMasterAddr.get(mAddr) ?? 0) + 1);
      });

      const vals: string[] = [];
      let nonEmptyMasterCount = 0;
      let singleMasterSpan = 1;
      let singleMasterText = '';

      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const addrUpper = cell.address.toUpperCase();
        // SEMPRE ignora células escravas de faixas mescladas em QUALQUER planilha .xlsx
        if (
          mergeIndex.slaveAddresses.has(addrUpper) ||
          (cell.isMerged &&
            cell.master &&
            (cell.master !== cell || cell.master.address !== cell.address))
        ) {
          vals[colNumber - 1] = '';
          return;
        }
        const text = formatExcelCellValue(cell.value).trim();
        vals[colNumber - 1] = text;
        if (text.length > 0) {
          nonEmptyMasterCount++;
          singleMasterSpan = Math.max(
            spanByMasterAddr.get(cell.address) ?? 1,
            mergeIndex.masterSpanByAddress.get(addrUpper) ?? 1
          );
          singleMasterText = text;
        }
      });

      if (nonEmptyMasterCount > 0) {
        const rowIdx = rows.length;
        rows.push(vals);
        // Linha com 1 única célula mestre mesclada em >= 3 colunas (ex.: 59 OBJETO E JUSTIFICATIVA) ou parágrafo longo (>= 90 chars)
        if (nonEmptyMasterCount === 1 && (singleMasterSpan >= 3 || singleMasterText.length >= 90)) {
          fullWidthRowIndices.add(rowIdx);
        }
      }
    });

    totalTags += renderSheetMatrixToPdf(
      pdfDoc,
      ws.name,
      rows,
      font,
      fontBold,
      fullWidthRowIndices
    );
  });
  return totalTags;
}

// ---------------------------------------------------------------------------
// 3. RENDERIZADOR DE DOCUMENTOS DE TEXTO (.docx / .odt) EM A4 RETRATO
// ---------------------------------------------------------------------------

type FlowBlock =
  | { kind: 'paragraph'; text: string; isHeading?: boolean }
  | { kind: 'table'; rows: string[][] };

function countRedactionTagsInFlowBlocks(blocks: FlowBlock[]): number {
  let total = 0;
  for (const block of blocks) {
    if (block.kind === 'paragraph') {
      if (block.text) total += countRedactionTagsInText(block.text);
    } else if (block.kind === 'table') {
      for (const row of block.rows) {
        for (const cell of row) {
          if (cell) total += countRedactionTagsInText(cell);
        }
      }
    }
  }
  return total;
}

function renderFlowBlocksToPdf(
  pdfDoc: PDFDocument,
  blocks: FlowBlock[],
  font: PDFFont,
  fontBold: PDFFont
): number {
  const [pageWidth, pageHeight] = PageSizes.A4;
  const marginX = 48;
  const marginTop = 52;
  const marginBottom = 46;
  const usableWidth = pageWidth - marginX * 2;
  const maxPageBodyH = pageHeight - marginTop - marginBottom;

  let tagsCount = 0;
  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - marginTop;

  const ensureSpace = (needed: number) => {
    if (y - needed < marginBottom) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - marginTop;
    }
  };

  // Fallback seguro linha-a-linha usado caso qualquer bloco/tabela anômala lance exceção
  const renderPlainLinesFallback = (rawLines: string[], fontSize = 9, lineHeight = 12.5): number => {
    let fallbackTags = 0;
    for (const rawLine of rawLines) {
      const cleaned = sanitizeWinAnsi(rawLine).trim();
      if (!cleaned) continue;
      fallbackTags += countRedactionTagsInText(cleaned);
      const wrapped = wrapText(cleaned, font, fontSize, usableWidth);
      for (const line of wrapped) {
        ensureSpace(lineHeight);
        if (line.length > 0) {
          page.drawText(line, {
            x: marginX,
            y: y - fontSize,
            size: fontSize,
            font,
            color: rgb(0.12, 0.12, 0.12),
          });
        }
        y -= lineHeight;
      }
    }
    y -= 4;
    return fallbackTags;
  };

  for (const block of blocks) {
    if (block.kind === 'paragraph') {
      const txt = block.text.trim();
      if (!txt) {
        y -= 6;
        continue;
      }
      try {
        const isHeading = Boolean(block.isHeading);
        const useFont = isHeading ? fontBold : font;
        const fontSize = isHeading ? 11.5 : 9.5;
        const lineHeight = isHeading ? 15.5 : 13.2;
        const lines = wrapText(txt, useFont, fontSize, usableWidth);

        if (isHeading) {
          ensureSpace(lineHeight * 2 + 6);
          y -= 4;
        }

        for (const line of lines) {
          ensureSpace(lineHeight);
          if (line.length > 0) {
            page.drawText(line, {
              x: marginX,
              y: y - fontSize,
              size: fontSize,
              font: useFont,
              color: isHeading ? rgb(0.12, 0.31, 0.47) : rgb(0.12, 0.12, 0.12),
            });
          }
          y -= lineHeight;
        }
        y -= isHeading ? 5 : 4;
        tagsCount += countRedactionTagsInText(txt);
      } catch {
        tagsCount += renderPlainLinesFallback([txt]);
      }
    } else if (block.kind === 'table') {
      const nonEmptyRows = block.rows.filter((r) => r.some((c) => c && c.trim().length > 0));
      if (nonEmptyRows.length === 0) continue;

      try {
        // Remover colunas totalmente vazias (comum em formulários Word/HTML com células espaçadoras)
        const rawColCount = Math.max(1, ...nonEmptyRows.map((r) => r.length));
        const activeCols: number[] = [];
        for (let ci = 0; ci < rawColCount; ci++) {
          if (nonEmptyRows.some((r) => (r[ci] ?? '').trim().length > 0)) {
            activeCols.push(ci);
          }
        }
        if (activeCols.length === 0) continue;

        const compactedRows = nonEmptyRows.map((r) => activeCols.map((ci) => r[ci] ?? ''));
        const colCount = activeCols.length;

        // Tabelas com excesso de colunas (> 8) são achatadas linha a linha para preservar legibilidade total
        if (colCount > 8) {
          const flatLines = compactedRows
            .map((r) => r.map((c) => c.trim()).filter(Boolean).join(' | '))
            .filter(Boolean);
          tagsCount += renderPlainLinesFallback(flatLines, 8.5, 11.5);
          continue;
        }

        const colWidth = usableWidth / colCount;
        const fontSize = colCount >= 5 ? 7.5 : 8.5;
        const lineHeight = fontSize + 2.5;
        const cellPad = 4;
        const innerCellWidth = Math.max(24, colWidth - cellPad * 2);

        y -= 3;
        compactedRows.forEach((rowCells, rIdx) => {
          const isHeaderRow = rIdx === 0 && colCount >= 3;
          const rowFont = isHeaderRow ? fontBold : font;
          // NUNCA truncar células longas (ex.: subtabelas achatadas ou seções narrativas de formulários MEC)
          const wrapped = Array.from({ length: colCount }, (_, ci) => {
            const cellFont = !isHeaderRow && colCount === 2 && ci === 0 ? fontBold : rowFont;
            return wrapText(rowCells[ci] ?? '', cellFont, fontSize, innerCellWidth);
          });
          const maxLines = Math.max(1, ...wrapped.map((l) => l.length));
          const fullRowH = maxLines * lineHeight + cellPad * 2;

          // Se a linha cabe inteira na página, evita quebrá-la sem necessidade
          if (fullRowH <= maxPageBodyH - 4 && y - fullRowH < marginBottom) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - marginTop;
          }

          // Pagina automaticamente linhas altas (ex.: células com tabelas aninhadas) sem cortar nenhuma linha
          let lineCursor = 0;
          while (lineCursor < maxLines) {
            const availH = y - marginBottom - cellPad * 2 - 2;
            let fitLines = Math.floor(availH / lineHeight);
            if (fitLines < 1) {
              page = pdfDoc.addPage([pageWidth, pageHeight]);
              y = pageHeight - marginTop;
              fitLines = Math.max(1, Math.floor((maxPageBodyH - cellPad * 2 - 2) / lineHeight));
            }
            const chunkLines = Math.min(fitLines, maxLines - lineCursor);
            const sliceH = chunkLines * lineHeight + cellPad * 2;

            if (isHeaderRow && lineCursor === 0) {
              page.drawRectangle({
                x: marginX,
                y: y - sliceH,
                width: usableWidth,
                height: sliceH,
                color: rgb(0.12, 0.31, 0.47),
              });
            } else if (rIdx % 2 === 1) {
              page.drawRectangle({
                x: marginX,
                y: y - sliceH,
                width: usableWidth,
                height: sliceH,
                color: rgb(0.96, 0.96, 0.98),
              });
            }

            // Borda externa e divisórias verticais
            page.drawRectangle({
              x: marginX,
              y: y - sliceH,
              width: usableWidth,
              height: sliceH,
              borderColor: rgb(0.82, 0.84, 0.88),
              borderWidth: 0.45,
            });

            for (let ci = 1; ci < colCount; ci++) {
              const vx = marginX + ci * colWidth;
              page.drawLine({
                start: { x: vx, y },
                end: { x: vx, y: y - sliceH },
                thickness: 0.35,
                color: rgb(0.85, 0.87, 0.9),
              });
            }

            for (let ci = 0; ci < colCount; ci++) {
              const x = marginX + ci * colWidth;
              const cellFont = !isHeaderRow && colCount === 2 && ci === 0 ? fontBold : rowFont;
              const cellColor = isHeaderRow && lineCursor === 0 ? rgb(1, 1, 1) : rgb(0.12, 0.12, 0.12);
              const slice = wrapped[ci].slice(lineCursor, lineCursor + chunkLines);
              slice.forEach((line, li) => {
                if (line.length > 0) {
                  page.drawText(line, {
                    x: x + cellPad,
                    y: y - cellPad - (li + 1) * lineHeight + 2,
                    size: fontSize,
                    font: cellFont,
                    color: cellColor,
                  });
                }
              });
            }

            y -= sliceH;
            lineCursor += chunkLines;
          }
        });
        y -= 8;

        for (const r of compactedRows) {
          for (const c of r) {
            if (c) tagsCount += countRedactionTagsInText(c);
          }
        }
      } catch {
        // Isolamento de erro: tabela anômala cai para renderização em texto simples linha a linha
        const fallbackLines = nonEmptyRows
          .map((r) => r.map((c) => (c ?? '').trim()).filter(Boolean).join(' | '))
          .filter(Boolean);
        tagsCount += renderPlainLinesFallback(fallbackLines, 8.5, 11.5);
      }
    }
  }
  return tagsCount;
}

const DOCX_SKIP_LOCAL_NAMES = new Set([
  'del',
  'moveFrom',
  'pPr',
  'rPr',
  'tblPr',
  'tblGrid',
  'trPr',
  'tcPr',
  'sdtPr',
  'sdtEndPr',
  'sectPr',
  'bookmarkStart',
  'bookmarkEnd',
  'commentRangeStart',
  'commentRangeEnd',
  'proofErr',
  'instrText',
  'fldData',
  'binData',
]);

function stripDeletedWordXml(xml: string): string {
  return xml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/gi, '')
    .replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/gi, '');
}

/**
 * Resolve blocos `<mc:AlternateContent>` mantendo apenas `<mc:Choice>` (quando possui conteúdo
 * textual/estrutural) ou, na sua ausência, `<mc:Fallback>`, evitando duplicar caixas de texto.
 */
function resolveAlternateContentXml(xml: string): string {
  if (!/<mc:AlternateContent\b/i.test(xml)) return xml;
  const blocks = extractBalancedElements(xml, 'mc:AlternateContent', true);
  if (blocks.length === 0) return xml;

  let out = '';
  let cursor = 0;
  for (const blk of blocks) {
    out += xml.slice(cursor, blk.start);
    const choices = extractBalancedElements(blk.inner, 'mc:Choice', true);
    const fallbacks = extractBalancedElements(blk.inner, 'mc:Fallback', true);
    const choiceInner = choices[0]?.inner ?? '';
    const fallbackInner = fallbacks[0]?.inner ?? '';
    const choiceHasContent =
      choiceInner.length > 0 && /<w:t\b[^>]*>[^<]*\S[^<]*<\/w:t>/i.test(choiceInner);
    const chosen = choiceHasContent ? choiceInner : fallbackInner || choiceInner;
    out += resolveAlternateContentXml(chosen);
    cursor = blk.end;
  }
  out += xml.slice(cursor);
  return out;
}

function stripTxbxContentXml(xml: string): string {
  if (!/<w:txbxContent\b/i.test(xml)) return xml;
  const boxes = extractBalancedElements(xml, 'w:txbxContent', true);
  if (boxes.length === 0) return xml;
  let out = '';
  let cursor = 0;
  for (const box of boxes) {
    out += xml.slice(cursor, box.start);
    cursor = box.end;
  }
  out += xml.slice(cursor);
  return out;
}

function extractWordXmlParagraphText(pXml: string): string {
  const cleaned = stripTxbxContentXml(stripDeletedWordXml(pXml))
    .replace(/<w:tab\b[^>]*\/>/gi, ' ')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/gi, '\n');
  let out = '';
  const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gi;
  let m: RegExpExecArray | null;
  while ((m = tRe.exec(cleaned)) !== null) {
    out += decodeXmlEntities(m[1]);
  }
  return out;
}

function flattenXmlNestedTable(tblInner: string): string {
  const trs = extractBalancedElements(tblInner, 'w:tr', true);
  const lines: string[] = [];
  for (const tr of trs) {
    const tcs = extractBalancedElements(tr.inner, 'w:tc', true);
    const cellTexts = tcs
      .map((tc) => extractXmlCellText(tc.inner).trim())
      .filter(Boolean);
    if (cellTexts.length > 0) {
      lines.push(cellTexts.join(' | '));
    }
  }
  return lines.join('\n');
}

function extractXmlCellText(tcInner: string): string {
  const nestedTables = extractBalancedElements(tcInner, 'w:tbl', true);
  const cellParas = extractBalancedElements(tcInner, 'w:p', true);

  const cellParaTxbxRanges: Array<{ start: number; end: number }> = [];
  for (const cp of cellParas) {
    if (nestedTables.some((nt) => cp.start >= nt.start && cp.end <= nt.end)) continue;
    if (/<w:txbxContent\b/i.test(cp.inner)) {
      const innerAbsOffset = cp.start + cp.openTag.length;
      const boxes = extractBalancedElements(cp.inner, 'w:txbxContent', true);
      for (const box of boxes) {
        cellParaTxbxRanges.push({
          start: innerAbsOffset + box.start,
          end: innerAbsOffset + box.end,
        });
      }
    }
  }

  const pieces: Array<{ start: number; text: string }> = [];

  for (const nt of nestedTables) {
    if (cellParaTxbxRanges.some((r) => nt.start >= r.start && nt.end <= r.end)) continue;
    const flat = flattenXmlNestedTable(nt.inner).trim();
    if (flat) pieces.push({ start: nt.start, text: flat });
  }

  for (const cp of cellParas) {
    if (nestedTables.some((nt) => cp.start >= nt.start && cp.end <= nt.end)) continue;
    const ownText = extractWordXmlParagraphText(cp.inner).trim();
    if (ownText) pieces.push({ start: cp.start, text: ownText });

    // Caixas de texto (<w:txbxContent>) embutidas dentro de parágrafo de célula
    const boxes = extractBalancedElements(cp.inner, 'w:txbxContent', true);
    for (const box of boxes) {
      const boxText = extractXmlCellText(box.inner).trim();
      if (boxText) pieces.push({ start: cp.start + cp.openTag.length + box.start, text: boxText });
    }
  }

  pieces.sort((a, b) => a.start - b.start);
  return pieces.map((p) => p.text).join('\n');
}

function parseDocxContainerXmlFallback(containerInner: string): FlowBlock[] {
  const allTables = extractBalancedElements(containerInner, 'w:tbl', true);
  const allParas = extractBalancedElements(containerInner, 'w:p', true);

  // Parágrafos de nível superior podem conter <w:txbxContent> com tabelas internas;
  // essas subtabelas são processadas na ordem do parágrafo-âncora para não duplicar.
  const paraTxbxRanges: Array<{ start: number; end: number }> = [];
  for (const p of allParas) {
    if (allTables.some((t) => p.start >= t.start && p.end <= t.end)) continue;
    if (/<w:txbxContent\b/i.test(p.inner)) {
      const innerAbsOffset = p.start + p.openTag.length;
      const boxes = extractBalancedElements(p.inner, 'w:txbxContent', true);
      for (const box of boxes) {
        paraTxbxRanges.push({
          start: innerAbsOffset + box.start,
          end: innerAbsOffset + box.end,
        });
      }
    }
  }

  const items: Array<{ start: number; blocks: FlowBlock[] }> = [];

  for (const tbl of allTables) {
    const insideParaTxbx = paraTxbxRanges.some((r) => tbl.start >= r.start && tbl.end <= r.end);
    if (insideParaTxbx) continue;

    const trs = extractBalancedElements(tbl.inner, 'w:tr', true);
    const rows: string[][] = [];
    for (const tr of trs) {
      const tcs = extractBalancedElements(tr.inner, 'w:tc', true);
      const cells = tcs.map((tc) => extractXmlCellText(tc.inner));
      if (cells.some((c) => c.trim().length > 0)) rows.push(cells);
    }
    if (rows.length > 0) {
      items.push({ start: tbl.start, blocks: [{ kind: 'table', rows }] });
    }
  }

  for (const p of allParas) {
    const insideTable = allTables.some((t) => p.start >= t.start && p.end <= t.end);
    if (insideTable) continue;

    const pBlocks: FlowBlock[] = [];
    const ownText = extractWordXmlParagraphText(p.inner);
    const isHeading = /<w:pStyle\b[^>]*w:val="(?:Heading|T[ií]tulo|Title)/i.test(p.inner);
    const boxes = extractBalancedElements(p.inner, 'w:txbxContent', true);
    if (ownText.trim().length > 0 || boxes.length === 0) {
      pBlocks.push({ kind: 'paragraph', text: ownText, isHeading });
    }
    for (const box of boxes) {
      const nestedBlocks = parseDocxContainerXmlFallback(box.inner);
      pBlocks.push(...nestedBlocks);
    }
    if (pBlocks.length > 0) {
      items.push({ start: p.start, blocks: pBlocks });
    }
  }

  items.sort((a, b) => a.start - b.start);
  return items.flatMap((i) => i.blocks);
}

/**
 * Conta o total real de etiquetas `[OCULTADO:` / `[LISTA OCULTADA:` em `word/document.xml`
 * (reconstruindo os `<w:t>` de cada `<w:p>` em todo o documento — incluindo tabelas aninhadas,
 * `<w:sdt>`, `<w:customXml>`, `<w:smartTag>`, `<w:ins>` e `<w:txbxContent>`, sem duplicar
 * `<mc:Choice>` + `<mc:Fallback>`).
 */
export function countRedactionTagsInDocxXml(docXml: string): number {
  const normalized = resolveAlternateContentXml(stripDeletedWordXml(docXml));
  const bodyMatch = normalized.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  const bodyInner = bodyMatch ? bodyMatch[1] : normalized;
  const allParas = extractBalancedElements(bodyInner, 'w:p', false);
  let total = 0;
  for (const p of allParas) {
    const txt = extractWordXmlParagraphText(p.inner);
    if (txt) total += countRedactionTagsInText(txt);
  }
  return total;
}

/**
 * Extração textual completa de emergência: percorre todos os `<w:p>` do `word/document.xml`
 * (inclusive dentro de tabelas aninhadas, `<w:sdt>`, `<w:customXml>` e `<w:txbxContent>`)
 * preservando a ordem de leitura, acionada automaticamente caso a extração estruturada perca
 * qualquer etiqueta de tarjamento.
 */
function extractAllDocxParagraphsFallback(docXml: string): FlowBlock[] {
  const normalized = resolveAlternateContentXml(stripDeletedWordXml(docXml));
  const bodyMatch = normalized.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  const bodyInner = bodyMatch ? bodyMatch[1] : normalized;
  const allParas = extractBalancedElements(bodyInner, 'w:p', false);
  allParas.sort((a, b) => a.start - b.start);

  const blocks: FlowBlock[] = [];
  for (const p of allParas) {
    const text = extractWordXmlParagraphText(p.inner).trim();
    if (!text) continue;
    const isHeading = /<w:pStyle\b[^>]*w:val="(?:Heading|T[ií]tulo|Title)/i.test(p.inner);
    blocks.push({ kind: 'paragraph', text, isHeading });
  }
  return blocks;
}

export function parseDocxFlowBlocks(docXml: string): FlowBlock[] {
  // Usar DOMParser no navegador quando disponível; fallback XML balanceado determinístico para Node.js
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(docXml, 'application/xml');
    const parseErr = xmlDoc.getElementsByTagName('parsererror')[0];
    const body = !parseErr ? xmlDoc.getElementsByTagNameNS('*', 'body')[0] : undefined;

    if (body) {
      const blocks: FlowBlock[] = [];

      const elementHasDocxTextOrBlocks = (el: Element): boolean => {
        if (DOCX_SKIP_LOCAL_NAMES.has(el.localName)) return false;
        if (el.localName === 't' && (el.textContent ?? '').trim().length > 0) return true;
        for (let i = 0; i < el.childNodes.length; i++) {
          const ch = el.childNodes[i];
          if (ch.nodeType === 1 && elementHasDocxTextOrBlocks(ch as Element)) return true;
        }
        return false;
      };

      const pickAlternateContentBranch = (acEl: Element): Element | null => {
        let choiceEl: Element | null = null;
        let fallbackEl: Element | null = null;
        for (let i = 0; i < acEl.childNodes.length; i++) {
          const ch = acEl.childNodes[i];
          if (ch.nodeType !== 1) continue;
          const el = ch as Element;
          if (el.localName === 'Choice' && !choiceEl) choiceEl = el;
          else if (el.localName === 'Fallback' && !fallbackEl) fallbackEl = el;
        }
        if (choiceEl && elementHasDocxTextOrBlocks(choiceEl)) return choiceEl;
        return fallbackEl ?? choiceEl;
      };

      const extractParagraphOwnText = (pEl: Element): string => {
        let out = '';
        const walk = (el: Element) => {
          const ln = el.localName;
          if (DOCX_SKIP_LOCAL_NAMES.has(ln) || ln === 'txbxContent') return;
          if (ln === 'AlternateContent') {
            const branch = pickAlternateContentBranch(el);
            if (branch) walk(branch);
            return;
          }
          if (ln === 't') {
            out += el.textContent ?? '';
            return;
          }
          if (ln === 'tab') {
            out += ' ';
            return;
          }
          if (ln === 'br' || ln === 'cr') {
            out += '\n';
            return;
          }
          for (let i = 0; i < el.childNodes.length; i++) {
            const ch = el.childNodes[i];
            if (ch.nodeType === 1) walk(ch as Element);
          }
        };
        walk(pEl);
        return out;
      };

      const collectEmbeddedTxbxContents = (rootEl: Element, out: Element[]) => {
        for (let i = 0; i < rootEl.childNodes.length; i++) {
          const ch = rootEl.childNodes[i];
          if (ch.nodeType !== 1) continue;
          const el = ch as Element;
          const ln = el.localName;
          if (DOCX_SKIP_LOCAL_NAMES.has(ln)) continue;
          if (ln === 'AlternateContent') {
            const branch = pickAlternateContentBranch(el);
            if (branch) collectEmbeddedTxbxContents(branch, out);
            continue;
          }
          if (ln === 'txbxContent') {
            out.push(el);
            continue;
          }
          collectEmbeddedTxbxContents(el, out);
        }
      };

      const isParagraphHeading = (pEl: Element): boolean => {
        for (let i = 0; i < pEl.childNodes.length; i++) {
          const ch = pEl.childNodes[i];
          if (ch.nodeType === 1 && (ch as Element).localName === 'pPr') {
            const pStyle = (ch as Element).getElementsByTagNameNS('*', 'pStyle')[0];
            const styleVal = pStyle?.getAttribute('w:val') ?? pStyle?.getAttribute('val') ?? '';
            return /^(?:heading|t[íi]tulo|title)/i.test(styleVal);
          }
        }
        return false;
      };

      const collectDirectTableChildren = (
        container: Element,
        targetLocalName: 'tr' | 'tc',
        out: Element[]
      ) => {
        for (let i = 0; i < container.childNodes.length; i++) {
          const ch = container.childNodes[i];
          if (ch.nodeType !== 1) continue;
          const el = ch as Element;
          const ln = el.localName;
          if (DOCX_SKIP_LOCAL_NAMES.has(ln) || ln === 'tbl') continue;
          if (ln === 'AlternateContent') {
            const branch = pickAlternateContentBranch(el);
            if (branch) collectDirectTableChildren(branch, targetLocalName, out);
            continue;
          }
          if (ln === targetLocalName) {
            out.push(el);
            continue;
          }
          // Desembrulha contêineres intermediários (sdt, sdtContent, customXml, smartTag, ins)
          collectDirectTableChildren(el, targetLocalName, out);
        }
      };

      const extractDomCellLines = (container: Element, lines: string[]) => {
        for (let i = 0; i < container.childNodes.length; i++) {
          const ch = container.childNodes[i];
          if (ch.nodeType !== 1) continue;
          const el = ch as Element;
          const ln = el.localName;
          if (DOCX_SKIP_LOCAL_NAMES.has(ln)) continue;
          if (ln === 'AlternateContent') {
            const branch = pickAlternateContentBranch(el);
            if (branch) extractDomCellLines(branch, lines);
            continue;
          }
          if (ln === 'p') {
            const pt = extractParagraphOwnText(el).trim();
            if (pt) lines.push(pt);
            const txbxs: Element[] = [];
            collectEmbeddedTxbxContents(el, txbxs);
            for (const tb of txbxs) {
              extractDomCellLines(tb, lines);
            }
            continue;
          }
          if (ln === 'tbl') {
            // Achata tabela aninhada (<w:tbl> dentro de <w:tc>) em sublinhas legíveis
            const nestedRows = extractDomTableRows(el);
            for (const nr of nestedRows) {
              const joined = nr.map((c) => c.trim()).filter(Boolean).join(' | ');
              if (joined) lines.push(joined);
            }
            continue;
          }
          // Desembrulha contêineres intermediários (sdt, sdtContent, customXml, smartTag, ins, hyperlink, pict, drawing, txbxContent)
          extractDomCellLines(el, lines);
        }
      };

      const extractDomTableRows = (tblEl: Element): string[][] => {
        const rows: string[][] = [];
        const trNodes: Element[] = [];
        collectDirectTableChildren(tblEl, 'tr', trNodes);
        for (const tr of trNodes) {
          const tcNodes: Element[] = [];
          collectDirectTableChildren(tr, 'tc', tcNodes);
          const cells = tcNodes.map((tcEl) => {
            const cellLines: string[] = [];
            extractDomCellLines(tcEl, cellLines);
            return cellLines.join('\n');
          });
          if (cells.some((c) => c.trim().length > 0)) {
            rows.push(cells);
          }
        }
        return rows;
      };

      const walkContainerForBlocks = (container: Element) => {
        for (let i = 0; i < container.childNodes.length; i++) {
          const ch = container.childNodes[i];
          if (ch.nodeType !== 1) continue;
          const el = ch as Element;
          const ln = el.localName;
          if (DOCX_SKIP_LOCAL_NAMES.has(ln)) continue;

          if (ln === 'AlternateContent') {
            const branch = pickAlternateContentBranch(el);
            if (branch) walkContainerForBlocks(branch);
            continue;
          }

          if (ln === 'p') {
            const text = extractParagraphOwnText(el);
            const isHeading = isParagraphHeading(el);
            const txbxs: Element[] = [];
            collectEmbeddedTxbxContents(el, txbxs);
            if (text.trim().length > 0 || txbxs.length === 0) {
              blocks.push({ kind: 'paragraph', text, isHeading });
            }
            for (const tb of txbxs) {
              walkContainerForBlocks(tb);
            }
            continue;
          }

          if (ln === 'tbl') {
            const rows = extractDomTableRows(el);
            if (rows.length > 0) blocks.push({ kind: 'table', rows });
            continue;
          }

          // Travessia recursiva em contêineres intermediários (<w:sdt>, <w:sdtContent>,
          // <w:customXml>, <w:smartTag>, <w:ins>, <w:hyperlink>, <w:pict>, <w:drawing>, <w:txbxContent>)
          walkContainerForBlocks(el);
        }
      };

      walkContainerForBlocks(body);
      return blocks;
    }
  }

  // Fallback estrutural por XML balanceado (Node.js / testes / parsererror)
  const normalized = resolveAlternateContentXml(stripDeletedWordXml(docXml));
  const bodyMatch = normalized.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i);
  const bodyInner = bodyMatch ? bodyMatch[1] : normalized;
  return parseDocxContainerXmlFallback(bodyInner);
}

async function renderDocxToPdf(
  pdfDoc: PDFDocument,
  buffer: ArrayBuffer,
  font: PDFFont,
  fontBold: PDFFont
): Promise<number> {
  const zip = await JSZip.loadAsync(buffer);
  const docXml = await zip.file('word/document.xml')?.async('string');
  if (!docXml) throw new Error('word/document.xml não encontrado no .docx tarjado.');

  const sourceDocxTags = countRedactionTagsInDocxXml(docXml);
  let blocks = parseDocxFlowBlocks(docXml);
  const structuredBlockTags = countRedactionTagsInFlowBlocks(blocks);

  // Trava de integridade pré-renderização: se a árvore estruturada perder qualquer etiqueta do .docx,
  // aciona automaticamente a extração textual completa de todos os <w:p> (células, subtabelas e caixas de texto).
  if (sourceDocxTags > 0 && structuredBlockTags < sourceDocxTags) {
    const fallbackBlocks = extractAllDocxParagraphsFallback(docXml);
    const fallbackBlockTags = countRedactionTagsInFlowBlocks(fallbackBlocks);
    if (fallbackBlockTags > structuredBlockTags) {
      blocks = fallbackBlocks;
    }
  }

  const renderedTags = renderFlowBlocksToPdf(pdfDoc, blocks, font, fontBold);

  // Trava bloqueante pós-renderização: impede entregar PDF truncado ao usuário
  if (sourceDocxTags > 0 && renderedTags < sourceDocxTags) {
    throw new Error(
      `Erro de integridade na exportação PDF: truncamento detectado no .docx (${renderedTags} de ${sourceDocxTags} etiquetas tarjadas renderizadas no PDF).`
    );
  }

  return renderedTags;
}

// ---------------------------------------------------------------------------
// 4. RENDERIZADOR DE APRESENTAÇÕES (.pptx) EM 16:9 PAISAGEM (SLIDES + NOTAS)
// ---------------------------------------------------------------------------

function extractSlideParagraphs(xml: string): string[] {
  const paras = extractBalancedElements(xml, 'a:p', true);
  const out: string[] = [];
  for (const p of paras) {
    const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi;
    let m: RegExpExecArray | null;
    let line = '';
    while ((m = tRe.exec(p.inner)) !== null) {
      line += decodeXmlEntities(m[1]);
    }
    if (line.trim()) out.push(line.trim());
  }
  return out;
}

async function renderPptxToPdf(
  pdfDoc: PDFDocument,
  buffer: ArrayBuffer,
  font: PDFFont,
  fontBold: PDFFont
): Promise<number> {
  const zip = await JSZip.loadAsync(buffer);
  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] ?? '0', 10);
      return na - nb;
    });

  if (slidePaths.length === 0) return 0;

  let tagsCount = 0;

  // Formato widescreen 16:9 (720 x 405 pt)
  const pageWidth = 720;
  const pageHeight = 405;
  const marginX = 40;
  const marginBottom = 42;
  const usableWidth = pageWidth - marginX * 2;

  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const slideNum = parseInt(slidePath.match(/slide(\d+)\.xml/i)?.[1] ?? String(i + 1), 10);
    const slideXml = await zip.file(slidePath)!.async('string');
    const texts = extractSlideParagraphs(slideXml);
    for (const t of texts) tagsCount += countRedactionTagsInText(t);

    const notesPath = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    const notesXml = await zip.file(notesPath)?.async('string');
    const notesTexts = notesXml
      ? extractSlideParagraphs(notesXml).filter((t) => t !== String(slideNum))
      : [];
    for (const nt of notesTexts) tagsCount += countRedactionTagsInText(nt);

    let page = pdfDoc.addPage([pageWidth, pageHeight]);

    // Faixa superior institucional discreta
    page.drawRectangle({
      x: 0,
      y: pageHeight - 36,
      width: pageWidth,
      height: 36,
      color: rgb(0.12, 0.31, 0.47),
    });
    page.drawText(sanitizeWinAnsi(`Slide ${slideNum} de ${slidePaths.length}`), {
      x: marginX,
      y: pageHeight - 23,
      size: 10.5,
      font: fontBold,
      color: rgb(1, 1, 1),
    });

    let y = pageHeight - 56;
    const ensureSlideSpace = (needed: number) => {
      if (y - needed < marginBottom) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        page.drawRectangle({
          x: 0,
          y: pageHeight - 28,
          width: pageWidth,
          height: 28,
          color: rgb(0.12, 0.31, 0.47),
        });
        page.drawText(sanitizeWinAnsi(`Slide ${slideNum} (continuação)`), {
          x: marginX,
          y: pageHeight - 18,
          size: 9.5,
          font: fontBold,
          color: rgb(1, 1, 1),
        });
        y = pageHeight - 46;
      }
    };

    if (texts.length === 0) {
      page.drawText(sanitizeWinAnsi('(Slide predominantemente visual / gráfico)'), {
        x: marginX,
        y: y - 12,
        size: 10,
        font,
        color: rgb(0.45, 0.45, 0.45),
      });
    } else {
      texts.forEach((para, pIdx) => {
        const isTitle = pIdx === 0;
        const useFont = isTitle ? fontBold : font;
        const fontSize = isTitle ? 14 : 10.5;
        const lineHeight = isTitle ? 18.5 : 14.5;
        const prefix = isTitle ? '' : '• ';
        const lines = wrapText(`${prefix}${para}`, useFont, fontSize, usableWidth);
        for (const line of lines) {
          ensureSlideSpace(lineHeight);
          page.drawText(line, {
            x: marginX,
            y: y - fontSize,
            size: fontSize,
            font: useFont,
            color: isTitle ? rgb(0.12, 0.31, 0.47) : rgb(0.14, 0.14, 0.14),
          });
          y -= lineHeight;
        }
        y -= isTitle ? 8 : 4;
      });
    }

    if (notesTexts.length > 0) {
      ensureSlideSpace(28);
      y -= 6;
      page.drawLine({
        start: { x: marginX, y },
        end: { x: pageWidth - marginX, y },
        thickness: 0.5,
        color: rgb(0.82, 0.84, 0.88),
      });
      y -= 12;
      page.drawText(sanitizeWinAnsi('Notas do apresentador:'), {
        x: marginX,
        y,
        size: 8.5,
        font: fontBold,
        color: rgb(0.35, 0.35, 0.35),
      });
      y -= 11;
      for (const note of notesTexts) {
        const lines = wrapText(note, font, 8.5, usableWidth);
        for (const line of lines) {
          ensureSlideSpace(11.5);
          page.drawText(line, {
            x: marginX,
            y,
            size: 8.5,
            font,
            color: rgb(0.32, 0.32, 0.32),
          });
          y -= 11.5;
        }
      }
    }
  }
  return tagsCount;
}

// ---------------------------------------------------------------------------
// 5. RENDERIZADOR DE CSV/TSV EM A4 PAISAGEM
// ---------------------------------------------------------------------------

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/)[0] ?? '';
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const semiCount = (firstLine.match(/;/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const delim =
    tabCount >= semiCount && tabCount >= commaCount && tabCount > 0
      ? '\t'
      : semiCount >= commaCount && semiCount > 0
        ? ';'
        : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function renderCsvToPdf(
  pdfDoc: PDFDocument,
  buffer: ArrayBuffer,
  fileName: string,
  font: PDFFont,
  fontBold: PDFFont
): number {
  const text = new TextDecoder('utf-8').decode(new Uint8Array(buffer));
  const rows = parseCsvRows(text);
  return renderSheetMatrixToPdf(pdfDoc, fileName, rows, font, fontBold);
}

// ---------------------------------------------------------------------------
// 6. RENDERIZADOR DE OPENDOCUMENT (.ods / .odt / .odp)
// ---------------------------------------------------------------------------

function extractOdfPlainText(xmlFragment: string): string {
  const cleaned = xmlFragment
    .replace(/<text:tracked-changes\b[^>]*>[\s\S]*?<\/text:tracked-changes>/gi, '')
    .replace(/<office:annotation\b[^>]*>[\s\S]*?<\/office:annotation>/gi, '')
    .replace(/<text:tab\b[^>]*\/>/gi, ' ')
    .replace(/<text:line-break\b[^>]*\/>/gi, '\n')
    .replace(/<text:s\b[^>]*text:c="(\d+)"[^>]*\/>/gi, (_, n: string) =>
      ' '.repeat(Math.min(16, Math.max(1, parseInt(n, 10) || 1)))
    )
    .replace(/<text:s\b[^>]*\/>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return decodeXmlEntities(cleaned);
}

async function renderOdfToPdf(
  pdfDoc: PDFDocument,
  buffer: ArrayBuffer,
  format: 'ods' | 'odt' | 'odp',
  font: PDFFont,
  fontBold: PDFFont
): Promise<number> {
  const zip = await JSZip.loadAsync(buffer);
  const contentXml = await zip.file('content.xml')?.async('string');
  if (!contentXml) throw new Error(`content.xml não encontrado no arquivo .${format} tarjado.`);

  if (format === 'ods') {
    let totalTags = 0;
    const tables = extractBalancedElements(contentXml, 'table:table', true);
    tables.forEach((tbl, idx) => {
      const nameM = tbl.openTag.match(/\btable:name="([^"]*)"/i);
      const sheetName = nameM ? decodeXmlEntities(nameM[1]) : `Planilha_${idx + 1}`;
      const rowsXml = extractBalancedElements(tbl.inner, 'table:table-row', true);
      const matrix: string[][] = [];
      for (const r of rowsXml) {
        const cellsXml = extractBalancedElements(r.inner, 'table:table-cell', true);
        const rowVals: string[] = [];
        for (const c of cellsXml) {
          const repM = c.openTag.match(/\btable:number-columns-repeated="(\d+)"/i);
          const repeat = repM ? Math.min(32, parseInt(repM[1], 10) || 1) : 1;
          const val = extractOdfPlainText(c.inner).trim();
          if (!val && repeat > 4) continue;
          for (let k = 0; k < repeat; k++) rowVals.push(val);
        }
        if (rowVals.some((v) => v.length > 0)) matrix.push(rowVals);
      }
      totalTags += renderSheetMatrixToPdf(pdfDoc, sheetName, matrix, font, fontBold);
    });
    return totalTags;
  }

  if (format === 'odp') {
    let totalTags = 0;
    const pagesXml = extractBalancedElements(contentXml, 'draw:page', true);
    const pageWidth = 720;
    const pageHeight = 405;
    const marginX = 40;
    const marginBottom = 42;
    const usableWidth = pageWidth - marginX * 2;

    pagesXml.forEach((pg, idx) => {
      const nameM = pg.openTag.match(/\bdraw:name="([^"]*)"/i);
      const slideLabel = nameM ? decodeXmlEntities(nameM[1]) : `Slide ${idx + 1}`;
      const pElems = extractBalancedElements(pg.inner, 'text:p', false);
      const texts = pElems.map((p) => extractOdfPlainText(p.inner).trim()).filter(Boolean);
      for (const t of texts) totalTags += countRedactionTagsInText(t);

      let page = pdfDoc.addPage([pageWidth, pageHeight]);
      page.drawRectangle({
        x: 0,
        y: pageHeight - 36,
        width: pageWidth,
        height: 36,
        color: rgb(0.12, 0.31, 0.47),
      });
      page.drawText(sanitizeWinAnsi(`${slideLabel} (${idx + 1}/${pagesXml.length})`), {
        x: marginX,
        y: pageHeight - 23,
        size: 10.5,
        font: fontBold,
        color: rgb(1, 1, 1),
      });

      let y = pageHeight - 56;
      texts.forEach((para, pIdx) => {
        const isTitle = pIdx === 0;
        const useFont = isTitle ? fontBold : font;
        const fontSize = isTitle ? 13.5 : 10.5;
        const lineHeight = isTitle ? 18 : 14;
        const lines = wrapText(`${isTitle ? '' : '• '}${para}`, useFont, fontSize, usableWidth);
        for (const line of lines) {
          if (y - lineHeight < marginBottom) {
            page = pdfDoc.addPage([pageWidth, pageHeight]);
            y = pageHeight - 44;
          }
          page.drawText(line, {
            x: marginX,
            y: y - fontSize,
            size: fontSize,
            font: useFont,
            color: isTitle ? rgb(0.12, 0.31, 0.47) : rgb(0.14, 0.14, 0.14),
          });
          y -= lineHeight;
        }
        y -= isTitle ? 8 : 4;
      });
    });
    return totalTags;
  }

  // .odt: parágrafos, títulos e tabelas em ordem de leitura
  const officeTextM = contentXml.match(/<office:text\b[^>]*>([\s\S]*?)<\/office:text>/i);
  const bodyXml = officeTextM ? officeTextM[1] : contentXml;
  const tables = extractBalancedElements(bodyXml, 'table:table', true);
  const headings = extractBalancedElements(bodyXml, 'text:h', true);
  const paras = extractBalancedElements(bodyXml, 'text:p', true);

  const items: Array<{ start: number; block: FlowBlock }> = [];
  for (const tbl of tables) {
    const trs = extractBalancedElements(tbl.inner, 'table:table-row', true);
    const rows: string[][] = [];
    for (const tr of trs) {
      const cells = extractBalancedElements(tr.inner, 'table:table-cell', true).map((c) =>
        extractOdfPlainText(c.inner).trim()
      );
      if (cells.some((c) => c.length > 0)) rows.push(cells);
    }
    if (rows.length > 0) items.push({ start: tbl.start, block: { kind: 'table', rows } });
  }
  for (const h of headings) {
    if (tables.some((t) => h.start >= t.start && h.end <= t.end)) continue;
    items.push({
      start: h.start,
      block: { kind: 'paragraph', text: extractOdfPlainText(h.inner), isHeading: true },
    });
  }
  for (const p of paras) {
    if (tables.some((t) => p.start >= t.start && p.end <= t.end)) continue;
    items.push({
      start: p.start,
      block: { kind: 'paragraph', text: extractOdfPlainText(p.inner), isHeading: false },
    });
  }
  items.sort((a, b) => a.start - b.start);
  return renderFlowBlocksToPdf(
    pdfDoc,
    items.map((i) => i.block),
    font,
    fontBold
  );
}

// ---------------------------------------------------------------------------
// 7. CERTIDÃO TÉCNICA DE TARJAMENTO (LGPD/LAI + SHA-256)
// ---------------------------------------------------------------------------

function appendAuditCertificatePage(
  pdfDoc: PDFDocument,
  meta: PdfExportMetadata,
  outputFileName: string,
  effectiveTagCount: number,
  font: PDFFont,
  fontBold: PDFFont,
  fontMono: PDFFont
): void {
  const [pageWidth, pageHeight] = PageSizes.A4;
  const marginX = 48;
  const usableWidth = pageWidth - marginX * 2;
  const page = pdfDoc.addPage([pageWidth, pageHeight]);

  // Cabeçalho institucional
  page.drawRectangle({
    x: 0,
    y: pageHeight - 76,
    width: pageWidth,
    height: 76,
    color: rgb(0.12, 0.31, 0.47),
  });
  page.drawText(sanitizeWinAnsi('CERTIDÃO TÉCNICA DE TARJAMENTO E ANONIMIZAÇÃO'), {
    x: marginX,
    y: pageHeight - 36,
    size: 13,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    sanitizeWinAnsi('Projeto Memória Viva (UEMG/UFMG) — Protocolo Arquivístico LGPD / LAI'),
    {
      x: marginX,
      y: pageHeight - 56,
      size: 9.5,
      font,
      color: rgb(0.88, 0.93, 0.97),
    }
  );

  let y = pageHeight - 108;

  const profileLabel =
    meta.profile === 'PUBLICO_ANONIMIZADO'
      ? 'Acesso Público Anonimizado (PUBLICO_ANONIMIZADO — LGPD/LAI)'
      : 'Uso Interno Controlado sem Contatos Diretos (INTERNO_SEM_CONTATOS)';

  const safeOriginFileName = sanitizeOriginalFilenameForCertificate(
    meta.originalFileName,
    outputFileName,
    meta.profile,
    meta.discenteNames,
    meta.preservedDocenteNames
  );

  const rows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: 'Documento de origem', value: safeOriginFileName, mono: true },
    { label: 'Cópia derivada PDF', value: outputFileName, mono: true },
    { label: 'Formato de origem', value: `.${meta.sourceFormat.toLowerCase()}` },
    { label: 'Perfil normativo aplicado', value: profileLabel },
    { label: 'Ocorrências / etiquetas tarjadas', value: String(effectiveTagCount) },
    { label: 'SHA-256 do arquivo tarjado fonte', value: meta.sourceRedactedSha256, mono: true },
    { label: 'Data/hora da emissão (UTC)', value: new Date().toISOString() },
    { label: 'Processamento', value: '100% local no navegador (sem envio a servidores externos)' },
  ];

  // 32% para rótulo e 68% para valor (com Courier 8pt o SHA-256 de 64 chars cabe em 1 linha inteira)
  const labelW = Math.round(usableWidth * 0.32);
  const valW = usableWidth - labelW;
  const labelFontSize = 8.5;
  const labelLineHeight = 11.5;
  const pad = 6;

  rows.forEach(({ label, value, mono }, idx) => {
    const valFont = mono ? fontMono : font;
    const valFontSize = mono ? 8 : 8.5;
    const valLineHeight = mono ? 11 : 12;

    const labelLines = wrapText(label, fontBold, labelFontSize, labelW - pad * 2);
    const valLines = wrapText(value, valFont, valFontSize, valW - pad * 2);
    const labelH = Math.max(1, labelLines.length) * labelLineHeight;
    const valH = Math.max(1, valLines.length) * valLineHeight;
    const rowH = Math.max(labelH, valH) + pad * 2;

    if (idx % 2 === 0) {
      page.drawRectangle({
        x: marginX,
        y: y - rowH,
        width: usableWidth,
        height: rowH,
        color: rgb(0.96, 0.97, 0.98),
      });
    }
    page.drawRectangle({
      x: marginX,
      y: y - rowH,
      width: usableWidth,
      height: rowH,
      borderColor: rgb(0.84, 0.86, 0.9),
      borderWidth: 0.45,
    });
    page.drawLine({
      start: { x: marginX + labelW, y },
      end: { x: marginX + labelW, y: y - rowH },
      thickness: 0.4,
      color: rgb(0.84, 0.86, 0.9),
    });

    labelLines.forEach((line, li) => {
      page.drawText(line, {
        x: marginX + pad,
        y: y - pad - (li + 1) * labelLineHeight + 2.5,
        size: labelFontSize,
        font: fontBold,
        color: rgb(0.16, 0.22, 0.28),
      });
    });

    valLines.forEach((line, li) => {
      page.drawText(line, {
        x: marginX + labelW + pad,
        y: y - pad - (li + 1) * valLineHeight + 2.5,
        size: valFontSize,
        font: valFont,
        color: rgb(0.12, 0.12, 0.12),
      });
    });

    y -= rowH;
  });

  y -= 22;
  page.drawText(sanitizeWinAnsi('Fundamentação Jurídica e Nota Arquivística'), {
    x: marginX,
    y,
    size: 10.5,
    font: fontBold,
    color: rgb(0.12, 0.31, 0.47),
  });
  y -= 16;

  const legalParagraphs = [
    'Esta cópia derivada em PDF foi gerada exclusivamente a partir do documento previamente tarjado e aprovado na autoauditoria pós-tarjamento, preservando a integridade histórica e institucional enquanto suprime dados pessoais e sensíveis de discentes, bolsistas, cursistas e terceiros.',
    'Base legal aplicável: Lei nº 13.709/2018 (LGPD — Arts. 5º II, 6º III, 7º IV, 11 II "c" e 12) e Lei nº 12.527/2011 (LAI — Art. 31 §1º I). Metadados internos de autoria do PDF foram higienizados (Author: Autoria Ocultada; Producer: Programa Memória Viva (LGPD/LAI)).',
    'Recomendação para depósito em repositório institucional (ex.: DSpace): manter este PDF acompanhado do relatório JSON de auditoria e validar conformidade PDF/A-2b (veraPDF/Ghostscript) caso exigido pela política de preservação digital.',
  ];

  for (const para of legalParagraphs) {
    const lines = wrapText(para, font, 9, usableWidth);
    for (const line of lines) {
      page.drawText(line, {
        x: marginX,
        y,
        size: 9,
        font,
        color: rgb(0.22, 0.22, 0.22),
      });
      y -= 13;
    }
    y -= 6;
  }
}

// ---------------------------------------------------------------------------
// 8. ORQUESTRADOR PÚBLICO DE EXPORTAÇÃO PARA PDF
// ---------------------------------------------------------------------------

/**
 * Converte um artefato JÁ TARJADO E AUDITADO (`.xlsx`, `.docx`, `.pptx`, `.csv`,
 * `.ods`, `.odt`, `.odp` ou `.pdf`) em uma cópia derivada limpa em PDF (WinAnsi-safe),
 * com rodapé institucional, metadados higienizados e certidão técnica opcional (LGPD/LAI).
 */
export async function exportRedactedToPdf(
  redactedBytes: ArrayBuffer | Uint8Array,
  redactedFileName: string,
  metadata: PdfExportMetadata
): Promise<PdfExportResult> {
  const buffer: ArrayBuffer =
    redactedBytes instanceof Uint8Array
      ? redactedBytes.buffer.slice(
          redactedBytes.byteOffset,
          redactedBytes.byteOffset + redactedBytes.byteLength
        )
      : redactedBytes;

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  let countedTags = 0;

  switch (metadata.sourceFormat) {
    case 'xlsx':
      countedTags = await renderXlsxToPdf(pdfDoc, buffer, font, fontBold);
      break;
    case 'docx':
      countedTags = await renderDocxToPdf(pdfDoc, buffer, font, fontBold);
      break;
    case 'pptx':
      countedTags = await renderPptxToPdf(pdfDoc, buffer, font, fontBold);
      break;
    case 'csv':
      countedTags = renderCsvToPdf(pdfDoc, buffer, redactedFileName, font, fontBold);
      break;
    case 'ods':
    case 'odt':
    case 'odp':
      countedTags = await renderOdfToPdf(pdfDoc, buffer, metadata.sourceFormat, font, fontBold);
      break;
    case 'pdf': {
      const src = await PDFDocument.load(new Uint8Array(buffer), {
        ignoreEncryption: true,
        updateMetadata: false,
      });
      const copied = await pdfDoc.copyPages(src, src.getPageIndices());
      copied.forEach((p) => pdfDoc.addPage(p));
      break;
    }
  }

  // Para formatos textuais/tabulares, prioriza a contagem real de etiquetas inseridas no documento
  const effectiveTagCount = countedTags > 0 ? countedTags : metadata.redactedCellsOrItems;

  // Garantir ao menos 1 página mesmo em arquivos vazios
  if (pdfDoc.getPageCount() === 0) {
    const emptyPage = pdfDoc.addPage(PageSizes.A4);
    emptyPage.drawText(sanitizeWinAnsi('Documento sem conteúdo textual extraível.'), {
      x: 48,
      y: PageSizes.A4[1] - 72,
      size: 10,
      font,
      color: rgb(0.4, 0.4, 0.4),
    });
  }

  const suggestedFileName = toPdfFileName(redactedFileName);

  if (metadata.includeAuditCertificatePage !== false) {
    appendAuditCertificatePage(
      pdfDoc,
      metadata,
      suggestedFileName,
      effectiveTagCount,
      font,
      fontBold,
      fontMono
    );
  }

  // Rodapé institucional em todas as páginas (exceto páginas copiadas de PDF rasterizado original)
  const allPages = pdfDoc.getPages();
  const totalPages = allPages.length;
  allPages.forEach((pg, idx) => {
    const isCopiedRasterPdfPage =
      metadata.sourceFormat === 'pdf' &&
      (metadata.includeAuditCertificatePage === false || idx < totalPages - 1);
    if (!isCopiedRasterPdfPage) {
      drawFooter(pg, font, idx + 1, totalPages, metadata.profile);
    }
  });

  // Higienização rigorosa de metadados internos
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('Autoria Ocultada');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator('Programa Memória Viva — Cópia Derivada PDF');
  pdfDoc.setProducer('Programa Memória Viva (LGPD/LAI)');

  const bytes = await pdfDoc.save();
  const sha256 = await computeSha256Hex(bytes);
  const blobCopy = new Uint8Array(bytes.byteLength);
  blobCopy.set(bytes);
  const blob = new Blob([blobCopy.buffer], { type: 'application/pdf' });

  return {
    blob,
    bytes,
    suggestedFileName,
    sha256,
    pageCount: totalPages,
    sizeBytes: bytes.byteLength,
    redactedTagsCount: effectiveTagCount,
  };
}

// ---------------------------------------------------------------------------
// 9. EXPORTAÇÃO DE IMAGEM TARJADA PARA PDF + CERTIDÃO TÉCNICA (2 PÁGINAS)
// ---------------------------------------------------------------------------

export interface ImagePdfExportMetadata {
  originalFileName: string;
  sourceFormat: 'jpg' | 'jpeg' | 'png' | 'webp' | 'bmp';
  outputImageFormat: 'jpg' | 'png';
  profile: 'INTERNO_SEM_CONTATOS' | 'PUBLICO_ANONIMIZADO';
  widthPx: number;
  heightPx: number;
  redactedAreasCount: number;
  sourceImageSha256: string;
  includesMinorProtection?: boolean;
  metadataSanitization?: string;
  legalBasesApplied?: string[];
  ocrAreasCount?: number;
  manualAreasCount?: number;
  rotationDegrees?: number;
  discenteNames?: string[];
  preservedDocenteNames?: string[];
}

/**
 * Gera cópia derivada em PDF a partir de uma imagem JÁ TARJADA e re-renderizada localmente:
 * - Página 1: imagem tarjada ajustada proporcionalmente (orientação automática retrato/paisagem)
 *   com rodapé institucional Memória Viva (LGPD/LAI).
 * - Página 2: Certidão Técnica de Tarjamento e Anonimização com formato de origem, dimensões em
 *   pixels, áreas tarjadas, atestado de remoção de EXIF/IPTC/XMP/GPS, SHA-256 da imagem fonte,
 *   timestamp UTC, fundamentação jurídica (incluindo ECA Art. 17 e LGPD Art. 14 quando aplicável)
 *   e metadados do PDF integralmente higienizados.
 */
export async function exportRedactedImageToPdf(
  redactedImageBytes: ArrayBuffer | Uint8Array,
  redactedImageFileName: string,
  metadata: ImagePdfExportMetadata
): Promise<PdfExportResult> {
  const imgBytes =
    redactedImageBytes instanceof Uint8Array
      ? redactedImageBytes
      : new Uint8Array(redactedImageBytes);

  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const embeddedImage =
    metadata.outputImageFormat === 'jpg'
      ? await pdfDoc.embedJpg(imgBytes)
      : await pdfDoc.embedPng(imgBytes);

  const imgW = embeddedImage.width || Math.max(1, metadata.widthPx);
  const imgH = embeddedImage.height || Math.max(1, metadata.heightPx);
  const isLandscape = imgW > imgH;

  // Página 1: Imagem tarjada ajustada proporcionalmente (retrato ou paisagem automático)
  const page1Size: [number, number] = isLandscape
    ? [PageSizes.A4[1], PageSizes.A4[0]]
    : [PageSizes.A4[0], PageSizes.A4[1]];
  const page1 = pdfDoc.addPage(page1Size);
  const [p1W, p1H] = page1Size;

  const marginX = 36;
  const topMargin = 36;
  const bottomMargin = 48; // Reserva espaço limpo para o rodapé institucional
  const availW = p1W - marginX * 2;
  const availH = p1H - topMargin - bottomMargin;

  const scale = Math.min(availW / imgW, availH / imgH);
  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const drawX = marginX + (availW - drawW) / 2;
  const drawY = bottomMargin + (availH - drawH) / 2;

  page1.drawImage(embeddedImage, {
    x: drawX,
    y: drawY,
    width: drawW,
    height: drawH,
  });

  // Página 2: Certidão Técnica de Tarjamento e Anonimização (A4 Retrato)
  const suggestedFileName = toPdfFileName(redactedImageFileName);
  const certPage = pdfDoc.addPage(PageSizes.A4);
  const certW = PageSizes.A4[0];
  const certH = PageSizes.A4[1];
  const certMarginX = 48;
  const usableW = certW - certMarginX * 2;

  certPage.drawRectangle({
    x: 0,
    y: certH - 76,
    width: certW,
    height: 76,
    color: rgb(0.12, 0.31, 0.47),
  });
  certPage.drawText(sanitizeWinAnsi('CERTIDÃO TÉCNICA DE TARJAMENTO E ANONIMIZAÇÃO'), {
    x: certMarginX,
    y: certH - 36,
    size: 13,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  certPage.drawText(
    sanitizeWinAnsi('Projeto Memória Viva (UEMG/UFMG) — Protocolo Arquivístico LGPD / LAI / ECA'),
    {
      x: certMarginX,
      y: certH - 56,
      size: 9.5,
      font,
      color: rgb(0.88, 0.93, 0.97),
    }
  );

  const profileLabel =
    metadata.profile === 'PUBLICO_ANONIMIZADO'
      ? 'Acesso Público Anonimizado (PUBLICO_ANONIMIZADO — LGPD/LAI)'
      : 'Uso Interno Controlado sem Contatos Diretos (INTERNO_SEM_CONTATOS)';

  const safeOriginFileName = sanitizeOriginalFilenameForCertificate(
    metadata.originalFileName,
    suggestedFileName,
    metadata.profile,
    metadata.discenteNames,
    metadata.preservedDocenteNames
  );

  const ocrCount = metadata.ocrAreasCount ?? 0;
  const manualCount =
    metadata.manualAreasCount ?? Math.max(0, metadata.redactedAreasCount - ocrCount);
  const areasValue =
    metadata.redactedAreasCount > 0
      ? `${metadata.redactedAreasCount} área(s) visualmente tarjada(s) de forma irreversível (${ocrCount} por OCR Local, ${manualCount} manual(is))`
      : '0 áreas tarjadas (exportação confirmada apenas com higienização de metadados EXIF/GPS)';

  const exifAttestation =
    metadata.metadataSanitization ??
    'Metadados EXIF/IPTC/XMP/GPS removidos por re-renderização local';

  const rotApplied = ((metadata.rotationDegrees ?? 0) % 360 + 360) % 360;
  const dimensionsValue =
    rotApplied !== 0
      ? `${metadata.widthPx} x ${metadata.heightPx} pixels (resolução nativa preservada; rotação ${rotApplied}°)`
      : `${metadata.widthPx} x ${metadata.heightPx} pixels (resolução nativa preservada)`;

  const rows: Array<{ label: string; value: string; mono?: boolean }> = [
    { label: 'Documento de origem', value: safeOriginFileName, mono: true },
    { label: 'Cópia derivada PDF', value: suggestedFileName, mono: true },
    { label: 'Formato de origem', value: `.${metadata.sourceFormat.toLowerCase()}` },
    { label: 'Dimensões da imagem', value: dimensionsValue },
    { label: 'Áreas visualmente tarjadas', value: areasValue },
    { label: 'Higienização de metadados', value: exifAttestation },
    { label: 'Perfil normativo aplicado', value: profileLabel },
    { label: 'SHA-256 da imagem tarjada fonte', value: metadata.sourceImageSha256, mono: true },
    { label: 'Data/hora da emissão (UTC)', value: new Date().toISOString() },
    {
      label: 'Processamento',
      value: '100% local no navegador (Canvas/OCR WASM local, sem envio a servidores externos)',
    },
  ];

  const labelW = Math.round(usableW * 0.32);
  const valW = usableW - labelW;
  const labelFontSize = 8.5;
  const labelLineHeight = 11.5;
  const pad = 6;
  let y = certH - 102;

  rows.forEach(({ label, value, mono }, idx) => {
    const valFont = mono ? fontMono : font;
    const valFontSize = mono ? 8 : 8.5;
    const valLineHeight = mono ? 11 : 12;

    const labelLines = wrapText(label, fontBold, labelFontSize, labelW - pad * 2);
    const valLines = wrapText(value, valFont, valFontSize, valW - pad * 2);
    const labelH = Math.max(1, labelLines.length) * labelLineHeight;
    const valH = Math.max(1, valLines.length) * valLineHeight;
    const rowH = Math.max(labelH, valH) + pad * 2;

    if (idx % 2 === 0) {
      certPage.drawRectangle({
        x: certMarginX,
        y: y - rowH,
        width: usableW,
        height: rowH,
        color: rgb(0.96, 0.97, 0.98),
      });
    }
    certPage.drawRectangle({
      x: certMarginX,
      y: y - rowH,
      width: usableW,
      height: rowH,
      borderColor: rgb(0.84, 0.86, 0.9),
      borderWidth: 0.45,
    });
    certPage.drawLine({
      start: { x: certMarginX + labelW, y },
      end: { x: certMarginX + labelW, y: y - rowH },
      thickness: 0.4,
      color: rgb(0.84, 0.86, 0.9),
    });

    labelLines.forEach((line, li) => {
      certPage.drawText(line, {
        x: certMarginX + pad,
        y: y - pad - (li + 1) * labelLineHeight + 2.5,
        size: labelFontSize,
        font: fontBold,
        color: rgb(0.16, 0.22, 0.28),
      });
    });

    valLines.forEach((line, li) => {
      certPage.drawText(line, {
        x: certMarginX + labelW + pad,
        y: y - pad - (li + 1) * valLineHeight + 2.5,
        size: valFontSize,
        font: valFont,
        color: rgb(0.12, 0.12, 0.12),
      });
    });

    y -= rowH;
  });

  y -= 20;
  certPage.drawText(sanitizeWinAnsi('Fundamentação Jurídica e Nota Arquivística'), {
    x: certMarginX,
    y,
    size: 10.5,
    font: fontBold,
    color: rgb(0.12, 0.31, 0.47),
  });
  y -= 15;

  const minorLegalClause = metadata.includesMinorProtection
    ? ' Inclui proteção reforçada de imagem e identidade de crianças e adolescentes nos termos do ECA (Lei nº 8.069/1990 — Art. 17) e da LGPD (Art. 14).'
    : '';

  const legalParagraphs = [
    'Esta cópia derivada em PDF foi gerada a partir de imagem previamente re-renderizada em resolução nativa via HTML5 Canvas local, com destruição irreversível dos pixels sob as áreas tarjadas e remoção integral de metadados EXIF, IPTC, XMP, coordenadas GPS e miniaturas embutidas.',
    `Base legal aplicável: Lei nº 13.709/2018 (LGPD — Arts. 5º II, 6º III, 7º IV, 11 II "c" e 12) e Lei nº 12.527/2011 (LAI — Art. 31 §1º I).${minorLegalClause} Metadados internos de autoria do PDF foram higienizados (Author: Autoria Ocultada; Producer: Programa Memória Viva (LGPD/LAI)).`,
    'Recomendação para depósito em repositório institucional (ex.: DSpace): arquivar esta cópia acompanhada da imagem tarjada derivada e do relatório JSON de auditoria com os hashes SHA-256 correspondentes.',
  ];

  for (const para of legalParagraphs) {
    const lines = wrapText(para, font, 8.8, usableW);
    for (const line of lines) {
      if (y < 44) break;
      certPage.drawText(line, {
        x: certMarginX,
        y,
        size: 8.8,
        font,
        color: rgb(0.22, 0.22, 0.22),
      });
      y -= 12.5;
    }
    y -= 5;
  }

  // Rodapé institucional em ambas as páginas (Página 1 e Página 2)
  drawFooter(page1, font, 1, 2, metadata.profile);
  drawFooter(certPage, font, 2, 2, metadata.profile);

  // Higienização rigorosa de metadados internos do PDF
  pdfDoc.setTitle('');
  pdfDoc.setAuthor('Autoria Ocultada');
  pdfDoc.setSubject('');
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator('Programa Memória Viva — Cópia Derivada PDF');
  pdfDoc.setProducer('Programa Memória Viva (LGPD/LAI)');

  const bytes = await pdfDoc.save();
  const sha256 = await computeSha256Hex(bytes);
  const blobCopy = new Uint8Array(bytes.byteLength);
  blobCopy.set(bytes);
  const blob = new Blob([blobCopy.buffer], { type: 'application/pdf' });

  return {
    blob,
    bytes,
    suggestedFileName,
    sha256,
    pageCount: 2,
    sizeBytes: bytes.byteLength,
    redactedTagsCount: metadata.redactedAreasCount,
  };
}
