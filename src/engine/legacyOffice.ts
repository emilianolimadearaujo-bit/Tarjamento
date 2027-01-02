import JSZip from 'jszip';
import { PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { applyRedactionsToText } from './detector';
import { repackZipCleanUint8Array, sanitizeXml10 } from '../utils/ooxmlPackaging';
import type {
  DocumentBlock,
  DocumentMetadata,
  DocumentSection,
  Finding,
  ParsedDocument,
  RedactionStyle,
  TableBlock,
  TableCellData,
} from './types';

// =============================================================================
// 1. OLE2 / Compound File Binary ([MS-CFB]) Native Browser Reader
// =============================================================================

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const MAXREGSECT = 0xfffffffa;

interface CfbDirectoryEntry {
  name: string;
  type: number; // 1 = Storage, 2 = Stream, 5 = Root
  startSector: number;
  size: number;
}

class CfbReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly sectorSize: number;
  private readonly miniSectorSize: number;
  private readonly miniStreamCutoff: number;
  private readonly fat: Uint32Array;
  private readonly miniFat: Uint32Array;
  private readonly entries: CfbDirectoryEntry[];
  private readonly miniStream: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    if (bytes.length < 512) {
      throw new Error('Arquivo Office legado incompleto ou corrompido (< 512 bytes).');
    }

    const sectorShift = this.view.getUint16(0x1e, true);
    const miniSectorShift = this.view.getUint16(0x20, true);
    this.sectorSize = 1 << (sectorShift === 12 ? 12 : 9);
    this.miniSectorSize = 1 << (miniSectorShift >= 4 && miniSectorShift <= 9 ? miniSectorShift : 6);
    this.miniStreamCutoff = this.view.getUint32(0x38, true) || 4096;

    const firstDirSector = this.view.getUint32(0x30, true);
    const firstMiniFatSector = this.view.getUint32(0x3c, true);
    const numMiniFatSectors = this.view.getUint32(0x40, true);
    const firstDifatSector = this.view.getUint32(0x44, true);
    const numDifatSectors = this.view.getUint32(0x48, true);

    // 1) Collect all FAT sector IDs from header DIFAT (109 entries) + chained DIFAT sectors
    const fatSectorIds: number[] = [];
    for (let i = 0; i < 109; i++) {
      const sid = this.view.getUint32(0x4c + i * 4, true);
      if (sid <= MAXREGSECT) fatSectorIds.push(sid);
    }

    let difatSector = firstDifatSector;
    const visitedDifat = new Set<number>();
    const entriesPerDifat = this.sectorSize / 4 - 1;
    let difatRemaining = numDifatSectors;
    while (
      difatRemaining > 0 &&
      difatSector <= MAXREGSECT &&
      !visitedDifat.has(difatSector)
    ) {
      visitedDifat.add(difatSector);
      const base = this.sectorOffset(difatSector);
      if (base + this.sectorSize > bytes.length) break;
      for (let i = 0; i < entriesPerDifat; i++) {
        const sid = this.view.getUint32(base + i * 4, true);
        if (sid <= MAXREGSECT) fatSectorIds.push(sid);
      }
      difatSector = this.view.getUint32(base + entriesPerDifat * 4, true);
      difatRemaining--;
    }

    // 2) Build FAT table
    const entriesPerSector = this.sectorSize / 4;
    const fat = new Uint32Array(fatSectorIds.length * entriesPerSector);
    let fatCursor = 0;
    for (const sid of fatSectorIds) {
      const base = this.sectorOffset(sid);
      if (base + this.sectorSize > bytes.length) {
        fatCursor += entriesPerSector;
        continue;
      }
      for (let i = 0; i < entriesPerSector; i++) {
        fat[fatCursor++] = this.view.getUint32(base + i * 4, true);
      }
    }
    this.fat = fat;

    // 3) Read Directory Stream & parse 128-byte Directory Entries
    const dirBytes = this.readFatChain(firstDirSector);
    this.entries = this.parseDirectory(dirBytes);

    // 4) Read MiniFAT & Root MiniStream
    if (numMiniFatSectors > 0 && firstMiniFatSector <= MAXREGSECT) {
      const miniFatBytes = this.readFatChain(firstMiniFatSector);
      const mfView = new DataView(
        miniFatBytes.buffer,
        miniFatBytes.byteOffset,
        miniFatBytes.byteLength
      );
      const mfCount = Math.floor(miniFatBytes.byteLength / 4);
      const mf = new Uint32Array(mfCount);
      for (let i = 0; i < mfCount; i++) {
        mf[i] = mfView.getUint32(i * 4, true);
      }
      this.miniFat = mf;
    } else {
      this.miniFat = new Uint32Array(0);
    }

    const rootEntry = this.entries.find((e) => e.type === 5);
    if (rootEntry && rootEntry.size > 0 && rootEntry.startSector <= MAXREGSECT) {
      this.miniStream = this.readFatChain(rootEntry.startSector, rootEntry.size);
    } else {
      this.miniStream = new Uint8Array(0);
    }
  }

  private sectorOffset(sectorId: number): number {
    return (sectorId + 1) * this.sectorSize;
  }

  private readFatChain(startSector: number, expectedSize?: number): Uint8Array {
    const chunks: Uint8Array[] = [];
    const visited = new Set<number>();
    let sector = startSector;
    let total = 0;
    const maxSectors = Math.ceil(this.bytes.length / this.sectorSize) + 4;

    while (
      sector <= MAXREGSECT &&
      sector !== ENDOFCHAIN &&
      sector !== FREESECT &&
      !visited.has(sector) &&
      visited.size < maxSectors
    ) {
      visited.add(sector);
      const off = this.sectorOffset(sector);
      if (off < 0 || off >= this.bytes.length) break;
      const end = Math.min(this.bytes.length, off + this.sectorSize);
      const chunk = this.bytes.subarray(off, end);
      chunks.push(chunk);
      total += chunk.length;
      if (expectedSize !== undefined && total >= expectedSize) break;
      sector = sector < this.fat.length ? this.fat[sector] : ENDOFCHAIN;
    }

    const outLen = expectedSize !== undefined ? Math.min(total, expectedSize) : total;
    const out = new Uint8Array(outLen);
    let pos = 0;
    for (const c of chunks) {
      const take = Math.min(c.length, outLen - pos);
      if (take <= 0) break;
      out.set(c.subarray(0, take), pos);
      pos += take;
    }
    return out;
  }

  private readMiniFatChain(startSector: number, expectedSize: number): Uint8Array {
    const out = new Uint8Array(expectedSize);
    const visited = new Set<number>();
    let sector = startSector;
    let pos = 0;
    const maxMini = Math.ceil(this.miniStream.length / this.miniSectorSize) + 4;

    while (
      pos < expectedSize &&
      sector <= MAXREGSECT &&
      sector !== ENDOFCHAIN &&
      sector !== FREESECT &&
      !visited.has(sector) &&
      visited.size < maxMini
    ) {
      visited.add(sector);
      const off = sector * this.miniSectorSize;
      if (off < 0 || off >= this.miniStream.length) break;
      const take = Math.min(
        this.miniSectorSize,
        this.miniStream.length - off,
        expectedSize - pos
      );
      out.set(this.miniStream.subarray(off, off + take), pos);
      pos += take;
      sector = sector < this.miniFat.length ? this.miniFat[sector] : ENDOFCHAIN;
    }

    return out.subarray(0, pos);
  }

  private parseDirectory(dirBytes: Uint8Array): CfbDirectoryEntry[] {
    const list: CfbDirectoryEntry[] = [];
    const dv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
    const count = Math.floor(dirBytes.length / 128);

    for (let i = 0; i < count; i++) {
      const base = i * 128;
      const type = dirBytes[base + 0x42];
      if (type === 0) continue;

      const nameByteLen = Math.min(64, dv.getUint16(base + 0x40, true));
      let name = '';
      for (let j = 0; j + 1 < nameByteLen; j += 2) {
        const code = dv.getUint16(base + j, true);
        if (code === 0) break;
        name += String.fromCharCode(code);
      }
      const startSector = dv.getUint32(base + 0x74, true);
      const size = dv.getUint32(base + 0x78, true);

      list.push({ name, type, startSector, size });
    }
    return list;
  }

  getStream(name: string): Uint8Array | null {
    const target = name.toLowerCase();
    const entry = this.entries.find(
      (e) => e.type === 2 && e.name.toLowerCase() === target
    );
    if (!entry) return null;
    if (entry.size === 0) return new Uint8Array(0);
    if (entry.size < this.miniStreamCutoff && this.miniStream.length > 0) {
      return this.readMiniFatChain(entry.startSector, entry.size);
    }
    return this.readFatChain(entry.startSector, entry.size);
  }

  hasStream(name: string): boolean {
    const target = name.toLowerCase();
    return this.entries.some((e) => e.type === 2 && e.name.toLowerCase() === target);
  }

  hasEntry(name: string): boolean {
    const target = name.toLowerCase();
    return this.entries.some((e) => e.name.toLowerCase() === target);
  }

  listEntries(): CfbDirectoryEntry[] {
    return this.entries;
  }
}

