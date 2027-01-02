import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import {
  exportLegacyDocAsSanitizedPdf,
  inspectLegacyBinaryOffice,
  parseLegacyDoc,
} from '../engine/legacyOffice';
import { analyzeDocument } from '../engine/detector';
import { redactMemoriaVivaCsv } from './memoriaVivaCsvRedactor';
import {
  inspectOdfZipPackaging,
  redactMemoriaVivaOdf,
  repackOdfZipCleanUint8Array,
} from './memoriaVivaOdfRedactor';
import {
  auditRedactedPdf,
  buildSelectiveRedactedPdf,
  filterPdfLineReplacements,
  findPdfBankAgencySpans,
  isProtectedPdfEditorialContext,
  selectPdfBoxLabel,
  splitLineIntoHorizontalSegments,
  type SelectiveRasterPageInput,
  type VisualLine,
} from './memoriaVivaPdfRedactor';
import { redactMemoriaVivaPptx } from './memoriaVivaPptxRedactor';
import { redactDocxParagraphText } from './memoriaVivaDocxRedactor';

/**
 * Inspeciona headers locais do ZIP (PK\x03\x04) para validar ausência de pastas vazias
 * e uso estrito de DEFLATE (método 8) em arquivos OOXML (.pptx).
 */
function inspectZipPackaging(bytes: Uint8Array): {
  emptyDirEntries: string[];
  nonDeflateEntries: Array<{ name: string; method: number }>;
} {
  const emptyDirEntries: string[] = [];
  const nonDeflateEntries: Array<{ name: string; method: number }> = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  let offset = 0;

  while (offset + 30 <= bytes.length) {
    const sig = dv.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const method = dv.getUint16(offset + 8, true);
    const compressedSize = dv.getUint32(offset + 18, true);
    const nameLen = dv.getUint16(offset + 26, true);
    const extraLen = dv.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLen));

    if (name.endsWith('/')) {
      emptyDirEntries.push(name);
    } else if (method !== 8) {
      nonDeflateEntries.push({ name, method });
    }

    offset = offset + 30 + nameLen + extraLen + compressedSize;
  }

  return { emptyDirEntries, nonDeflateEntries };
}

// 1x1 white PNG valid bytes
const TINY_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59,
  0xe7, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

/**
 * Helper to construct a minimal valid OLE2 Compound File Binary (512-byte sectors)
 * with up to 3 streams for testing legacy Office 97–2003 inspection rules.
 */
function buildMinimalOle2Cfb(streams: Array<{ name: string; data: Uint8Array; type?: number }>): Uint8Array {
  const sectorSize = 512;
  // Layout:
  // Header (512 bytes)
  // Sector 0: FAT
  // Sector 1: Directory (up to 4 entries of 128 bytes)
  // Sector 2+: stream payloads (each padded to >= 1 sector; we set miniStreamCutoff = 0 so all streams use regular FAT)
  const streamSectors: Array<{ start: number; count: number; data: Uint8Array; name: string; type: number }> = [];
  let nextSector = 2;
  for (const s of streams) {
    const count = Math.max(1, Math.ceil(Math.max(1, s.data.length) / sectorSize));
    streamSectors.push({
      start: nextSector,
      count,
      data: s.data,
      name: s.name,
      type: s.type ?? 2,
    });
    nextSector += count;
  }

  const totalSectors = nextSector;
  const buf = new Uint8Array((totalSectors + 1) * sectorSize);
  const dv = new DataView(buf.buffer);

  // OLE2 Magic signature
  buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  dv.setUint16(0x18, 0x003e, true);
  dv.setUint16(0x1a, 0x0003, true);
  dv.setUint16(0x1c, 0xfffe, true);
  dv.setUint16(0x1e, 9, true); // 512-byte sectors
  dv.setUint16(0x20, 6, true); // 64-byte mini sectors
  dv.setUint32(0x2c, 1, true); // 1 FAT sector
  dv.setUint32(0x30, 1, true); // Directory at sector 1
  dv.setUint32(0x38, 0, true); // Mini stream cutoff = 0 (all regular FAT)
  dv.setUint32(0x3c, 0xfffffffe, true);
  dv.setUint32(0x40, 0, true);
  dv.setUint32(0x44, 0xfffffffe, true);
  dv.setUint32(0x48, 0, true);

  // DIFAT[0] = sector 0 (FAT), rest FREESECT
  dv.setUint32(0x4c, 0, true);
  for (let i = 1; i < 109; i++) {
    dv.setUint32(0x4c + i * 4, 0xffffffff, true);
  }

  // FAT sector (sector 0 -> offset 512)
  const fatOff = 1 * sectorSize;
  for (let i = 0; i < 128; i++) dv.setUint32(fatOff + i * 4, 0xffffffff, true);
  dv.setUint32(fatOff + 0 * 4, 0xfffffffd, true); // FATSECT
  dv.setUint32(fatOff + 1 * 4, 0xfffffffe, true); // Directory ENDOFCHAIN
  for (const ss of streamSectors) {
    for (let k = 0; k < ss.count; k++) {
      const sid = ss.start + k;
      dv.setUint32(fatOff + sid * 4, k + 1 < ss.count ? sid + 1 : 0xfffffffe, true);
    }
  }

  // Directory sector (sector 1 -> offset 1024)
  const dirOff = 2 * sectorSize;
  const writeDirEntry = (idx: number, name: string, type: number, startSector: number, size: number) => {
    const base = dirOff + idx * 128;
    for (let i = 0; i < name.length; i++) {
      dv.setUint16(base + i * 2, name.charCodeAt(i), true);
    }
    dv.setUint16(base + name.length * 2, 0, true);
    dv.setUint16(base + 0x40, (name.length + 1) * 2, true);
    buf[base + 0x42] = type;
    buf[base + 0x43] = 1;
    dv.setUint32(base + 0x44, 0xffffffff, true);
    dv.setUint32(base + 0x48, 0xffffffff, true);
    dv.setUint32(base + 0x4c, 0xffffffff, true);
    dv.setUint32(base + 0x74, startSector, true);
    dv.setUint32(base + 0x78, size, true);
  };

  writeDirEntry(0, 'Root Entry', 5, 0xfffffffe, 0);
  streamSectors.forEach((ss, idx) => {
    writeDirEntry(idx + 1, ss.name, ss.type, ss.start, ss.data.length);
    const dataOff = (ss.start + 1) * sectorSize;
    buf.set(ss.data, dataOff);
  });

  return buf;
}

