import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { analyzeDocument } from './detector';
import {
  buildRedactedFileName,
  exportRedactedDocument,
  parseDocumentBytes,
} from './office';
import {
  generateSampleDocxBytes,
  generateSamplePptxBytes,
  generateSampleXlsxBytes,
} from './samples';
import { verifyRedactedArtifact } from './verification';

test('buildRedactedFileName preserves original extension', () => {
  assert.equal(buildRedactedFileName('tese.docx'), 'tese_tarjado.docx');
  assert.equal(buildRedactedFileName('dados.2026.xlsx'), 'dados.2026_tarjado.xlsx');
});

test('DOCX round-trip parses, redacts sensitive data, preserves XML styles, and scrubs metadata', async () => {
  const originalBytes = await generateSampleDocxBytes();
  const parsed = await parseDocumentBytes(originalBytes, 'ata-defesa-dissertacao.docx');

  assert.equal(parsed.format, 'docx');
  assert.equal(parsed.metadata.author, 'Profa. Dra. Helena Vasconcelos');
  assert.ok(parsed.sections.some((s) => s.blocks.some((b) => b.kind === 'table')));

  const findings = analyzeDocument(parsed, 'lgpd_ethics');
  assert.ok(findings.length >= 10, `expected >= 10 findings, got ${findings.length}`);

  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', true);
  const exportedZip = await JSZip.loadAsync(exportedBytes);
  const exportedDocXml = await exportedZip.file('word/document.xml')!.async('string');
  const exportedCoreXml = await exportedZip.file('docProps/core.xml')!.async('string');

  assert.ok(!exportedDocXml.includes('529.982.247-25'), 'CPF should be redacted');
  assert.ok(!exportedDocXml.includes('mariana.santos@usp.br'), 'email should be redacted');
  assert.ok(!exportedDocXml.includes('01304-001'), 'CEP should be redacted');
  assert.ok(exportedDocXml.includes('[TARJADO: CPF]'), 'redaction label should appear');
  assert.ok(exportedDocXml.includes('<w:pStyle w:val="Heading1"/>'), 'Heading1 style preserved');
  assert.ok(exportedDocXml.includes('<w:tbl>'), 'Table structure preserved');
  assert.ok(!exportedCoreXml.includes('Helena Vasconcelos'), 'Author metadata scrubbed');
});

