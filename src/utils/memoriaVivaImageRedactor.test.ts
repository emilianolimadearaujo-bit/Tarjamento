import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { PDFDocument } from 'pdf-lib';
import { detectMemoriaVivaFileKind } from './memoriaVivaFileRouter';
import {
  buildImageAuditJson,
  buildSanitizedImageFileName,
  collectImageLegalBases,
  countImageBoxesBySource,
  detectSensitiveBoxesFromOcrLines,
  detectSupportedImageFormat,
  extendTableBottomUsingCanvasBorders,
  extractOcrLinesFromTesseractPage,
  getUnsupportedImageMessage,
  IMAGE_EXIF_REMOVAL_ATTESTATION,
  IMAGE_REDACTION_CATEGORY_LIST,
  isUnsupportedImageExtension,
  mergeOcrImageBoxes,
  pixelateRgbaBuffer,
  resolveOutputImageFormat,
  rotateImageBoxes90,
  rotateNormalizedRect90,
  type ImageRedactionBox,
  type OcrLineItem,
  type OcrWordItem,
  type VerticalDividerImageData,
} from './memoriaVivaImageRedactor';
import { exportRedactedImageToPdf } from './memoriaVivaToPdfExporter';
import { parseAndClampPdfPageInput } from './pdfPageNav';

/** Gera um PNG RGBA válido em memória com dimensões arbitrárias para testes Node sem dependências externas */
function makeMinimalPngBytes(width: number, height: number): Uint8Array {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Uint8Array): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
    return out;
  };

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const idx = y * stride + 1 + x * 3;
      raw[idx] = (x * 19) & 0xff;
      raw[idx + 1] = (y * 23) & 0xff;
      raw[idx + 2] = 180;
    }
  }
  const compressed = new Uint8Array(deflateSync(raw));

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const cIhdr = chunk('IHDR', ihdr);
  const cIdat = chunk('IDAT', compressed);
  const cIend = chunk('IEND', new Uint8Array(0));

  const full = new Uint8Array(sig.length + cIhdr.length + cIdat.length + cIend.length);
  let off = 0;
  for (const part of [sig, cIhdr, cIdat, cIend]) {
    full.set(part, off);
    off += part.length;
  }
  return full;
}

test('Image format detection, router integration, and output format rules (.jpg/.jpeg -> .jpg; .png/.webp/.bmp -> .png)', () => {
  assert.equal(detectSupportedImageFormat('foto_evento.JPG'), 'jpg');
  assert.equal(detectSupportedImageFormat('oficina.jpeg'), 'jpeg');
  assert.equal(detectSupportedImageFormat('documento_scan.png'), 'png');
  assert.equal(detectSupportedImageFormat('acervo.webp'), 'webp');
  assert.equal(detectSupportedImageFormat('ficha.bmp'), 'bmp');

  assert.equal(detectMemoriaVivaFileKind('foto_oficina.jpg'), 'image');
  assert.equal(detectMemoriaVivaFileKind('scan_01.png'), 'image');
  assert.equal(detectMemoriaVivaFileKind('arquivo_camera.heic'), 'unsupported_image');
  assert.equal(detectMemoriaVivaFileKind('scan_antigo.tiff'), 'unsupported_image');
  assert.equal(isUnsupportedImageExtension('foto.heic'), true);
  assert.equal(isUnsupportedImageExtension('foto.jpg'), false);
  assert.match(getUnsupportedImageMessage('foto.heic'), /\.heic/i);
  assert.match(getUnsupportedImageMessage('foto.heic'), /\.jpg.*\.png/i);

  assert.deepEqual(resolveOutputImageFormat('jpg'), {
    outputFormat: 'jpg',
    outputMime: 'image/jpeg',
    jpegQuality: 0.92,
  });
  assert.deepEqual(resolveOutputImageFormat('jpeg'), {
    outputFormat: 'jpg',
    outputMime: 'image/jpeg',
    jpegQuality: 0.92,
  });
  assert.deepEqual(resolveOutputImageFormat('png'), {
    outputFormat: 'png',
    outputMime: 'image/png',
  });
  assert.deepEqual(resolveOutputImageFormat('webp'), {
    outputFormat: 'png',
    outputMime: 'image/png',
  });
  assert.deepEqual(resolveOutputImageFormat('bmp'), {
    outputFormat: 'png',
    outputMime: 'image/png',
  });

  // 5 standardized categories present
  assert.equal(IMAGE_REDACTION_CATEGORY_LIST.length, 5);
  assert.ok(IMAGE_REDACTION_CATEGORY_LIST.some((c) => c.id === 'MINOR_IMAGE' && /ECA Art\. 17/i.test(c.label)));
  assert.ok(IMAGE_REDACTION_CATEGORY_LIST.some((c) => c.id === 'OPAQUE_PLAIN' && !c.supportsLegend));
});

test('buildSanitizedImageFileName strips student civil names & secrecy labels and appends _publico_anonimizado', () => {
  const sanitized = buildSanitizedImageFileName(
    'RESTRITO_MV-IMG-014_Maria_Clara_Silva_Oficina.jpeg',
    'PUBLICO_ANONIMIZADO',
    'jpg',
    {
      discenteNames: ['Maria Clara Silva'],
      preservedDocenteNames: ['Nilma Lino Gomes'],
    }
  );
  assert.equal(sanitized, 'MV-IMG-014_Oficina_publico_anonimizado.jpg');
  assert.ok(!/Maria|Clara|Silva|RESTRITO/i.test(sanitized));

  // Docente name preserved
  const docentePhoto = buildSanitizedImageFileName(
    'Mesa_Nilma_Lino_Gomes_UFMG.png',
    'PUBLICO_ANONIMIZADO',
    'png',
    {
      discenteNames: ['João Pedro Almeida'],
      preservedDocenteNames: ['Nilma Lino Gomes'],
    }
  );
  assert.equal(docentePhoto, 'Mesa_Nilma_Lino_Gomes_UFMG_publico_anonimizado.png');
});

test('pixelateRgbaBuffer destroys fine pixel variation into uniform coarse mosaic blocks', () => {
  const w = 16;
  const h = 16;
  const data = new Uint8ClampedArray(w * h * 4);
  // Checkerboard high-frequency pattern (0 vs 200)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const val = (x + y) % 2 === 0 ? 0 : 200;
      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
      data[idx + 3] = 255;
    }
  }

  pixelateRgbaBuffer(data, w, h, 8);

  // Every pixel in top-left 8x8 block must now share exact average (100)
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const idx = (y * w + x) * 4;
      assert.equal(data[idx], 100);
      assert.equal(data[idx + 1], 100);
      assert.equal(data[idx + 2], 100);
      assert.equal(data[idx + 3], 255);
    }
  }
});