function decodeWindows1252(bytes: Uint8Array): string {
  try {
    return new TextDecoder('windows-1252').decode(bytes);
  } catch {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }
}

function decodeUtf16Le(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-16le').decode(bytes);
  } catch {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
    }
    return out;
  }
}

/**
 * Extracts Author / Title / LastModifiedBy from OLE2 \x05SummaryInformation property set if present.
 */
function parseOleSummaryMetadata(cfb: CfbReader): DocumentMetadata {
  const meta: DocumentMetadata = {};
  const stream = cfb.getStream('\x05SummaryInformation');
  if (!stream || stream.length < 48) return meta;

  try {
    const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
    const numSections = dv.getUint32(0x18, true);
    if (numSections < 1) return meta;
    const sectionOffset = dv.getUint32(0x2c, true);
    if (sectionOffset + 8 > stream.length) return meta;

    const propCount = Math.min(64, dv.getUint32(sectionOffset + 4, true));
    for (let i = 0; i < propCount; i++) {
      const idOff = sectionOffset + 8 + i * 8;
      if (idOff + 8 > stream.length) break;
      const propId = dv.getUint32(idOff, true);
      const relOff = dv.getUint32(idOff + 4, true);
      const valOff = sectionOffset + relOff;
      if (valOff + 8 > stream.length) continue;

      const propType = dv.getUint32(valOff, true);
      let strVal = '';
      if (propType === 0x001e) {
        // VT_LPSTR (ANSI / Windows-1252)
        const strLen = dv.getUint32(valOff + 4, true);
        if (strLen > 0 && valOff + 8 + strLen <= stream.length) {
          strVal = decodeWindows1252(stream.subarray(valOff + 8, valOff + 8 + strLen))
            .replace(/\0+$/, '')
            .trim();
        }
      } else if (propType === 0x001f) {
        // VT_LPWSTR (UTF-16LE)
        const charLen = dv.getUint32(valOff + 4, true);
        if (charLen > 0 && valOff + 8 + charLen * 2 <= stream.length) {
          strVal = decodeUtf16Le(stream.subarray(valOff + 8, valOff + 8 + charLen * 2))
            .replace(/\0+$/, '')
            .trim();
        }
      }

      if (!strVal) continue;
      if (propId === 2) meta.title = strVal;
      else if (propId === 4) meta.author = strVal;
      else if (propId === 8) meta.lastModifiedBy = strVal;
    }
  } catch {
    // Non-critical metadata
  }
  return meta;
}

