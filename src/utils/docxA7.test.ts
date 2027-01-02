import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { redactMemoriaVivaDocx } from './memoriaVivaDocxRedactor';

const BASE_PARTS: Record<string, string> = {
  '[Content_Types].xml':
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  '_rels/.rels':
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  'word/document.xml':
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Texto de teste</w:t></w:r></w:p></w:body></w:document>',
};

async function buildDocx(extra: Record<string, string | Uint8Array>) {
  const zip = new JSZip();
  for (const [k, v] of Object.entries(BASE_PARTS)) zip.file(k, v);
  for (const [k, v] of Object.entries(extra)) zip.file(k, v);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

test('A7 glossary: CPF em word/glossary/document.xml e tarjado e auditoria passa', async () => {
  const bytes = await buildDocx({
    'word/glossary/document.xml':
      '<?xml version="1.0" encoding="UTF-8"?><w:glossaryDocument xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docParts><w:docPart><w:docPartBody><w:p><w:r><w:t>CPF: 529.982.247-25</w:t></w:r></w:p></w:docPartBody></w:docPart></w:docParts></w:glossaryDocument>',
  });
  const res = await redactMemoriaVivaDocx(bytes, 'gloss.docx', { profile: 'PUBLICO_ANONIMIZADO' });
  const out = await JSZip.loadAsync(res.bytes);
  const gloss = await out.file('word/glossary/document.xml')!.async('string');
  assert.ok(!gloss.includes('529.982.247-25'), 'CPF do glossario deve ser tarjado');
  assert.equal(res.audit.passed, true, JSON.stringify(res.audit.issues));
});

test('A7 metadados: docProps/custom.xml e thumbnail removidos', async () => {
  const bytes = await buildDocx({
    'docProps/custom.xml':
      '<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><property name="AutorReal"><vt:lpwstr xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">Joana</vt:lpwstr></property></Properties>',
    'docProps/thumbnail.jpeg': new Uint8Array([1, 2, 3]),
  });
  const res = await redactMemoriaVivaDocx(bytes, 'meta.docx', { profile: 'PUBLICO_ANONIMIZADO' });
  const out = await JSZip.loadAsync(res.bytes);
  const custom = await out.file('docProps/custom.xml')?.async('string');
  assert.ok(!custom || !/<property/i.test(custom), 'custom.xml deve ficar sem properties');
  assert.equal(out.file('docProps/thumbnail.jpeg'), null, 'thumbnail deve ser removido');
});

test('A7 gates: embeddings, charts, media e diagrams com CPF bloqueiam auditoria', async () => {
  const bytes = await buildDocx({
    'word/embeddings/oleObject1.bin': new Uint8Array([1]),
    'word/charts/chart1.xml': '<c:chartSpace/>',
    'word/media/logo.png': new Uint8Array([1, 2]),
    'word/diagrams/data1.xml': '<dgm:dataModel><a:t>111.444.777-35</a:t></dgm:dataModel>',
  });
  const res = await redactMemoriaVivaDocx(bytes, 'gates.docx', { profile: 'PUBLICO_ANONIMIZADO' });
  const rules = res.audit.issues.filter((i) => i.severity === 'error').map((i) => i.rule);
  assert.ok(rules.includes('DOCX_EMBEDDED_OBJECT_LEAK'));
  assert.ok(rules.includes('DOCX_CHART_OR_OBJECT_LEAK'));
  assert.ok(rules.includes('DOCX_MEDIA_LEAK'));
  assert.ok(rules.includes('DOCX_SMARTART_OR_CUSTOMXML_LEAK'));
  assert.equal(res.audit.passed, false);
});