test('buildImageAuditJson and exportRedactedImageToPdf produce 2-page PDF (auto orientation + Certidão Técnica + EXIF/ECA)', async () => {
  const boxes: ImageRedactionBox[] = [
    {
      id: 'box-1',
      rect: { x: 0.1, y: 0.15, width: 0.25, height: 0.3 },
      category: 'MINOR_IMAGE',
      visualMode: 'opaque',
      showLegend: true,
    },
    {
      id: 'box-2',
      rect: { x: 0.6, y: 0.7, width: 0.2, height: 0.12 },
      category: 'OPAQUE_PLAIN',
      visualMode: 'pixelate',
      showLegend: false,
    },
  ];

  const legalSummary = collectImageLegalBases(boxes);
  assert.equal(legalSummary.includesMinorProtection, true);
  assert.ok(legalSummary.legalBases.some((b) => b.includes('ECA') && b.includes('Art. 17')));

  const fakeSha = 'a'.repeat(64);
  const fakeOrigSha = 'b'.repeat(64);
  const audit = buildImageAuditJson({
    originalFileName: 'MV-IMG-019_Ana_Beatriz_Souza.png',
    redactedFileName: 'MV-IMG-019_publico_anonimizado.png',
    sourceFormat: 'png',
    outputFormat: 'png',
    outputMime: 'image/png',
    widthPx: 64,
    heightPx: 32,
    originalSizeBytes: 12000,
    redactedSizeBytes: 11800,
    originalSha256: fakeOrigSha,
    redactedSha256: fakeSha,
    profile: 'PUBLICO_ANONIMIZADO',
    boxes,
    zeroBoxesConfirmed: false,
    discenteNames: ['Ana Beatriz Souza'],
  });

  assert.equal(audit.metadataSanitization, IMAGE_EXIF_REMOVAL_ATTESTATION);
  assert.equal(audit.originalFileName, 'MV-IMG-019.png');
  assert.equal(audit.redactedAreasCount, 2);
  assert.equal(audit.includesMinorProtection, true);
  assert.equal(audit.boxes[1].showLegend, false);

  // Landscape PNG -> Page 1 must be A4 Landscape, Page 2 A4 Portrait
  const landscapePng = makeMinimalPngBytes(64, 32);
  const pdfLandscape = await exportRedactedImageToPdf(
    landscapePng,
    'MV-IMG-019_publico_anonimizado.png',
    {
      originalFileName: 'MV-IMG-019_Ana_Beatriz_Souza.png',
      sourceFormat: 'png',
      outputImageFormat: 'png',
      profile: 'PUBLICO_ANONIMIZADO',
      widthPx: 64,
      heightPx: 32,
      redactedAreasCount: 2,
      sourceImageSha256: fakeSha,
      includesMinorProtection: true,
      discenteNames: ['Ana Beatriz Souza'],
    }
  );

  assert.equal(pdfLandscape.pageCount, 2);
  assert.equal(pdfLandscape.suggestedFileName, 'MV-IMG-019_publico_anonimizado.pdf');
  const loadedLand = await PDFDocument.load(pdfLandscape.bytes, { updateMetadata: false });
  assert.equal(loadedLand.getPageCount(), 2);
  const p1Land = loadedLand.getPage(0).getSize();
  const p2Land = loadedLand.getPage(1).getSize();
  assert.ok(p1Land.width > p1Land.height, 'Landscape image should render on A4 Landscape page 1');
  assert.ok(p2Land.height > p2Land.width, 'Certidão Técnica page 2 should be A4 Portrait');
  assert.equal(loadedLand.getAuthor(), 'Autoria Ocultada');
  assert.equal(loadedLand.getProducer(), 'Programa Memória Viva (LGPD/LAI)');

  // Portrait PNG -> Page 1 must be A4 Portrait
  const portraitPng = makeMinimalPngBytes(32, 64);
  const pdfPortrait = await exportRedactedImageToPdf(
    portraitPng,
    'MV-IMG-020_publico_anonimizado.png',
    {
      originalFileName: 'MV-IMG-020.png',
      sourceFormat: 'png',
      outputImageFormat: 'png',
      profile: 'PUBLICO_ANONIMIZADO',
      widthPx: 32,
      heightPx: 64,
      redactedAreasCount: 0,
      sourceImageSha256: fakeSha,
      includesMinorProtection: false,
    }
  );
  const loadedPort = await PDFDocument.load(pdfPortrait.bytes);
  const p1Port = loadedPort.getPage(0).getSize();
  assert.ok(p1Port.height > p1Port.width, 'Portrait image should render on A4 Portrait page 1');
});

test('parseAndClampPdfPageInput handles valid jumps, out-of-range clamping, and invalid/empty fallback cleanly', () => {
  assert.equal(parseAndClampPdfPageInput('72', 73, 0), 71);
  assert.equal(parseAndClampPdfPageInput('1', 73, 50), 0);
  assert.equal(parseAndClampPdfPageInput('73', 73, 0), 72);
  assert.equal(parseAndClampPdfPageInput('0', 73, 10), 0);
  assert.equal(parseAndClampPdfPageInput('-9', 73, 10), 0);
  assert.equal(parseAndClampPdfPageInput('999', 73, 10), 72);
  assert.equal(parseAndClampPdfPageInput('', 73, 14), 14);
  assert.equal(parseAndClampPdfPageInput('   ', 73, 14), 14);
  assert.equal(parseAndClampPdfPageInput('abc', 73, 14), 14);
  assert.equal(parseAndClampPdfPageInput('12.5', 73, 14), 14);
});

/** Helper to construct synthetic OCR lines with exact word pixel bboxes */
function makeOcrLine(
  y0: number,
  y1: number,
  tokens: Array<{ text: string; x0: number; x1: number }>
): OcrLineItem {
  const words: OcrWordItem[] = tokens.map((t) => ({
    text: t.text,
    confidence: 92,
    bbox: { x0: t.x0, y0, x1: t.x1, y1 },
  }));
  return {
    text: tokens.map((t) => t.text).join(' '),
    confidence: 92,
    bbox: {
      x0: Math.min(...tokens.map((t) => t.x0)),
      y0,
      x1: Math.max(...tokens.map((t) => t.x1)),
      y1,
    },
    words,
  };
}

test('rotateNormalizedRect90 and rotateImageBoxes90 align box coordinates across CW/CCW and 360° round-trip', () => {
  const orig = { x: 0.1, y: 0.2, width: 0.3, height: 0.15 };
  // 90° CW: x' = 1 - (y + h) = 0.65, y' = x = 0.1, w' = 0.15, h' = 0.3
  const cw1 = rotateNormalizedRect90(orig, 'cw');
  assert.equal(cw1.x, 0.65);
  assert.equal(cw1.y, 0.1);
  assert.equal(cw1.width, 0.15);
  assert.equal(cw1.height, 0.3);

  // CW followed by CCW returns exact original
  const back = rotateNormalizedRect90(cw1, 'ccw');
  assert.deepEqual(back, orig);

  // 4x CW returns exact original
  const boxes: ImageRedactionBox[] = [
    {
      id: 'b1',
      rect: orig,
      category: 'DISCENTE_IDENTITY',
      visualMode: 'opaque',
      showLegend: true,
      source: 'ocr',
      ocrReason: 'OCR Local: Coluna Aluno',
    },
  ];
  let cur = boxes;
  for (let i = 0; i < 4; i++) cur = rotateImageBoxes90(cur, 'cw');
  assert.deepEqual(cur[0].rect, orig);
  assert.equal(cur[0].source, 'ocr');
});