export function isOle2MagicBytes(bytes: Uint8Array): boolean {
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

/**
 * Inspects an OLE2 Compound File Binary to identify whether it is Word (.doc),
 * Excel (.xls), or PowerPoint (.ppt).
 */
export function detectLegacyOle2Kind(bytes: Uint8Array): 'doc' | 'xls' | 'ppt' | null {
  try {
    const cfb = new CfbReader(bytes);
    if (cfb.hasStream('WordDocument')) return 'doc';
    if (cfb.hasStream('Workbook') || cfb.hasStream('Book')) return 'xls';
    if (cfb.hasStream('PowerPoint Document')) return 'ppt';
    return null;
  } catch {
    return null;
  }
}

export interface LegacyBinaryInspection {
  isLegacyBinary: true;
  kind: 'doc' | 'xls' | 'ppt' | 'unknown';
  fileName: string;
  sizeBytes: number;
  hasEmbeddedImagesOrObjects: boolean;
  /** true para .ppt, .xls e .doc com imagens/objetos embutidos (bloqueia reconstrução destrutiva) */
  blocked: boolean;
  /** true APENAS para .doc simples sem imagens embutidas (extração sanitizada opt-in para .docx ou .pdf) */
  allowSanitizedExtraction: boolean;
  recommendedExtension: '.docx' | '.xlsx' | '.pptx' | '.docx / .pdf';
  title: string;
  message: string;
  conversionSteps: string[];
}

function bufferHasEmbeddedImageSignature(buf: Uint8Array): boolean {
  if (buf.length < 8) return false;
  for (let i = 0; i + 4 < buf.length; i++) {
    // JPEG SOI + APPx/DQT
    if (buf[i] === 0xff && buf[i + 1] === 0xd8 && buf[i + 2] === 0xff) return true;
    // PNG signature
    if (
      buf[i] === 0x89 &&
      buf[i + 1] === 0x50 &&
      buf[i + 2] === 0x4e &&
      buf[i + 3] === 0x47
    ) {
      return true;
    }
    // Escher OfficeArt FBSE / Blip records (0xF007, 0xF01A..0xF029)
    if (buf[i + 3] === 0xf0 && (buf[i + 2] === 0x07 || (buf[i + 2] >= 0x1a && buf[i + 2] <= 0x29))) {
      return true;
    }
  }
  return false;
}

/**
 * Inspeciona arquivos binários legados do Microsoft Office 97–2003 (OLE2 `D0 CF 11 E0`).
 * Regra segura anti-destruição:
 * - `.ppt` e `.xls` binários são BLOQUEADOS para reconstrução automática (devem ser convertidos via Salvar Como).
 * - `.doc` com imagens ou objetos embutidos é BLOQUEADO (deve ser salvo como `.docx` ou `.pdf`).
 * - `.doc` simples sem imagens exibe aviso claro e oferece opção explícita (opt-in) de extração
 *   sanitizada de texto para `.docx` ou `.pdf`.
 */
export function inspectLegacyBinaryOffice(
  bytes: Uint8Array,
  fileName: string
): LegacyBinaryInspection | null {
  if (!isOle2MagicBytes(bytes)) return null;

  const lower = fileName.trim().toLowerCase();
  let kind: 'doc' | 'xls' | 'ppt' | 'unknown' = 'unknown';
  let hasEmbeddedImagesOrObjects = false;

  try {
    const cfb = new CfbReader(bytes);
    if (cfb.hasStream('WordDocument')) kind = 'doc';
    else if (cfb.hasStream('Workbook') || cfb.hasStream('Book')) kind = 'xls';
    else if (cfb.hasStream('PowerPoint Document')) kind = 'ppt';

    if (kind === 'doc') {
      // 1) Storages/streams típicos de objetos OLE ou imagens embutidas
      if (cfb.hasEntry('ObjectPool') || cfb.hasEntry('Pictures')) {
        hasEmbeddedImagesOrObjects = true;
      }

      // 2) Stream "Data" contendo cabeçalhos binários de imagem/Escher
      if (!hasEmbeddedImagesOrObjects) {
        const dataStream = cfb.getStream('Data');
        if (dataStream && bufferHasEmbeddedImageSignature(dataStream)) {
          hasEmbeddedImagesOrObjects = true;
        }
      }

      // 3) Âncoras de imagem inline (\x01) ou objeto gráfico flutuante (\x08) no texto do Word
      if (!hasEmbeddedImagesOrObjects) {
        const wordDoc = cfb.getStream('WordDocument');
        if (wordDoc && wordDoc.length >= 64) {
          const dv = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
          const flags = dv.getUint16(0x000a, true);
          const tableName = (flags & 0x0200) !== 0 ? '1Table' : '0Table';
          const tableStream =
            cfb.getStream(tableName) ??
            cfb.getStream(tableName === '1Table' ? '0Table' : '1Table');
          try {
            const rawText = extractWordPieceTableText(wordDoc, tableStream);
            const stripped = stripWordFieldCodes(rawText);
            if (/[\x01\x08]/.test(stripped)) {
              hasEmbeddedImagesOrObjects = true;
            }
          } catch {
            // Se não conseguiu ler piece table com segurança, bloqueia
            hasEmbeddedImagesOrObjects = true;
          }
        }
      }
    }
  } catch {
    if (lower.endsWith('.ppt')) kind = 'ppt';
    else if (lower.endsWith('.xls')) kind = 'xls';
    else if (lower.endsWith('.doc')) {
      kind = 'doc';
      hasEmbeddedImagesOrObjects = true;
    }
  }

  if (kind === 'unknown') {
    if (lower.endsWith('.ppt')) kind = 'ppt';
    else if (lower.endsWith('.xls')) kind = 'xls';
    else if (lower.endsWith('.doc')) {
      kind = 'doc';
      hasEmbeddedImagesOrObjects = true;
    }
  }

  if (kind === 'ppt') {
    return {
      isLegacyBinary: true,
      kind: 'ppt',
      fileName,
      sizeBytes: bytes.byteLength,
      hasEmbeddedImagesOrObjects: true,
      blocked: true,
      allowSanitizedExtraction: false,
      recommendedExtension: '.pptx',
      title: 'Apresentação legada do PowerPoint 97–2003 (.ppt) — Conversão obrigatória',
      message:
        'Este arquivo está no formato binário legado OLE2 (.ppt). Para impedir perda de slides, imagens, mapas, gráficos, layout e evitar vestígios binários, o sistema não reconstrói `.ppt` automaticamente. Salve-o como `.pptx` (ou `.pdf`) no Microsoft PowerPoint ou LibreOffice Impress antes de carregar aqui.',
      conversionSteps: [
        'Abra o arquivo no Microsoft PowerPoint ou LibreOffice Impress.',
        'Escolha Arquivo → Salvar Como e selecione "Apresentação do PowerPoint (.pptx)" (ou exporte como PDF).',
        'Carregue o arquivo `.pptx` resultante aqui para edição in-place preservando 100% da mídia e do layout.',
      ],
    };
  }

  if (kind === 'xls') {
    return {
      isLegacyBinary: true,
      kind: 'xls',
      fileName,
      sizeBytes: bytes.byteLength,
      hasEmbeddedImagesOrObjects: false,
      blocked: true,
      allowSanitizedExtraction: false,
      recommendedExtension: '.xlsx',
      title: 'Planilha legada do Excel 97–2003 (.xls) — Conversão obrigatória',
      message:
        'Este arquivo está no formato binário legado OLE2 (.xls). Para preservar 100% das fórmulas, abas, estilos e garantir remoção real sem vestígios binários, o sistema não reconstrói `.xls` automaticamente. Salve-o como `.xlsx` (ou `.ods`) no Microsoft Excel ou LibreOffice Calc antes de carregar aqui.',
      conversionSteps: [
        'Abra a planilha no Microsoft Excel ou LibreOffice Calc.',
        'Escolha Arquivo → Salvar Como e selecione "Pasta de Trabalho do Excel (.xlsx)" ou "Planilha ODF (.ods)".',
        'Carregue o novo arquivo `.xlsx` ou `.ods` aqui para aplicar o tarjamento integral com validação automática.',
      ],
    };
  }

  if (kind === 'doc' && hasEmbeddedImagesOrObjects) {
    return {
      isLegacyBinary: true,
      kind: 'doc',
      fileName,
      sizeBytes: bytes.byteLength,
      hasEmbeddedImagesOrObjects: true,
      blocked: true,
      allowSanitizedExtraction: false,
      recommendedExtension: '.docx / .pdf',
      title: 'Documento Word 97–2003 (.doc) com imagens ou objetos — Conversão obrigatória',
      message:
        'Este arquivo `.doc` binário contém imagens, gráficos ou objetos embutidos que seriam perdidos em uma reconstrução de texto simples. Para preservar o layout completo e remover vestígios binários com segurança, salve-o como `.docx` (ou `.pdf`) no Microsoft Word ou LibreOffice Writer antes de carregar aqui.',
      conversionSteps: [
        'Abra o arquivo no Microsoft Word ou LibreOffice Writer.',
        'Escolha Arquivo → Salvar Como e selecione "Documento do Word (.docx)" ou exporte como PDF.',
        'Carregue o arquivo `.docx` ou `.pdf` gerado para tarjamento seguro com integridade visual.',
      ],
    };
  }

  if (kind === 'doc') {
    return {
      isLegacyBinary: true,
      kind: 'doc',
      fileName,
      sizeBytes: bytes.byteLength,
      hasEmbeddedImagesOrObjects: false,
      blocked: false,
      allowSanitizedExtraction: true,
      recommendedExtension: '.docx',
      title: 'Documento Word 97–2003 (.doc) detectado — Recomendação de conversão',
      message:
        'Este arquivo está no formato binário legado OLE2 (.doc). Recomenda-se fortemente abri-lo no Microsoft Word ou LibreOffice Writer e salvar como `.docx` para preservar 100% da formatação original. Como este `.doc` não possui imagens embutidas, você também pode optar abaixo pela extração sanitizada de texto (parágrafos e tabelas) para `.docx` ou `.pdf` limpo.',
      conversionSteps: [
        'Recomendado: abra no Word/LibreOffice → Salvar Como → Documento do Word (.docx) e carregue o `.docx`.',
        'Alternativa explícita (somente texto/tabelas): use os botões abaixo para extrair o conteúdo sanitizado para `.docx` ou `.pdf`.',
      ],
    };
  }

  return {
    isLegacyBinary: true,
    kind: 'unknown',
    fileName,
    sizeBytes: bytes.byteLength,
    hasEmbeddedImagesOrObjects: true,
    blocked: true,
    allowSanitizedExtraction: false,
    recommendedExtension: '.docx / .pdf',
    title: 'Arquivo binário legado OLE2 (Office 97–2003) não suportado diretamente',
    message:
      'Este arquivo está em um container binário OLE2 legado (D0 CF 11 E0). Converta-o via "Salvar Como" no Microsoft Office ou LibreOffice para `.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`, `.odp` ou `.pdf` antes de carregar.',
    conversionSteps: [
      'Abra o arquivo no Microsoft Office ou LibreOffice.',
      'Salve em formato moderno (.docx, .xlsx, .pptx, .odt, .ods, .odp ou .pdf) e carregue novamente.',
    ],
  };
}

// =============================================================================
// 2. Word 97–2003 (.doc / [MS-DOC]) Native Parser (Paragraphs + Tables!)
// =============================================================================

/**
 * Strips Word binary field code instructions (\x13 ... \x14 visible \x15)
 * keeping only the human-visible field result text.
 */
function stripWordFieldCodes(raw: string): string {
  let out = '';
  let depth = 0;
  const showStack: boolean[] = [];

  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x13) {
      depth++;
      showStack.push(false);
    } else if (code === 0x14) {
      if (showStack.length > 0) showStack[showStack.length - 1] = true;
    } else if (code === 0x15) {
      if (depth > 0) depth--;
      showStack.pop();
    } else {
      const visible = showStack.length === 0 || showStack.every(Boolean);
      if (visible) out += raw[i];
    }
  }
  return out;
}

