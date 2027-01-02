import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { PDFDocument, PageSizes, StandardFonts } from 'pdf-lib';
import {
  countRedactionTagsInDocxXml,
  countRedactionTagsInText,
  exportRedactedToPdf,
  formatExcelCellValue,
  parseDocxFlowBlocks,
  sanitizeWinAnsi,
  toPdfFileName,
  wrapText,
} from './memoriaVivaToPdfExporter';
import { repackOdfZipCleanUint8Array } from './memoriaVivaOdfRedactor';

const SAMPLE_SHA = 'a'.repeat(64);

test('sanitizeWinAnsi neutralizes block masks, arrows, math symbols and emojis without breaking Latin-1', () => {
  const dirty = 'Tarja ████████ → texto “citado” ≠ exemplo ● 😀 — café & ação';
  const clean = sanitizeWinAnsi(dirty);
  assert.match(clean, /\[OCULTADO\]/);
  assert.match(clean, /->/);
  assert.match(clean, /!=/);
  assert.match(clean, /"citado"/);
  assert.match(clean, /café & ação/);
  assert.doesNotMatch(clean, /[\u2588\u2192\u2260]/);
  assert.equal(toPdfFileName('UFMG_Diretorio_publico_anonimizado.xlsx'), 'UFMG_Diretorio_publico_anonimizado.pdf');
  assert.equal(toPdfFileName('UFMG_Ficha_publico_anonimizado.docx'), 'UFMG_Ficha_publico_anonimizado.pdf');
});

test('exportRedactedToPdf converts wide .xlsx (8 columns) into landscape strips + audit certificate page', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('1_Cursistas');
  ws.addRow(['ID', 'Nome', 'Email', 'Telefone', 'Turma', 'Ano', 'Lattes', 'Observacoes']);
  ws.addRow([
    '01',
    '[OCULTADO: LGPD Art. 5º II — Identidade Discente]',
    '[OCULTADO: Contato Privado]',
    '████████████',
    'UNIAFRO II',
    '2009',
    '[OCULTADO: Identificador Indireto]',
    'Sem pendências → aprovado 😀',
  ]);
  const xlsxBuf = await wb.xlsx.writeBuffer();

  const res = await exportRedactedToPdf(
    new Uint8Array(xlsxBuf as ArrayBuffer),
    'UFMG_Diretorio_publico_anonimizado.xlsx',
    {
      originalFileName: 'UFMG_Diretorio.xlsx',
      sourceFormat: 'xlsx',
      profile: 'PUBLICO_ANONIMIZADO',
      redactedCellsOrItems: 4,
      sourceRedactedSha256: SAMPLE_SHA,
      includeAuditCertificatePage: true,
    }
  );

  assert.equal(res.suggestedFileName, 'UFMG_Diretorio_publico_anonimizado.pdf');
  assert.equal(res.sha256.length, 64);
  // 8 columns with maxColsPerStrip=6 -> 2 landscape strips + 1 certificate page = 3 pages
  assert.equal(res.pageCount, 3);

  const loaded = await PDFDocument.load(res.bytes, { updateMetadata: false });
  assert.equal(loaded.getPageCount(), 3);
  assert.equal(loaded.getAuthor(), 'Autoria Ocultada');
  assert.equal(loaded.getProducer(), 'Programa Memória Viva (LGPD/LAI)');
  // First two pages are A4 Landscape (width > height); certificate page is A4 Portrait
  assert.ok(loaded.getPage(0).getWidth() > loaded.getPage(0).getHeight());
  assert.ok(loaded.getPage(1).getWidth() > loaded.getPage(1).getHeight());
  assert.ok(loaded.getPage(2).getHeight() > loaded.getPage(2).getWidth());
});

