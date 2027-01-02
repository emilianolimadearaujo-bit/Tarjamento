import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { PDFDocument, degrees } from 'pdf-lib';
import { auditOutput } from './outputAudit';
import { applySpans } from './applySpans';
import { textItemRect } from './pdfGeometry';

const enc = (s: string) => new TextEncoder().encode(s);

test('reprova a 2ª ocorrência que sobrou na saída', async () => {
  const r = await auditOutput({ bytes: enc('[X]\nref segredo123'), forbidden: ['segredo123'] });
  assert.equal(r.passed, false);
});
test('reprova CPF com espaços e e-mail com espaço', async () => {
  for (const s of ['111. 444. 777-35', '111 444 777 35', 'joana @gmail.com']) {
    assert.equal((await auditOutput({ bytes: enc(s), forbidden: [] })).passed, false, s);
  }
});
test('acha nome em runs divididos, em atributo, e marca binários', async () => {
  const zip = new JSZip();
  zip.file('word/glossary/document.xml', '<w:p><w:t>Joana Pe</w:t><w:t>reira</w:t></w:p>');
  zip.file('word/header1.xml', '<wp:docPr descr="Jo&#227;o Silva"/>');
  zip.file('word/media/a.png', new Uint8Array([1, 2]));
  const r = await auditOutput({
    bytes: await zip.generateAsync({ type: 'uint8array' }),
    forbidden: ['Joana Pereira', 'João Silva'],
  });
  assert.deepEqual(r.leaks.map((l) => l.kind).sort(), ['known-value', 'known-value', 'unverifiable']);
});
test('aprova saída limpa', async () => {
  assert.equal((await auditOutput({ bytes: enc('[OCULTADO]'), forbidden: ['Joana'] })).passed, true);
});
test('aplica só os trechos aprovados', () => {
  assert.equal(applySpans('p', 'a CID F32 b', [{ unitId: 'p', start: 2, end: 9, tag: '[X]' }]), 'a [X] b');
  assert.throws(() => applySpans('p', 'a', [{ unitId: 'p', start: 0, end: 9, tag: '' }]));
});
test('caixa cai sobre o texto em páginas giradas e com CropBox', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  for (const angle of [0, 90, 180, 270]) {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([600, 800]);
    page.drawText('111.444.777-35', { x: 100, y: 500, size: 12 });
    page.setRotation(degrees(angle));
    page.setCropBox(50, 50, 500, 700);
    const doc = await pdfjs.getDocument({ data: await pdf.save() }).promise;
    const p = await doc.getPage(1);
    const vp = p.getViewport({ scale: 1 });
    const item = (await p.getTextContent()).items[0] as any;
    const r = textItemRect(vp.transform, item);
    for (const [px, py] of [[101, 503], [100 + item.width - 1, 503]]) {
      const [x, y] = vp.convertToViewportPoint(px, py);
      assert.ok(x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height, `rot ${angle}`);
    }
  }
});
