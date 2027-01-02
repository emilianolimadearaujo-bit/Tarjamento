import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { auditRedactedDocx, redactMemoriaVivaDocx } from './memoriaVivaDocxRedactor';

const REL_TYPE_DOC =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
const CONTENT_TYPES_XML =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>';
const ROOT_RELS_XML =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  `<Relationship Id="rId1" Type="${REL_TYPE_DOC}" Target="word/document.xml"/>` +
  '</Relationships>';

async function buildAltTextDocx(docXml: string, extra: Record<string, string> = {}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', CONTENT_TYPES_XML);
  zip.file('_rels/.rels', ROOT_RELS_XML);
  zip.file('word/document.xml', docXml);
  for (const [k, v] of Object.entries(extra)) {
    zip.file(k, v);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

test('Etapa 1.2 DOCX: tarja atributos descr, title, o:title e alt preservando alt text institucional', async () => {
  const docXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" ' +
    'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">' +
    '<w:body>' +
    '<w:p><w:r><w:t>Relatorio historico institucional.</w:t></w:r></w:p>' +
    '<w:p><w:r><w:drawing>' +
    '<wp:docPr id="1" name="Foto 1" descr="Foto da bolsista Joana Pereira (CPF 529.982.247-25)" title="Joana Pereira - joana.p@gmail.com"/>' +
    '<pic:cNvPr id="2" name="img.png" descr="Retrato de Joana Pereira"/>' +
    '<wp:docPr id="3" name="Logo" descr="Logotipo institucional UFMG" title="Brasao FAE UFMG"/>' +
    '</w:drawing></w:r></w:p>' +
    '<w:p><w:r><v:shape id="s1" alt="Joana Pereira RG MG-12.345.678" o:title="Telefone (31) 98765-4321"/></w:r></w:p>' +
    '</w:body></w:document>';

  const headerXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    '<w:p><w:r><w:drawing><wp:docPr id="9" name="Cabecalho" descr="Joana Pereira"/></w:drawing></w:r></w:p>' +
    '</w:hdr>';

  const bytes = await buildAltTextDocx(docXml, { 'word/header1.xml': headerXml });
  const res = await redactMemoriaVivaDocx(bytes, 'relatorio_alt.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    discenteNames: ['Joana Pereira'],
  });

  assert.equal(res.audit.passed, true, JSON.stringify(res.audit.issues));

  const outZip = await JSZip.loadAsync(res.bytes);
  const outDoc = await outZip.file('word/document.xml')!.async('string');
  const outHdr = await outZip.file('word/header1.xml')!.async('string');

  for (const leaked of ['Joana Pereira', '529.982.247-25', 'joana.p@gmail.com', 'MG-12.345.678', '98765-4321']) {
    assert.ok(!outDoc.includes(leaked), `vazou "${leaked}" em word/document.xml`);
    assert.ok(!outHdr.includes(leaked), `vazou "${leaked}" em word/header1.xml`);
  }
  assert.ok(outDoc.includes('Logotipo institucional UFMG'), 'alt text institucional deve ser preservado');
  assert.ok(outDoc.includes('Brasao FAE UFMG'), 'title institucional deve ser preservado');
});

test('Etapa 1.2 DOCX (negativo): auditoria bloqueia nome, CPF ou e-mail residual em descr/title/alt', async () => {
  const leakyXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:v="urn:schemas-microsoft-com:vml">' +
    '<w:body><w:p><w:r><w:t>Texto limpo</w:t></w:r>' +
    '<w:r><w:drawing><wp:docPr id="1" name="Img" descr="Foto de Joana Pereira" title="CPF 529.982.247-25"/></w:drawing></w:r>' +
    '<w:r><v:shape id="s1" alt="Contato joana@gmail.com"/></w:r>' +
    '</w:p></w:body></w:document>';

  const bytes = await buildAltTextDocx(leakyXml);
  const audit = await auditRedactedDocx(bytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'relatorio_publico_anonimizado.docx',
    discenteNames: ['Joana Pereira'],
    scrubMetadata: false,
    redactedCellsCount: 1,
    removedHyperlinksCount: 0,
  });

  const altIssues = audit.issues.filter((i) => i.severity === 'error' && i.rule === 'DOCX_ALT_TEXT_LEAK');
  assert.equal(audit.passed, false, 'Auditoria deve bloquear texto alternativo com dados sensiveis');
  assert.equal(altIssues.length, 3, `Esperava 3 erros DOCX_ALT_TEXT_LEAK (descr, title, alt), veio: ${JSON.stringify(altIssues)}`);
});