test('exportRedactedToPdf converts .docx (headings, paragraphs & 2-col table) into A4 portrait PDF', async () => {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Ficha Cadastral — UNIAFRO</w:t></w:r></w:p>
    <w:p><w:r><w:t>Registro arquivístico sanitizado → sem dados privados.</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Nome do Docente:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Nilma Lino Gomes</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>CPF:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>[OCULTADO: LAI Art. 31 §1º I — Dado Cadastral]</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`
  );
  const docxBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const withCert = await exportRedactedToPdf(docxBytes, 'UFMG_Ficha_publico_anonimizado.docx', {
    originalFileName: 'UFMG_Ficha.docx',
    sourceFormat: 'docx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: 2,
    sourceRedactedSha256: SAMPLE_SHA,
    includeAuditCertificatePage: true,
  });
  assert.equal(withCert.pageCount, 2);

  const withoutCert = await exportRedactedToPdf(docxBytes, 'UFMG_Ficha_publico_anonimizado.docx', {
    originalFileName: 'UFMG_Ficha.docx',
    sourceFormat: 'docx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: 2,
    sourceRedactedSha256: SAMPLE_SHA,
    includeAuditCertificatePage: false,
  });
  assert.equal(withoutCert.pageCount, 1);
});

test('exportRedactedToPdf converts .pptx (slides + speaker notes), .csv, and OpenDocument (.ods, .odt, .odp)', async () => {
  // 1) PPTX
  const pzip = new JSZip();
  pzip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Seminário UNIAFRO (1451-1870)</a:t></a:r></a:p><a:p><a:r><a:t>Contato: [OCULTADO: Contato Privado]</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`
  );
  pzip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Nota institucional preservada.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`
  );
  const pptxRes = await exportRedactedToPdf(
    await pzip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }),
    'Aula_publico_anonimizado.pptx',
    {
      originalFileName: 'Aula.pptx',
      sourceFormat: 'pptx',
      profile: 'PUBLICO_ANONIMIZADO',
      redactedCellsOrItems: 1,
      sourceRedactedSha256: SAMPLE_SHA,
    }
  );
  assert.equal(pptxRes.pageCount, 2); // 1 slide (16:9) + 1 certificate

  // 2) CSV (UTF-8 BOM + semicolon)
  const csvStr = '\uFEFFNome;Email\n[OCULTADO: Identidade Discente];[OCULTADO: Contato Privado]\n';
  const csvRes = await exportRedactedToPdf(
    new TextEncoder().encode(csvStr),
    'Lista_publico_anonimizado.csv',
    {
      originalFileName: 'Lista.csv',
      sourceFormat: 'csv',
      profile: 'PUBLICO_ANONIMIZADO',
      redactedCellsOrItems: 2,
      sourceRedactedSha256: SAMPLE_SHA,
    }
  );
  assert.equal(csvRes.pageCount, 2);

  // 3) ODS, ODT, ODP
  const odsZip = new JSZip();
  odsZip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="1_Discentes"><table:table-row><table:table-cell><text:p>Nome</text:p></table:table-cell><table:table-cell><text:p>Email</text:p></table:table-cell></table:table-row><table:table-row><table:table-cell><text:p>[OCULTADO]</text:p></table:table-cell><table:table-cell><text:p>[OCULTADO]</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`
  );
  const odsRes = await exportRedactedToPdf(
    await repackOdfZipCleanUint8Array(odsZip, 'ods'),
    'Calc_publico_anonimizado.ods',
    {
      originalFileName: 'Calc.ods',
      sourceFormat: 'ods',
      profile: 'PUBLICO_ANONIMIZADO',
      redactedCellsOrItems: 2,
      sourceRedactedSha256: SAMPLE_SHA,
    }
  );
  assert.equal(odsRes.pageCount, 2);

  const odtZip = new JSZip();
  odtZip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h>Ata UNIAFRO</text:h><text:p>Contato: [OCULTADO]</text:p></office:text></office:body></office:document-content>`
  );
  const odtRes = await exportRedactedToPdf(
    await repackOdfZipCleanUint8Array(odtZip, 'odt'),
    'Ata_publico_anonimizado.odt',
    {
      originalFileName: 'Ata.odt',
      sourceFormat: 'odt',
      profile: 'PUBLICO_ANONIMIZADO',
      redactedCellsOrItems: 1,
      sourceRedactedSha256: SAMPLE_SHA,
    }
  );
  assert.equal(odtRes.pageCount, 2);

  const odpZip = new JSZip();
  odpZip.file(
    'content.xml',
    `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:presentation><draw:page draw:name="Slide 1"><draw:frame><draw:text-box><text:p>Apresentação UFMG</text:p><text:p>[OCULTADO]</text:p></draw:text-box></draw:frame></draw:page></office:presentation></office:body></office:document-content>`
  );
  const odpRes = await exportRedactedToPdf(
    await repackOdfZipCleanUint8Array(odpZip, 'odp'),
    'Slides_publico_anonimizado.odp',
    {
      originalFileName: 'Slides.odp',
      sourceFormat: 'odp',
      profile: 'PUBLICO_ANONIMIZADO',
      redactedCellsOrItems: 1,
      sourceRedactedSha256: SAMPLE_SHA,
    }
  );
  assert.equal(odpRes.pageCount, 2);
});

test('exportRedactedToPdf counts real redaction tags (not just modified paragraphs) and formats Certificate table 32%/68% with Courier 8pt', async () => {
  assert.equal(
    countRedactionTagsInText(
      'Tel: [OCULTADO: Contato Privado] / [OCULTADO: Contato Privado] — [LISTA OCULTADA: LGPD Art. 12]'
    ),
    3
  );

  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Telefone: [OCULTADO: LAI Art. 31 §1º I — Contato Privado] / FAX: [OCULTADO: LAI Art. 31 §1º I — Contato Privado]</w:t></w:r></w:p>
    <w:p><w:r><w:t>CPF: [OCULTADO: LAI Art. 31 §1º I — Dado Cadastral] — Endereço: [OCULTADO: LAI Art. 31 §1º I — Endereço Privado]</w:t></w:r></w:p>
    <w:p><w:r><w:t>Lista de presença: [LISTA OCULTADA: LGPD Art. 5º II — Identidade Discente]</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );
  const docxBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const sha64 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const res = await exportRedactedToPdf(
    docxBytes,
    'MV-DOC-004_UFMG_UNIAFRO_Projeto_publico_anonimizado.docx',
    {
      originalFileName: 'MV-DOC-004_UFMG_UNIAFRO_Projeto.docx',
      sourceFormat: 'docx',
      profile: 'PUBLICO_ANONIMIZADO',
      // Simula apenas 3 parágrafos modificados, mas 5 etiquetas reais no texto
      redactedCellsOrItems: 3,
      sourceRedactedSha256: sha64,
      includeAuditCertificatePage: true,
    }
  );

  // Contagem real de etiquetas (5) prevalece sobre contagem de parágrafos (3)
  assert.equal(res.redactedTagsCount, 5);
  assert.equal(res.pageCount, 2);

  // Verifica que a geometria 32%/68% com Courier 8pt acomoda o SHA-256 inteiro em 1 única linha
  const probeDoc = await PDFDocument.create();
  const courier = await probeDoc.embedFont(StandardFonts.Courier);
  const usableWidth = PageSizes.A4[0] - 48 * 2;
  const labelW = Math.round(usableWidth * 0.32);
  const valW = usableWidth - labelW;
  const shaLines = wrapText(sha64, courier, 8, valW - 12);
  assert.equal(shaLines.length, 1, `64-char SHA-256 must fit on 1 line in 68% column at Courier 8pt`);
  assert.equal(shaLines[0], sha64);

  // Verifica que a fonte Courier foi embutida nos objetos descompactados do PDF gerado
  const loaded = await PDFDocument.load(res.bytes, { updateMetadata: false });
  assert.equal(loaded.getPageCount(), 2);
  const allObjectsStr = loaded.context
    .enumerateIndirectObjects()
    .map(([, obj]) => obj.toString())
    .join('\n');
  assert.match(allObjectsStr, /\/BaseFont\s+\/Courier\b/, 'Courier font must be embedded for Certificate table');
});

test('exportRedactedToPdf deduplicates merged cells, formats native ExcelJS Date as dd/mm/aaaa, and renders full-width narrative rows cleanly', async () => {
  assert.equal(formatExcelCellValue(new Date(Date.UTC(1976, 1, 25))), '25/02/1976');
  assert.equal(formatExcelCellValue(new Date(Date.UTC(2008, 6, 31))), '31/07/2008');
  assert.equal(formatExcelCellValue(new Date(Date.UTC(2008, 7, 15))), '15/08/2008');
  assert.equal(
    formatExcelCellValue('Tue Feb 24 1976 21:00:00 GMT-0300 (Horário Padrão de Brasília)'),
    '25/02/1976'
  );
  assert.equal(formatExcelCellValue('2008-07-31T00:00:00.000Z'), '31/07/2008');

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Plano_FNDE');

  // Banner mesclado A1:F1
  ws.getCell('A1').value = 'PLANO DE TRABALHO SIMPLIFICADO — FNDE';
  ws.mergeCells('A1:F1');

  // Rótulo e valor mesclado A2:C2 / A3:C3 (com coluna D vazia para testar remoção de coluna vazia)
  ws.getCell('A2').value = '14 CPF';
  ws.mergeCells('A2:C2');
  ws.getCell('E2').value = 'Data de Início';
  ws.mergeCells('E2:F2');

  ws.getCell('A3').value = '[OCULTADO: LAI Art. 31 §1º I — Dado Cadastral]';
  ws.mergeCells('A3:C3');
  ws.getCell('E3').value = new Date(Date.UTC(2008, 7, 15));
  ws.mergeCells('E3:F3');

  // Justificativa mesclada de ponta a ponta (A4:F4) contendo 1 etiqueta
  ws.getCell('A4').value =
    'Justificativa completa do plano de trabalho institucional para formação continuada de docentes da educação básica em história afro-brasileira, mantendo integridade histórica com contato ocultado: [OCULTADO: LAI Art. 31 §1º I — Contato Privado].';
  ws.mergeCells('A4:F4');

  const xlsxBuf = await wb.xlsx.writeBuffer();
  const res = await exportRedactedToPdf(
    new Uint8Array(xlsxBuf as ArrayBuffer),
    'MV-DOC-008_Plano_Trabalho_publico_anonimizado.xlsx',
    {
      originalFileName: 'MV-DOC-008_Plano_Trabalho.xlsx',
      sourceFormat: 'xlsx',
      profile: 'PUBLICO_ANONIMIZADO',
      redactedCellsOrItems: 2,
      sourceRedactedSha256: SAMPLE_SHA,
      includeAuditCertificatePage: true,
    }
  );

  // Deduplicação de mesclagens: A3:C3 (3 colunas) e A4:F4 (6 colunas) devem contar exatamente 2 etiquetas (nunca 9!)
  assert.equal(res.redactedTagsCount, 2);
  // Com colunas vazias removidas (sobram apenas 2 colunas ativas A e E), cabe em 1 folha paisagem + 1 certidão = 2 páginas
  assert.equal(res.pageCount, 2);

  const loaded = await PDFDocument.load(res.bytes, { updateMetadata: false });
  assert.equal(loaded.getPageCount(), 2);
  assert.ok(loaded.getPage(0).getWidth() > loaded.getPage(0).getHeight());
  assert.ok(loaded.getPage(1).getHeight() > loaded.getPage(1).getWidth());
});

test('MV-DOC-061 DOCX-to-PDF: recursive traversal (sdt, customXml, smartTag, ins, txbxContent), AlternateContent dedup, nested <w:tbl> inside <w:tc> with multi-page pagination, and 45/45 tag integrity parity', async () => {
  const tag = '[OCULTADO: LAI Art. 31 §1º I — Dado Cadastral]';
  const listTag = '[LISTA OCULTADA: LGPD Art. 5º II — Identidade Discente]';

  // Seção II (10 tags dentro de <w:sdt>/<w:sdtContent>)
  const sec2Rows = Array.from({ length: 10 }, (_, i) =>
    `<w:tr><w:tc><w:p><w:r><w:t>Item II.${i + 1}</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Valor: ${tag}</w:t></w:r></w:p></w:tc></w:tr>`
  ).join('');

  // Seção III (10 tags dentro de <w:customXml><w:smartTag><w:ins>)
  const sec3Paras = Array.from({ length: 10 }, (_, i) =>
    `<w:p><w:r><w:t>Seção III — Registro ${i + 1}: </w:t></w:r><w:hyperlink><w:r><w:t>${tag}</w:t></w:r></w:hyperlink></w:p>`
  ).join('');

  // Seção IV (18 tags dentro de <w:tbl> ANINHADA dentro de uma única célula <w:tc> — > 100 linhas para exercitar paginação multi-página de célula alta sem truncar!)
  const nestedRows = Array.from({ length: 18 }, (_, i) =>
    `<w:tr><w:tc><w:p><w:r><w:t>Bolsista ${i + 1}</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>${i === 17 ? listTag : tag} — Relatório detalhado de atividades de monitoramento pedagógico, acompanhamento de escolas públicas da rede estadual e municipal, levantamento bibliográfico especializado em relações étnico-raciais, organização de seminários regionais de formação docente continuada, produção de cadernos didáticos interdisciplinares, oficinas temáticas em comunidades escolares, revisão de acervos documentais históricos do programa UNIAFRO e sistematização qualitativa e quantitativa de indicadores avaliativos entregues ao MEC 2006 conforme cronograma físico-financeiro pactuado (registro completo e integral da linha ${i + 1} de 18).</w:t></w:r></w:p></w:tc></w:tr>`
  ).join('');

  const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">
  <w:body>
    <!-- Seção I direta no body (3 tags) -->
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>RELATÓRIO DE MONITORAMENTO MEC — MV-DOC-061</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>01 Instituição</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>UFMG — Contato: ${tag}</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>10 Coordenador CPF</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>${tag}</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>11 Data final</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>31/12/2006 — Tel: ${tag}</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>

    <!-- Seção II embrulhada em <w:sdt>/<w:sdtContent> (10 tags) -->
    <w:sdt>
      <w:sdtPr><w:alias w:val="SecaoII"/></w:sdtPr>
      <w:sdtContent>
        <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Seção II — Equipe Executora</w:t></w:r></w:p>
        <w:tbl>${sec2Rows}</w:tbl>
      </w:sdtContent>
    </w:sdt>

    <!-- Seção III embrulhada em <w:customXml><w:smartTag><w:ins> (10 tags) -->
    <w:customXml>
      <w:smartTag>
        <w:ins>
          <w:p><w:r><w:t>Seção III — Acompanhamento Pedagógico</w:t></w:r></w:p>
          ${sec3Paras}
        </w:ins>
      </w:smartTag>
    </w:customXml>

    <!-- Seção IV com <w:tbl> ANINHADA dentro de <w:tc> (18 tags) -->
    <w:tbl>
      <w:tr>
        <w:tc>
          <w:p><w:r><w:t>Seção IV — Quadro de Bolsistas (Tabela Aninhada)</w:t></w:r></w:p>
          <w:tbl>${nestedRows}</w:tbl>
        </w:tc>
      </w:tr>
    </w:tbl>

    <!-- Seção V com <mc:AlternateContent> (Choice + Fallback com o mesmo texto -> ler apenas Choice, 3 tags) -->
    <w:p>
      <w:r>
        <mc:AlternateContent>
          <mc:Choice Requires="wps">
            <w:drawing>
              <w:txbxContent>
                <w:p><w:r><w:t>Seção V — Caixa de Texto Choice: ${tag}</w:t></w:r></w:p>
                <w:tbl>
                  <w:tr><w:tc><w:p><w:r><w:t>Resp. 1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>${tag}</w:t></w:r></w:p></w:tc></w:tr>
                  <w:tr><w:tc><w:p><w:r><w:t>Resp. 2</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>${tag}</w:t></w:r></w:p></w:tc></w:tr>
                </w:tbl>
              </w:txbxContent>
            </w:drawing>
          </mc:Choice>
          <mc:Fallback>
            <w:pict>
              <w:txbxContent>
                <w:p><w:r><w:t>Seção V — Caixa de Texto Choice: ${tag}</w:t></w:r></w:p>
                <w:tbl>
                  <w:tr><w:tc><w:p><w:r><w:t>Resp. 1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>${tag}</w:t></w:r></w:p></w:tc></w:tr>
                  <w:tr><w:tc><w:p><w:r><w:t>Resp. 2</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>${tag}</w:t></w:r></w:p></w:tc></w:tr>
                </w:tbl>
              </w:txbxContent>
            </w:pict>
          </mc:Fallback>
        </mc:AlternateContent>
      </w:r>
    </w:p>

    <!-- AlternateContent onde Choice está vazio e Fallback tem conteúdo (1 tag -> total 45 tags!) -->
    <w:p>
      <w:r>
        <mc:AlternateContent>
          <mc:Choice Requires="wps"><w:drawing/></mc:Choice>
          <mc:Fallback>
            <w:pict>
              <w:txbxContent>
                <w:p><w:r><w:t>Observação Final (Fallback): ${tag}</w:t></w:r></w:p>
              </w:txbxContent>
            </w:pict>
          </mc:Fallback>
        </mc:AlternateContent>
      </w:r>
    </w:p>
  </w:body>
</w:document>`;

  // 1) Contagem ground-truth no XML sem duplicar Choice+Fallback: 3 + 10 + 10 + 18 + 3 + 1 = 45
  assert.equal(countRedactionTagsInDocxXml(docXml), 45);

  // 2) Parser estrutural preserva todas as seções I..V em ordem, achata tabela aninhada e não duplica AlternateContent
  const blocks = parseDocxFlowBlocks(docXml);
  const flatSerialized = blocks
    .map((b) => (b.kind === 'paragraph' ? b.text : b.rows.map((r) => r.join(' | ')).join('\n')))
    .join('\n');
  assert.equal(countRedactionTagsInText(flatSerialized), 45);
  assert.ok(flatSerialized.includes('11 Data final'));
  assert.ok(flatSerialized.includes('Seção II — Equipe Executora'));
  assert.ok(flatSerialized.includes('Seção III — Acompanhamento Pedagógico'));
  assert.ok(flatSerialized.includes('Bolsista 18'));
  assert.ok(flatSerialized.includes('Seção V — Caixa de Texto Choice:'));
  assert.ok(flatSerialized.includes('Observação Final (Fallback):'));
  // Garantir zero duplicação do Choice+Fallback
  assert.equal(flatSerialized.split('Seção V — Caixa de Texto Choice:').length - 1, 1);

  // 3) Exportação completa para PDF mantém 45/45 etiquetas e pagina corretamente (>= 4 páginas com Certidão!)
  const zip = new JSZip();
  zip.file('word/document.xml', docXml);
  const docxBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const pdfRes = await exportRedactedToPdf(docxBytes, 'MV-DOC-061_Relatorio_MEC_publico_anonimizado.docx', {
    originalFileName: 'MV-DOC-061_Relatorio_MEC.docx',
    sourceFormat: 'docx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: 45,
    sourceRedactedSha256: SAMPLE_SHA,
    includeAuditCertificatePage: true,
  });

  assert.equal(pdfRes.redactedTagsCount, 45, 'PDF must render and count all 45 redaction tags');
  assert.ok(
    pdfRes.pageCount >= 4,
    `PDF must span multiple pages without truncating after Section I, got ${pdfRes.pageCount}`
  );
});