test('detectSensitiveBoxesFromOcrLines (Scenario A): detects CPF, RG, personal email, phone, CEP, banking & labeled fields while preserving Orientador and public emails', () => {
  const W = 1000;
  const H = 1000;
  const lines: OcrLineItem[] = [
    makeOcrLine(60, 82, [
      { text: 'Aluno:', x0: 50, x1: 120 },
      { text: 'Maria', x0: 130, x1: 190 },
      { text: 'Clara', x0: 200, x1: 255 },
      { text: 'Souza', x0: 265, x1: 330 },
    ]),
    makeOcrLine(110, 132, [
      { text: 'Orientador:', x0: 50, x1: 165 },
      { text: 'Prof.', x0: 175, x1: 225 },
      { text: 'Nilma', x0: 235, x1: 295 },
      { text: 'Lino', x0: 305, x1: 350 },
    ]),
    makeOcrLine(160, 182, [
      { text: 'CPF:', x0: 50, x1: 95 },
      { text: '123.456.789-00', x0: 105, x1: 260 },
      { text: 'RG:', x0: 300, x1: 335 },
      { text: 'MG-12.345.678', x0: 345, x1: 500 },
    ]),
    makeOcrLine(210, 232, [
      { text: 'E-mail:', x0: 50, x1: 120 },
      { text: 'maria.clara@gmail.com', x0: 130, x1: 360 },
      { text: 'Telefone:', x0: 400, x1: 495 },
      { text: '(31)', x0: 505, x1: 545 },
      { text: '99888-7766', x0: 555, x1: 685 },
    ]),
    makeOcrLine(260, 282, [
      { text: 'Contato', x0: 50, x1: 130 },
      { text: 'FAE:', x0: 140, x1: 185 },
      { text: 'secretaria@fae.ufmg.br', x0: 195, x1: 420 },
    ]),
    makeOcrLine(310, 332, [
      { text: 'CEP:', x0: 50, x1: 95 },
      { text: '30123-456', x0: 105, x1: 215 },
      { text: 'Banco:', x0: 260, x1: 330 },
      { text: '001', x0: 340, x1: 380 },
      { text: 'Agência:', x0: 400, x1: 490 },
      { text: '1234-5', x0: 500, x1: 580 },
    ]),
  ];

  const result = detectSensitiveBoxesFromOcrLines(lines, W, H, { marginPx: 5 });
  assert.ok(result.boxes.length >= 6, `Expected >= 6 direct detections, got ${result.boxes.length}`);

  // All OCR boxes must be tagged source='ocr'
  assert.ok(result.boxes.every((b) => b.source === 'ocr'));

  // Discente name detected (covering x0=130..330 with 5px margin -> ~0.125..0.335)
  const studentBox = result.boxes.find(
    (b) => b.category === 'DISCENTE_IDENTITY' && b.rect.y < 0.09
  );
  assert.ok(studentBox, 'Student name after Aluno: must be detected');
  assert.ok(studentBox.rect.x <= (130 - 4) / W, 'Safety margin of 4-6px applied on left edge');
  assert.ok(studentBox.rect.x + studentBox.rect.width >= (330 + 4) / W, 'Safety margin applied on right edge');

  // Orientador line (y=110..132 -> 0.11..0.132) MUST NOT be redacted!
  const orientadorHit = result.boxes.some((b) => b.rect.y >= 0.095 && b.rect.y <= 0.145);
  assert.equal(orientadorHit, false, 'Orientador line must remain public/unredacted');

  // Public institutional email secretaria@fae.ufmg.br (y=260..282 -> 0.26..0.282) MUST NOT be redacted!
  const publicEmailHit = result.boxes.some((b) => b.rect.y >= 0.245 && b.rect.y <= 0.295);
  assert.equal(publicEmailHit, false, 'Generic institutional email secretaria@fae.ufmg.br must be preserved');

  // CPF, RG, personal email, phone, CEP/banking detected with proper categories
  assert.ok(result.boxes.some((b) => b.category === 'SENSITIVE_DOCUMENT_ID' && b.ocrReason?.includes('CPF')));
  assert.ok(result.boxes.some((b) => b.category === 'SENSITIVE_DOCUMENT_ID' && b.ocrReason?.includes('RG')));
  assert.ok(result.boxes.some((b) => b.category === 'PRIVATE_CONTACT' && b.ocrReason?.includes('E-mail')));
  assert.ok(result.boxes.some((b) => b.category === 'PRIVATE_CONTACT' && b.ocrReason?.includes('Telefone')));
});

test('detectSensitiveBoxesFromOcrLines (Scenario B): detects scanned table sensitive columns (Matrícula & Aluno) while preserving headers and Orientador/Título/Data columns', () => {
  const W = 1200;
  const H = 800;

  // Simulated scanned monograph list:
  // Col 1: Nº de Matrícula [x=40..170]
  // Col 2: Aluno           [x=210..420]
  // Col 3: Orientador      [x=460..660]   (PUBLIC — right boundary of Aluno!)
  // Col 4: Título do Trabalho [x=700..1010] (PUBLIC)
  // Col 5: Data da Aprovação  [x=1040..1170] (PUBLIC)
  const lines: OcrLineItem[] = [
    // Table Header Row (y=100..124)
    makeOcrLine(100, 124, [
      { text: 'Nº', x0: 40, x1: 68 },
      { text: 'de', x0: 74, x1: 96 },
      { text: 'Matrícula', x0: 102, x1: 180 },
      { text: 'Aluno', x0: 220, x1: 280 },
      { text: 'Orientador', x0: 460, x1: 560 },
      { text: 'Título', x0: 700, x1: 755 },
      { text: 'do', x0: 762, x1: 785 },
      { text: 'Trabalho', x0: 792, x1: 875 },
      { text: 'Data', x0: 1040, x1: 1085 },
      { text: 'da', x0: 1091, x1: 1110 },
      { text: 'Aprovação', x0: 1116, x1: 1190 },
    ]),
    // Row 1 (y=155..177)
    makeOcrLine(155, 177, [
      { text: '2004123456', x0: 42, x1: 162 },
      { text: 'Ana', x0: 220, x1: 258 },
      { text: 'Paula', x0: 264, x1: 318 },
      { text: 'Souza', x0: 324, x1: 388 },
      { text: 'Nilma', x0: 460, x1: 515 },
      { text: 'Lino', x0: 522, x1: 562 },
      { text: 'Educação', x0: 700, x1: 790 },
      { text: 'Afro-Brasileira', x0: 798, x1: 935 },
      { text: '12/11/2008', x0: 1042, x1: 1150 },
    ]),
    // Row 2 (y=205..227)
    makeOcrLine(205, 227, [
      { text: '2005098765', x0: 42, x1: 162 },
      { text: 'Bruno', x0: 220, x1: 278 },
      { text: 'Ferreira', x0: 285, x1: 365 },
      { text: 'Rodrigo', x0: 460, x1: 535 },
      { text: 'Ednilson', x0: 542, x1: 622 },
      { text: 'Currículo', x0: 700, x1: 785 },
      { text: 'Escolar', x0: 792, x1: 865 },
      { text: '18/11/2008', x0: 1042, x1: 1150 },
    ]),
    // Row 3 (y=255..277)
    makeOcrLine(255, 277, [
      { text: '2006045678', x0: 42, x1: 162 },
      { text: 'Carla', x0: 220, x1: 270 },
      { text: 'Mendes', x0: 278, x1: 352 },
      { text: 'Inês', x0: 460, x1: 500 },
      { text: 'Teixeira', x0: 508, x1: 585 },
      { text: 'Memória', x0: 700, x1: 780 },
      { text: 'Docente', x0: 788, x1: 865 },
      { text: '25/11/2008', x0: 1042, x1: 1150 },
    ]),
  ];

  const result = detectSensitiveBoxesFromOcrLines(lines, W, H, { marginPx: 5 });

  assert.ok(result.detectedColumns.includes('Matrícula'), 'Matrícula column detected');
  assert.ok(result.detectedColumns.some((c) => /Aluno/i.test(c)), 'Aluno column detected');

  // Continuous vertical strips: 1 clean strip for Matrícula + 1 clean strip for Aluno = 2 strips covering all 3 rows
  const matriculaBoxes = result.boxes.filter((b) => b.category === 'SENSITIVE_DOCUMENT_ID');
  const alunoBoxes = result.boxes.filter((b) => b.category === 'DISCENTE_IDENTITY');
  assert.equal(matriculaBoxes.length, 1, 'Matrícula column must produce 1 continuous vertical strip');
  assert.equal(alunoBoxes.length, 1, 'Aluno column must produce 1 continuous vertical strip');

  const matBox = matriculaBoxes[0];
  const alunoBox = alunoBoxes[0];

  // Header row (y=100..124 -> 0.125..0.155) MUST remain preserved!
  assert.ok(matBox.rect.y * H >= 124, 'Matrícula strip must start below header row');
  assert.ok(alunoBox.rect.y * H >= 124, 'Aluno strip must start below header row');

  // Both strips must cover Row 1 (y=155..177) through Row 3 (y=255..277)
  assert.ok(matBox.rect.y * H <= 155, 'Matrícula strip must cover Row 1 top');
  assert.ok((matBox.rect.y + matBox.rect.height) * H >= 277, 'Matrícula strip must cover Row 3 bottom');
  assert.ok(alunoBox.rect.y * H <= 155, 'Aluno strip must cover Row 1 top');
  assert.ok((alunoBox.rect.y + alunoBox.rect.height) * H >= 277, 'Aluno strip must cover Row 3 bottom');

  // Zero overlap between adjacent sensitive columns
  assert.ok(
    (matBox.rect.x + matBox.rect.width) * W < alunoBox.rect.x * W,
    'Matrícula and Aluno continuous strips must not overlap'
  );

  // Public columns starting at x >= 460 (norm x >= 0.3833) MUST NEVER be touched!
  const publicColumnIntrusion = result.boxes.some((b) => b.rect.x + b.rect.width > 459 / W);
  assert.equal(
    publicColumnIntrusion,
    false,
    'Sensitive column strips must stop strictly before Orientador/Título/Data public columns'
  );
});