function buildSimpleWordDocumentStream(text: string): Uint8Array {
  const textBytes = new TextEncoder().encode(text);
  const fcMin = 0x200;
  const stream = new Uint8Array(fcMin + textBytes.length + 16);
  const dv = new DataView(stream.buffer);
  dv.setUint16(0x0000, 0xa5ec, true); // Word magic
  dv.setUint16(0x0002, 0x0065, true); // Word 95 simple fcMin..fcMac fallback
  dv.setUint16(0x000a, 0x0000, true); // unencrypted
  dv.setUint32(0x0018, fcMin, true);
  dv.setUint32(0x001c, fcMin + textBytes.length, true);
  stream.set(textBytes, fcMin);
  return stream;
}

// =============================================================================
// 1. PDF: Horizontal gap splitting, Editorial protection & Selective rasterization
// =============================================================================

test('PDF: splitLineIntoHorizontalSegments separates historical table columns (1719 | 1818) without concatenating into phone', () => {
  const tableRow: VisualLine = {
    yTop: 120,
    height: 11,
    items: [
      { str: '1719', x: 72, yTop: 120, width: 22, height: 11 },
      { str: '1818', x: 160, yTop: 120, width: 22, height: 11 },
      { str: 'Diamantina', x: 250, yTop: 120, width: 58, height: 11 },
    ],
  };

  const segments = splitLineIntoHorizontalSegments(tableRow);
  assert.equal(segments.length, 3);
  assert.equal(segments[0].items.map((i) => i.str).join(' '), '1719');
  assert.equal(segments[1].items.map((i) => i.str).join(' '), '1818');
  assert.equal(segments[2].items.map((i) => i.str).join(' '), 'Diamantina');

  // Continuous phone number with normal word gap stays joined
  const phoneLine: VisualLine = {
    yTop: 200,
    height: 11,
    items: [
      { str: '(31)', x: 72, yTop: 200, width: 20, height: 11 },
      { str: '99876-5432', x: 96, yTop: 200, width: 55, height: 11 },
    ],
  };
  const phoneSegments = splitLineIntoHorizontalSegments(phoneLine);
  assert.equal(phoneSegments.length, 1);
  assert.equal(phoneSegments[0].items.length, 2);
});

test('PDF: isProtectedPdfEditorialContext protects public UFMG/FALE/FAE editorial colophons and ISBN/ISSN blocks', () => {
  const lines = [
    'Vissungos: cantos afro-descendentes em Minas Gerais',
    'Setor de Publicações — FALE/UFMG',
    'Endereço para correspondência: Av. Antônio Carlos, 6627 — Campus Pampulha',
    'Telefone: (31) 3409-6072 · publicacoes@letras.ufmg.br',
    'ISBN 978-85-7758-123-4 · Imprensa Universitária',
    'Capítulo 1 — Introdução',
    'Relato de pesquisa de campo.',
    'Contato pessoal: aluno.teste@gmail.com e telefone (31) 99123-4567',
  ];

  assert.equal(isProtectedPdfEditorialContext(lines, 1), true);
  assert.equal(isProtectedPdfEditorialContext(lines, 2), true);
  assert.equal(isProtectedPdfEditorialContext(lines, 3), true);
  assert.equal(isProtectedPdfEditorialContext(lines, 4), true);
  assert.equal(isProtectedPdfEditorialContext(lines, 7), false);
});