test('MV-DOC-061 resilience: wide (>8 col) tables and sdt-wrapped rows flatten safely without losing tags', async () => {
  const tag = '[OCULTADO: Identidade Discente — LGPD]';
  const wideRowCells = Array.from({ length: 10 }, (_, idx) =>
    `<w:tc><w:p><w:r><w:t>${idx === 1 ? tag : `Col ${idx + 1}`}</w:t></w:r></w:p></w:tc>`
  ).join('');

  const docXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:tbl>
      <w:sdt><w:sdtContent><w:tr>${wideRowCells}</w:tr></w:sdtContent></w:sdt>
      <w:tr>${wideRowCells}</w:tr>
    </w:tbl>
    <w:p><w:r><w:t>Fechamento preservado após tabela larga: ${tag}</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  assert.equal(countRedactionTagsInDocxXml(docXml), 3);

  const zip = new JSZip();
  zip.file('word/document.xml', docXml);
  const docxBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const pdfRes = await exportRedactedToPdf(docxBytes, 'wide_table_publico_anonimizado.docx', {
    originalFileName: 'wide_table.docx',
    sourceFormat: 'docx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: 3,
    sourceRedactedSha256: SAMPLE_SHA,
    includeAuditCertificatePage: true,
  });

  assert.equal(pdfRes.redactedTagsCount, 3);
  assert.ok(pdfRes.pageCount >= 2);
});