test('MV-DOC-145 regression: continuous vertical strips cover 16 rows despite OCR failures & slight tilt and NEVER invade centered Orientador column', () => {
  const W = 2000;
  const H = 1400;

  // Simulates MV-DOC-145 real geometry:
  // - 2-line header with slight ~1.2° tilt (right side ~15-20px lower than left side)
  // - Centered "Aluno" header (x=460..540) while actual student names start at x=290
  // - Centered "Orientador" header at ~45.2% width (x=904..1056) while actual names
  //   ("Elania Cristina", "José Eustáquio") start at ~39.5% width (x=790)!
  // - OCR failures: Row 1 has blank Aluno; Row 9 has blank Matrícula+Aluno;
  //   final Rows 13..16 have completely blank Matrícula+Aluno while Orientador/Título/Data are read.
  const lines: OcrLineItem[] = [
    // Header Line 1 (2-line header top)
    makeOcrLine(170, 195, [
      { text: 'Nº', x0: 105, x1: 145 },
      { text: 'de', x0: 155, x1: 195 },
      { text: 'Data', x0: 1665, x1: 1735 },
      { text: 'da', x0: 1745, x1: 1785 },
    ]),
    // Header Line 2 (2-line header bottom — slightly sloped downward to the right)
    {
      text: 'Matrícula Aluno Orientador Título do Trabalho Aprovação',
      confidence: 92,
      bbox: { x0: 95, y0: 200, x1: 1820, y1: 245 },
      words: [
        { text: 'Matrícula', confidence: 92, bbox: { x0: 95, y0: 200, x1: 235, y1: 225 } },
        { text: 'Aluno', confidence: 92, bbox: { x0: 460, y0: 202, x1: 540, y1: 227 } },
        { text: 'Orientador', confidence: 92, bbox: { x0: 904, y0: 208, x1: 1056, y1: 233 } },
        { text: 'Título', confidence: 92, bbox: { x0: 1280, y0: 214, x1: 1365, y1: 239 } },
        { text: 'do', confidence: 92, bbox: { x0: 1375, y0: 214, x1: 1410, y1: 239 } },
        { text: 'Trabalho', confidence: 92, bbox: { x0: 1420, y0: 214, x1: 1545, y1: 239 } },
        { text: 'Aprovação', confidence: 92, bbox: { x0: 1660, y0: 220, x1: 1820, y1: 245 } },
      ],
    },
  ];

  const orientadores = [
    ['Elania', 'Cristina'],
    ['José', 'Eustáquio'],
    ['José', 'Mendes'],
    ['Nilma', 'Lino'],
  ];

  for (let row = 1; row <= 16; row++) {
    const leftY0 = 240 + (row - 1) * 56; // Row 1 left side (240) is above far-right header bottom (245)!
    const leftY1 = leftY0 + 26;
    const rightY0 = leftY0 + 16;
    const rightY1 = rightY0 + 26;

    const words: OcrWordItem[] = [];

    const hasMatricula = row !== 9 && row < 13;
    const hasAluno = row !== 1 && row !== 9 && row < 13;

    if (hasMatricula) {
      words.push({
        text: `200${row % 10}12${String(1000 + row).slice(0, 4)}`,
        confidence: 92,
        bbox: { x0: 105, y0: leftY0, x1: 250, y1: leftY1 },
      });
    }
    if (hasAluno) {
      words.push(
        { text: `Discente${row}`, confidence: 92, bbox: { x0: 290, y0: leftY0 + 2, x1: 430, y1: leftY1 + 2 } },
        { text: 'Maria', confidence: 92, bbox: { x0: 440, y0: leftY0 + 2, x1: 530, y1: leftY1 + 2 } },
        { text: 'Silva', confidence: 92, bbox: { x0: 540, y0: leftY0 + 2, x1: 640, y1: leftY1 + 2 } }
      );
    }

    const [oriFirst, oriLast] = orientadores[(row - 1) % orientadores.length];
    words.push(
      { text: oriFirst, confidence: 92, bbox: { x0: 790, y0: leftY0 + 8, x1: 885, y1: leftY1 + 8 } },
      { text: oriLast, confidence: 92, bbox: { x0: 895, y0: leftY0 + 8, x1: 1045, y1: leftY1 + 8 } },
      { text: 'Monografia', confidence: 92, bbox: { x0: 1170, y0: leftY0 + 12, x1: 1340, y1: leftY1 + 12 } },
      { text: 'Educação', confidence: 92, bbox: { x0: 1350, y0: leftY0 + 12, x1: 1510, y1: leftY1 + 12 } },
      { text: `${String(10 + row).padStart(2, '0')}/11/2008`, confidence: 92, bbox: { x0: 1665, y0: rightY0, x1: 1815, y1: rightY1 } }
    );

    lines.push({
      text: words.map((w) => w.text).join(' '),
      confidence: 92,
      bbox: {
        x0: Math.min(...words.map((w) => w.bbox.x0)),
        y0: Math.min(...words.map((w) => w.bbox.y0)),
        x1: Math.max(...words.map((w) => w.bbox.x1)),
        y1: Math.max(...words.map((w) => w.bbox.y1)),
      },
      words,
    });
  }

  const result = detectSensitiveBoxesFromOcrLines(lines, W, H, { marginPx: 5 });

  const matriculaBoxes = result.boxes.filter((b) => b.category === 'SENSITIVE_DOCUMENT_ID');
  const alunoBoxes = result.boxes.filter((b) => b.category === 'DISCENTE_IDENTITY');
  assert.equal(matriculaBoxes.length, 1, 'Must emit 1 continuous Matrícula strip');
  assert.equal(alunoBoxes.length, 1, 'Must emit 1 continuous Aluno strip');
  assert.equal(result.boxes.length, 2, 'Only the 2 sensitive column strips should be emitted');

  const mat = matriculaBoxes[0];
  const aluno = alunoBoxes[0];

  const matTopPx = mat.rect.y * H;
  const matBottomPx = (mat.rect.y + mat.rect.height) * H;
  const matRightPx = (mat.rect.x + mat.rect.width) * W;

  const alunoLeftPx = aluno.rect.x * W;
  const alunoRightPx = (aluno.rect.x + aluno.rect.width) * W;
  const alunoTopPx = aluno.rect.y * H;
  const alunoBottomPx = (aluno.rect.y + aluno.rect.height) * H;

  // 1) Headers must remain strictly visible (never eaten by strip top)
  assert.ok(matTopPx >= 225, `Matrícula strip top (${matTopPx}) must stay below header y1=225`);
  assert.ok(alunoTopPx >= 227, `Aluno strip top (${alunoTopPx}) must stay below header y1=227`);

  // 2) Row 1 (y0=240..242) must be 100% covered even with blank Aluno OCR and tilted header!
  assert.ok(matTopPx <= 240, `Matrícula strip top (${matTopPx}) must cover Row 1 (y0=240)`);
  assert.ok(alunoTopPx <= 242, `Aluno strip top (${alunoTopPx}) must cover Row 1 even when OCR missed Aluno`);

  // 3) Rows 9 and 13..16 (Row 16 bottom at y=1080+26=1106, right side y=1122) must be 100% covered!
  const row16Bottom = 240 + 15 * 56 + 26; // 1106
  assert.ok(matBottomPx >= row16Bottom, `Matrícula strip bottom (${matBottomPx}) must cover Row 16 (${row16Bottom})`);
  assert.ok(alunoBottomPx >= row16Bottom, `Aluno strip bottom (${alunoBottomPx}) must cover Row 16 (${row16Bottom})`);

  // 4) Aluno strip must cover real student names starting at x=290 (left of centered header x=460)
  assert.ok(alunoLeftPx <= 290, `Aluno strip left (${alunoLeftPx}) must cover student names at x=290`);

  // 5) Zero overlap between Matrícula and Aluno
  assert.ok(matRightPx < alunoLeftPx, `Matrícula right (${matRightPx}) must stay left of Aluno left (${alunoLeftPx})`);

  // 6) CRITICAL: Aluno strip MUST NEVER invade Orientador column data starting at x=790 (39.5%)!
  assert.ok(
    alunoRightPx <= 787,
    `Aluno strip right (${alunoRightPx}) must stop strictly before Orientador data at x=790 (Elania/José)`
  );
});