test('Real-world messy DOCX with self-closing <w:p/>, <w:tab/>, <w:noBreakHyphen/>, key-value table, and header1.xml redacts ALL PII', async () => {
  const zip = new JSZip();
  zip.file(
    'word/header1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t>Cabeçalho — CPF 52998224725 — Tel 11987654321</w:t></w:r></w:p>
</w:hdr>`
  );

  // Includes self-closing empty <w:p w14:paraId="1"/>, split runs with <w:noBreakHyphen/>, <w:tab/>, and 2-column key-value table!
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p w:rsidR="001"/>
    <w:p><w:r><w:t>CPF:</w:t><w:tab/><w:t>529.982.247</w:t><w:noBreakHyphen/><w:t>25</w:t></w:r></w:p>
    <w:p><w:r><w:t>Telefone:</w:t><w:tab/><w:t>11991234567</w:t></w:r></w:p>
    <w:p><w:r><w:t>Endereço:</w:t><w:tab/><w:t>rua das acacias 412 centro cep 01304001</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>CPF</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>12345678901</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>RG</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>9876543</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Telefone</w:t></w:r></w:p></w:tc>
        <w:tc>
          <w:p><w:r><w:t>(11)987654321</w:t></w:r></w:p>
          <w:p><w:r><w:t>32456789</w:t></w:r></w:p>
        </w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Nota Final</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>8,7</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await parseDocumentBytes(bytes, 'ficha-real.docx');
  const findings = analyzeDocument(parsed, 'lgpd_ethics');

  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', true);
  const outZip = await JSZip.loadAsync(exportedBytes);
  const outDoc = await outZip.file('word/document.xml')!.async('string');
  const outHdr = await outZip.file('word/header1.xml')!.async('string');

  // Header PII must be redacted
  assert.ok(!outHdr.includes('52998224725'), 'Header unformatted CPF must be redacted');
  assert.ok(!outHdr.includes('11987654321'), 'Header unformatted phone must be redacted');

  // Body & key-value table PII must ALL be redacted
  assert.ok(!outDoc.includes('529.982.247'), 'Split run CPF with noBreakHyphen must be redacted');
  assert.ok(!outDoc.includes('11991234567'), 'Tab-separated unformatted phone must be redacted');
  assert.ok(!outDoc.includes('rua das acacias'), 'Lowercase free-form address must be redacted');
  assert.ok(!outDoc.includes('01304001'), 'Unformatted CEP must be redacted');
  assert.ok(!outDoc.includes('12345678901'), 'Key-value table CPF must be redacted');
  assert.ok(!outDoc.includes('9876543'), 'Key-value table RG must be redacted');
  assert.ok(!outDoc.includes('987654321'), 'Key-value table phone paragraph 1 must be redacted');
  assert.ok(!outDoc.includes('32456789'), 'Key-value table phone paragraph 2 must be redacted');
  assert.ok(!outDoc.includes('8,7'), 'Key-value table grade must be redacted');
});

test('XLSX round-trip detects column grades & PII and exports preserving cell styles', async () => {
  const originalBytes = await generateSampleXlsxBytes();
  const parsed = await parseDocumentBytes(originalBytes, 'planilha-coleta-notas.xlsx');

  assert.equal(parsed.format, 'xlsx');
  const findings = analyzeDocument(parsed, 'double_blind');
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'pseudonym', true);
  const exportedZip = await JSZip.loadAsync(exportedBytes);
  const sheetXml = await exportedZip.file('xl/worksheets/sheet1.xml')!.async('string');
  const sharedStringsXml = (await exportedZip.file('xl/sharedStrings.xml')?.async('string')) ?? '';
  const combinedXml = `${sheetXml}\n${sharedStringsXml}`;

  assert.ok(combinedXml.includes('[CPF-01]'));
  assert.ok(combinedXml.includes('[NOTA-01]'));
  assert.ok(/\bs="\d+"/.test(sheetXml));
});

test('PPTX round-trip parses slides and exports redacted XML preserving slide structure', async () => {
  const originalBytes = await generateSamplePptxBytes();
  const parsed = await parseDocumentBytes(originalBytes, 'seminario-pesquisa-cep.pptx');
  const findings = analyzeDocument(parsed, 'double_blind');
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'bar', true);
  const exportedZip = await JSZip.loadAsync(exportedBytes);
  const slide2Xml = await exportedZip.file('ppt/slides/slide2.xml')!.async('string');

  assert.ok(!slide2Xml.includes('529.982.247-25'));
  assert.ok(slide2Xml.includes('<p:sld'));
  assert.ok(slide2Xml.includes('████'));
});

test('CSV round-trip preserves semicolon delimiter and redacts sensitive columns', async () => {
  const csvText = 'Nome;CPF;Telefone;Nota Final\nAna Souza;52998224725;11987654321;9,2\n';
  const bytes = new TextEncoder().encode(csvText);
  const parsed = await parseDocumentBytes(bytes, 'alunos.csv');
  const findings = analyzeDocument(parsed, 'lgpd_ethics');
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', false);
  const out = new TextDecoder('utf-8').decode(exportedBytes);

  assert.ok(out.includes(';'));
  assert.ok(!out.includes('52998224725'));
  assert.ok(!out.includes('11987654321'));
  assert.ok(!out.includes('9,2'));
});

test('DOCX exports manual spans, Row 0 3-column table PII (RG/phone/email), and word/comments.xml', async () => {
  const zip = new JSZip();
  zip.file(
    'word/comments.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:comment w:id="1"><w:p><w:r><w:t>Verificar e-mail revisor@ufrj.br e tel (21) 9 9888-7766</w:t></w:r></w:p></w:comment>
</w:comments>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Pesquisa realizada na Clínica Esperança.</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>RG: 4567890 SSP/DF</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Tel: (11) 9 8765-4321</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>outro@usp.br</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await parseDocumentBytes(bytes, 'multi-col.docx');
  const firstPara = parsed.sections
    .find((s) => s.id === 'docx-main')!
    .blocks.find((b) => b.kind === 'paragraph')!;
  const start = firstPara.text.indexOf('Clínica Esperança');
  const manualSpans = [
    {
      id: 'ms-doc',
      unitId: firstPara.id,
      start,
      end: start + 'Clínica Esperança'.length,
      text: 'Clínica Esperança',
      category: 'custom' as const,
    },
  ];

  const findings = analyzeDocument(parsed, 'lgpd_ethics', [], manualSpans);
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', true);
  const outZip = await JSZip.loadAsync(exportedBytes);
  const outDoc = await outZip.file('word/document.xml')!.async('string');
  const outComments = await outZip.file('word/comments.xml')!.async('string');

  assert.ok(!outDoc.includes('Clínica Esperança'), 'Manual span must be redacted in exported DOCX');
  assert.ok(!outDoc.includes('4567890'), 'Row 0 RG must be redacted');
  assert.ok(!outDoc.includes('8765-4321'), 'Row 0 phone must be redacted');
  assert.ok(!outDoc.includes('outro@usp.br'), 'Row 0 email must be redacted');
  assert.ok(!outComments.includes('revisor@ufrj.br'), 'Comment email must be redacted');
  assert.ok(!outComments.includes('9888-7766'), 'Comment phone must be redacted');
});

test('Audit regression: XLSX export scrubs redacted PII from xl/sharedStrings.xml so zero plaintext remains in archive', async () => {
  const originalBytes = await generateSampleXlsxBytes();
  const parsed = await parseDocumentBytes(originalBytes, 'planilha-coleta-notas.xlsx');
  const findings = analyzeDocument(parsed, 'double_blind');
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', true);
  const outZip = await JSZip.loadAsync(exportedBytes);
  const sharedStringsXml = await outZip.file('xl/sharedStrings.xml')!.async('string');
  const sheetXml = await outZip.file('xl/worksheets/sheet1.xml')!.async('string');

  // Neither the sheet nor sharedStrings.xml may retain redacted CPFs, emails, or names!
  assert.ok(!sheetXml.includes('529.982.247-25'), 'sheet1 must not contain CPF');
  assert.ok(!sharedStringsXml.includes('529.982.247-25'), 'sharedStrings.xml must NOT leak redacted CPF');
  assert.ok(!sharedStringsXml.includes('ana.clara@usp.br'), 'sharedStrings.xml must NOT leak redacted email');
  assert.ok(!sharedStringsXml.includes('Ana Clara Oliveira'), 'sharedStrings.xml must NOT leak redacted participant name');
  // Unredacted header strings MUST still be preserved in sharedStrings.xml
  assert.ok(sharedStringsXml.includes('Participante'), 'Unredacted column header must remain intact');
});

test('Audit regression: DOCX scrubs mailto: hyperlinks in .rels and Company/Manager in docProps/app.xml', async () => {
  const zip = new JSZip();
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Dr. Fulano</dc:creator></cp:coreProperties>`
  );
  zip.file(
    'docProps/app.xml',
    `<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>Universidade Secreta</Company><Manager>Prof. Diretor</Manager></Properties>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:oculto@usp.br" TargetMode="External"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://orcid.org/0000-0002-1825-0097" TargetMode="External"/></Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Contato: oculto@usp.br e ORCID https://orcid.org/0000-0002-1825-0097</w:t></w:r></w:p></w:body></w:document>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await parseDocumentBytes(bytes, 'links.docx');
  const findings = analyzeDocument(parsed, 'double_blind');
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', true);
  const outZip = await JSZip.loadAsync(exportedBytes);

  const outRels = await outZip.file('word/_rels/document.xml.rels')!.async('string');
  const outApp = await outZip.file('docProps/app.xml')!.async('string');

  assert.ok(!outRels.includes('oculto@usp.br'), 'mailto: hyperlink target must be scrubbed from .rels');
  assert.ok(!outRels.includes('0000-0002-1825-0097'), 'ORCID hyperlink target must be scrubbed from .rels');
  assert.ok(outRels.includes('Target="#tarjado"'), 'scrubbed relationship should point safely to #tarjado');
  assert.ok(!outApp.includes('Universidade Secreta'), 'Company must be scrubbed from docProps/app.xml');
  assert.ok(!outApp.includes('Prof. Diretor'), 'Manager must be scrubbed from docProps/app.xml');
});

test('Audit regression: ODT redacts PII across split <text:span>, scrubs xlink:href mailto:, and scrubs meta.xml', async () => {
  const zip = new JSZip();
  zip.file(
    'meta.xml',
    `<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"><office:meta><dc:creator>Autor ODT</dc:creator><meta:initial-creator>Autor ODT</meta:initial-creator></office:meta></office:document-meta>`
  );
  zip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"><office:body><office:text><text:p>CPF: <text:span>529.982</text:span><text:span>.247-25</text:span> e <text:a xlink:href="mailto:aluno@ufrgs.br">aluno@ufrgs.br</text:a></text:p></office:text></office:body></office:document-content>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await parseDocumentBytes(bytes, 'tese.odt');
  const findings = analyzeDocument(parsed, 'lgpd_ethics');
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', true);
  const outZip = await JSZip.loadAsync(exportedBytes);

  const outContent = await outZip.file('content.xml')!.async('string');
  const outMeta = await outZip.file('meta.xml')!.async('string');

  assert.ok(!outContent.includes('529.982'), 'Split-span CPF prefix must be redacted in ODT');
  assert.ok(!outContent.includes('247-25'), 'Split-span CPF suffix must be redacted in ODT');
  assert.ok(!outContent.includes('aluno@ufrgs.br'), 'ODT mailto: href and text must both be redacted');
  assert.ok(outContent.includes('[TARJADO: CPF]'), 'ODT replacement label must appear');
  assert.ok(!outMeta.includes('Autor ODT'), 'ODT meta.xml creator must be scrubbed');
});

