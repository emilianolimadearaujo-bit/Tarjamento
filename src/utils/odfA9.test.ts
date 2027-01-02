import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { redactMemoriaVivaOdf, repackOdfZipCleanUint8Array } from './memoriaVivaOdfRedactor';

async function buildOdt(parts: {
  contentXml: string;
  metaXml?: string;
  manifestXml?: string;
  extra?: Record<string, string | Uint8Array>;
}) {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text');
  zip.file('content.xml', parts.contentXml);
  zip.file(
    'meta.xml',
    parts.metaXml ??
      '<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"><office:meta><dc:creator>Autor Original</dc:creator></office:meta></office:document-meta>'
  );
  zip.file(
    'META-INF/manifest.xml',
    parts.manifestXml ??
      '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>'
  );
  for (const [k, v] of Object.entries(parts.extra ?? {})) {
    zip.file(k, v);
  }
  return repackOdfZipCleanUint8Array(zip, 'odt');
}

test('A9 ODT: tarja nota de rodape aninhada (<text:note-body>), quadro e alt text (<svg:title>/<svg:desc>)', async () => {
  const input = await buildOdt({
    contentXml:
      '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"><office:body><office:text><text:p>Registro de Joana Pereira<text:note text:id="ftn1" text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Contato: joana.p@gmail.com e CPF 529.982.247-25</text:p></text:note-body></text:note> finalizado.</text:p><draw:frame draw:name="Img1"><svg:title>Retrato de Joana Pereira</svg:title><svg:desc>CPF 529.982.247-25</svg:desc><draw:text-box><text:p>Caixa: joana.p@gmail.com</text:p></draw:text-box></draw:frame></office:text></office:body></office:document-content>',
  });

  const res = await redactMemoriaVivaOdf(input, 'ata_a9.odt', {
    profile: 'PUBLICO_ANONIMIZADO',
    discenteNames: ['Joana Pereira'],
  });
  const outZip = await JSZip.loadAsync(res.bytes!);
  const outContent = await outZip.file('content.xml')!.async('string');

  assert.equal(res.audit.passed, true, JSON.stringify(res.audit.issues));
  assert.ok(!outContent.includes('529.982.247-25'), 'CPF em nota e svg:desc deve ser tarjado');
  assert.ok(!outContent.includes('joana.p@gmail.com'), 'e-mail em nota e text-box deve ser tarjado');
  assert.ok(!outContent.includes('Joana Pereira'), 'nome discente no texto e svg:title deve ser tarjado');
  assert.ok(outContent.includes('<text:note-body>') && outContent.includes('</text:note>'), 'estrutura da nota preservada');
  assert.ok(outContent.includes('<draw:frame') && outContent.includes('</draw:frame>'), 'estrutura do quadro preservada');
});

test('A9 ODT: remove Thumbnails/thumbnail.png, limpa manifest e higieniza dc:title e meta:user-defined', async () => {
  const input = await buildOdt({
    contentXml:
      '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>Texto limpo</text:p></office:text></office:body></office:document-content>',
    metaXml:
      '<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"><office:meta><dc:title>Ficha Confidencial</dc:title><dc:creator>Fulano</dc:creator><meta:user-defined meta:name="CPF">529.982.247-25</meta:user-defined></office:meta></office:document-meta>',
    manifestXml:
      '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="Thumbnails/thumbnail.png" manifest:media-type="image/png"/></manifest:manifest>',
    extra: { 'Thumbnails/thumbnail.png': new Uint8Array([137, 80, 78, 71]) },
  });

  const res = await redactMemoriaVivaOdf(input, 'meta_a9.odt', { profile: 'PUBLICO_ANONIMIZADO' });
  const outZip = await JSZip.loadAsync(res.bytes!);
  const outMeta = await outZip.file('meta.xml')!.async('string');
  const outManifest = await outZip.file('META-INF/manifest.xml')!.async('string');

  assert.equal(res.audit.passed, true, JSON.stringify(res.audit.issues));
  assert.equal(outZip.file('Thumbnails/thumbnail.png'), null, 'thumbnail deve ser removido');
  assert.ok(!outManifest.includes('Thumbnails/thumbnail.png'), 'manifest deve remover entrada do thumbnail');
  assert.ok(!outMeta.includes('Ficha Confidencial'), 'dc:title deve ser limpo');
  assert.ok(!/<meta:user-defined/i.test(outMeta), 'meta:user-defined deve ser removido');
});

test('A9 ODT: objetos embutidos (Object 1/ e ObjectReplacements/) bloqueiam auditoria', async () => {
  const input = await buildOdt({
    contentXml:
      '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:p>Texto</text:p></office:text></office:body></office:document-content>',
    extra: {
      'Object 1/content.xml': '<?xml version="1.0" encoding="UTF-8"?><office:document-content/>',
      'ObjectReplacements/Object 1': new Uint8Array([1, 2, 3]),
    },
  });

  const res = await redactMemoriaVivaOdf(input, 'obj_a9.odt', { profile: 'PUBLICO_ANONIMIZADO' });
  const rules = res.audit.issues.filter((i) => i.severity === 'error').map((i) => i.rule);
  assert.equal(res.audit.passed, false);
  assert.ok(rules.includes('ODF_EMBEDDED_OBJECT_LEAK'));
});