test('MV-DOC-145 regression: canvas ImageData dark vertical divider clamps Aluno strip cleanly before Orientador', () => {
  const W = 1000;
  const H = 600;
  const rgba = new Uint8ClampedArray(W * H * 4);
  rgba.fill(255); // White paper background

  // Draw a crisp dark vertical table grid line at x=385..387 from y=90 to y=520
  for (let y = 90; y <= 520; y++) {
    for (let x = 385; x <= 387; x++) {
      const idx = (y * W + x) * 4;
      rgba[idx] = 35;
      rgba[idx + 1] = 35;
      rgba[idx + 2] = 35;
      rgba[idx + 3] = 255;
    }
  }
  const imageData: VerticalDividerImageData = { data: rgba, width: W, height: H };

  // Centered Orientador header at x=470..570; Orientador data starts at x=405; vertical rule at x=385
  const lines: OcrLineItem[] = [
    makeOcrLine(95, 118, [
      { text: 'Matrícula', x0: 40, x1: 130 },
      { text: 'Aluno', x0: 210, x1: 270 },
      { text: 'Orientador', x0: 470, x1: 570 },
      { text: 'Título', x0: 700, x1: 770 },
    ]),
    makeOcrLine(145, 168, [
      { text: '2004123456', x0: 42, x1: 135 },
      { text: 'Ana', x0: 170, x1: 215 },
      { text: 'Paula', x0: 222, x1: 280 },
      { text: 'Elania', x0: 405, x1: 470 },
      { text: 'Cristina', x0: 478, x1: 560 },
      { text: 'Pedagogia', x0: 680, x1: 790 },
    ]),
    makeOcrLine(205, 228, [
      { text: '2005098765', x0: 42, x1: 135 },
      { text: 'Bruno', x0: 170, x1: 230 },
      { text: 'Souza', x0: 238, x1: 300 },
      { text: 'José', x0: 405, x1: 455 },
      { text: 'Eustáquio', x0: 462, x1: 565 },
      { text: 'Currículo', x0: 680, x1: 785 },
    ]),
    // Final row with OCR failure in Matrícula & Aluno
    makeOcrLine(460, 483, [
      { text: 'José', x0: 405, x1: 455 },
      { text: 'Mendes', x0: 462, x1: 545 },
      { text: 'História', x0: 680, x1: 775 },
    ]),
  ];

  const result = detectSensitiveBoxesFromOcrLines(lines, W, H, { imageData });
  const alunoBoxes = result.boxes.filter((b) => b.category === 'DISCENTE_IDENTITY');
  assert.equal(alunoBoxes.length, 1);

  const alunoRightPx = (alunoBoxes[0].rect.x + alunoBoxes[0].rect.width) * W;
  const alunoBottomPx = (alunoBoxes[0].rect.y + alunoBoxes[0].rect.height) * H;
  assert.ok(
    alunoRightPx <= 384,
    `Aluno right (${alunoRightPx}) should clamp left of drawn vertical grid line at x=385`
  );
  assert.ok(
    alunoBottomPx >= 483,
    `Aluno strip bottom (${alunoBottomPx}) must cover final OCR-missed row at y1=483`
  );
});