test('Audit regression: HTML export redacts text nodes & mailto: href without corrupting HTML tags', async () => {
  const html = `<!DOCTYPE html><html><head><title>Doc</title></head><body><p class="cpf-box">CPF: 529.982.247-25 e <a href="mailto:docente@unb.br">docente@unb.br</a></p></body></html>`;
  const bytes = new TextEncoder().encode(html);
  const parsed = await parseDocumentBytes(bytes, 'relatorio.html');
  const findings = analyzeDocument(parsed, 'lgpd_ethics');
  const exportedBytes = await exportRedactedDocument(parsed, findings, 'label', true);
  const outHtml = new TextDecoder('utf-8').decode(exportedBytes);

  assert.ok(!outHtml.includes('529.982.247-25'), 'HTML CPF text must be redacted');
  assert.ok(!outHtml.includes('docente@unb.br'), 'HTML email text and mailto: href must both be redacted');
  assert.ok(outHtml.includes('class="cpf-box"'), 'HTML attributes must remain completely intact');
  assert.ok(outHtml.includes('href="#tarjado"'), 'HTML mailto: href must be neutralized');
});

test('Microsoft Office OOXML variants (.docm, .xlsm, .ppsx) parse, redact, and preserve original extension', async () => {
  const docxBytes = await generateSampleDocxBytes();
  const parsedDocm = await parseDocumentBytes(docxBytes, 'Relatorio_Com_Macros.docm');
  assert.equal(parsedDocm.format, 'docx');
  assert.equal(
    buildRedactedFileName(parsedDocm.fileName, 'memoria_viva_publico'),
    'Relatorio_Com_Macros_publico_anonimizado.docm'
  );

  const xlsxBytes = await generateSampleXlsxBytes();
  const parsedXlsm = await parseDocumentBytes(xlsxBytes, 'Planilha_Macros.xlsm');
  assert.equal(parsedXlsm.format, 'xlsx');
  assert.equal(
    buildRedactedFileName(parsedXlsm.fileName, 'memoria_viva_publico'),
    'Planilha_Macros_publico_anonimizado.xlsm'
  );

  const pptxBytes = await generateSamplePptxBytes();
  const parsedPpsx = await parseDocumentBytes(pptxBytes, 'Apresentacao.ppsx');
  assert.equal(parsedPpsx.format, 'pptx');
  assert.equal(
    buildRedactedFileName(parsedPpsx.fileName, 'memoria_viva_publico'),
    'Apresentacao_publico_anonimizado.ppsx'
  );
});