test('PDF: buildSelectiveRedactedPdf keeps untouched pages vector & Ctrl+F searchable while rasterizing only redacted pages', async () => {
  const srcPdf = await PDFDocument.create();
  const font = await srcPdf.embedFont(StandardFonts.Helvetica);
  srcPdf.setAuthor('Pesquisador Original');
  srcPdf.setTitle('Livro Historico Vissungos');

  const p1 = srcPdf.addPage([595, 842]);
  p1.drawText('Capitulo 1: Cantos historicos preservados em vetor Ctrl+F', { x: 50, y: 780, size: 12, font });

  const p2 = srcPdf.addPage([595, 842]);
  p2.drawText('Contato privado sensivel: joao.discente@gmail.com', { x: 50, y: 780, size: 12, font });

  const p3 = srcPdf.addPage([595, 842]);
  p3.drawText('Tabela historica 1719 1818 preservada integralmente', { x: 50, y: 780, size: 12, font });

  const originalBytes = await srcPdf.save();

  // Rasterize ONLY page index 1 (page 2)
  const rasterMap = new Map<number, SelectiveRasterPageInput>([
    [1, { widthPt: 595, heightPt: 842, imageBytes: TINY_PNG_BYTES, format: 'png' }],
  ]);

  const selectiveBytes = await buildSelectiveRedactedPdf(originalBytes, rasterMap, {
    scrubMetadata: true,
  });

  const outDoc = await PDFDocument.load(selectiveBytes, { updateMetadata: false });
  assert.equal(outDoc.getPageCount(), 3);
  assert.equal(outDoc.getAuthor(), 'Autoria Ocultada');
  assert.equal(outDoc.getProducer(), 'Programa Memória Viva (LGPD/LAI)');
  assert.equal(outDoc.getPages()[1].node.lookup(PDFName.of('Annots')), undefined);

  // Page 1 and Page 3 stayed vector (keep embedded /F... font entries); Page 2 has 0 font entries and Image XObject
  const p1Res = outDoc.getPages()[0].node.lookup(PDFName.of('Resources'))?.toString() ?? '';
  const p2Res = outDoc.getPages()[1].node.lookup(PDFName.of('Resources'))?.toString() ?? '';
  const p3Res = outDoc.getPages()[2].node.lookup(PDFName.of('Resources'))?.toString() ?? '';
  assert.match(p1Res, /\/Font\s*<<[^>]*\d+\s+0\s+R/);
  assert.match(p3Res, /\/Font\s*<<[^>]*\d+\s+0\s+R/);
  assert.doesNotMatch(p2Res, /\/Font\s*<<[^>]*\d+\s+0\s+R/);
  assert.match(p2Res, /\/XObject[\s\S]*?\/Image/);

  const audit = await auditRedactedPdf(selectiveBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'UFMG_Vissungos_publico_anonimizado.pdf',
    redactedTerms: ['joao.discente@gmail.com'],
    scrubMetadata: true,
    redactedBoxesCount: 1,
    rasterizedPageIndices: [1],
  });
  assert.equal(audit.passed, true, `Unexpected PDF audit issues: ${JSON.stringify(audit.issues)}`);
  assert.equal(audit.sha256.length, 64);
});

// =============================================================================
// 2. PPTX: In-place XML redaction preserving 100% media, theme, masters & xfrm
// =============================================================================

test('PPTX: in-place redaction edits split <a:t> & notes, preserves ppt/media, slideMasters, theme & xfrm, removes mailto .rels', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );
  const presXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`;
  zip.file('ppt/presentation.xml', presXml);
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`
  );
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:spPr><a:xfrm><a:off x="914400" y="457200"/><a:ext cx="6858000" cy="1143000"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:p>
            <a:r><a:rPr><a:hlinkClick r:id="rId2"/></a:rPr><a:t>Contato discente: maria.</a:t></a:r>
            <a:r><a:t>silva@gmail.com</a:t></a:r>
            <a:r><a:t> — Discente: Maria Souza Ferreira — Coord.: Nilma Lino Gomes</a:t></a:r>
          </a:p>
          <a:p>
            <a:r><a:rPr><a:hlinkClick r:id="rId3"/></a:rPr><a:t>Site UFMG</a:t></a:r>
          </a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`
  );
  zip.file(
    'ppt/slides/_rels/slide1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/mapa.png"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:maria.silva@gmail.com" TargetMode="External"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://ufmg.br" TargetMode="External"/>
</Relationships>`
  );
  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Telefone particular do aluno: (31) 98765-4321</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>`
  );
  const masterXml = `<?xml version="1.0" encoding="UTF-8"?><p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`;
  const layoutXml = `<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>`;
  const themeXml = `<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="MemoriaViva"/>`;
  zip.file('ppt/slideMasters/slideMaster1.xml', masterXml);
  zip.file('ppt/slideLayouts/slideLayout1.xml', layoutXml);
  zip.file('ppt/theme/theme1.xml', themeXml);
  zip.file('ppt/media/mapa.png', TINY_PNG_BYTES);
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:creator>Autor Confidencial</dc:creator>
  <cp:lastModifiedBy>Autor Confidencial</cp:lastModifiedBy>
</cp:coreProperties>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const res = await redactMemoriaVivaPptx(inputBytes, 'UFMG_UNIAFRO_Seminario_2012.pptx', {
    profile: 'PUBLICO_ANONIMIZADO',
    discenteNames: ['Maria Souza Ferreira'],
    preservedDocenteNames: ['Nilma Lino Gomes'],
  });

  assert.equal(res.audit.passed, true, `PPTX audit issues: ${JSON.stringify(res.audit.issues)}`);
  assert.equal(res.audit.sha256.length, 64);

  const pkg = inspectZipPackaging(res.bytes);
  assert.equal(pkg.emptyDirEntries.length, 0);
  assert.equal(pkg.nonDeflateEntries.length, 0);

  const outZip = await JSZip.loadAsync(res.bytes);
  const outSlide = await outZip.file('ppt/slides/slide1.xml')!.async('string');
  const outNotes = await outZip.file('ppt/notesSlides/notesSlide1.xml')!.async('string');
  const outRels = await outZip.file('ppt/slides/_rels/slide1.xml.rels')!.async('string');
  const outMedia = await outZip.file('ppt/media/mapa.png')!.async('uint8array');
  const outCore = await outZip.file('docProps/core.xml')!.async('string');

  assert.doesNotMatch(outSlide, /maria\.silva@gmail\.com/i);
  assert.doesNotMatch(outSlide, /Maria Souza Ferreira/i);
  assert.match(outSlide, /Nilma Lino Gomes/);
  assert.match(outSlide, /x="914400" y="457200"/); // <a:xfrm> intact
  assert.doesNotMatch(outSlide, /r:id="rId2"/); // removed mailto hlinkClick
  assert.match(outSlide, /r:id="rId3"/); // kept public UFMG link
  assert.doesNotMatch(outRels, /mailto:/i);
  assert.match(outRels, /https:\/\/ufmg\.br/);
  assert.doesNotMatch(outNotes, /98765-4321/);
  assert.deepEqual(outMedia, TINY_PNG_BYTES);
  assert.equal(await outZip.file('ppt/slideMasters/slideMaster1.xml')!.async('string'), masterXml);
  assert.equal(await outZip.file('ppt/slideLayouts/slideLayout1.xml')!.async('string'), layoutXml);
  assert.equal(await outZip.file('ppt/theme/theme1.xml')!.async('string'), themeXml);
  assert.equal(await outZip.file('ppt/presentation.xml')!.async('string'), presXml);
  assert.match(outCore, /Autoria Ocultada/);
  assert.doesNotMatch(outCore, /Autor Confidencial/);
});

// =============================================================================
// 3. ODF (.ods, .odt, .odp): mimetype first STORE, content DEFLATE, meta clean
// =============================================================================

test('ODF (.ods): redacts discente schema + freezes Lattes COUNTIF + preserves SUM + mimetype first STORE', async () => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet');
  zip.file(
    'META-INF/manifest.xml',
    `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>`
  );
  zip.file(
    'meta.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0">
  <office:meta>
    <meta:initial-creator>Secretaria Original</meta:initial-creator>
    <dc:creator>Secretaria Original</dc:creator>
  </office:meta>
</office:document-meta>`
  );
  zip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:spreadsheet>
    <table:table table:name="0_Resumo">
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Indicador</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>Valor</text:p></table:table-cell>
      </table:table-row>
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Total Lattes Discentes</text:p></table:table-cell>
        <table:table-cell office:value-type="float" office:value="1" table:formula="of:=COUNTIF([1_Discentes.C2:C5];&quot;*lattes.cnpq.br*&quot;)"><text:p>1</text:p></table:table-cell>
      </table:table-row>
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Total Geral</text:p></table:table-cell>
        <table:table-cell office:value-type="float" office:value="10" table:formula="of:=SUM([.B2:.B2])"><text:p>10</text:p></table:table-cell>
      </table:table-row>
    </table:table>
    <table:table table:name="1_Discentes">
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Nome_Completo</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>Email</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>Lattes</text:p></table:table-cell>
      </table:table-row>
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>Carlos Eduardo Batista</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>carlos.batista@gmail.com</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>http://lattes.cnpq.br/1234567890123456</text:p></table:table-cell>
      </table:table-row>
    </table:table>
  </office:spreadsheet></office:body>