function cleanWordSegmentText(s: string): string {
  const normalized = s
    .replace(/\x1e/g, '-') // non-breaking hyphen
    .replace(/\x1f/g, '') // optional hyphen
    .replace(/\x0b/g, '\n') // vertical tab / soft line break
    .replace(/\t+/g, ' ');
  return sanitizeXml10(normalized)
    .replace(/[ \u00a0]+/g, ' ')
    .trim();
}

/**
 * Reconstructs clean ParagraphBlocks and TableBlocks from MS-DOC body text.
 * In MS-DOC:
 * - \r separates paragraphs
 * - \x07 terminates each table cell; an empty segment followed by \x07 terminates the table row.
 */
function parseDocTextToBlocks(bodyText: string): DocumentBlock[] {
  const cleanedRaw = stripWordFieldCodes(bodyText);
  const blocks: DocumentBlock[] = [];
  let blockIdx = 0;

  let pendingTableRows: string[][] = [];
  let currentRowCells: string[] = [];
  let currentCellParts: string[] = [];

  const flushTable = () => {
    if (pendingTableRows.length === 0) return;
    const maxCols = pendingTableRows.reduce((m, r) => Math.max(m, r.length), 0);
    if (maxCols === 0) {
      pendingTableRows = [];
      return;
    }

    const tIdx = blockIdx++;
    const colHeaders: string[] = [];
    const tableRows: TableCellData[][] = [];

    pendingTableRows.forEach((rawRow, rIdx) => {
      const isHeader = rIdx === 0;
      const rowCells: TableCellData[] = [];
      for (let cIdx = 0; cIdx < maxCols; cIdx++) {
        const text = (rawRow[cIdx] ?? '').trim();
        if (isHeader) {
          colHeaders[cIdx] = text;
        }
        const rowLabel =
          !isHeader && cIdx > 0 && rawRow[0] && rawRow[0].trim().length <= 40
            ? rawRow[0].trim()
            : undefined;
        rowCells.push({
          id: `doc-t${tIdx}-r${rIdx}-c${cIdx}`,
          text,
          isHeader,
          columnHeader: !isHeader && colHeaders[cIdx] ? colHeaders[cIdx] : undefined,
          rowLabel,
        });
      }
      tableRows.push(rowCells);
    });

    blocks.push({
      kind: 'table',
      id: `doc-tbl-${tIdx}`,
      rows: tableRows,
    });
    pendingTableRows = [];
  };

  // Walk character by character splitting on \r and \x07
  let buf = '';
  for (let i = 0; i < cleanedRaw.length; i++) {
    const ch = cleanedRaw[i];
    if (ch === '\x07') {
      const seg = cleanWordSegmentText(buf);
      buf = '';
      if (seg.length === 0 && currentCellParts.length === 0 && currentRowCells.length > 0) {
        // Row terminator (\x07 right after the last cell's \x07)
        pendingTableRows.push(currentRowCells);
        currentRowCells = [];
      } else {
        if (seg.length > 0) currentCellParts.push(seg);
        currentRowCells.push(currentCellParts.join(' ').trim());
        currentCellParts = [];
      }
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleanedRaw[i + 1] === '\n') i++;
      const seg = cleanWordSegmentText(buf);
      buf = '';

      if (currentRowCells.length > 0 || currentCellParts.length > 0) {
        // Paragraph break inside a table cell (only if next non-empty delimiter is \x07)
        const nextSpecial = cleanedRaw.slice(i + 1).search(/[\r\n\x07]/);
        const upcomingIsCell =
          nextSpecial >= 0 && cleanedRaw[i + 1 + nextSpecial] === '\x07';
        if (upcomingIsCell) {
          if (seg.length > 0) currentCellParts.push(seg);
        } else {
          if (seg.length > 0) currentCellParts.push(seg);
          if (currentCellParts.length > 0) {
            currentRowCells.push(currentCellParts.join(' ').trim());
            currentCellParts = [];
          }
          if (currentRowCells.length > 0) {
            pendingTableRows.push(currentRowCells);
            currentRowCells = [];
          }
          flushTable();
        }
      } else {
        flushTable();
        if (seg.length > 0) {
          const pIdx = blockIdx++;
          blocks.push({
            kind: 'paragraph',
            id: `doc-p-${pIdx}`,
            text: seg,
            headingLevel: pIdx === 0 && seg.length <= 120 ? 1 : undefined,
          });
        }
      }
    } else {
      buf += ch;
    }
  }

  const tail = cleanWordSegmentText(buf);
  if (tail.length > 0) {
    if (currentRowCells.length > 0) {
      currentRowCells.push(tail);
      pendingTableRows.push(currentRowCells);
      currentRowCells = [];
    } else {
      flushTable();
      blocks.push({
        kind: 'paragraph',
        id: `doc-p-${blockIdx++}`,
        text: tail,
      });
    }
  }
  if (currentRowCells.length > 0) {
    pendingTableRows.push(currentRowCells);
  }
  flushTable();

  return blocks;
}