test('MV-DOC-145 (2).jpg regression: extends yBottom via canvas grid across 2 OCR-missed bottom rows (90.8% -> 95.4%), discards black scan edge, and keeps >=2px clearance below single-line Aluno header rule', () => {
  const W = 1000;
  const H = 741;
  const rgba = new Uint8ClampedArray(W * H * 4);
  rgba.fill(252); // Paper background

  const drawDarkRect = (x0: number, y0: number, x1: number, y1: number, lum = 32) => {
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
        const idx = (y * W + x) * 4;
        rgba[idx] = lum;
        rgba[idx + 1] = lum;
        rgba[idx + 2] = lum;
        rgba[idx + 3] = 255;
      }
    }
  };

  // Draw table grid borders & column dividers from y=96 down to real table bottom at y=708 (95.5%)
  const vLines = [88, 185, 397, 595, 835, 945];
  for (const vx of vLines) {
    drawDarkRect(vx, 96, vx + 1, 708);
  }
  // Top border + horizontal separator rule immediately below header (y=148..149)
  drawDarkRect(88, 96, 946, 97);
  drawDarkRect(88, 148, 946, 149);

  // Horizontal separators for rows 1..14 (up to y=673) + OCR-missed narrow rows 15 & 16 (674..708)
  for (let row = 1; row <= 14; row++) {
    const rowSepY = 149 + Math.round((row * (673 - 149)) / 14);
    drawDarkRect(88, rowSepY, 946, rowSepY);
  }
  // Row 15 separator (y=690) and final bottom horizontal border of table (y=707..708 -> ~95.4%)
  drawDarkRect(88, 690, 946, 690);
  drawDarkRect(88, 707, 946, 708);

  // Extreme black scanner margin at very bottom of sheet (y=720..740 -> 97.2%..100%)
  drawDarkRect(0, 720, W - 1, H - 1, 12);

  const imageData: VerticalDividerImageData = { data: rgba, width: W, height: H };

  // OCR lines: 2-line header on edges, 1-line vertically centered "Aluno" (y1=132),
  // and ONLY rows 1..14 recognized by OCR (stopping at y1=667 -> ocrYBottom ≈ 673 = 90.8%).
  // Rows 15 & 16 (y=675..707) returned ZERO OCR text!
  const lines: OcrLineItem[] = [
    makeOcrLine(104, 120, [
      { text: 'Nº', x0: 102, x1: 126 },
      { text: 'de', x0: 132, x1: 152 },
      { text: 'Data', x0: 850, x1: 888 },
      { text: 'da', x0: 894, x1: 912 },
    ]),
    {
      text: 'Matrícula Aluno Orientador Título do Trabalho Aprovação',
      confidence: 92,
      bbox: { x0: 96, y0: 112, x1: 932, y1: 144 },
      words: [
        { text: 'Matrícula', confidence: 92, bbox: { x0: 96, y0: 124, x1: 176, y1: 144 } },
        { text: 'Aluno', confidence: 92, bbox: { x0: 265, y0: 112, x1: 318, y1: 132 } },
        { text: 'Orientador', confidence: 92, bbox: { x0: 455, y0: 112, x1: 538, y1: 132 } },
        { text: 'Título', confidence: 92, bbox: { x0: 640, y0: 112, x1: 685, y1: 132 } },
        { text: 'do', confidence: 92, bbox: { x0: 691, y0: 112, x1: 710, y1: 132 } },
        { text: 'Trabalho', confidence: 92, bbox: { x0: 716, y0: 112, x1: 785, y1: 132 } },
        { text: 'Aprovação', confidence: 92, bbox: { x0: 848, y0: 124, x1: 932, y1: 144 } },
      ],
    },
  ];

  for (let row = 1; row <= 14; row++) {
    const rowTop = 149 + Math.round(((row - 1) * (673 - 149)) / 14) + 7;
    const rowBot = rowTop + 20;
    lines.push(
      makeOcrLine(rowTop, rowBot, [
        { text: `200${row % 10}01${String(1000 + row)}`, x0: 95, x1: 178 },
        { text: `Discente${row}`, x0: 196, x1: 278 },
        { text: 'Santos', x0: 284, x1: 355 },
        { text: 'Elania', x0: 406, x1: 462 },
        { text: 'Cristina', x0: 468, x1: 535 },
        { text: 'Monografia', x0: 606, x1: 705 },
        { text: '12/11/2008', x0: 846, x1: 926 },
      ])
    );
  }

  const result = detectSensitiveBoxesFromOcrLines(lines, W, H, { imageData });
  const matBoxes = result.boxes.filter((b) => b.category === 'SENSITIVE_DOCUMENT_ID');
  const alunoBoxes = result.boxes.filter((b) => b.category === 'DISCENTE_IDENTITY');
  assert.equal(matBoxes.length, 1, 'Expected 1 continuous Matrícula strip');
  assert.equal(alunoBoxes.length, 1, 'Expected 1 continuous Aluno strip');

  const mat = matBoxes[0];
  const aluno = alunoBoxes[0];

  const matTopPx = mat.rect.y * H;
  const matBottomPx = (mat.rect.y + mat.rect.height) * H;
  const alunoTopPx = aluno.rect.y * H;
  const alunoBottomPx = (aluno.rect.y + aluno.rect.height) * H;
  const alunoRightPx = (aluno.rect.x + aluno.rect.width) * W;

  // 1) Single-line "Aluno" header preserved: >= 2px below horizontal header separator rule (y=149 -> >= 151)
  assert.ok(
    alunoTopPx >= 151,
    `Aluno strip top (${alunoTopPx.toFixed(1)}) must stay >= 2px below header horizontal rule (y=149)`
  );
  assert.ok(
    alunoTopPx <= 156,
    `Aluno strip top (${alunoTopPx.toFixed(1)}) must still cover Row 1 (y0=156)`
  );
  assert.ok(
    matTopPx >= 151,
    `Matrícula strip top (${matTopPx.toFixed(1)}) must stay >= 2px below header horizontal rule (y=149)`
  );

  // 2) yBottom extended past OCR limit (673px / 90.8%) all the way to table bottom border (707..708px / 95.4%)!
  assert.ok(
    matBottomPx >= 706 && matBottomPx <= 710,
    `Matrícula strip bottom (${matBottomPx.toFixed(1)}) must extend to real table bottom border (~707-708px)`
  );
  assert.ok(
    alunoBottomPx >= 706 && alunoBottomPx <= 710,
    `Aluno strip bottom (${alunoBottomPx.toFixed(1)}) must extend to real table bottom border (~707-708px)`
  );

  // 3) Extreme black scanner margin (y=720..740) MUST be discarded
  assert.ok(matBottomPx < 718 && alunoBottomPx < 718, 'Strips must stop before bottom black scanner margin');

  // 4) Horizontal boundary still protects Orientador (divider at x=397, data at x=406)
  assert.ok(alunoRightPx <= 395, `Aluno right (${alunoRightPx.toFixed(1)}) must never invade Orientador (x=397)`);

  // 5) Borderless white canvas (no vertical grid) must leave ocrYBottom unchanged
  const blankRgba = new Uint8ClampedArray(W * H * 4);
  blankRgba.fill(255);
  const unchangedBottom = extendTableBottomUsingCanvasBorders(
    { data: blankRgba, width: W, height: H },
    { headerBottomY: 149, ocrYBottom: 673, tableLeftX: 88, tableRightX: 945, medianRowHeightPx: 20 }
  );
  assert.equal(unchangedBottom, 673, 'Borderless canvas must not artificially extend ocrYBottom');
});

