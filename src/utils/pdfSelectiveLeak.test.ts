import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDict, PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import {
  auditRedactedPdf,
  buildSelectiveRedactedPdf,
  extractAllPdfStreamsText,
  type SelectiveRasterPageInput,
} from './memoriaVivaPdfRedactor';

const TINY_PNG_BYTES = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8,
  215, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 220, 204, 89, 231, 0, 0, 0, 0,
  73, 69, 78, 68, 174, 66, 96, 130,
]);

async function createLinkedTwoPagePdf(): Promise<Uint8Array> {
  const srcPdf = await PDFDocument.create();
  const font = await srcPdf.embedFont(StandardFonts.Helvetica);

  const p1 = srcPdf.addPage([595, 842]);
  p1.drawText('Discente: Joana Pereira - CPF 529.982.247-25', {
    x: 50,
    y: 780,
    size: 12,
    font,
  });

  const p2 = srcPdf.addPage([595, 842]);
  p2.drawText('Sumario: ir para a pagina 1 (texto preservado)', {
    x: 50,
    y: 780,
    size: 12,
    font,
  });

  // Link interno (/Dest e /GoTo) na pagina 2 apontando diretamente para o PDFRef da pagina 1
  const destLink = srcPdf.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 770, 300, 795],
    Dest: [p1.ref, PDFName.of('Fit')],
  });
  const gotoLink = srcPdf.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 740, 300, 765],
    A: {
      Type: 'Action',
      S: 'GoTo',
      D: [p1.ref, PDFName.of('Fit')],
    },
  });
  p2.node.set(PDFName.of('Annots'), srcPdf.context.obj([destLink, gotoLink]));
  p2.node.set(
    PDFName.of('AA'),
    srcPdf.context.obj({
      O: { Type: 'Action', S: 'GoTo', D: [p1.ref, PDFName.of('Fit')] },
    })
  );

  return await srcPdf.save();
}

test('Etapa 1.1 PDF: link interno na pagina 2 nao arrasta pagina 1 tarjada nem CPF nos streams', async () => {
  const originalBytes = await createLinkedTwoPagePdf();
  const rasterMap = new Map<number, SelectiveRasterPageInput>([
    [0, { widthPt: 595, heightPt: 842, imageBytes: TINY_PNG_BYTES, format: 'png' }],
  ]);

  const selectiveBytes = await buildSelectiveRedactedPdf(originalBytes, rasterMap, {
    scrubMetadata: true,
  });

  const outDoc = await PDFDocument.load(selectiveBytes, { updateMetadata: false });
  assert.equal(outDoc.getPageCount(), 2);

  // Nenhum objeto /Type /Page orfao fora das 2 paginas ativas
  const pageDictCount = outDoc.context
    .enumerateIndirectObjects()
    .filter(([, obj]) => obj instanceof PDFDict && obj.lookup(PDFName.of('Type')) === PDFName.of('Page')).length;
  assert.equal(pageDictCount, 2, 'Pagina original tarjada nao pode sobreviver como objeto orfao');

  // Varredura integral de todos os streams descomprimidos e bytes brutos
  const allStreamsText = extractAllPdfStreamsText(outDoc);
  const rawLatin1 = new TextDecoder('latin1').decode(selectiveBytes);
  assert.ok(!allStreamsText.includes('529.982.247-25'), 'CPF vazou em stream descomprimido do PDF');
  assert.ok(!allStreamsText.includes('Joana Pereira'), 'Nome vazou em stream descomprimido do PDF');
  assert.ok(!rawLatin1.includes('529.982.247-25'), 'CPF vazou nos bytes brutos do PDF');
  assert.ok(allStreamsText.includes('Sumario: ir para a pagina 1'), 'Texto vetorial da pagina 2 deve ser preservado');

  const audit = await auditRedactedPdf(selectiveBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'Relatorio_publico_anonimizado.pdf',
    redactedTerms: ['529.982.247-25'],
    discenteNames: ['Joana Pereira'],
    scrubMetadata: true,
    redactedBoxesCount: 2,
    rasterizedPageIndices: [0],
  });
  assert.equal(audit.passed, true, JSON.stringify(audit.issues));
});

test('Etapa 1.1 PDF (negativo): auditoria reprova pagina tarjada vazada via link interno nos streams', async () => {
  const originalBytes = await createLinkedTwoPagePdf();
  const srcDoc = await PDFDocument.load(originalBytes, { updateMetadata: false });
  const buggyOut = await PDFDocument.create();

  // Simula o bug anterior: pagina 1 rasterizada + pagina 2 copiada SEM remover Annots/AA
  const rasterPage = buggyOut.addPage([595, 842]);
  const png = await buggyOut.embedPng(TINY_PNG_BYTES);
  rasterPage.drawImage(png, { x: 0, y: 0, width: 595, height: 842 });
  rasterPage.node.delete(PDFName.of('Annots'));

  const [copiedP2] = await buggyOut.copyPages(srcDoc, [1]);
  buggyOut.addPage(copiedP2);
  buggyOut.setAuthor('Autoria Ocultada');
  buggyOut.setProducer('Programa Memória Viva (LGPD/LAI)');

  const leakyBytes = await buggyOut.save();
  const leakyDoc = await PDFDocument.load(leakyBytes, { updateMetadata: false });
  const leakedText = extractAllPdfStreamsText(leakyDoc);
  assert.ok(leakedText.includes('529.982.247-25'), 'Cenario negativo precisa reproduzir o vazamento do CPF');

  const audit = await auditRedactedPdf(leakyBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'Relatorio_publico_anonimizado.pdf',
    redactedTerms: ['529.982.247-25'],
    discenteNames: ['Joana Pereira'],
    scrubMetadata: true,
    redactedBoxesCount: 2,
    rasterizedPageIndices: [0],
  });

  const errorRules = audit.issues.filter((i) => i.severity === 'error').map((i) => i.rule);
  assert.equal(audit.passed, false, 'Auditoria deve bloquear PDF com pagina orfa e CPF nos streams');
  assert.ok(errorRules.includes('PDF_ORPHAN_PAGE_LEAK'), `Esperava PDF_ORPHAN_PAGE_LEAK, veio: ${errorRules.join(', ')}`);
  assert.ok(errorRules.includes('PDF_PLAINTEXT_LEAK'), `Esperava PDF_PLAINTEXT_LEAK, veio: ${errorRules.join(', ')}`);
});