test('RTF round-trip decodes Portuguese accents, redacts PII preserving RTF braces, and scrubs author metadata', async () => {
  const rtf =
    '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Calibri;}}{\\info{\\author Maria Pesquisadora}{\\operator Secretaria}}' +
    '{\\b Discente:} Jo\\\'e3o da Concei\\\'e7\\\'e3o, CPF 529.982.247-25, e-mail joao.conceicao@ufmg.br\\par}';
  const bytes = new TextEncoder().encode(rtf);

  const parsed = await parseDocumentBytes(bytes, 'Lucilene Aparecida Soares.rtf');
  assert.equal(parsed.format, 'rtf');
  assert.equal(parsed.metadata.author, 'Maria Pesquisadora');
  const firstBlock = parsed.sections[0].blocks[0];
  assert.equal(firstBlock.kind, 'paragraph');
  assert.ok(firstBlock.text.includes('João da Conceição'), `Decoded text: ${firstBlock.text}`);

  const findings = analyzeDocument(parsed, 'memoria_viva_publico');
  assert.ok(findings.some((f) => f.matchedText.includes('529.982.247-25')));
  assert.ok(findings.some((f) => f.matchedText.includes('joao.conceicao@ufmg.br')));

  const exported = await exportRedactedDocument(parsed, findings, 'legal', true, 'memoria_viva_publico');
  const outRtf = new TextDecoder('utf-8').decode(exported);
  assert.ok(!outRtf.includes('529.982.247-25'), 'CPF redacted in RTF');
  assert.ok(!outRtf.includes('joao.conceicao@ufmg.br'), 'Email redacted in RTF');
  assert.ok(!outRtf.includes('Maria Pesquisadora'), 'Author scrubbed in RTF info block');
  assert.ok(outRtf.startsWith('{\\rtf1'), 'Valid RTF header preserved');
  assert.ok(outRtf.includes('{\\b Discente:}'), 'Bold RTF formatting preserved');

  // Verify RTF braces remain balanced
  const opens = (outRtf.match(/(?<!\\)\{/g) || []).length;
  const closes = (outRtf.match(/(?<!\\)\}/g) || []).length;
  assert.equal(opens, closes, 'RTF braces must stay balanced after redaction');
});

test('Magic-byte sniffing opens disguised .doc (RTF) and .xls (HTML) seamlessly and guides on legacy OLE2 binaries', async () => {
  const disguisedDocRtf = new TextEncoder().encode(
    '{\\rtf1\\ansi Contato: aluna@ufmg.br CPF 529.982.247-25\\par}'
  );
  const parsedDisguisedDoc = await parseDocumentBytes(disguisedDocRtf, 'beatriz gabardo.doc');
  assert.equal(parsedDisguisedDoc.format, 'rtf');

  const disguisedXlsHtml = new TextEncoder().encode(
    '<html><body><table><tr><td>Email</td><td>aluno@ufmg.br</td></tr></table></body></html>'
  );
  const parsedDisguisedXls = await parseDocumentBytes(disguisedXlsHtml, 'relatorio_siga.xls');
  assert.equal(parsedDisguisedXls.format, 'html');

  const ole2Header = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);
  await assert.rejects(
    () => parseDocumentBytes(ole2Header, 'ficha_antiga_2003.doc'),
    /não contém um fluxo Word, Excel ou PowerPoint reconhecível/
  );
});