</office:document-content>`
  );

  const inputBytes = await repackOdfZipCleanUint8Array(zip);
  const res = await redactMemoriaVivaOdf(inputBytes, 'UFMG_Diretorio_UNIAFRO.ods', {
    profile: 'PUBLICO_ANONIMIZADO',
  });

  assert.equal(res.audit.passed, true, `ODS audit issues: ${JSON.stringify(res.audit.issues)}`);
  assert.equal(res.audit.sha256.length, 64);

  const odfPkg = inspectOdfZipPackaging(res.bytes);
  assert.equal(odfPkg.firstEntryName, 'mimetype');
  assert.equal(odfPkg.mimetypeStoredUncompressed, true);
  assert.equal(odfPkg.emptyDirEntries.length, 0);
  assert.equal(odfPkg.nonDeflateOtherEntries.length, 0);

  const outZip = await JSZip.loadAsync(res.bytes);
  const outContent = await outZip.file('content.xml')!.async('string');
  const outMeta = await outZip.file('meta.xml')!.async('string');
  assert.doesNotMatch(outContent, /Carlos Eduardo Batista/i);
  assert.doesNotMatch(outContent, /carlos\.batista@gmail\.com/i);
  assert.doesNotMatch(outContent, /lattes\.cnpq\.br/i);
  assert.match(outContent, /table:formula="of:=SUM/); // SUM preserved
  assert.doesNotMatch(outContent, /COUNTIF/); // Lattes COUNTIF frozen
  assert.match(outMeta, /Autoria Ocultada/);
  assert.doesNotMatch(outMeta, /meta:initial-creator/);
});

test('ODF (.odt & .odp): removes tracked-changes & annotations, unwraps mailto:, preserves Pictures/* & mimetype STORE', async () => {
  const odtZip = new JSZip();
  odtZip.file('mimetype', 'application/vnd.oasis.opendocument.text');
  odtZip.file(
    'meta.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0">
  <office:meta><meta:initial-creator>Fulano</meta:initial-creator><dc:creator>Fulano</dc:creator></office:meta>
</office:document-meta>`
  );
  odtZip.file(
    'styles.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:master-styles><style:master-page style:name="Standard"><style:header><text:p>Cabecalho privado: docente.privado@gmail.com</text:p></style:header></style:master-page></office:master-styles>
</office:document-styles>`
  );
  odtZip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:xlink="http://www.w3.org/1999/xlink">
  <office:body><office:text>
    <text:tracked-changes><text:changed-region text:id="c1"><text:deletion><text:p>CPF antigo 123.456.789-09</text:p></text:deletion></text:changed-region></text:tracked-changes>
    <text:p>Contato: <text:a xlink:href="mailto:ana.aluna@yahoo.com.br">ana.aluna@yahoo.com.br</text:a><office:annotation><text:p>Nota privada</text:p></office:annotation></text:p>
  </office:text></office:body>
</office:document-content>`
  );
  odtZip.file('Pictures/foto.png', TINY_PNG_BYTES);

  const odtIn = await repackOdfZipCleanUint8Array(odtZip);
  const odtRes = await redactMemoriaVivaOdf(odtIn, 'UFMG_Ata_UNIAFRO.odt', {
    profile: 'PUBLICO_ANONIMIZADO',
  });
  assert.equal(odtRes.audit.passed, true, `ODT audit issues: ${JSON.stringify(odtRes.audit.issues)}`);
  const odtOutZip = await JSZip.loadAsync(odtRes.bytes);
  const odtContent = await odtOutZip.file('content.xml')!.async('string');
  const odtStyles = await odtOutZip.file('styles.xml')!.async('string');
  assert.doesNotMatch(odtContent, /tracked-changes/);
  assert.doesNotMatch(odtContent, /office:annotation/);
  assert.doesNotMatch(odtContent, /mailto:/i);
  assert.doesNotMatch(odtStyles, /docente\.privado@gmail\.com/i);
  assert.deepEqual(await odtOutZip.file('Pictures/foto.png')!.async('uint8array'), TINY_PNG_BYTES);

  // .odp
  const odpZip = new JSZip();
  odpZip.file('mimetype', 'application/vnd.oasis.opendocument.presentation');
  odpZip.file(
    'meta.xml',
    `<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><dc:creator>Autor Slide</dc:creator></office:meta></office:document-meta>`
  );
  odpZip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:presentation><draw:page draw:name="Slide 1"><draw:frame><draw:text-box><text:p>Apresentação: <text:span>pedro.egresso@hotmail.com</text:span></text:p></draw:text-box></draw:frame></draw:page></office:presentation></office:body>