test('detectSensitiveBoxesFromOcrLines detects headerless vertical enrollment columns (19xx/20xx) and tracks OCR vs Manual counts in audit JSON', () => {
  const W = 800;
  const H = 600;
  const page = {
    blocks: [
      {
        paragraphs: [
          {
            lines: [
              makeOcrLine(120, 140, [
                { text: '199912345', x0: 60, x1: 160 },
                { text: 'Projeto', x0: 240, x1: 310 },
                { text: 'Extensão', x0: 320, x1: 410 },
              ]),
              makeOcrLine(180, 200, [
                { text: '2004098765', x0: 62, x1: 170 },
                { text: 'Oficina', x0: 240, x1: 310 },
                { text: 'Pedagógica', x0: 320, x1: 425 },
              ]),
              makeOcrLine(240, 260, [
                { text: '2011054321', x0: 58, x1: 168 },
                { text: 'Seminário', x0: 240, x1: 330 },
                { text: 'FAE', x0: 340, x1: 380 },
              ]),
            ],
          },
        ],
      },
    ],
  };

  const extractedLines = extractOcrLinesFromTesseractPage(page);
  assert.equal(extractedLines.length, 3);

  const ocrRes = detectSensitiveBoxesFromOcrLines(extractedLines, W, H);
  assert.equal(ocrRes.boxes.length, 1, '3+ vertically aligned headerless enrollments consolidate into 1 continuous strip');
  assert.equal(ocrRes.boxes[0].category, 'SENSITIVE_DOCUMENT_ID');
  assert.equal(ocrRes.boxes[0].source, 'ocr');
  assert.ok(
    ocrRes.boxes[0].ocrReason?.includes('Continuação de tabela sem cabeçalho'),
    'Consolidated strip reason should note headerless continuation inference'
  );
  // Strip must cover all 3 rows (y=120..260) and NEVER redact non-name column ("Projeto Extensão", "Oficina Pedagógica", "Seminário FAE")
  assert.ok(ocrRes.boxes[0].rect.y * H <= 120, 'Strip covers Row 1 top');
  assert.ok((ocrRes.boxes[0].rect.y + ocrRes.boxes[0].rect.height) * H >= 260, 'Strip covers Row 3 bottom');
  assert.ok((ocrRes.boxes[0].rect.x + ocrRes.boxes[0].rect.width) * W < 240, 'Non-name column must remain untouched');

  const mixedBoxes: ImageRedactionBox[] = [
    ...ocrRes.boxes,
    {
      id: 'manual-face-1',
      rect: { x: 0.7, y: 0.1, width: 0.2, height: 0.25 },
      category: 'MINOR_IMAGE',
      visualMode: 'opaque',
      showLegend: true,
      source: 'manual',
    },
  ];

  const counts = countImageBoxesBySource(mixedBoxes);
  assert.deepEqual(counts, { total: 2, ocrCount: 1, manualCount: 1 });

  const audit = buildImageAuditJson({
    originalFileName: 'MV-IMG-099_Lista_Scan.jpg',
    redactedFileName: 'MV-IMG-099_Lista_Scan_publico_anonimizado.jpg',
    sourceFormat: 'jpg',
    outputFormat: 'jpg',
    outputMime: 'image/jpeg',
    widthPx: W,
    heightPx: H,
    rotationDegreesApplied: 90,
    originalSizeBytes: 50000,
    redactedSizeBytes: 48000,
    originalSha256: 'c'.repeat(64),
    redactedSha256: 'd'.repeat(64),
    profile: 'PUBLICO_ANONIMIZADO',
    boxes: mixedBoxes,
    zeroBoxesConfirmed: false,
  });

  assert.equal(audit.redactedAreasCount, 2);
  assert.equal(audit.ocrDetectedAreasCount, 1);
  assert.equal(audit.manualAreasCount, 1);
  assert.equal(audit.rotationDegreesApplied, 90);
  assert.equal(audit.boxes.filter((b) => b.source === 'ocr').length, 1);
  assert.equal(audit.boxes.filter((b) => b.source === 'manual').length, 1);
});

