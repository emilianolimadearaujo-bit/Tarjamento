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

  assert.ok(sheetXml.includes('[CPF-01]'));
  assert.ok(sheetXml.includes('[NOTA-01]'));
  assert.ok(sheetXml.includes('s="0"'));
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