</office:document-content>`
  );
  odpZip.file('Pictures/mapa.png', TINY_PNG_BYTES);

  const odpIn = await repackOdfZipCleanUint8Array(odpZip);
  const odpRes = await redactMemoriaVivaOdf(odpIn, 'UFMG_Apresentacao.odp', {
    profile: 'PUBLICO_ANONIMIZADO',
  });
  assert.equal(odpRes.audit.passed, true, `ODP audit issues: ${JSON.stringify(odpRes.audit.issues)}`);
  const odpPkg = inspectOdfZipPackaging(odpRes.bytes);
  assert.equal(odpPkg.firstEntryName, 'mimetype');
  assert.equal(odpPkg.mimetypeStoredUncompressed, true);
  const odpOutZip = await JSZip.loadAsync(odpRes.bytes);
  assert.deepEqual(await odpOutZip.file('Pictures/mapa.png')!.async('uint8array'), TINY_PNG_BYTES);
  assert.doesNotMatch(await odpOutZip.file('content.xml')!.async('string'), /pedro\.egresso@hotmail\.com/i);
});

// =============================================================================
// 4. CSV / TSV: Delimiter detection, schema + Passada 2 & UTF-8 BOM
// =============================================================================

test('CSV/TSV: detects semicolon and tab delimiters, applies schema + Passada 2 and exports UTF-8 BOM', async () => {
  const csvText = [
    'Nome_Completo;Email;Telefone;Observacoes',
    'Fernanda Lima Costa;fernanda.costa@gmail.com;(31) 99988-7766;Remetente: Fernanda Lima Costa <fernanda.costa@gmail.com>',
  ].join('\n');

  const csvRes = await redactMemoriaVivaCsv(
    new TextEncoder().encode(csvText),
    'UFMG_Lista_Cursistas.csv',
    { profile: 'PUBLICO_ANONIMIZADO' }
  );
  assert.equal(csvRes.delimiter, ';');
  assert.equal(csvRes.audit.passed, true, `CSV audit issues: ${JSON.stringify(csvRes.audit.issues)}`);
  // UTF-8 BOM check (EF BB BF)
  assert.equal(csvRes.bytes[0], 0xef);
  assert.equal(csvRes.bytes[1], 0xbb);
  assert.equal(csvRes.bytes[2], 0xbf);
  const csvOutText = new TextDecoder('utf-8').decode(csvRes.bytes);
  assert.doesNotMatch(csvOutText, /Fernanda Lima Costa/i);
  assert.doesNotMatch(csvOutText, /fernanda\.costa@gmail\.com/i);
  assert.doesNotMatch(csvOutText, /99988-7766/);

  const tsvText = [
    'Nome\tEmail\tLattes',
    'Lucas Ribeiro Santos\tlucas.santos@uol.com.br\thttp://lattes.cnpq.br/9988776655443322',
  ].join('\n');

  const tsvRes = await redactMemoriaVivaCsv(
    new TextEncoder().encode(tsvText),
    'UFMG_Egressos.tsv',
    { profile: 'PUBLICO_ANONIMIZADO' }
  );
  assert.equal(tsvRes.delimiter, '\t');
  assert.equal(tsvRes.audit.passed, true);
  assert.equal(tsvRes.bytes[0], 0xef);
  const tsvOutText = new TextDecoder('utf-8').decode(tsvRes.bytes);
  assert.doesNotMatch(tsvOutText, /Lucas Ribeiro Santos/i);
  assert.doesNotMatch(tsvOutText, /lattes\.cnpq\.br/i);
});

// =============================================================================
// 5. Legacy Office 97–2003 OLE2 Safety Policy
// =============================================================================

test('Legacy Office 97–2003 OLE2: blocks .ppt, .xls and image-bearing .doc; allows opt-in extraction only for simple .doc', async () => {
  const pptOle = buildMinimalOle2Cfb([
    { name: 'PowerPoint Document', data: new Uint8Array([0x0f, 0x00, 0xe8, 0x03, 0, 0, 0, 0]) },
  ]);
  const pptCheck = inspectLegacyBinaryOffice(pptOle, 'Apresentacao_2009.ppt');
  assert.ok(pptCheck);
  assert.equal(pptCheck.kind, 'ppt');
  assert.equal(pptCheck.blocked, true);
  assert.equal(pptCheck.allowSanitizedExtraction, false);

  const xlsOle = buildMinimalOle2Cfb([
    { name: 'Workbook', data: new Uint8Array([0x09, 0x08, 0x10, 0x00, 0, 0, 0, 0]) },
  ]);
  const xlsCheck = inspectLegacyBinaryOffice(xlsOle, 'Planilha_2008.xls');
  assert.ok(xlsCheck);
  assert.equal(xlsCheck.kind, 'xls');
  assert.equal(xlsCheck.blocked, true);
  assert.equal(xlsCheck.allowSanitizedExtraction, false);

  const docWithImageOle = buildMinimalOle2Cfb([
    { name: 'WordDocument', data: buildSimpleWordDocumentStream('Texto com imagem \x01 anexada.\r') },
    { name: 'Data', data: TINY_PNG_BYTES },
  ]);
  const docImgCheck = inspectLegacyBinaryOffice(docWithImageOle, 'Relatorio_Fotos_2008.doc');
  assert.ok(docImgCheck);
  assert.equal(docImgCheck.kind, 'doc');
  assert.equal(docImgCheck.hasEmbeddedImagesOrObjects, true);
  assert.equal(docImgCheck.blocked, true);
  assert.equal(docImgCheck.allowSanitizedExtraction, false);

  const simpleDocOle = buildMinimalOle2Cfb([
    {
      name: 'WordDocument',
      data: buildSimpleWordDocumentStream('Ata UNIAFRO 2009\rContato: maria.aluna@gmail.com\r'),
    },
  ]);
  const simpleDocCheck = inspectLegacyBinaryOffice(simpleDocOle, 'Ata_Simples_2009.doc');
  assert.ok(simpleDocCheck);
  assert.equal(simpleDocCheck.kind, 'doc');
  assert.equal(simpleDocCheck.hasEmbeddedImagesOrObjects, false);
  assert.equal(simpleDocCheck.blocked, false);
  assert.equal(simpleDocCheck.allowSanitizedExtraction, true);

  // Opt-in sanitized PDF extraction for simple .doc
  const parsedDoc = parseLegacyDoc(simpleDocOle, 'Ata_Simples_2009.doc');
  const findings = analyzeDocument(parsedDoc, 'memoria_viva_publico');
  const sanitizedPdf = await exportLegacyDocAsSanitizedPdf(parsedDoc, findings, 'legal', true);
  const loadedPdf = await PDFDocument.load(sanitizedPdf, { updateMetadata: false });
  assert.equal(loadedPdf.getAuthor(), 'Autoria Ocultada');
  assert.equal(loadedPdf.getProducer(), 'Programa Memória Viva (LGPD/LAI)');

  // Disguised RTF with .doc extension is NOT OLE2 -> must return null
  const rtfBytes = new TextEncoder().encode('{\\rtf1\\ansi Documento RTF disfarcado}');
  assert.equal(inspectLegacyBinaryOffice(rtfBytes, 'Notas_2011.doc'), null);
});

// =============================================================================
// 6. Microajustes: Intervalos históricos (XI-XXI), agência bancária PDF e caixa estreita
// =============================================================================

test('Historical year ranges (1451-1870, 1520-1870, 1719-1743) are preserved in PPTX, DOCX/PDF text and detector', async () => {
  const sampleText =
    'Tráfico transatlântico (1451-1870), rotas atlânticas 1520-1870, ciclo do ouro 1719-1743 e período 1888–1930. Contato real: (31) 99876-5432.';

  // 1) Shared text redactor (.docx / .pptx / .pdf / .odf / .csv)
  const textRes = redactDocxParagraphText(sampleText, {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
    barMask: '████████████',
    preserveInstitutionalPhones: true,
    discentePatterns: [],
    preservedDocenteSet: new Set(),
    customTerms: [],
  });
  assert.match(textRes.redactedText, /1451-1870/);
  assert.match(textRes.redactedText, /1520-1870/);
  assert.match(textRes.redactedText, /1719-1743/);
  assert.match(textRes.redactedText, /1888–1930/);
  assert.doesNotMatch(textRes.redactedText, /99876-5432/);

  // 2) Full .pptx slide 11 scenario
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide11.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`
  );
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide11.xml"/></Relationships>`
  );
  zip.file(
    'ppt/slides/slide11.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Mapa histórico da diáspora (1451-1870) e registros 1719-1743</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
  );
  const pptxBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const pptxRes = await redactMemoriaVivaPptx(pptxBytes, 'Aula_Historia.pptx', {
    profile: 'PUBLICO_ANONIMIZADO',
  });
  assert.equal(pptxRes.audit.passed, true);
  const outSlide11 = await (await JSZip.loadAsync(pptxRes.bytes)).file('ppt/slides/slide11.xml')!.async('string');
  assert.match(outSlide11, /1451-1870/);
  assert.match(outSlide11, /1719-1743/);

  // 3) Live detector preview
  const syntheticDoc = {
    id: 'hist-1',
    fileName: 'historia.txt',
    format: 'txt' as const,
    sizeBytes: sampleText.length,
    originalBytes: new TextEncoder().encode(sampleText),
    metadata: {},
    sections: [
      {
        id: 'sec-1',
        title: 'Slide 11',
        blocks: [{ kind: 'paragraph' as const, id: 'p-1', text: sampleText }],
      },
    ],
  };
  const findings = analyzeDocument(syntheticDoc, 'memoria_viva_publico');
  assert.equal(findings.some((f) => /1451-1870|1520-1870|1719-1743|1888–1930/.test(f.matchedText)), false);
  assert.equal(findings.some((f) => f.matchedText.includes('99876-5432')), true);
});