function extractWordPieceTableText(
  wordDoc: Uint8Array,
  tableStream: Uint8Array | null
): string {
  const dv = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const wIdent = dv.getUint16(0x0000, true);
  if (wIdent !== 0xa5ec && wIdent !== 0xa5dc) {
    throw new Error('Cabeçalho binário do Microsoft Word (.doc) inválido.');
  }

  const nFib = dv.getUint16(0x0002, true);
  const flags = dv.getUint16(0x000a, true);
  const isEncrypted = (flags & 0x0100) !== 0;
  if (isEncrypted) {
    throw new Error(
      'Este arquivo .doc está protegido por senha/criptografia. Remova a proteção no Word ou LibreOffice antes de carregar.'
    );
  }

  // Modern Word 97–2003 (nFib >= 0x00C1): read Piece Table (Clx -> Pcdt -> PlcPcd)
  if (nFib >= 0x00c1 && tableStream && wordDoc.length >= 0x01aa) {
    const ccpText = dv.getUint32(0x004c, true);
    const ccpFtn = dv.getUint32(0x0050, true);
    const ccpHdd = dv.getUint32(0x0054, true);
    const ccpAtn = dv.getUint32(0x005c, true);
    const ccpEdn = dv.getUint32(0x0060, true);
    const ccpTxbx = dv.getUint32(0x0064, true);
    const totalExpectedCp =
      ccpText + ccpFtn + ccpHdd + ccpAtn + ccpEdn + ccpTxbx;

    const fcClx = dv.getUint32(0x01a2, true);
    const lcbClx = dv.getUint32(0x01a6, true);

    if (lcbClx > 0 && fcClx + lcbClx <= tableStream.length) {
      const tdv = new DataView(
        tableStream.buffer,
        tableStream.byteOffset,
        tableStream.byteLength
      );
      let pos = fcClx;
      const clxEnd = fcClx + lcbClx;

      // Skip optional Prc (0x01) entries to reach Pcdt (0x02)
      while (pos < clxEnd && tableStream[pos] === 0x01) {
        if (pos + 3 > clxEnd) break;
        const cbGrpprl = tdv.getInt16(pos + 1, true);
        pos += 3 + Math.max(0, cbGrpprl);
      }

      if (pos + 5 <= clxEnd && tableStream[pos] === 0x02) {
        const pcdtSize = tdv.getUint32(pos + 1, true);
        const plcStart = pos + 5;
        if (pcdtSize >= 4 && plcStart + pcdtSize <= clxEnd) {
          // PlcPcd layout: (n + 1) * 4 bytes of CPs followed by n * 8 bytes of PCDs
          // Total size = 4*(n+1) + 8*n = 12*n + 4 => n = (pcdtSize - 4) / 12
          const nPieces = Math.floor((pcdtSize - 4) / 12);
          const pcdArrayStart = plcStart + (nPieces + 1) * 4;
          const pieces: string[] = [];

          for (let i = 0; i < nPieces; i++) {
            const cpStart = tdv.getUint32(plcStart + i * 4, true);
            const cpEnd = tdv.getUint32(plcStart + (i + 1) * 4, true);
            if (cpEnd <= cpStart) continue;

            const charCount = cpEnd - cpStart;
            const pcdOff = pcdArrayStart + i * 8;
            if (pcdOff + 8 > clxEnd) break;

            const fcRaw = tdv.getUint32(pcdOff + 2, true);
            const isCompressed = (fcRaw & 0x40000000) !== 0;

            if (isCompressed) {
              const byteStart = (fcRaw & 0x3fffffff) >>> 1;
              const byteEnd = Math.min(wordDoc.length, byteStart + charCount);
              if (byteStart < byteEnd) {
                pieces.push(decodeWindows1252(wordDoc.subarray(byteStart, byteEnd)));
              }
            } else {
              const byteStart = fcRaw & 0x3fffffff;
              const byteEnd = Math.min(wordDoc.length, byteStart + charCount * 2);
              if (byteStart < byteEnd) {
                pieces.push(decodeUtf16Le(wordDoc.subarray(byteStart, byteEnd)));
              }
            }
          }

          const fullText = pieces.join('');
          if (fullText.length > 0) {
            if (ccpText > 0 && ccpText <= fullText.length) {
              // Include main body + any footnotes/headers/textboxes cleanly separated
              const body = fullText.slice(0, ccpText);
              const extras =
                totalExpectedCp > ccpText
                  ? fullText.slice(ccpText, Math.min(fullText.length, totalExpectedCp))
                  : '';
              return extras.trim().length > 0 ? `${body}\r${extras}` : body;
            }
            return fullText;
          }
        }
      }
    }
  }

  // Fallback for Word 6.0/95 or simple non-complex DOC: read raw text from fcMin..fcMac
  const fcMin = dv.getUint32(0x0018, true);
  const fcMac = dv.getUint32(0x001c, true);
  if (fcMin > 0 && fcMac > fcMin && fcMac <= wordDoc.length) {
    return decodeWindows1252(wordDoc.subarray(fcMin, fcMac));
  }

  throw new Error(
    'Não foi possível extrair o fluxo de texto deste arquivo .doc legado.'
  );
}

export function parseLegacyDoc(bytes: Uint8Array, fileName: string): ParsedDocument {
  const cfb = new CfbReader(bytes);
  const wordDoc = cfb.getStream('WordDocument');
  if (!wordDoc || wordDoc.length < 64) {
    throw new Error(`Arquivo .doc inválido (${fileName}): fluxo WordDocument ausente.`);
  }

  const dv = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const flags = dv.getUint16(0x000a, true);
  const tableName = (flags & 0x0200) !== 0 ? '1Table' : '0Table';
  const tableStream =
    cfb.getStream(tableName) ??
    cfb.getStream(tableName === '1Table' ? '0Table' : '1Table');

  const rawText = extractWordPieceTableText(wordDoc, tableStream);
  const blocks = parseDocTextToBlocks(rawText);
  const metadata = parseOleSummaryMetadata(cfb);

  if (blocks.length === 0) {
    blocks.push({
      kind: 'paragraph',
      id: 'doc-p-empty',
      text: '(Documento sem texto legível encontrado)',
    });
  }

  return {
    fileName,
    format: 'doc',
    sizeBytes: bytes.byteLength,
    metadata,
    originalBytes: bytes,
    sections: [
      {
        id: 'doc-main',
        title: 'Documento Word 97–2003 (.doc → exporta em .docx limpo)',
        blocks,
      },
    ],
  };
}

// =============================================================================
// 3. Excel 97–2003 (.xls / [MS-XLS] BIFF8) Native Parser
// =============================================================================

function decodeRkNumber(rk: number): number {
  const isDiv100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let val: number;
  if (isInt) {
    val = rk >> 2; // signed 30-bit integer
  } else {
    const buf = new ArrayBuffer(8);
    const dv = new DataView(buf);
    dv.setUint32(0, 0, true);
    dv.setUint32(4, rk & 0xfffffffc, true);
    val = dv.getFloat64(0, true);
  }
  return isDiv100 ? val / 100 : val;
}

function readBiffShortString(data: Uint8Array, offset: number): { text: string; next: number } {
  if (offset + 2 > data.length) return { text: '', next: data.length };
  const cch = data[offset];
  const flags = data[offset + 1];
  const isUtf16 = (flags & 0x01) !== 0;
  const byteLen = isUtf16 ? cch * 2 : cch;
  const start = offset + 2;
  const end = Math.min(data.length, start + byteLen);
  const text = isUtf16
    ? decodeUtf16Le(data.subarray(start, end))
    : decodeWindows1252(data.subarray(start, end));
  return { text, next: end };
}

function readBiffLongString(data: Uint8Array, offset: number): { text: string; next: number } {
  if (offset + 3 > data.length) return { text: '', next: data.length };
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const cch = dv.getUint16(offset, true);
  const flags = data[offset + 2];
  let pos = offset + 3;
  const isUtf16 = (flags & 0x01) !== 0;
  const hasExt = (flags & 0x04) !== 0;
  const hasRich = (flags & 0x08) !== 0;
  let rtRuns = 0;
  let extSize = 0;
  if (hasRich && pos + 2 <= data.length) {
    rtRuns = dv.getUint16(pos, true);
    pos += 2;
  }
  if (hasExt && pos + 4 <= data.length) {
    extSize = dv.getUint32(pos, true);
    pos += 4;
  }
  const byteLen = isUtf16 ? cch * 2 : cch;
  const end = Math.min(data.length, pos + byteLen);
  const text = isUtf16
    ? decodeUtf16Le(data.subarray(pos, end))
    : decodeWindows1252(data.subarray(pos, end));
  return { text, next: Math.min(data.length, end + rtRuns * 4 + extSize) };
}

interface BiffRecord {
  type: number;
  offset: number;
  payload: Uint8Array;
}