test('OpenDocument .ods and .odp parse and redact content.xml preserving XML structure', async () => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.spreadsheet');
  zip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><text:p>Contato: teste@ufmg.br</text:p></office:spreadsheet></office:body></office:document-content>`
  );
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const parsed = await parseDocumentBytes(bytes, 'planilha_libreoffice.ods');
  assert.equal(parsed.format, 'ods');
  const findings = analyzeDocument(parsed, 'memoria_viva_publico');
  const exported = await exportRedactedDocument(parsed, findings, 'legal', true, 'memoria_viva_publico');
  const outZip = await JSZip.loadAsync(exported);
  const outContent = await outZip.file('content.xml')!.async('string');
  assert.ok(!outContent.includes('teste@ufmg.br'));
  assert.ok(outContent.includes('Contato Privado'));
});

/**
 * Helper: constructs a valid [MS-CFB] v3 OLE2 binary container with regular FAT sectors
 * (and optional MiniStream/MiniFAT when testing small streams).
 */
function buildMinimalOle2File(
  streams: Array<{ name: string; data: Uint8Array }>
): Uint8Array {
  const SECTOR = 512;
  const ENDOFCHAIN = 0xfffffffe;
  const FREESECT = 0xffffffff;
  const FATSECT = 0xfffffffd;

  // Sector 0 = FAT, Sector 1 = Directory (supports up to 4 entries: Root + 3 streams)
  const fat = new Uint32Array(SECTOR / 4);
  fat.fill(FREESECT);
  fat[0] = FATSECT;
  fat[1] = ENDOFCHAIN;

  let nextSector = 2;
  const streamLayouts: Array<{ name: string; data: Uint8Array; start: number; sectors: number }> = [];
  for (const s of streams) {
    const sectors = Math.max(1, Math.ceil(s.data.length / SECTOR));
    const start = nextSector;
    for (let i = 0; i < sectors; i++) {
      fat[nextSector + i] = i + 1 < sectors ? nextSector + i + 1 : ENDOFCHAIN;
    }
    nextSector += sectors;
    streamLayouts.push({ name: s.name, data: s.data, start, sectors });
  }

  const totalBytes = (1 + nextSector) * SECTOR;
  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);

  // CFB Header (bytes 0..511)
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  dv.setUint16(0x18, 0x003e, true); // minor version
  dv.setUint16(0x1a, 0x0003, true); // major version 3
  dv.setUint16(0x1c, 0xfffe, true); // little-endian
  dv.setUint16(0x1e, 9, true); // sector shift 512
  dv.setUint16(0x20, 6, true); // mini sector shift 64
  dv.setUint32(0x2c, 1, true); // num FAT sectors
  dv.setUint32(0x30, 1, true); // first dir sector
  dv.setUint32(0x38, 4096, true); // mini stream cutoff
  dv.setUint32(0x3c, ENDOFCHAIN, true); // first miniFAT
  dv.setUint32(0x40, 0, true); // num miniFAT
  dv.setUint32(0x44, ENDOFCHAIN, true); // first DIFAT
  dv.setUint32(0x48, 0, true); // num DIFAT
  for (let i = 0; i < 109; i++) {
    dv.setUint32(0x4c + i * 4, i === 0 ? 0 : FREESECT, true);
  }

  // Sector 0: FAT
  const fatBase = (0 + 1) * SECTOR;
  for (let i = 0; i < fat.length; i++) {
    dv.setUint32(fatBase + i * 4, fat[i], true);
  }

  // Sector 1: Directory entries (128 bytes each)
  const dirBase = (1 + 1) * SECTOR;
  const writeDirEntry = (
    slot: number,
    name: string,
    type: number,
    startSector: number,
    size: number
  ) => {
    const base = dirBase + slot * 128;
    for (let i = 0; i < name.length; i++) {
      dv.setUint16(base + i * 2, name.charCodeAt(i), true);
    }
    dv.setUint16(base + name.length * 2, 0, true);
    dv.setUint16(base + 0x40, (name.length + 1) * 2, true);
    out[base + 0x42] = type;
    dv.setUint32(base + 0x74, startSector, true);
    dv.setUint32(base + 0x78, size, true);
  };

  writeDirEntry(0, 'Root Entry', 5, ENDOFCHAIN, 0);
  streamLayouts.forEach((sl, idx) => {
    writeDirEntry(idx + 1, sl.name, 2, sl.start, sl.data.length);
    const streamOff = (sl.start + 1) * SECTOR;
    out.set(sl.data, streamOff);
  });

  return out;
}

function buildMinimalLegacyDoc(textCp1252: string, encrypted = false): Uint8Array {
  // Encode characters into Windows-1252 bytes (ASCII + common Latin-1 Portuguese accents)
  const textBytes = new Uint8Array(textCp1252.length);
  for (let i = 0; i < textCp1252.length; i++) {
    textBytes[i] = textCp1252.charCodeAt(i) & 0xff;
  }

  const textOffset = 0x400; // Place text after FIB in WordDocument stream
  const wordDoc = new Uint8Array(textOffset + textBytes.length + 16);
  const wdv = new DataView(wordDoc.buffer);
  wdv.setUint16(0x0000, 0xa5ec, true); // wIdent (Word 97-2003)
  wdv.setUint16(0x0002, 0x00c1, true); // nFib
  // flags at 0x000a: bit 9 (0x0200) = fWhichTblStm ('1Table'), bit 8 (0x0100) = fEncrypted
  wdv.setUint16(0x000a, 0x0200 | (encrypted ? 0x0100 : 0), true);
  wdv.setUint32(0x0018, textOffset, true); // fcMin
  wdv.setUint32(0x001c, textOffset + textBytes.length, true); // fcMac
  wdv.setUint32(0x004c, textBytes.length, true); // ccpText

  // Build 1Table Clx: 0x02 (Pcdt) + uint32 lcb + PlcPcd (2 CPs + 1 Pcd of 8 bytes = 16 bytes)
  const clx = new Uint8Array(1 + 4 + 16);
  const cdv = new DataView(clx.buffer);
  clx[0] = 0x02;
  cdv.setUint32(1, 16, true);
  cdv.setUint32(5, 0, true); // CP[0] = 0
  cdv.setUint32(9, textBytes.length, true); // CP[1] = charCount
  // Pcd[0] at offset 13: 2 bytes flags + 4 bytes fcCompressed (bit 30 set => compressed cp1252, offset = fc * 2) + 2 bytes prm
  cdv.setUint16(13, 0, true);
  cdv.setUint32(15, ((textOffset * 2) | 0x40000000) >>> 0, true);
  cdv.setUint16(19, 0, true);

  wdv.setUint32(0x01a2, 0, true); // fcClx in 1Table
  wdv.setUint32(0x01a6, clx.length, true); // lcbClx

  wordDoc.set(textBytes, textOffset);
  return buildMinimalOle2File([
    { name: 'WordDocument', data: wordDoc },
    { name: '1Table', data: clx },
  ]);
}

test('Legacy Office 97–2003 binary .doc parses Piece Table + tables, redacts PII, exports clean .docx, and passes verification gate', async () => {
  // Simulates real archival UNIAFRO grade sheet .doc with heading, field code, Portuguese accents, and \x07 table!
  const docText =
    'UFMG — UNIAFRO IV — Notas de Educação (BH 2011)\r' +
    'Contato: \x13 HYPERLINK "mailto:secretaria.privada@ufmg.br" \x14secretaria.privada@ufmg.br\x15\r' +
    'Nome\x07CPF\x07E-mail\x07Nota\x07\x07' +
    'Maria Aparecida da Conceição\x07529.982.247-25\x07maria.uniafro@ufmg.br\x079,5\x07\x07';

  const docBytes = buildMinimalLegacyDoc(docText);
  const fileName = '[Duplicado]UFMG_UNIAFRO-IV_Notas-BH-2011_2011.doc';

  const parsed = await parseDocumentBytes(docBytes, fileName);
  assert.equal(parsed.format, 'doc');
  const blocks = parsed.sections[0].blocks;
  assert.ok(blocks.some((b) => b.kind === 'paragraph' && b.text.includes('Educação')));
  const tbl = blocks.find((b) => b.kind === 'table');
  assert.ok(tbl && tbl.kind === 'table', 'Legacy .doc table must be reconstructed');
  assert.equal(tbl.rows.length, 2);
  assert.equal(tbl.rows[0][0].text, 'Nome');
  assert.equal(tbl.rows[1][0].text, 'Maria Aparecida da Conceição');

  const findings = analyzeDocument(parsed, 'memoria_viva_publico');
  assert.ok(findings.some((f) => f.matchedText.includes('Maria Aparecida da Conceição')));
  assert.ok(findings.some((f) => f.matchedText.includes('529.982.247-25')));
  assert.ok(findings.some((f) => f.matchedText.includes('maria.uniafro@ufmg.br')));

  const exported = await exportRedactedDocument(
    parsed,
    findings,
    'legal',
    true,
    'memoria_viva_publico'
  );
  // Must export as clean modern OOXML ZIP (NOT OLE2 binary!)
  assert.equal(exported[0], 0x50);
  assert.equal(exported[1], 0x4b);

  const outZip = await JSZip.loadAsync(exported);
  const outDocXml = await outZip.file('word/document.xml')!.async('string');
  assert.ok(outDocXml.includes('<w:tbl>'), 'Clean .docx must preserve reconstructed table');
  assert.ok(!outDocXml.includes('Maria Aparecida da Conceição'), 'Student name redacted');
  assert.ok(!outDocXml.includes('529.982.247-25'), 'CPF redacted');
  assert.ok(!outDocXml.includes('maria.uniafro@ufmg.br'), 'Email redacted');
  assert.ok(outDocXml.includes('LGPD'), 'Legal LGPD identifier written to clean .docx');

  assert.equal(
    buildRedactedFileName(fileName, 'memoria_viva_publico', parsed.format),
    'Duplicado_UFMG_UNIAFRO-IV_Notas-BH-2011_2011_publico_anonimizado.docx'
  );

  const gate = await verifyRedactedArtifact(parsed, findings, exported, true, {
    profileId: 'memoria_viva_publico',
  });
  assert.equal(gate.passed, true, `Gate errors: ${JSON.stringify(gate.issues)}`);
  assert.equal(gate.compressionMethod, 'DEFLATE');
  assert.equal(gate.residualPlaintextCount, 0);
  assert.equal(gate.metadataClean, true);

  // Encrypted legacy .doc must fail with a clear Portuguese password message
  const encBytes = buildMinimalLegacyDoc('Texto protegido\r', true);
  await assert.rejects(
    () => parseDocumentBytes(encBytes, 'protegido.doc'),
    /protegido por senha/i
  );
});

test('Legacy Office 97–2003 binary .xls (BIFF8) parses sheets, redacts PII, exports clean .xlsx, and passes verification gate', async () => {
  const biffRec = (type: number, payload: Uint8Array): Uint8Array => {
    const rec = new Uint8Array(4 + payload.length);
    const dv = new DataView(rec.buffer);
    dv.setUint16(0, type, true);
    dv.setUint16(2, payload.length, true);
    rec.set(payload, 4);
    return rec;
  };
  const encSstStr = (s: string): Uint8Array => {
    const b = new Uint8Array(3 + s.length);
    const dv = new DataView(b.buffer);
    dv.setUint16(0, s.length, true);
    b[2] = 0x00; // compressed Latin-1
    for (let i = 0; i < s.length; i++) b[3 + i] = s.charCodeAt(i) & 0xff;
    return b;
  };
  const concat = (parts: Uint8Array[]): Uint8Array => {
    const len = parts.reduce((acc, p) => acc + p.length, 0);
    const out = new Uint8Array(len);
    let pos = 0;
    for (const p of parts) {
      out.set(p, pos);
      pos += p.length;
    }
    return out;
  };

  const strings = ['Nome', 'Email', 'Nota', 'Carlos Henrique Alves', 'carlos.alves@ufmg.br'];
  const sstHeader = new Uint8Array(8);
  new DataView(sstHeader.buffer).setUint32(0, strings.length, true);
  new DataView(sstHeader.buffer).setUint32(4, strings.length, true);
  const sstPayload = concat([sstHeader, ...strings.map(encSstStr)]);

  const bofGlobals = new Uint8Array(16);
  new DataView(bofGlobals.buffer).setUint16(0, 0x0600, true);
  new DataView(bofGlobals.buffer).setUint16(2, 0x0005, true);

  const sheetName = 'Cursistas';
  const bsPayload = new Uint8Array(8 + sheetName.length);
  const bsdv = new DataView(bsPayload.buffer);
  // Placeholder offset at 0, patched below
  bsPayload[6] = sheetName.length;
  bsPayload[7] = 0x00;
  for (let i = 0; i < sheetName.length; i++) bsPayload[8 + i] = sheetName.charCodeAt(i);

  const globalsHead = concat([
    biffRec(0x0809, bofGlobals),
    biffRec(0x0085, bsPayload),
    biffRec(0x00fc, sstPayload),
    biffRec(0x000a, new Uint8Array(0)),
  ]);
  // Patch BOUNDSHEET lbPlyPos (offset inside Workbook stream where worksheet BOF starts)
  const bsRecOffset = 4 + bofGlobals.length + 4;
  new DataView(globalsHead.buffer).setUint32(bsRecOffset, globalsHead.length, true);

  const labelSst = (row: number, col: number, sstIdx: number): Uint8Array => {
    const p = new Uint8Array(10);
    const dv = new DataView(p.buffer);
    dv.setUint16(0, row, true);
    dv.setUint16(2, col, true);
    dv.setUint32(6, sstIdx, true);
    return biffRec(0x00fd, p);
  };
  const rkCell = (row: number, col: number, intVal: number): Uint8Array => {
    const p = new Uint8Array(10);
    const dv = new DataView(p.buffer);
    dv.setUint16(0, row, true);
    dv.setUint16(2, col, true);
    dv.setInt32(6, (intVal << 2) | 0x02, true);
    return biffRec(0x027e, p);
  };

  const bofSheet = new Uint8Array(16);
  new DataView(bofSheet.buffer).setUint16(0, 0x0600, true);
  new DataView(bofSheet.buffer).setUint16(2, 0x0010, true);

  const worksheetBytes = concat([
    biffRec(0x0809, bofSheet),
    labelSst(0, 0, 0),
    labelSst(0, 1, 1),
    labelSst(0, 2, 2),
    labelSst(1, 0, 3),
    labelSst(1, 1, 4),
    rkCell(1, 2, 95),
    biffRec(0x000a, new Uint8Array(0)),
  ]);

  const xlsBytes = buildMinimalOle2File([
    { name: 'Workbook', data: concat([globalsHead, worksheetBytes]) },
  ]);

  const parsed = await parseDocumentBytes(xlsBytes, 'Notas_UNIAFRO_2011.xls');
  assert.equal(parsed.format, 'xls');
  assert.equal(parsed.sections[0].title, 'Cursistas');

  const findings = analyzeDocument(parsed, 'memoria_viva_publico');
  assert.ok(findings.some((f) => f.matchedText.includes('Carlos Henrique Alves')));
  assert.ok(findings.some((f) => f.matchedText.includes('carlos.alves@ufmg.br')));

  const exported = await exportRedactedDocument(
    parsed,
    findings,
    'legal',
    true,
    'memoria_viva_publico'
  );
  const outZip = await JSZip.loadAsync(exported);
  const sheetXml = await outZip.file('xl/worksheets/sheet1.xml')!.async('string');
  assert.ok(!sheetXml.includes('Carlos Henrique Alves'));
  assert.ok(!sheetXml.includes('carlos.alves@ufmg.br'));
  assert.ok(sheetXml.includes('LGPD'));

  assert.equal(
    buildRedactedFileName(parsed.fileName, 'memoria_viva_publico', parsed.format),
    'Notas_UNIAFRO_2011_publico_anonimizado.xlsx'
  );

  const gate = await verifyRedactedArtifact(parsed, findings, exported, true, {
    profileId: 'memoria_viva_publico',
  });
  assert.equal(gate.passed, true, `XLS gate errors: ${JSON.stringify(gate.issues)}`);
  assert.equal(gate.compressionMethod, 'DEFLATE');
});

test('Legacy Office 97–2003 binary .ppt parses slides, redacts PII, exports clean .pptx, and passes verification gate', async () => {
  const makeRec = (verInst: number, type: number, payload: Uint8Array): Uint8Array => {
    const out = new Uint8Array(8 + payload.length);
    const dv = new DataView(out.buffer);
    dv.setUint16(0, verInst, true);
    dv.setUint16(2, type, true);
    dv.setUint32(4, payload.length, true);
    out.set(payload, 8);
    return out;
  };
  const titleStr = 'Seminário UNIAFRO 2011';
  const utf16 = new Uint8Array(titleStr.length * 2);
  const tdv = new DataView(utf16.buffer);
  for (let i = 0; i < titleStr.length; i++) tdv.setUint16(i * 2, titleStr.charCodeAt(i), true);

  const bodyStr = 'CPF: 529.982.247-25 - E-mail: cursista@ufmg.br';
  const latin = new Uint8Array(bodyStr.length);
  for (let i = 0; i < bodyStr.length; i++) latin[i] = bodyStr.charCodeAt(i) & 0xff;

  const rec1 = makeRec(0x0000, 0x0fa0, utf16); // TextCharsAtom
  const rec2 = makeRec(0x0000, 0x0fa8, latin); // TextBytesAtom
  const inner = new Uint8Array(rec1.length + rec2.length);
  inner.set(rec1, 0);
  inner.set(rec2, rec1.length);
  const slideContainer = makeRec(0x000f, 0x03ee, inner); // Slide container (ver=0x0F)

  const pptBytes = buildMinimalOle2File([
    { name: 'PowerPoint Document', data: slideContainer },
  ]);

  const parsed = await parseDocumentBytes(pptBytes, 'Apresentacao_2011.ppt');
  assert.equal(parsed.format, 'ppt');
  assert.equal(parsed.sections[0].title, 'Slide 1');

  const findings = analyzeDocument(parsed, 'memoria_viva_publico');
  assert.ok(findings.some((f) => f.matchedText.includes('529.982.247-25')));
  assert.ok(findings.some((f) => f.matchedText.includes('cursista@ufmg.br')));

  const exported = await exportRedactedDocument(
    parsed,
    findings,
    'legal',
    true,
    'memoria_viva_publico'
  );
  const outZip = await JSZip.loadAsync(exported);
  const slideXml = await outZip.file('ppt/slides/slide1.xml')!.async('string');
  assert.ok(!slideXml.includes('529.982.247-25'));
  assert.ok(!slideXml.includes('cursista@ufmg.br'));
  assert.ok(slideXml.includes('LGPD'));

  assert.equal(
    buildRedactedFileName(parsed.fileName, 'memoria_viva_publico', parsed.format),
    'Apresentacao_2011_publico_anonimizado.pptx'
  );

  const gate = await verifyRedactedArtifact(parsed, findings, exported, true, {
    profileId: 'memoria_viva_publico',
  });
  assert.equal(gate.passed, true, `PPT gate errors: ${JSON.stringify(gate.issues)}`);
  assert.equal(gate.compressionMethod, 'DEFLATE');
});