test('PDF: captures bank agency numbers (Nº da agência: 1514-8 & standalone 1514-8) and fits compact centered label in narrow boxes', () => {
  // Labeled agency
  const labeled = findPdfBankAgencySpans('Banco: Banco do Brasil  Nº da agência: 1514-8');
  assert.equal(labeled.length, 1);
  assert.equal(labeled[0].original, '1514-8');
  assert.equal(labeled[0].category, 'SENSITIVE_DOCUMENT_ID');

  // Standalone agency in PDF split table column
  const standalone = findPdfBankAgencySpans('1514-8');
  assert.equal(standalone.length, 1);
  assert.equal(standalone[0].original, '1514-8');

  // Must NOT false-positive on ISBN, year range, or editorial block
  assert.equal(findPdfBankAgencySpans('ISBN 978-85-7758-123-4').length, 0);
  assert.equal(findPdfBankAgencySpans('Período 1451-1870').length, 0);
  assert.equal(findPdfBankAgencySpans('1514-8', { isEditorialBlock: true }).length, 0);

  // Narrow box label selection: uses monotonic char width estimate (0.62 * fontSize * len)
  const measure = (text: string, fontSize: number) => text.length * fontSize * 0.62;

  // Wide box -> keeps full shortTag
  const wide = selectPdfBoxLabel({
    category: 'SENSITIVE_DOCUMENT_ID',
    shortTag: 'OCULTADO · LGPD Art. 6º III (Dado Cadastral)',
    availW: 260,
    availH: 20,
    canvasHeight: 1600,
    measureWidth: measure,
  });
  assert.ok(wide);
  assert.equal(wide.text, 'OCULTADO · LGPD Art. 6º III (Dado Cadastral)');
  assert.ok(measure(wide.text, wide.fontSize) <= 260 * 0.94);

  // Medium-narrow box (e.g. agency "1514-8" ~ 72px wide) -> falls back cleanly to "OCULTADO (LGPD/LAI)" without clipping
  const narrow = selectPdfBoxLabel({
    category: 'SENSITIVE_DOCUMENT_ID',
    shortTag: 'OCULTADO · LGPD Art. 6º III (Dado Cadastral)',
    availW: 72,
    availH: 18,
    canvasHeight: 1600,
    measureWidth: measure,
  });
  assert.ok(narrow);
  assert.equal(narrow.text, 'OCULTADO (LGPD/LAI)');
  assert.ok(measure(narrow.text, narrow.fontSize) <= 72 * 0.94);

  // Very narrow box (~ 40px wide) -> falls back to "OCULTADO" without clipping
  const tiny = selectPdfBoxLabel({
    category: 'SENSITIVE_DOCUMENT_ID',
    shortTag: 'OCULTADO · LGPD Art. 6º III (Dado Cadastral)',
    availW: 40,
    availH: 16,
    canvasHeight: 1600,
    measureWidth: measure,
  });
  assert.ok(tiny);
  assert.equal(tiny.text, 'OCULTADO');
  assert.ok(measure(tiny.text, tiny.fontSize) <= 40 * 0.94);
});