function parseSstRecords(records: BiffRecord[], startIdx: number): string[] {
  const chunks: Uint8Array[] = [records[startIdx].payload];
  let j = startIdx + 1;
  while (j < records.length && records[j].type === 0x003c) {
    chunks.push(records[j].payload);
    j++;
  }

  const first = chunks[0];
  if (first.length < 8) return [];
  const dv0 = new DataView(first.buffer, first.byteOffset, first.byteLength);
  const uniqueCount = Math.min(500000, dv0.getUint32(4, true));

  let chunkIdx = 0;
  let pos = 8;

  const ensureBytes = (n: number): boolean => {
    while (chunkIdx < chunks.length && pos >= chunks[chunkIdx].length) {
      chunkIdx++;
      pos = 0;
    }
    return chunkIdx < chunks.length && pos + n <= chunks[chunkIdx].length;
  };

  const readUint8 = (): number => {
    if (!ensureBytes(1)) return 0;
    return chunks[chunkIdx][pos++];
  };
  const readUint16 = (): number => {
    if (!ensureBytes(2)) return 0;
    const lo = chunks[chunkIdx][pos++];
    const hi = chunks[chunkIdx][pos++];
    return lo | (hi << 8);
  };
  const readUint32 = (): number => {
    if (!ensureBytes(4)) return 0;
    const b0 = chunks[chunkIdx][pos++];
    const b1 = chunks[chunkIdx][pos++];
    const b2 = chunks[chunkIdx][pos++];
    const b3 = chunks[chunkIdx][pos++];
    return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
  };

  const skipBytes = (n: number) => {
    let rem = n;
    while (rem > 0 && chunkIdx < chunks.length) {
      const avail = chunks[chunkIdx].length - pos;
      if (avail <= 0) {
        chunkIdx++;
        pos = 0;
        continue;
      }
      const step = Math.min(avail, rem);
      pos += step;
      rem -= step;
    }
  };

  const sst: string[] = [];
  for (let s = 0; s < uniqueCount && chunkIdx < chunks.length; s++) {
    if (!ensureBytes(3)) break;
    const cch = readUint16();
    const flags = readUint8();
    let isUtf16 = (flags & 0x01) !== 0;
    const hasExt = (flags & 0x04) !== 0;
    const hasRich = (flags & 0x08) !== 0;
    const rtRuns = hasRich ? readUint16() : 0;
    const extSize = hasExt ? readUint32() : 0;

    let charsLeft = cch;
    let str = '';
    while (charsLeft > 0 && chunkIdx < chunks.length) {
      const cur = chunks[chunkIdx];
      if (pos >= cur.length) {
        chunkIdx++;
        pos = 0;
        if (chunkIdx >= chunks.length) break;
        // BIFF8 rule: CONTINUE record starts with a 1-byte compression flag for split strings
        const contFlag = chunks[chunkIdx][pos++];
        isUtf16 = (contFlag & 0x01) !== 0;
        continue;
      }
      const availBytes = cur.length - pos;
      const charSize = isUtf16 ? 2 : 1;
      const takeChars = Math.min(charsLeft, Math.floor(availBytes / charSize));
      if (takeChars <= 0) {
        chunkIdx++;
        pos = 0;
        continue;
      }
      const slice = cur.subarray(pos, pos + takeChars * charSize);
      str += isUtf16 ? decodeUtf16Le(slice) : decodeWindows1252(slice);
      pos += takeChars * charSize;
      charsLeft -= takeChars;
    }

    if (rtRuns > 0) skipBytes(rtRuns * 4);
    if (extSize > 0) skipBytes(extSize);
    sst.push(str);
  }

  return sst;
}

export function parseLegacyXls(bytes: Uint8Array, fileName: string): ParsedDocument {
  const cfb = new CfbReader(bytes);
  const wb = cfb.getStream('Workbook') ?? cfb.getStream('Book');
  if (!wb || wb.length < 16) {
    throw new Error(`Arquivo .xls inválido (${fileName}): fluxo Workbook ausente.`);
  }

  const dv = new DataView(wb.buffer, wb.byteOffset, wb.byteLength);
  const records: BiffRecord[] = [];
  let pos = 0;
  while (pos + 4 <= wb.length) {
    const type = dv.getUint16(pos, true);
    const len = dv.getUint16(pos + 2, true);
    if (pos + 4 + len > wb.length) break;
    records.push({
      type,
      offset: pos,
      payload: wb.subarray(pos + 4, pos + 4 + len),
    });
    pos += 4 + len;
  }

  const sheetDefs: Array<{ name: string; bofOffset: number }> = [];
  let sst: string[] = [];

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (rec.type === 0x0085 && rec.payload.length >= 8) {
      // BOUNDSHEET
      const rdv = new DataView(rec.payload.buffer, rec.payload.byteOffset, rec.payload.byteLength);
      const bofOffset = rdv.getUint32(0, true);
      const { text: sheetName } = readBiffShortString(rec.payload, 6);
      sheetDefs.push({
        name: sheetName || `Planilha ${sheetDefs.length + 1}`,
        bofOffset,
      });
    } else if (rec.type === 0x00fc) {
      sst = parseSstRecords(records, i);
    }
  }

  const recordIndexByOffset = new Map<number, number>();
  records.forEach((r, idx) => recordIndexByOffset.set(r.offset, idx));

  const sections: DocumentSection[] = [];
  const targets =
    sheetDefs.length > 0
      ? sheetDefs
      : [{ name: 'Planilha 1', bofOffset: records[0]?.offset ?? 0 }];

  targets.forEach((sheet, sIdx) => {
    const startRecIdx = recordIndexByOffset.get(sheet.bofOffset);
    if (startRecIdx === undefined) return;

    const grid = new Map<number, Map<number, string>>();
    let maxRow = -1;
    let maxCol = -1;
    let pendingFormulaCell: { row: number; col: number } | null = null;

    const setCell = (r: number, c: number, val: string) => {
      if (r < 0 || c < 0 || r > 50000 || c > 256) return;
      let rowMap = grid.get(r);
      if (!rowMap) {
        rowMap = new Map<number, string>();
        grid.set(r, rowMap);
      }
      rowMap.set(c, val);
      if (r > maxRow) maxRow = r;
      if (c > maxCol) maxCol = c;
    };

    for (let i = startRecIdx + 1; i < records.length; i++) {
      const rec = records[i];
      if (rec.type === 0x000a) break; // EOF of this worksheet
      const p = rec.payload;
      if (p.length < 2) continue;
      const rdv = new DataView(p.buffer, p.byteOffset, p.byteLength);

      if (rec.type === 0x00fd && p.length >= 10) {
        // LABELSST
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const sstIdx = rdv.getUint32(6, true);
        setCell(r, c, sst[sstIdx] ?? '');
      } else if ((rec.type === 0x0204 || rec.type === 0x00d6) && p.length >= 9) {
        // LABEL / RSTRING
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const { text } = readBiffLongString(p, 6);
        setCell(r, c, text);
      } else if (rec.type === 0x0203 && p.length >= 14) {
        // NUMBER
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const num = rdv.getFloat64(6, true);
        setCell(r, c, Number.isFinite(num) ? String(num) : '');
      } else if (rec.type === 0x027e && p.length >= 10) {
        // RK
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const rk = rdv.getUint32(6, true);
        setCell(r, c, String(decodeRkNumber(rk)));
      } else if (rec.type === 0x00bd && p.length >= 10) {
        // MULRK
        const r = rdv.getUint16(0, true);
        const cFirst = rdv.getUint16(2, true);
        const count = Math.floor((p.length - 6) / 6);
        for (let k = 0; k < count; k++) {
          const rk = rdv.getUint32(4 + k * 6 + 2, true);
          setCell(r, cFirst + k, String(decodeRkNumber(rk)));
        }
      } else if (rec.type === 0x0006 && p.length >= 14) {
        // FORMULA
        const r = rdv.getUint16(0, true);
        const c = rdv.getUint16(2, true);
        const hi = rdv.getUint16(12, true);
        if (hi === 0xffff) {
          const kind = p[6];
          if (kind === 0x00) {
            pendingFormulaCell = { row: r, col: c };
          } else if (kind === 0x01) {
            setCell(r, c, p[8] ? 'VERDADEIRO' : 'FALSO');
          }
        } else {
          const num = rdv.getFloat64(6, true);
          if (Number.isFinite(num)) setCell(r, c, String(num));
        }
      } else if (rec.type === 0x0207 && pendingFormulaCell) {
        // STRING result for previous FORMULA
        const { text } = readBiffLongString(p, 0);
        setCell(pendingFormulaCell.row, pendingFormulaCell.col, text);
        pendingFormulaCell = null;
      } else {
        if (rec.type !== 0x04bc) pendingFormulaCell = null;
      }
    }

    if (maxRow < 0 || maxCol < 0) return;

    const colHeaders: string[] = [];
    const rows: TableCellData[][] = [];
    const sortedRowNums = Array.from(grid.keys()).sort((a, b) => a - b);

    sortedRowNums.forEach((rNum, visualIdx) => {
      const rowMap = grid.get(rNum)!;
      const isHeader = visualIdx === 0;
      const rowCells: TableCellData[] = [];
      const firstCellVal = rowMap.get(0)?.trim() ?? '';

      for (let c = 0; c <= maxCol; c++) {
        const text = rowMap.get(c) ?? '';
        if (isHeader) colHeaders[c] = text.trim();
        rowCells.push({
          id: `xls-s${sIdx}-r${rNum}-c${c}`,
          text,
          isHeader,
          columnHeader: !isHeader && colHeaders[c] ? colHeaders[c] : undefined,
          rowLabel:
            !isHeader && c > 0 && firstCellVal.length > 0 && firstCellVal.length <= 40
              ? firstCellVal
              : undefined,
        });
      }
      rows.push(rowCells);
    });

    const tableBlock: TableBlock = {
      kind: 'table',
      id: `xls-tbl-${sIdx}`,
      caption: sheet.name,
      rows,
    };
    sections.push({
      id: `xls-sheet-${sIdx}`,
      title: sheet.name,
      blocks: [tableBlock],
    });
  });

  if (sections.length === 0) {
    sections.push({
      id: 'xls-empty',
      title: 'Planilha 1',
      blocks: [{ kind: 'paragraph', id: 'xls-p-empty', text: '(Planilha vazia)' }],
    });
  }

  return {
    fileName,
    format: 'xls',
    sizeBytes: bytes.byteLength,
    metadata: parseOleSummaryMetadata(cfb),
    originalBytes: bytes,
    sections,
  };
}