test('MV-DOC-146 regression: headerless continuation sheet (2 OCR-missed enrollments + 14 student names) produces 100% continuous Matrícula + Discente strips without invading Orientador', () => {
  const W = 1000;
  const H = 740;
  const rgba = new Uint8ClampedArray(W * H * 4);
  rgba.fill(252);

  const drawDarkRect = (x0: number, y0: number, x1: number, y1: number, lum = 30) => {
    for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
        const idx = (y * W + x) * 4;
        rgba[idx] = lum;
        rgba[idx + 1] = lum;
        rgba[idx + 2] = lum;
        rgba[idx + 3] = 255;
      }
    }
  };

  // Grid borders & column dividers for continuation sheet (rows 1..15 down to y=695; no header row!)
  const vLines = [88, 185, 397, 595, 835, 945];
  for (const vx of vLines) {
    drawDarkRect(vx, 58, vx + 1, 695);
  }
  drawDarkRect(88, 58, 946, 59);
  for (let r = 1; r <= 15; r++) {
    const sepY = 59 + Math.round((r * (695 - 59)) / 15);
    drawDarkRect(88, sepY, 946, sepY);
  }
  drawDarkRect(88, 694, 946, 695);
  // Extreme black scanner edge at bottom (y=716..739)
  drawDarkRect(0, 716, W - 1, H - 1, 10);

  const imageData: VerticalDividerImageData = { data: rgba, width: W, height: H };

  const studentNames = [
    ['Adriana', 'Aparecida', 'da', 'Silva'],
    ['Beatriz', 'Oliveira', 'Santos'],
    ['Carlos', 'Eduardo', 'Pereira'],
    ['Daniela', 'Ferreira', 'Costa'],
    ['Eduardo', 'Henrique', 'Alves'],
    ['Fernanda', 'Rodrigues', 'Lima'],
    ['Gabriel', 'Martins', 'Souza'],
    ['Helena', 'Cristina', 'Gomes'],
    ['Igor', 'Nascimento', 'Ribeiro'],
    ['Juliana', 'Carvalho', 'Mendes'],
    ['Karina', 'Barbosa', 'Teixeira'],
    ['Lucas', 'Fernandes', 'Rocha'],
    ['Mariana', 'Moreira', 'Cardoso'],
    ['Natália', 'Azevedo', 'Nogueira'],
  ];

  // NO header row at all!
  // Rows 1..14 recognized by OCR, with 2 enrollments missed (Row 1 and Row 14),
  // plus Row 15 completely missed by OCR (covered via canvas grid extension to y=695!).
  const lines: OcrLineItem[] = [];
  for (let row = 1; row <= 14; row++) {
    const rowTop = 59 + Math.round(((row - 1) * (695 - 59)) / 15) + 9;
    const rowBot = rowTop + 20;
    const words: Array<{ text: string; x0: number; x1: number }> = [];

    // OCR missed enrollment on Row 1 and Row 14 (12 of 14 read)
    if (row !== 1 && row !== 14) {
      words.push({ text: `200${row % 10}03${String(1000 + row)}`, x0: 96, x1: 176 });
    }

    const nameParts = studentNames[row - 1];
    let nx = 196;
    for (const part of nameParts) {
      const wLen = Math.max(20, part.length * 6);
      words.push({ text: part, x0: nx, x1: nx + wLen });
      nx += wLen + 6;
    }

    // Public Orientador, Título, and Data columns (including 19/11 and 20/11 dates!)
    words.push(
      { text: row % 2 === 0 ? 'Elania' : 'José', x0: 406, x1: 458 },
      { text: row % 2 === 0 ? 'Cristina' : 'Eustáquio', x0: 464, x1: 545 },
      { text: 'Monografia', x0: 606, x1: 695 },
      { text: 'Pedagogia', x0: 702, x1: 785 },
      { text: `${String(10 + row).padStart(2, '0')}/11/2008`, x0: 846, x1: 926 }
    );

    lines.push(makeOcrLine(rowTop, rowBot, words));
  }

  // (A) With canvas ImageData (grid dividers + bottom border extension)
  const resWithCanvas = detectSensitiveBoxesFromOcrLines(lines, W, H, { imageData });
  const matBoxes = resWithCanvas.boxes.filter((b) => b.category === 'SENSITIVE_DOCUMENT_ID');
  const alunoBoxes = resWithCanvas.boxes.filter((b) => b.category === 'DISCENTE_IDENTITY');

  assert.equal(matBoxes.length, 1, 'Continuation sheet must emit 1 continuous Matrícula strip');
  assert.equal(alunoBoxes.length, 1, 'Continuation sheet must emit 1 continuous Discente strip');
  assert.equal(resWithCanvas.boxes.length, 2, 'Only Matrícula and Discente strips should be emitted');

  assert.ok(
    matBoxes[0].ocrReason?.includes('Continuação de tabela sem cabeçalho (âncora de matrículas)'),
    'Matrícula strip must record continuation reason'
  );
  assert.ok(
    alunoBoxes[0].ocrReason?.includes('Continuação de tabela sem cabeçalho (âncora de matrículas)'),
    'Discente strip must record continuation reason'
  );

  const matTop = matBoxes[0].rect.y * H;
  const matBot = (matBoxes[0].rect.y + matBoxes[0].rect.height) * H;
  const matRight = (matBoxes[0].rect.x + matBoxes[0].rect.width) * W;

  const alunoLeft = alunoBoxes[0].rect.x * W;
  const alunoRight = (alunoBoxes[0].rect.x + alunoBoxes[0].rect.width) * W;
  const alunoTop = alunoBoxes[0].rect.y * H;
  const alunoBot = (alunoBoxes[0].rect.y + alunoBoxes[0].rect.height) * H;

  // Covers Row 1 (even though Row 1 enrollment was missed by OCR!) through canvas-extended Row 15 (y=694..695)
  assert.ok(matTop <= 68 && alunoTop <= 68, `Both strips must cover Row 1 (top=${matTop.toFixed(1)}/${alunoTop.toFixed(1)})`);
  assert.ok(matBot >= 693 && matBot <= 697, `Matrícula strip must extend to bottom border (~695px), got ${matBot.toFixed(1)}`);
  assert.ok(alunoBot >= 693 && alunoBot <= 697, `Discente strip must extend to bottom border (~695px), got ${alunoBot.toFixed(1)}`);
  assert.ok(matBot < 712 && alunoBot < 712, 'Must discard bottom black scanner margin (716..739)');

  // Zero overlap between Matrícula & Discente, and strictly before Orientador (divider at 397, data at 406)
  assert.ok(matRight < alunoLeft, `Matrícula right (${matRight.toFixed(1)}) must stay left of Discente left (${alunoLeft.toFixed(1)})`);
  assert.ok(alunoRight <= 395, `Discente right (${alunoRight.toFixed(1)}) must never invade Orientador (x=397/406)`);

  // (B) Without canvas ImageData (pure phrase alignment fallback)
  const resBorderless = detectSensitiveBoxesFromOcrLines(lines, W, H);
  assert.equal(resBorderless.boxes.length, 2, 'Borderless continuation sheet must also emit Matrícula + Discente strips');
  const borderlessAluno = resBorderless.boxes.find((b) => b.category === 'DISCENTE_IDENTITY')!;
  assert.ok(
    (borderlessAluno.rect.x + borderlessAluno.rect.width) * W <= 404,
    'Borderless Discente strip must still stop before Orientador data at x=406'
  );
});

test('MV-DOC-146 regression: mergeOcrImageBoxes replaces previous OCR boxes on repeated clicks (no 12 -> 24 inflation) while preserving manual boxes', () => {
  const manualBox: ImageRedactionBox = {
    id: 'manual-1',
    rect: { x: 0.72, y: 0.15, width: 0.18, height: 0.12 },
    category: 'OPAQUE_PLAIN',
    visualMode: 'opaque',
    showLegend: false,
    source: 'manual',
  };

  const firstRunOcr: ImageRedactionBox[] = [
    {
      id: 'ocr-run1-mat',
      rect: { x: 0.09, y: 0.08, width: 0.09, height: 0.85 },
      category: 'SENSITIVE_DOCUMENT_ID',
      visualMode: 'opaque',
      showLegend: true,
      source: 'ocr',
    },
    {
      id: 'ocr-run1-aluno',
      rect: { x: 0.19, y: 0.08, width: 0.2, height: 0.85 },
      category: 'DISCENTE_IDENTITY',
      visualMode: 'opaque',
      showLegend: true,
      source: 'ocr',
    },
  ];

  // Click 1: apply OCR over existing manual box -> 3 boxes (1 manual + 2 OCR)
  const afterClick1 = mergeOcrImageBoxes([manualBox], firstRunOcr);
  assert.deepEqual(countImageBoxesBySource(afterClick1), { total: 3, ocrCount: 2, manualCount: 1 });

  // Click 2: re-run OCR with fresh IDs -> replaces previous OCR boxes (still 3 boxes, NEVER 5!)
  const secondRunOcr: ImageRedactionBox[] = [
    { ...firstRunOcr[0], id: 'ocr-run2-mat' },
    { ...firstRunOcr[1], id: 'ocr-run2-aluno' },
    // Extra OCR box heavily overlapping existing manual box (IoU >= 0.5) must be deduplicated
    {
      id: 'ocr-run2-dup-manual',
      rect: { x: 0.725, y: 0.152, width: 0.175, height: 0.118 },
      category: 'SENSITIVE_DOCUMENT_ID',
      visualMode: 'opaque',
      showLegend: true,
      source: 'ocr',
    },
  ];

  const afterClick2 = mergeOcrImageBoxes(afterClick1, secondRunOcr);
  assert.deepEqual(countImageBoxesBySource(afterClick2), { total: 3, ocrCount: 2, manualCount: 1 });
  assert.ok(afterClick2.some((b) => b.id === 'manual-1'), 'Manual box must be preserved intact');
  assert.ok(afterClick2.some((b) => b.id === 'ocr-run2-mat'), 'Fresh OCR Matrícula box must replace old one');
  assert.ok(!afterClick2.some((b) => b.id === 'ocr-run1-mat'), 'Previous OCR box must not remain stacked');
  assert.ok(!afterClick2.some((b) => b.id === 'ocr-run2-dup-manual'), 'OCR box with IoU >= 0.5 over manual box must be deduplicated');
});