test('MV-DOC-127 PDF false-positive fixes: SciELO pid URL & alnum boundary (p.62), bibliography/title raça: (p.65), and UNESP/FAAC/UFSCar/UEMG/UFMG institutional footers (p.67/69)', () => {
  const runLine = (
    text: string,
    opts: {
      isEditorialBlock?: boolean;
      inBibliographySection?: boolean;
      isCadastralFormPage?: boolean;
      prevLineText?: string;
    } = {}
  ) => {
    const detected = redactDocxParagraphText(text, {
      profile: 'PUBLICO_ANONIMIZADO',
      redactionMode: 'legal',
      barMask: '████████████',
      preserveInstitutionalPhones: true,
      discentePatterns: [],
      preservedDocenteSet: new Set(),
      customTerms: [],
    });
    const bankSpans = findPdfBankAgencySpans(text, { isEditorialBlock: Boolean(opts.isEditorialBlock) });
    const merged = [...detected.replacements, ...bankSpans];
    return filterPdfLineReplacements(text, merged, {
      isEditorialBlock: Boolean(opts.isEditorialBlock),
      inBibliographySection: Boolean(opts.inBibliographySection),
      isCadastralFormPage: Boolean(opts.isCadastralFormPage),
      prevLineText: opts.prevLineText,
    });
  };

  // 1) Página 62: URL SciELO / pid=S0101-546X2002000100008 / Lattes / dígitos colados a alfanuméricos -> 0 falsos positivos
  const scieloLine =
    'Disponível em: <http://www.scielo.br/scielo.php?script=sci_arttext&pid=S0101-546X2002000100008&lng=pt>. Acesso em: 10 mar. 2005.';
  assert.equal(runLine(scieloLine).length, 0, 'SciELO pid URL must never trigger CPF/phone');

  const wrappedPidLine = 'pid=S0101-546X2002000100008&lng=pt&nrm=iso';
  assert.equal(
    runLine(wrappedPidLine, {
      prevLineText: 'http://www.scielo.br/scielo.php?script=sci_arttext&',
    }).length,
    0,
    'Wrapped SciELO pid continuation must never trigger CPF/phone'
  );

  const alnumGluedLine = 'Código S0101-546X2002000100008 e identificador ABC31998765432DEF';
  assert.equal(runLine(alnumGluedLine).length, 0, 'Alnum-glued numeric tokens must never trigger CPF/phone');

  // Controle positivo 1: CPF e telefone reais isolados continuam detectados
  const realPersonalLine = 'CPF: 123.456.789-01 — Telefone pessoal: (31) 99876-5432';
  const realHits = runLine(realPersonalLine);
  assert.ok(realHits.some((h) => h.original.includes('123.456.789-01')), 'Real CPF must still be detected');
  assert.ok(realHits.some((h) => h.original.includes('99876-5432')), 'Real phone must still be detected');

  // 2) Página 65: `raça:` / `cor:` / `etnia:` em referências bibliográficas ou título de livro/artigo -> 0 falsos positivos
  const bookTitleLine =
    'AZEVEDO, José Clóvis de et al. Educação cidadã, etnia e raça: o trato pedagógico da diversidade. Petrópolis: Vozes, 2000.';
  assert.equal(
    runLine(bookTitleLine, { inBibliographySection: true }).length,
    0,
    'raça: in REFERÊNCIAS must never trigger'
  );
  assert.equal(
    runLine(bookTitleLine, { inBibliographySection: false }).length,
    0,
    'raça: embedded in book title outside REFERÊNCIAS must never trigger'
  );
  assert.equal(
    runLine('raça: o trato pedagógico da diversidade. Petrópolis: Vozes, 2000.', {
      inBibliographySection: false,
    }).length,
    0,
    'Wrapped book subtitle after raça: without IBGE category must never trigger'
  );
  assert.equal(
    runLine('Cor: Preta', { inBibliographySection: true }).length,
    0,
    'Even short Cor: inside REFERÊNCIAS/BIBLIOGRAFIA must never trigger'
  );

  // Controle positivo 2: ficha cadastral / autodeclaração IBGE curta fora de referências continua detectada
  const ibgeFormHits = runLine('Cor/Raça: Parda', {
    inBibliographySection: false,
    isCadastralFormPage: true,
  });
  assert.ok(
    ibgeFormHits.some((h) => h.category === 'SENSITIVE_PERSONAL_DATA' && h.original.trim() === 'Parda'),
    'IBGE self-declaration on cadastral form must still be detected'
  );
  const ibgeSingleHits = runLine('Etnia: Indígena', {
    inBibliographySection: false,
    isCadastralFormPage: false,
  });
  assert.ok(
    ibgeSingleHits.some((h) => h.category === 'SENSITIVE_PERSONAL_DATA' && h.original.trim() === 'Indígena'),
    'Explicit IBGE category after Etnia: must still be detected'
  );

  // 3) Páginas 67 e 69: rodapés institucionais de eventos/núcleos de universidades públicas (UNESP, FAAC, Depto de Ciências Humanas, Núcleo Pela Tolerância, UFSCar, UEMG, UFMG)
  const footerUnespLines = [
    'I Seminário de Educação e Relações Étnico-Raciais',
    'Núcleo Pela Tolerância — Depto de Ciências Humanas',
    'FAAC — UNESP — Campus de Bauru',
    'Endereço: Av. Eng. Luiz Edmundo Carrijo Coube, 14-01 - CEP 17033-360 - Bauru/SP',
    'Fone: (14) 3103-6000 / Fax: (14) 3103-6071 — nucleo@faac.unesp.br',
  ];
  assert.equal(isProtectedPdfEditorialContext(footerUnespLines, 3), true);
  assert.equal(isProtectedPdfEditorialContext(footerUnespLines, 4), true);
  assert.equal(
    runLine(footerUnespLines[3], { isEditorialBlock: isProtectedPdfEditorialContext(footerUnespLines, 3) }).length,
    0,
    'UNESP/FAAC institutional address and CEP must be preserved'
  );
  assert.equal(
    runLine(footerUnespLines[4], { isEditorialBlock: isProtectedPdfEditorialContext(footerUnespLines, 4) }).length,
    0,
    'UNESP/FAAC institutional phone, fax, and @unesp.br email must be preserved'
  );

  const footerUfscarLines = [
    'Universidade Federal de São Carlos — UFSCar — Campus São Carlos',
    'Rodovia Washington Luís, km 235 - CEP 13565-905',
    'Tel: (16) 3351-8111 · Fax: (16) 3361-2081',
  ];
  assert.equal(isProtectedPdfEditorialContext(footerUfscarLines, 2), true);
  assert.equal(
    runLine(footerUfscarLines[2], { isEditorialBlock: true }).length,
    0,
    'UFSCar institutional phone/fax must be preserved'
  );

  // Controle negativo 3: contato pessoal (gmail ou endereço residencial) NÃO é protegido mesmo próximo a menção institucional
  const personalNearInst = [
    'Núcleo Pela Tolerância — UNESP',
    'Endereço residencial: Rua das Acácias, 45 - Bairro Centro - CEP 30110-000',
    'Contato pessoal: bolsista@gmail.com - Tel: (14) 99111-2233',
  ];
  assert.equal(isProtectedPdfEditorialContext(personalNearInst, 1), false);
  assert.equal(isProtectedPdfEditorialContext(personalNearInst, 2), false);
  assert.ok(
    runLine(personalNearInst[2], {
      isEditorialBlock: isProtectedPdfEditorialContext(personalNearInst, 2),
    }).length >= 2,
    'Personal email and phone must still be detected'
  );
});