// =============================================================================
// 4. PowerPoint 97–2003 (.ppt / [MS-PPT]) Native Parser
// =============================================================================

export function parseLegacyPpt(bytes: Uint8Array, fileName: string): ParsedDocument {
  const cfb = new CfbReader(bytes);
  const pptStream = cfb.getStream('PowerPoint Document');
  if (!pptStream || pptStream.length < 8) {
    throw new Error(`Arquivo .ppt inválido (${fileName}): fluxo PowerPoint Document ausente.`);
  }

  const dv = new DataView(pptStream.buffer, pptStream.byteOffset, pptStream.byteLength);
  const slides: string[][] = [];
  let currentSlideLines: string[] = [];

  const flushSlide = () => {
    if (currentSlideLines.length > 0) {
      slides.push(currentSlideLines);
      currentSlideLines = [];
    }
  };

  const walk = (start: number, end: number) => {
    let pos = start;
    while (pos + 8 <= end) {
      const verInst = dv.getUint16(pos, true);
      const recType = dv.getUint16(pos + 2, true);
      const recLen = dv.getUint32(pos + 4, true);
      const payloadStart = pos + 8;
      const payloadEnd = Math.min(end, payloadStart + recLen);

      if (recType === 0x03ee) {
        // Slide container
        flushSlide();
      }

      if ((verInst & 0x0f) === 0x0f) {
        // Container record
        walk(payloadStart, payloadEnd);
      } else if (recType === 0x0fa0) {
        // TextCharsAtom (UTF-16LE)
        const text = decodeUtf16Le(pptStream.subarray(payloadStart, payloadEnd));
        for (const line of text.split(/[\r\n\x0b]+/)) {
          const cleaned = line.trim();
          if (cleaned) currentSlideLines.push(cleaned);
        }
      } else if (recType === 0x0fa8) {
        // TextBytesAtom (Windows-1252)
        const text = decodeWindows1252(pptStream.subarray(payloadStart, payloadEnd));
        for (const line of text.split(/[\r\n\x0b]+/)) {
          const cleaned = line.trim();
          if (cleaned) currentSlideLines.push(cleaned);
        }
      }

      pos = payloadEnd;
      if (recLen === 0 && payloadEnd === payloadStart) {
        // Safe forward progress
        pos = payloadStart;
      }
    }
  };

  walk(0, pptStream.length);
  flushSlide();

  const sections: DocumentSection[] =
    slides.length > 0
      ? slides.map((lines, sIdx) => ({
          id: `ppt-slide-${sIdx + 1}`,
          title: `Slide ${sIdx + 1}`,
          blocks: lines.map((text, pIdx) => ({
            kind: 'paragraph' as const,
            id: `ppt-s${sIdx + 1}-p${pIdx}`,
            text,
            headingLevel: pIdx === 0 ? 2 : undefined,
          })),
        }))
      : [
          {
            id: 'ppt-slide-1',
            title: 'Slide 1',
            blocks: [
              {
                kind: 'paragraph',
                id: 'ppt-empty',
                text: '(Apresentação sem texto legível encontrado)',
              },
            ],
          },
        ];

  return {
    fileName,
    format: 'ppt',
    sizeBytes: bytes.byteLength,
    metadata: parseOleSummaryMetadata(cfb),
    originalBytes: bytes,
    sections,
  };
}

// =============================================================================
// 5. Clean Modern OOXML Exporters (.doc -> .docx, .xls -> .xlsx, .ppt -> .pptx)
//    Zero legacy binary slack space or hidden OLE2 deleted-text sectors!
// =============================================================================

function xmlEsc(str: string): string {
  return sanitizeXml10(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildCorePropsXml(scrubMetadata: boolean, metadata: DocumentMetadata): string {
  const creator = scrubMetadata
    ? 'Autoria Ocultada'
    : xmlEsc(metadata.author || 'Programa Memoria Viva');
  const modBy = scrubMetadata
    ? 'Programa Memoria Viva'
    : xmlEsc(metadata.lastModifiedBy || 'Programa Memoria Viva');
  const title = scrubMetadata ? 'Documento Tarjado' : xmlEsc(metadata.title || 'Documento');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${title}</dc:title>
  <dc:creator>${creator}</dc:creator>
  <cp:lastModifiedBy>${modBy}</cp:lastModifiedBy>
</cp:coreProperties>`;
}

export async function exportLegacyDocAsCleanDocx(
  doc: ParsedDocument,
  findingsByUnit: Map<string, Finding[]>,
  style: RedactionStyle,
  scrubMetadata: boolean
): Promise<Uint8Array> {
  const zip = new JSZip();
  const bodyParts: string[] = [];

  for (const section of doc.sections) {
    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        const redacted = applyRedactionsToText(
          block.text,
          findingsByUnit.get(block.id) ?? [],
          style
        );
        const rPr = block.headingLevel
          ? '<w:rPr><w:b/><w:sz w:val="28"/></w:rPr>'
          : '<w:rPr><w:sz w:val="22"/></w:rPr>';
        bodyParts.push(
          `<w:p><w:r>${rPr}<w:t xml:space="preserve">${xmlEsc(redacted)}</w:t></w:r></w:p>`
        );
      } else {
        const rowsXml = block.rows
          .map((row) => {
            const cellsXml = row
              .map((cell) => {
                const redacted = applyRedactionsToText(
                  cell.text,
                  findingsByUnit.get(cell.id) ?? [],
                  style
                );
                const rPr = cell.isHeader
                  ? '<w:rPr><w:b/><w:sz w:val="20"/></w:rPr>'
                  : '<w:rPr><w:sz w:val="20"/></w:rPr>';
                return `<w:tc><w:p><w:r>${rPr}<w:t xml:space="preserve">${xmlEsc(redacted)}</w:t></w:r></w:p></w:tc>`;
              })
              .join('');
            return `<w:tr>${cellsXml}</w:tr>`;
          })
          .join('');
        bodyParts.push(
          `<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CCCCCC"/><w:bottom w:val="single" w:sz="4" w:color="CCCCCC"/><w:insideH w:val="single" w:sz="4" w:color="E5E5E5"/><w:insideV w:val="single" w:sz="4" w:color="E5E5E5"/></w:tblBorders></w:tblPr>${rowsXml}</w:tbl>`
        );
      }
    }
  }

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyParts.join('')}<w:sectPr/></w:body>
</w:document>`
  );
  zip.file('docProps/core.xml', buildCorePropsXml(scrubMetadata, doc.metadata));

  return repackZipCleanUint8Array(zip);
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

export async function exportLegacyXlsAsCleanXlsx(
  doc: ParsedDocument,
  findingsByUnit: Map<string, Finding[]>,
  style: RedactionStyle,
  scrubMetadata: boolean
): Promise<Uint8Array> {
  const zip = new JSZip();
  const wbSheetsXml: string[] = [];
  const wbRelsXml: string[] = [];
  const ctOverrides: string[] = [];

  doc.sections.forEach((section, sIdx) => {
    const n = sIdx + 1;
    const safeName = section.title.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || `Planilha_${n}`;
    wbSheetsXml.push(`<sheet name="${xmlEsc(safeName)}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRelsXml.push(
      `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`
    );
    ctOverrides.push(
      `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    );

    const rowsXml: string[] = [];
    for (const block of section.blocks) {
      if (block.kind === 'table') {
        block.rows.forEach((row, rIdx) => {
          const cells = row
            .map((cell, cIdx) => {
              const val = applyRedactionsToText(
                cell.text,
                findingsByUnit.get(cell.id) ?? [],
                style
              );
              const ref = `${colIndexToLetters(cIdx)}${rIdx + 1}`;
              return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
            })
            .join('');
          rowsXml.push(`<row r="${rIdx + 1}">${cells}</row>`);
        });
      }
    }

    zip.file(
      `xl/worksheets/sheet${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml.join('')}</sheetData></worksheet>`
    );
  });

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  ${ctOverrides.join('')}
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheetsXml.join('')}</sheets></workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRelsXml.join('')}</Relationships>`
  );
  zip.file('docProps/core.xml', buildCorePropsXml(scrubMetadata, doc.metadata));

  return repackZipCleanUint8Array(zip);
}

export async function exportLegacyPptAsCleanPptx(
  doc: ParsedDocument,
  findingsByUnit: Map<string, Finding[]>,
  style: RedactionStyle,
  scrubMetadata: boolean
): Promise<Uint8Array> {
  const zip = new JSZip();
  const sldIds: string[] = [];
  const presRels: string[] = [];
  const ctOverrides: string[] = [];

  doc.sections.forEach((section, sIdx) => {
    const n = sIdx + 1;
    sldIds.push(`<p:sldId id="${255 + n}" r:id="rId${n}"/>`);
    presRels.push(
      `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/>`
    );
    ctOverrides.push(
      `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    );

    const parasXml = section.blocks
      .filter((b) => b.kind === 'paragraph')
      .map((b) => {
        const text = applyRedactionsToText(
          b.text,
          findingsByUnit.get(b.id) ?? [],
          style
        );
        return `<a:p><a:r><a:t>${xmlEsc(text)}</a:t></a:r></a:p>`;
      })
      .join('');

    zip.file(
      `ppt/slides/slide${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Texto"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${parasXml}</p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`
    );
  });

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  ${ctOverrides.join('')}
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst>${sldIds.join('')}</p:sldIdLst></p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`
  );
  zip.file('docProps/core.xml', buildCorePropsXml(scrubMetadata, doc.metadata));

  return repackZipCleanUint8Array(zip);
}

function toWinAnsiSafe(text: string): string {
  // Helvetica StandardFont em pdf-lib usa codificação WinAnsi (Latin-1/Windows-1252)
  return sanitizeXml10(text)
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u2588/g, '#')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?');
}

function wrapTextLines(
  text: string,
  font: { widthOfTextAtSize: (t: string, s: number) => number },
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = toWinAnsiSafe(text);
  const out: string[] = [];
  for (const rawLine of safe.split(/\r?\n/)) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        out.push(current);
        current = words[i];
      }
    }
    out.push(current);
  }
  return out;
}

/**
 * Gera um PDF limpo e sanitizado a partir de um `.doc` simples (sem imagens embutidas),
 * já aplicando as ocultações aprovadas e higienizando integralmente os metadados do PDF.
 */
export async function exportLegacyDocAsSanitizedPdf(
  doc: ParsedDocument,
  findings: Finding[],
  style: RedactionStyle,
  scrubMetadata = true
): Promise<Uint8Array> {
  const findingsByUnit = new Map<string, Finding[]>();
  for (const f of findings) {
    if (!f.approved) continue;
    const list = findingsByUnit.get(f.unitId) ?? [];
    list.push(f);
    findingsByUnit.set(f.unitId, list);
  }

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const marginX = 48;
  const marginY = 52;
  const maxWidth = pageWidth - marginX * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - marginY;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < marginY) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - marginY;
    }
  };

  for (const section of doc.sections) {
    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        const redacted = applyRedactionsToText(
          block.text,
          findingsByUnit.get(block.id) ?? [],
          style
        );
        const fontSize = block.headingLevel === 1 ? 13 : block.headingLevel === 2 ? 11.5 : 10;
        const font = block.headingLevel ? fontBold : fontRegular;
        const lineHeight = fontSize * 1.45;
        const lines = wrapTextLines(redacted, font, fontSize, maxWidth);

        for (const line of lines) {
          ensureSpace(lineHeight);
          if (line.length > 0) {
            page.drawText(line, {
              x: marginX,
              y: cursorY - fontSize,
              size: fontSize,
              font,
              color: rgb(0.11, 0.12, 0.11),
            });
          }
          cursorY -= lineHeight;
        }
        cursorY -= 6;
      } else {
        for (const row of block.rows) {
          const rowText = row
            .map((cell) =>
              applyRedactionsToText(
                cell.text,
                findingsByUnit.get(cell.id) ?? [],
                style
              ).trim()
            )
            .filter(Boolean)
            .join(' | ');
          if (!rowText) continue;
          const isHeaderRow = row.some((c) => c.isHeader);
          const font = isHeaderRow ? fontBold : fontRegular;
          const fontSize = 9.5;
          const lineHeight = 13.5;
          const lines = wrapTextLines(rowText, font, fontSize, maxWidth - 8);
          for (const line of lines) {
            ensureSpace(lineHeight);
            page.drawText(line, {
              x: marginX + 4,
              y: cursorY - fontSize,
              size: fontSize,
              font,
              color: rgb(0.13, 0.14, 0.13),
            });
            cursorY -= lineHeight;
          }
          cursorY -= 3;
        }
        cursorY -= 8;
      }
    }
  }

  for (const p of pdfDoc.getPages()) {
    p.node.delete(PDFName.of('Annots'));
  }

  if (scrubMetadata) {
    pdfDoc.setTitle('');
    pdfDoc.setAuthor('Autoria Ocultada');
    pdfDoc.setSubject('');
    pdfDoc.setKeywords([]);
    pdfDoc.setCreator('Programa Memória Viva — Extração Sanitizada (.doc)');
    pdfDoc.setProducer('Programa Memória Viva (LGPD/LAI)');
    pdfDoc.catalog.delete(PDFName.of('Metadata'));
    pdfDoc.catalog.delete(PDFName.of('AcroForm'));
  }

  return await pdfDoc.save();
}
