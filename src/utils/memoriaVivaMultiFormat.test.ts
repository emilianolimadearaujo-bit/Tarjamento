import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib';
import {
  applyPublicDiscenteFreeTextPostRules,
  findNominalSpansBeforeEmailAngle,
  LEGAL_REDACTION_CATALOG,
  normalizeAsciiFilename,
  redactNominalDiscenteListSegment,
  transformSummaryCoverCell,
  UI_LEGAL_NOTICES,
} from './legalRedactionCatalog';
import {
  auditRedactedDocx,
  redactMemoriaVivaDocx,
} from './memoriaVivaDocxRedactor';
import {
  detectMemoriaVivaFileKind,
  parseAuxiliaryNameList,
} from './memoriaVivaFileRouter';
import {
  auditRedactedPdf,
  buildIrreversiblePdfFromRasterPages,
} from './memoriaVivaPdfRedactor';
import {
  auditRedactedXlsx,
  createExcelWorkbook,
  redactMemoriaVivaXlsx,
} from './memoriaVivaXlsxRedactor';
import { exportRedactedToPdf } from './memoriaVivaToPdfExporter';
import {
  auditDocxOoxmlIntegrity,
  auditXlsxOoxmlIntegrity,
  countSharedStringReferencesInZip,
  sanitizeXml10,
} from './ooxmlPackaging';
import {
  detectIndividualCadastralForm,
  isDocenteWordDocument,
} from './wordCadastralRules';
import { analyzeDocument } from '../engine/detector';
import { exportRedactedDocument, parseDocumentBytes } from '../engine/office';
import type { ParsedDocument } from '../engine/types';
import { verifyRedactedArtifact } from '../engine/verification';

// Minimal valid 1x1 white PNG for headless pdf-lib raster assembly tests
const TINY_PNG_BYTES = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0,
  0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8,
  215, 99, 248, 255, 255, 63, 0, 5, 254, 2, 254, 220, 204, 89, 231, 0, 0, 0, 0,
  73, 69, 78, 68, 174, 66, 96, 130,
]);

test('B5 cover cell ("Como enviar e-mails") updates coherently in PUBLICO_ANONIMIZADO without ever overwriting A4/A5 labels', () => {
  const pubA5 = transformSummaryCoverCell(
    'A5',
    'Como enviar e-mails',
    'Como enviar e-mails',
    'PUBLICO_ANONIMIZADO'
  );
  assert.equal(pubA5, null, 'A5 label ("Como enviar e-mails") MUST remain intact!');

  const pubA4 = transformSummaryCoverCell(
    'A4',
    'Proteção de Dados (LGPD)',
    'Proteção de Dados (LGPD)',
    'PUBLICO_ANONIMIZADO'
  );
  assert.equal(pubA4, null, 'A4 label ("Proteção de Dados (LGPD)") MUST remain intact!');

  const pubB5 = transformSummaryCoverCell(
    'B5',
    'Copie a lista pronta da Aba 6 (6_Listas_Copia_Rapida_Cco) e cole no campo Cco.',
    'Como enviar e-mails',
    'PUBLICO_ANONIMIZADO'
  );
  assert.equal(pubB5, UI_LEGAL_NOTICES.coverEmailHelpPublic);
  assert.ok(pubB5?.includes('aba de listas Cco') && pubB5?.includes('LGPD'));
  assert.ok(!pubB5?.includes('Aba 6'), 'B5 must use generic wording without hardcoded Aba 6');
  assert.ok(
    !UI_LEGAL_NOTICES.coverLgpdNotePublic.includes('Aba 4') &&
      UI_LEGAL_NOTICES.coverLgpdNotePublic.includes('aba de docentes/coordenação'),
    'B4 must use generic wording without hardcoded Aba 4'
  );

  const intB5 = transformSummaryCoverCell(
    'B5',
    'Copie a lista pronta da Aba 6 (6_Listas_Copia_Rapida_Cco) e cole no campo Cco.',
    'Como enviar e-mails',
    'INTERNO_SEM_CONTATOS'
  );
  assert.equal(intB5, null, 'INTERNO_SEM_CONTATOS should not rewrite B5 with public Cco notice');
});

test('normalizeAsciiFilename and file router handle .xlsx, .docx, and .pdf cleanly', () => {
  assert.equal(detectMemoriaVivaFileKind('Planilha_2026.xlsx'), 'xlsx');
  assert.equal(detectMemoriaVivaFileKind('Ata_UNIAFRO_2010.DOCX'), 'docx');
  assert.equal(detectMemoriaVivaFileKind('Edital_PAA_2012.pdf'), 'pdf');
  assert.equal(detectMemoriaVivaFileKind('notas.txt'), 'other');

  assert.equal(
    normalizeAsciiFilename(
      'Gestao-2026_UFMG_Restrito-Ata_UNIAFRO.docx',
      'PUBLICO_ANONIMIZADO',
      'docx'
    ),
    'Gestao-2026_UFMG_Ata_UNIAFRO_publico_anonimizado.docx'
  );
  assert.equal(
    normalizeAsciiFilename(
      'Confidencial_Edital_PAA_2011.pdf',
      'PUBLICO_ANONIMIZADO',
      'pdf'
    ),
    'Edital_PAA_2011_publico_anonimizado.pdf'
  );

  const parsed = parseAuxiliaryNameList(
    '1. José Antônio da Conceição\n- Patrícia Almeida Rezende\n• josé antônio da conceição\n\n  '
  );
  assert.deepEqual(parsed, ['José Antônio da Conceição', 'Patrícia Almeida Rezende']);
});

test('Isolated memoriaVivaDocxRedactor handles split <w:t> runs, all XML parts, <w:del> removal, .rels scrubbing, metadata, DEFLATE, and blocking autoaudit', async () => {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
  );

  // document.xml with:
  // - split <w:t> email ("maria" + ".silva@" + "gmail.com")
  // - split <w:t> CPF ("123.456" + ".789-01") + RG + NIS + MASP + 8-digit phone without hyphen
  // - split <w:t> unaccented discente name ("Jose " + "Antonio da " + "Conceicao") + preserved docente ("Nilma Lino Gomes")
  // - institutional phone SME preserved
  // - track changes <w:del> hiding deleted personal data
  // - hyperlinks: mailto (removed), personal Lattes (removed), institutional UFMG (preserved)
  // - comment range markers (removed)
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p>
      <w:r><w:t>Cursista </w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Jose </w:t></w:r>
      <w:r><w:t>Antonio da </w:t></w:r>
      <w:r><w:t>Conceicao</w:t></w:r>
      <w:r><w:t> — e-mail: </w:t></w:r>
      <w:hyperlink r:id="rIdMailto"><w:r><w:t>maria</w:t></w:r><w:r><w:t>.silva@</w:t></w:r><w:r><w:t>gmail.com</w:t></w:r></w:hyperlink>
      <w:r><w:t> — Lattes: </w:t></w:r>
      <w:hyperlink r:id="rIdLattes"><w:r><w:t>http://lattes.cnpq.br/9988776655443322</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p>
      <w:r><w:t>CPF: 123.456</w:t></w:r><w:r><w:t>.789-01</w:t></w:r>
      <w:r><w:t> | RG: MG-12.345.678 | NIS: 123.45678.90-1 | MASP: 1098765-4 | Cel: 98765432</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Coordenação: Profa. Nilma Lino Gomes — tel. institucional SME (31) 3535-9414 — </w:t></w:r>
      <w:hyperlink r:id="rIdInst"><w:r><w:t>Portal UFMG</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p>
      <w:commentRangeStart w:id="1"/>
      <w:r><w:t>Texto revisado</w:t></w:r>
      <w:commentRangeEnd w:id="1"/>
      <w:r><w:commentReference w:id="1"/></w:r>
      <w:del w:id="2" w:author="Revisor Original"><w:r><w:delText>Dado apagado: sigilo.oculto@uol.com.br</w:delText></w:r></w:del>
    </w:p>
  </w:body>
</w:document>`
  );

  zip.file(
    'word/header1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Cabeçalho: contato.header@yahoo.com.br</w:t></w:r></w:p></w:hdr>`
  );
  zip.file(
    'word/footer1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Rodapé: (31) 99123-4567</w:t></w:r></w:p></w:ftr>`
  );
  zip.file(
    'word/footnotes.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="1"><w:p><w:r><w:t>Nota de rodapé: nota.pe@hotmail.com</w:t></w:r></w:p></w:footnote></w:footnotes>`
  );
  zip.file(
    'word/endnotes.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:endnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:endnote w:id="1"><w:p><w:r><w:t>Nota final: Patricia Almeida Rezende</w:t></w:r></w:p></w:endnote></w:endnotes>`
  );
  zip.file(
    'word/comments.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:comment w:id="1" w:author="Fulano Interno"><w:p><w:r><w:t>Comentário privado: interno@gmail.com</w:t></w:r></w:p></w:comment></w:comments>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdMailto" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:maria.silva@gmail.com" TargetMode="External"/>
  <Relationship Id="rIdInst" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://www.ufmg.br/acoesafirmativas" TargetMode="External"/>
  <Relationship Id="rIdLattes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://lattes.cnpq.br/9988776655443322" TargetMode="External"/>
</Relationships>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Pesquisador Pessoal</dc:creator><cp:lastModifiedBy>Pesquisador Pessoal</cp:lastModifiedBy><dc:title>Lista Secreta</dc:title></cp:coreProperties>`
  );
  zip.file(
    'docProps/app.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Company>Universidade Privada Teste</Company><Manager>Coordenador X</Manager></Properties>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const result = await redactMemoriaVivaDocx(
    inputBytes,
    'Restrito_Ata_UNIAFRO_2010.docx',
    {
      profile: 'PUBLICO_ANONIMIZADO',
      discenteNames: ['José Antônio da Conceição', 'Patrícia Almeida Rezende'],
      preservedDocenteNames: ['Nilma Lino Gomes'],
      preserveInstitutionalPhones: true,
      stripComments: true,
      scrubMetadata: true,
    }
  );

  assert.equal(result.suggestedFileName, 'Ata_UNIAFRO_2010_publico_anonimizado.docx');
  assert.equal(
    result.audit.passed,
    true,
    `DOCX autoaudit failed: ${JSON.stringify(result.audit.issues)}`
  );
  assert.match(result.audit.sha256, /^[0-9a-f]{64}$/);
  assert.ok(result.removedRevisionsCount >= 1, 'Track changes <w:del> must be removed');
  assert.ok(result.removedCommentsCount >= 1, 'Internal review comments must be removed');
  assert.equal(result.audit.removedHyperlinksCount, 2, 'mailto: and personal Lattes removed');

  // Inspect exported ZIP contents directly
  const outZip = await JSZip.loadAsync(result.bytes);
  const outDoc = await outZip.file('word/document.xml')!.async('string');
  const outHdr = await outZip.file('word/header1.xml')!.async('string');
  const outFtr = await outZip.file('word/footer1.xml')!.async('string');
  const outFn = await outZip.file('word/footnotes.xml')!.async('string');
  const outEn = await outZip.file('word/endnotes.xml')!.async('string');
  const outComments = await outZip.file('word/comments.xml')!.async('string');
  const outRels = await outZip.file('word/_rels/document.xml.rels')!.async('string');
  const outCore = await outZip.file('docProps/core.xml')!.async('string');
  const outApp = await outZip.file('docProps/app.xml')!.async('string');

  const combined = [outDoc, outHdr, outFtr, outFn, outEn, outComments, outRels].join('\n');
  for (const leaked of [
    'maria.silva@gmail.com',
    'sigilo.oculto@uol.com.br',
    'contato.header@yahoo.com.br',
    'nota.pe@hotmail.com',
    'interno@gmail.com',
    '123.456.789-01',
    'MG-12.345.678',
    '123.45678.90-1',
    '1098765-4',
    '98765432',
    '99123-4567',
    'Conceicao',
    'Patricia Almeida Rezende',
    'mailto:',
    'lattes.cnpq.br/9988776655443322',
    '<w:del',
  ]) {
    assert.ok(!combined.includes(leaked), `Leaked fragment "${leaked}" found in exported DOCX!`);
  }

  // Preserved public institutional elements
  assert.ok(outDoc.includes('Nilma Lino Gomes'), 'Docente name must remain preserved');
  assert.ok(outDoc.includes('3535-9414'), 'Explicit SME institutional phone must remain preserved');
  assert.ok(
    outRels.includes('https://www.ufmg.br/acoesafirmativas'),
    'Institutional UFMG hyperlink must remain preserved'
  );
  assert.ok(
    outDoc.includes(LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag),
    'Legal tag for discente identity written'
  );
  assert.ok(
    outDoc.includes(LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag),
    'Legal tag for private contact written'
  );
  assert.ok(
    outCore.includes('Autoria Ocultada') && outCore.includes('Programa Memória Viva'),
    'core.xml metadata sanitized'
  );
  assert.ok(!outApp.includes('Universidade Privada Teste'), 'app.xml Company scrubbed');

  // Negative audit test: raw unredacted DOCX MUST be blocked (passed === false)
  const leakyAudit = await auditRedactedDocx(inputBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'Restrito_Vazado.docx',
    discenteNames: ['José Antônio da Conceição'],
    redactedCellsCount: 0,
    removedHyperlinksCount: 0,
  });
  assert.equal(leakyAudit.passed, false);
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'RESTRICTED_FILENAME'));
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'TRACK_CHANGES_LEAK'));
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'DOCX_EMAIL_LEAK'));
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'DOCX_RELS_MAILTO_LEAK'));
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'DOCX_DISCENTE_NAME_LEAK'));
});

test('Isolated memoriaVivaPdfRedactor builds clean irreversible raster PDF and blocks fake-redacted PDFs with text/mailto/Annots/metadata', async () => {
  // 1) Clean irreversible raster PDF rebuilt via pdf-lib
  const cleanPdfBytes = await buildIrreversiblePdfFromRasterPages(
    [{ widthPt: 595.28, heightPt: 841.89, imageBytes: TINY_PNG_BYTES, format: 'png' }],
    { scrubMetadata: true }
  );
  const cleanAudit = await auditRedactedPdf(cleanPdfBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'Edital_PAA_2011_publico_anonimizado.pdf',
    redactedTerms: ['maria.silva@gmail.com', '123.456.789-01', 'José Antônio da Conceição'],
    discenteNames: ['José Antônio da Conceição'],
    scrubMetadata: true,
    redactedBoxesCount: 3,
    removedAnnotationsCount: 1,
  });

  assert.equal(
    cleanAudit.passed,
    true,
    `Clean irreversible PDF must pass audit: ${JSON.stringify(cleanAudit.issues)}`
  );
  assert.match(cleanAudit.sha256, /^[0-9a-f]{64}$/);
  assert.equal(cleanAudit.redactedCellsCount, 3);
  assert.equal(cleanAudit.removedHyperlinksCount, 1);

  // 2) Negative test: "fake redaction" PDF still containing selectable text, mailto: /Annots, and real Author MUST be blocked!
  const leakyDoc = await PDFDocument.create();
  const font = await leakyDoc.embedFont(StandardFonts.Helvetica);
  const page = leakyDoc.addPage([595, 842]);
  page.drawText('Aluno: Jose Antonio da Conceicao - maria.silva@gmail.com - CPF 123.456.789-01', {
    x: 50,
    y: 760,
    size: 12,
    font,
  });
  // Attach a clickable mailto: /Link annotation
  const linkAnnot = leakyDoc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 750, 260, 770],
    A: {
      Type: 'Action',
      S: 'URI',
      URI: PDFString.of('mailto:maria.silva@gmail.com'),
    },
  });
  page.node.set(PDFName.of('Annots'), leakyDoc.context.obj([linkAnnot]));
  leakyDoc.setAuthor('Autor Original Exposto');
  const leakyBytes = await leakyDoc.save({ useObjectStreams: false });

  const leakyAudit = await auditRedactedPdf(leakyBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'Restrito_Edital_Vazado.pdf',
    redactedTerms: ['maria.silva@gmail.com'],
    discenteNames: ['José Antônio da Conceição'],
    scrubMetadata: true,
    redactedBoxesCount: 1,
  });

  assert.equal(leakyAudit.passed, false, 'Fake-redacted PDF with mailto:/Annots/Author MUST be blocked');
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'RESTRICTED_FILENAME'));
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'PDF_METADATA_LEAK'));
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'PDF_ANNOTATIONS_LEAK'));
  assert.ok(leakyAudit.issues.some((i) => i.rule === 'PDF_MAILTO_LEAK'));
});

test('Microsoft Excel desktop OOXML compatibility: calcChain removal, sharedStrings count/uniqueCount sync, zero ZIP folders, A5 preserved, and negative audit gates', async () => {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  <Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="0_INSTRUCOES_E_RESUMO" sheetId="1" r:id="rId1"/>
    <sheet name="1_Cursistas_UNIAFRO_2008" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/>
</Relationships>`
  );

  const sharedStrings = [
    'RESTRITO — Diretório de Contatos UNIAFRO', // 0 -> A1
    'Proteção de Dados (LGPD)',                 // 1 -> A4
    'Este arquivo contém dados pessoais e não deve ser publicado.', // 2 -> B4
    'Como enviar e-mails',                      // 3 -> A5
    'Copie a lista da Aba 6 (6_Listas_Copia_Rapida_Cco) e cole em Cco.', // 4 -> B5
    'Indicador Lattes 2008',                    // 5 -> A12
    'Nome_Completo',                            // 6 -> sheet2!A1
    'Email_Principal',                          // 7 -> sheet2!B1
    'Link_Lattes',                              // 8 -> sheet2!C1
    'José Antônio da Conceição',                // 9 -> sheet2!A2
    'jose.conceicao@gmail.com',                 // 10 -> sheet2!B2
    'http://lattes.cnpq.br/1122334455667788',   // 11 -> sheet2!C2
  ];

  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="12" uniqueCount="12">
  ${sharedStrings.map((s) => `<si><t>${s}</t></si>`).join('')}
</sst>`
  );

  // Sheet 1: Cover sheet with A1, A4/B4, A5/B5, and B12/B16/B20 COUNTIF(*lattes.cnpq.br*) formulas
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c></row>
    <row r="4"><c r="A4" t="s"><v>1</v></c><c r="B4" t="s"><v>2</v></c></row>
    <row r="5"><c r="A5" t="s"><v>3</v></c><c r="B5" t="s"><v>4</v></c></row>
    <row r="12"><c r="A12" t="s"><v>5</v></c><c r="B12"><f>COUNTIF('1_Cursistas_UNIAFRO_2008'!C:C,"*lattes.cnpq.br*")</f><v>14</v></c></row>
    <row r="16"><c r="B16"><f>COUNTIF('2_Cursistas_UNIAFRO_2009'!C:C,"*lattes.cnpq.br*")</f><v>22</v></c></row>
    <row r="20"><c r="B20"><f>COUNTIF('3_Bolsistas_PosGrad_PAA_e_PR'!C:C,"*lattes.cnpq.br*")</f><v>8</v></c></row>
  </sheetData>
</worksheet>`
  );

  zip.file(
    'xl/worksheets/sheet2.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetData>
    <row r="1"><c r="A1" t="s"><v>6</v></c><c r="B1" t="s"><v>7</v></c><c r="C1" t="s"><v>8</v></c></row>
    <row r="2"><c r="A2" t="s"><v>9</v></c><c r="B2" t="s"><v>10</v></c><c r="C2" t="s"><v>11</v></c></row>
  </sheetData>
  <hyperlinks>
    <hyperlink ref="C2" r:id="rId1"/>
  </hyperlinks>
</worksheet>`
  );
  zip.file(
    'xl/worksheets/_rels/sheet2.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://lattes.cnpq.br/1122334455667788" TargetMode="External"/>
</Relationships>`
  );

  // calcChain referencing B12, B16, B20 on sheetId 1
  zip.file(
    'xl/calcChain.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <c r="B12" i="1"/>
  <c r="B16"/>
  <c r="B20"/>
</calcChain>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:creator>Autor Original</dc:creator>
  <cp:lastModifiedBy>Autor Original</cp:lastModifiedBy>
</cp:coreProperties>`
  );

  const origBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const parsed = await parseDocumentBytes(
    origBytes,
    'Gestao-2026_UFMG_Restrito-Diretorio_2026.xlsx'
  );
  const findings = analyzeDocument(parsed, 'memoria_viva_publico', []);
  const exportedBytes = await exportRedactedDocument(
    parsed,
    findings,
    'legal',
    true,
    'memoria_viva_publico'
  );

  const report = await verifyRedactedArtifact(
    parsed,
    findings,
    exportedBytes,
    true,
    { profileId: 'memoria_viva_publico' }
  );
  assert.equal(
    report.passed,
    true,
    `Exported XLSX must pass all Office compatibility + privacy gates: ${JSON.stringify(report.issues)}`
  );

  const outZip = await JSZip.loadAsync(exportedBytes);

  // 1) Zero directory entries in ZIP
  const dirEntries = Object.entries(outZip.files).filter(([p, e]) => e.dir || p.endsWith('/'));
  assert.equal(dirEntries.length, 0, `Expected 0 directory entries, got: ${dirEntries.map(([p]) => p).join(', ')}`);

  // 2) xl/calcChain.xml and ALL references removed
  assert.equal(outZip.file('xl/calcChain.xml'), null, 'xl/calcChain.xml MUST be removed');
  const outCt = await outZip.file('[Content_Types].xml')!.async('string');
  const outWbRels = await outZip.file('xl/_rels/workbook.xml.rels')!.async('string');
  assert.ok(!/calcChain\.xml/i.test(outCt), '[Content_Types].xml must not reference calcChain.xml');
  assert.ok(!/calcChain\.xml/i.test(outWbRels), 'workbook.xml.rels must not reference calcChain.xml');

  // 3) xl/sharedStrings.xml count & uniqueCount match actual t="s" refs & <si> count
  const outSs = await outZip.file('xl/sharedStrings.xml')!.async('string');
  const { totalCellRefs } = await countSharedStringReferencesInZip(outZip);
  const countAttr = Number(outSs.match(/\bcount="(\d+)"/)?.[1]);
  const uniqueAttr = Number(outSs.match(/\buniqueCount="(\d+)"/)?.[1]);
  const siCount = (outSs.match(/<si(?:\s|>|\/)/gi) ?? []).length;
  assert.equal(countAttr, totalCellRefs, `sst/@count (${countAttr}) must equal real t="s" refs (${totalCellRefs})`);
  assert.equal(uniqueAttr, siCount, `sst/@uniqueCount (${uniqueAttr}) must equal <si> count (${siCount})`);

  // 4) Cover A5 ("Como enviar e-mails") preserved, B5 updated, B12/B16/B20 frozen without <f>
  const outSheet1 = await outZip.file('xl/worksheets/sheet1.xml')!.async('string');
  const outParsed = await parseDocumentBytes(exportedBytes, 'out_ooxml_test.xlsx');
  const coverSheetText = JSON.stringify(outParsed.sections[0]);
  assert.ok(outSs.includes('Como enviar e-mails'), 'SharedString for A5 ("Como enviar e-mails") must stay intact');
  assert.ok(coverSheetText.includes('Como enviar e-mails'), 'Cover A5 label preserved');
  assert.ok(coverSheetText.includes(UI_LEGAL_NOTICES.coverEmailHelpPublic.slice(0, 35)), 'B5 must contain updated public email notice');
  assert.ok(!/<f[\s>]/.test(outSheet1), 'Frozen COUNTIF formulas must not retain <f>');
  assert.ok(outSheet1.includes('<v>14</v>') && outSheet1.includes('<v>22</v>') && outSheet1.includes('<v>8</v>'));

  // 5) Negative Office openability audit tests (each must fail with passed === false)
  // 5a) Stale calcChain.xml pointing to frozen B12
  const badCalcZip = await JSZip.loadAsync(exportedBytes);
  badCalcZip.file(
    'xl/calcChain.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><c r="B12" i="1"/></calcChain>',
    { createFolders: false }
  );
  const badCalcIssues = await auditXlsxOoxmlIntegrity(badCalcZip);
  assert.ok(badCalcIssues.some((i) => i.rule === 'CALC_CHAIN_STALE_FORMULA_REF'));

  // 5b) Mismatched sst/@count
  const badSsZip = await JSZip.loadAsync(exportedBytes);
  badSsZip.file('xl/sharedStrings.xml', outSs.replace(/count="\d+"/, 'count="9999"'), {
    createFolders: false,
  });
  const badSsIssues = await auditXlsxOoxmlIntegrity(badSsZip);
  assert.ok(badSsIssues.some((i) => i.rule === 'SHARED_STRINGS_COUNT_MISMATCH'));

  // 5c) Invalid xmlns=""
  const badNsZip = await JSZip.loadAsync(exportedBytes);
  badNsZip.file('xl/worksheets/sheet1.xml', outSheet1.replace('<sheetData>', '<sheetData xmlns="">'), {
    createFolders: false,
  });
  const badNsIssues = await auditXlsxOoxmlIntegrity(badNsZip);
  assert.ok(badNsIssues.some((i) => i.rule === 'EMPTY_XMLNS_ATTRIBUTE'));

  // 5d) Empty ZIP directory entry
  const badDirZip = await JSZip.loadAsync(exportedBytes);
  badDirZip.folder('xl');
  const badDirIssues = await auditXlsxOoxmlIntegrity(badDirZip);
  assert.ok(badDirIssues.some((i) => i.rule === 'ZIP_DIRECTORY_ENTRY'));
});

test('Microsoft Word desktop OOXML compatibility: XML declaration, zero xmlns="", zero orphan hyperlink r:id, <w:tc> repair after <w:del>, zero ZIP folders, and negative audit gates', async () => {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
  );

  // Input document.xml WITHOUT XML decl, with a table cell whose sole content was a <w:del>, plus mailto hyperlink in header
  zip.file(
    'word/document.xml',
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:tbl>
      <w:tr>
        <w:tc><w:tcPr/><w:del w:id="1" w:author="Editor"><w:p><w:r><w:delText>antigo@gmail.com</w:delText></w:r></w:p></w:del></w:tc>
        <w:tc><w:p><w:hyperlink r:id="rIdMailto"><w:r><w:t>aluna@gmail.com</w:t></w:r></w:hyperlink></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:hyperlink r:id="rIdAlreadyMissing"><w:r><w:t>Link órfão herdado</w:t></w:r></w:hyperlink></w:p>
  </w:body>
</w:document>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdMailto" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:aluna@gmail.com" TargetMode="External"/>
</Relationships>`
  );
  zip.file(
    'word/header1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:p><w:hyperlink r:id="rIdHdrMail"><w:r><w:t>cabecalho@hotmail.com</w:t></w:r></w:hyperlink></w:p>
</w:hdr>`
  );
  zip.file(
    'word/_rels/header1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdHdrMail" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:cabecalho@hotmail.com" TargetMode="External"/>
</Relationships>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const result = await redactMemoriaVivaDocx(inputBytes, 'Tabela_Revisao.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    scrubMetadata: true,
    stripComments: true,
  });

  assert.equal(
    result.audit.passed,
    true,
    `Exported DOCX must pass strict Word desktop OOXML audit: ${JSON.stringify(result.audit.issues)}`
  );

  const outZip = await JSZip.loadAsync(result.bytes);
  // Zero ZIP directory entries
  const dirEntries = Object.entries(outZip.files).filter(([p, e]) => e.dir || p.endsWith('/'));
  assert.equal(dirEntries.length, 0);

  const outDoc = await outZip.file('word/document.xml')!.async('string');
  const outHdr = await outZip.file('word/header1.xml')!.async('string');
  assert.ok(outDoc.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'));
  assert.ok(outHdr.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'));
  assert.ok(!outDoc.includes('xmlns=""') && !outHdr.includes('xmlns=""'));
  assert.ok(!outDoc.includes('<w:hyperlink'), 'Both mailto and pre-existing orphan hyperlinks must be unwrapped');
  assert.ok(!outHdr.includes('<w:hyperlink'), 'Header mailto hyperlink must be unwrapped');
  assert.ok(outDoc.includes('<w:tcPr/><w:p/>'), 'Empty <w:tc> after <w:del> removal must be repaired with <w:p/>');

  // Negative audit tests on tampered DOCX
  // 1) Orphan r:id
  const orphanZip = await JSZip.loadAsync(result.bytes);
  orphanZip.file(
    'word/document.xml',
    outDoc.replace('</w:body>', '<w:p><w:hyperlink r:id="rIdGhost"><w:r><w:t>X</w:t></w:r></w:hyperlink></w:p></w:body>'),
    { createFolders: false }
  );
  const orphanBytes = await orphanZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const orphanAudit = await auditRedactedDocx(orphanBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsCount: 1,
    removedHyperlinksCount: 1,
  });
  assert.equal(orphanAudit.passed, false);
  assert.ok(orphanAudit.issues.some((i) => i.rule === 'DOCX_ORPHAN_HYPERLINK_RID'));

  // 2) Empty <w:tc> without <w:p> + xmlns=""
  const emptyTcZip = await JSZip.loadAsync(result.bytes);
  emptyTcZip.file(
    'word/document.xml',
    outDoc.replace('<w:tcPr/><w:p/>', '<w:tcPr xmlns=""/>'),
    { createFolders: false }
  );
  const emptyTcIssues = await auditDocxOoxmlIntegrity(emptyTcZip);
  assert.ok(emptyTcIssues.some((i) => i.rule === 'DOCX_EMPTY_TABLE_CELL'));
  assert.ok(emptyTcIssues.some((i) => i.rule === 'EMPTY_XMLNS_ATTRIBUTE'));

  // 3) Empty ZIP folder entry
  const folderZip = await JSZip.loadAsync(result.bytes);
  folderZip.folder('word');
  const folderIssues = await auditDocxOoxmlIntegrity(folderZip);
  assert.ok(folderIssues.some((i) => i.rule === 'ZIP_DIRECTORY_ENTRY'));
});

test('XML 1.0 control characters (\\x03, \\x04) are stripped before writing XML and rejected by post-write audit if injected', async () => {
  assert.equal(sanitizeXml10('A\x03B\x04C\x00D\tE\nF\rG'), 'ABCD\tE\nF\rG');

  // 1) Legacy .doc ParsedDocument containing illegal \x03 and \x04 control chars from Word binary stream
  const docWithControls: ParsedDocument = {
    fileName: 'UFMG_UNIAFRO-II_Ficha-Cadastral-Docente-Santuza-Amorim-Silva_2008.doc',
    format: 'doc',
    sizeBytes: 4,
    originalBytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]),
    metadata: { author: 'Santuza' },
    sections: [
      {
        id: 'sec-1',
        title: 'Documento Word (.doc)',
        blocks: [
          {
            kind: 'paragraph',
            id: 'p-1',
            text: 'FICHA CADASTRAL DE PROFESSORES\x03\x04',
          },
          {
            kind: 'paragraph',
            id: 'p-2',
            text: 'Nome: Santuza Amorim Silva\x03 | RG: M.1234567 | Org. Emissor: SSP/MG\x04',
          },
          {
            kind: 'paragraph',
            id: 'p-3',
            text: 'CPF: 123.456.789-01 | Trabalho: 32742274 | Celular: 97 45 95 80',
          },
          {
            kind: 'paragraph',
            id: 'p-4',
            text: 'Endereço: Rua das Palmeiras   Nº: 412   Complemento: Apto 302',
          },
          {
            kind: 'paragraph',
            id: 'p-5',
            text: 'Bairro: Serra   Cidade/Est.: Belo Horizonte/MG   CEP: 30240-110',
          },
          {
            kind: 'paragraph',
            id: 'p-6',
            text: 'Data de Nascimento: 14/05/1968   Naturalidade: Belo Horizonte   Estado civil: Casada   Sexo: Feminino',
          },
          {
            kind: 'paragraph',
            id: 'p-7',
            text: 'Cor: ( ) Branca  ( x ) Parda  ( ) Preta  ( ) Indígena',
          },
          {
            kind: 'paragraph',
            id: 'p-8',
            text: 'Título de Eleitor: 0123 4567 8901   Zona: 026   Seção: 142',
          },
          {
            kind: 'paragraph',
            id: 'p-9',
            text: 'Banco: Banco do Brasil   Agência: 1234-5   Conta: 54321-0',
          },
          {
            kind: 'paragraph',
            id: 'p-10',
            text: 'Filiação: Nome do Pai: Antônio Amorim Silva   Nome da Mãe: Helena de Oliveira Silva',
          },
          {
            kind: 'paragraph',
            id: 'p-11',
            text: 'Programa Ações Afirmativas na UFMG — Faculdade de Educação — Universidade Federal de Minas Gerais',
          },
          {
            kind: 'paragraph',
            id: 'p-12',
            text: 'Av. Antônio Carlos, 6627 — Campus Pampulha — CEP: 31270-901 — Tel.: (31) 3409-5300',
          },
        ],
      },
    ],
  };

  const findings = analyzeDocument(docWithControls, 'memoria_viva_publico', []);
  const exportedBytes = await exportRedactedDocument(
    docWithControls,
    findings,
    'legal',
    true,
    'memoria_viva_publico'
  );

  const verification = await verifyRedactedArtifact(
    docWithControls,
    findings,
    exportedBytes,
    true,
    { profileId: 'memoria_viva_publico' }
  );
  assert.equal(
    verification.passed,
    true,
    `Legacy .doc -> .docx cadastral export MUST pass verification: ${JSON.stringify(verification.issues)}`
  );

  const outZip = await JSZip.loadAsync(exportedBytes);
  const docXml = await outZip.file('word/document.xml')!.async('string');

  // Zero illegal XML 1.0 control chars
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(docXml), 'Output XML must have 0 control chars');

  // Zero leaks of personal/cadastral/sensitive values
  for (const secret of [
    'M.1234567',
    'SSP/MG',
    '123.456.789-01',
    '32742274',
    '97 45 95 80',
    'Rua das Palmeiras',
    '412',
    'Apto 302',
    'Serra',
    '30240-110',
    '14/05/1968',
    'Casada',
    'Feminino',
    '0123 4567 8901',
    '026',
    '142',
    'Banco do Brasil',
    '1234-5',
    '54321-0',
    'Antônio Amorim Silva',
    'Helena de Oliveira Silva',
    '( x ) Parda',
  ]) {
    assert.ok(!docXml.includes(secret), `Leaked cadastral value "${secret}" found in .doc -> .docx XML!`);
  }

  // Labels before ":" preserved
  for (const label of [
    'Nome:',
    'RG:',
    'Org. Emissor:',
    'Trabalho:',
    'Celular:',
    'Endereço:',
    'Nº:',
    'Complemento:',
    'Bairro:',
    'Cidade/Est.:',
    'CEP:',
    'Data de Nascimento:',
    'Naturalidade:',
    'Estado civil:',
    'Sexo:',
    'Cor:',
    'Título de Eleitor:',
    'Zona:',
    'Seção:',
    'Banco:',
    'Agência:',
    'Conta:',
    'Nome do Pai:',
    'Nome da Mãe:',
  ]) {
    assert.ok(docXml.includes(label), `Field label "${label}" MUST be preserved in exported .docx!`);
  }

  // Cor/Raça uses Dado Pessoal Sensível (LGPD Art. 5º II)
  assert.ok(
    docXml.includes(LEGAL_REDACTION_CATALOG.SENSITIVE_PERSONAL_DATA.cellTag),
    'Cor/Raça must use LGPD Art. 5º II Dado Pessoal Sensível tag'
  );
  // Docente name preserved & ZERO "Identidade Discente" tags on docente cadastral form
  assert.ok(docXml.includes('Santuza Amorim Silva'), 'Docente name MUST be preserved');
  assert.ok(
    !docXml.includes('Identidade Discente'),
    'Docente cadastral form MUST NEVER receive "Identidade Discente" tag!'
  );
  // UFMG institutional footer preserved
  assert.ok(docXml.includes('6627') && docXml.includes('31270-901') && docXml.includes('3409-5300'));

  // Negative audit test: injecting \x03 into word/document.xml MUST fail auditDocxOoxmlIntegrity
  const corruptZip = await JSZip.loadAsync(exportedBytes);
  corruptZip.file('word/document.xml', docXml.replace('</w:body>', '<w:p><w:r><w:t>Bad\x03\x04Char</w:t></w:r></w:p></w:body>'), {
    createFolders: false,
  });
  const corruptIssues = await auditDocxOoxmlIntegrity(corruptZip);
  assert.ok(
    corruptIssues.some((i) => i.rule === 'INVALID_XML10_CHAR'),
    'Audit MUST fail when XML contains illegal XML 1.0 control characters (\\x03/\\x04)'
  );
});

test('Isolated memoriaVivaDocxRedactor handles Ficha Cadastral de Professores (.docx) with inline + 2-column table fields, Cor/Raça, MG RG, spaced phones, \\x03/\\x04 cleanup, docente preservation, and UFMG footer', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>FICHA CADASTRAL DE PROFESSORES — UNIAFRO II\x03\x04</w:t></w:r></w:p>
    <w:p><w:r><w:t>Nome: Santuza Amorim Silva</w:t></w:r></w:p>
    <w:p><w:r><w:t>RG: M-1.234.567   Org. Emissor: SSP/MG   CPF: 123.456.789-01</w:t></w:r></w:p>
    <w:p><w:r><w:t>Tel. Residencial: 3241-8899   Trabalho: 32742274   Celular: 97 45 95 80</w:t></w:r></w:p>
    <w:p><w:r><w:t>Endereço: Rua das Palmeiras   Nº: 412   Complemento: Apto 302   Bairro: Serra</w:t></w:r></w:p>
    <w:p><w:r><w:t>Cidade/Est.: Belo Horizonte/MG   CEP: 30240-110</w:t></w:r></w:p>
    <w:p><w:r><w:t>Data de Nascimento: 14/05/1968   Naturalidade: Belo Horizonte   Estado civil: Casada   Sexo: Feminino</w:t></w:r></w:p>
    <w:p><w:r><w:t>Cor: ( ) Branca ( x ) Parda ( ) Preta</w:t></w:r></w:p>
    <w:p><w:r><w:t>Título de Eleitor: 0123 4567 8901   Zona: 026   Seção: 142</w:t></w:r></w:p>
    <w:p><w:r><w:t>Filiação: Nome do Pai: Antônio Amorim Silva   Nome da Mãe: Helena de Oliveira Silva</w:t></w:r></w:p>
    <w:tbl>
      <w:tr><w:tc><w:p><w:r><w:t>Banco:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Caixa Econômica Federal</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Agência:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>3390-1</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Conta:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>88776-5</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Cor/Raça:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Negra</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>Org. Emissor:</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>PCMG</w:t></w:r></w:p></w:tc></w:tr>
    </w:tbl>
    <w:p><w:r><w:t>Faculdade de Educação — Universidade Federal de Minas Gerais</w:t></w:r></w:p>
    <w:p><w:r><w:t>Programa Ações Afirmativas na UFMG</w:t></w:r></w:p>
    <w:p><w:r><w:t>Av. Antônio Carlos, 6627 — CEP: 31270-901 — Tel.: (31) 3409-5300</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const result = await redactMemoriaVivaDocx(
    inputBytes,
    'UFMG_UNIAFRO-II_Ficha-Cadastral-Docente-Santuza-Amorim-Silva_2008.docx',
    {
      profile: 'PUBLICO_ANONIMIZADO',
      preserveInstitutionalPhones: true,
      scrubMetadata: true,
      stripComments: true,
    }
  );

  assert.equal(
    result.audit.passed,
    true,
    `Docente cadastral .docx MUST pass autoaudit: ${JSON.stringify(result.audit.issues)}`
  );

  const outZip = await JSZip.loadAsync(result.bytes);
  const outDoc = await outZip.file('word/document.xml')!.async('string');

  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(outDoc), 'Control chars \\x03/\\x04 must be stripped');

  for (const leaked of [
    'M-1.234.567',
    'SSP/MG',
    '123.456.789-01',
    '3241-8899',
    '32742274',
    '97 45 95 80',
    'Rua das Palmeiras',
    '412',
    'Apto 302',
    'Serra',
    '30240-110',
    '14/05/1968',
    'Casada',
    'Feminino',
    '( x ) Parda',
    '0123 4567 8901',
    '026',
    '142',
    'Antônio Amorim Silva',
    'Helena de Oliveira Silva',
    'Caixa Econômica Federal',
    '3390-1',
    '88776-5',
    'Negra',
    'PCMG',
  ]) {
    assert.ok(!outDoc.includes(leaked), `Leaked value "${leaked}" found in redacted cadastral .docx!`);
  }

  // Labels & docente name & UFMG footer preserved
  for (const kept of [
    'Santuza Amorim Silva',
    'Endereço:',
    'Agência:',
    'Conta:',
    'Org. Emissor:',
    'Cor:',
    'Cor/Raça:',
    'Av. Antônio Carlos, 6627',
    '31270-901',
    '(31) 3409-5300',
    LEGAL_REDACTION_CATALOG.SENSITIVE_PERSONAL_DATA.cellTag,
    LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag,
  ]) {
    assert.ok(outDoc.includes(kept), `Expected preserved/tagged content "${kept}" in redacted cadastral .docx!`);
  }

  assert.ok(
    !outDoc.includes('Identidade Discente'),
    'Redacted docente cadastral .docx MUST NEVER contain "Identidade Discente"'
  );
});

test('detectIndividualCadastralForm detects Ficha Cadastral Individual (CPF + RG + Banco/Agência/Conta + Endereço) and skips regular academic reports', () => {
  const formRes = detectIndividualCadastralForm(
    'FICHA CADASTRAL DE PROFESSORES\nCPF: 123.456.789-01\nRG: M.1234567\nEndereço: Rua X, 10\nBanco: BB Agência: 1234 Conta: 9999-0',
    'UFMG_UNIAFRO-II_Ficha-Cadastral-Docente-Santuza-Amorim-Silva_2008.docx'
  );
  assert.equal(formRes.isCadastralForm, true);
  assert.equal(formRes.isDocenteForm, true);
  assert.equal(
    isDocenteWordDocument('Ficha_Docente_2008.docx', 'Dados gerais'),
    true
  );

  const reportRes = detectIndividualCadastralForm(
    'Relatório Final de Atividades do Programa Ações Afirmativas na UFMG (2008–2012). Endereço institucional: Av. Antônio Carlos, 6627.',
    'Relatorio_Final_UNIAFRO_2012.docx'
  );
  assert.equal(reportRes.isCadastralForm, false);
});

test('Regression: self-closing empty styled cells (<c r="B1" s="19"/>) NEVER swallow subsequent t="s" cells or wipe legitimate sharedStrings, and audit fails on empty <si> ref or sst/@count mismatch', async () => {
  const sharedStrings = [
    'ID_Registro', // 0
    'Nome_Completo', // 1
    'Email_Principal', // 2
    'Status_Lattes', // 3
    'Fonte_Drive', // 4
    'Link_Lattes_CNPq', // 5
    'PAA-AP-001', // 6 (MUST survive after <c r="B1" s="19"/>!)
    'Carlos Eduardo Ferreira', // 7 (discente -> redacted)
    'carlos.ferreira@gmail.com', // 8 (email -> redacted)
    '[OK] Lattes encontrado', // 9 (MUST survive after self-closing cell!)
    'Pasta_UNIAFRO_2009', // 10 (MUST survive after self-closing cell!)
    'Nilma Lino Gomes', // 11 (docente -> preserved)
    'http://lattes.cnpq.br/1122334455667788', // 12 (docente Lattes -> MUST survive after self-closing cell!)
    'nilma.privado@gmail.com', // 13 (docente private email -> redacted)
    'Resumo Geral', // 14 (A2 after <c r="B1" s="19"/>)
  ];

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="1_Alunos_PAA" sheetId="1" r:id="rId1"/>
    <sheet name="4_Docentes_e_Coordenacao_Ref" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`
  );
  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="15" uniqueCount="${sharedStrings.length}">
${sharedStrings.map((s) => `  <si><t>${s}</t></si>`).join('\n')}
</sst>`
  );

  // Deliberately interleave self-closing empty styled cells (<c r="..." s="19"/>) right before t="s" cells!
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c><c r="B1" s="19"/><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c><c r="E1" t="s"><v>3</v></c><c r="F1" t="s"><v>4</v></c>
    </row>
    <row r="2">
      <c r="A2" s="1" t="s"><v>6</v></c><c r="B2" s="19"/><c r="C2" t="s"><v>7</v></c><c r="D2" t="s"><v>8</v></c><c r="E2" t="s"><v>9</v></c><c r="F2" s="19"/><c r="G2" t="s"><v>10</v></c>
    </row>
    <row r="3">
      <c r="A3" s="19"/><c r="B3" s="1" t="s"><v>14</v></c>
    </row>
  </sheetData>
</worksheet>`
  );

  // Sheet 2: Docente sheet with self-closing cell right before Link_Lattes_CNPq (H22)
  zip.file(
    'xl/worksheets/sheet2.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>2</v></c><c r="G1" s="19"/><c r="H1" t="s"><v>5</v></c>
    </row>
    <row r="22">
      <c r="A22" t="s"><v>11</v></c><c r="B22" t="s"><v>13</v></c><c r="G22" s="19"/><c r="H22" s="4" t="s"><v>12</v></c>
    </row>
  </sheetData>
</worksheet>`
  );

  const origBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const parsed = await parseDocumentBytes(origBytes, 'Diretorio_SelfClosing_Test.xlsx');
  const findings = analyzeDocument(parsed, 'memoria_viva_publico');
  const exportedBytes = await exportRedactedDocument(
    parsed,
    findings,
    'legal',
    true,
    'memoria_viva_publico'
  );

  const outZip = await JSZip.loadAsync(exportedBytes);
  const { totalCellRefs, referencedIndices } = await countSharedStringReferencesInZip(outZip);
  const outSsXml = await outZip.file('xl/sharedStrings.xml')!.async('string');

  // Every single non-redacted cell after <c r="..." s="19"/> MUST remain referenced and intact (compacted by ExcelJS)!
  assert.ok(referencedIndices.size > 0, 'ExcelJS sharedStrings indices must be referenced');
  assert.ok(outSsXml.includes('PAA-AP-001'), 'PAA-AP-001 must NOT be erased from sharedStrings');
  assert.ok(outSsXml.includes('[OK] Lattes encontrado'), 'Status_Lattes must NOT be erased');
  assert.ok(outSsXml.includes('Pasta_UNIAFRO_2009'), 'Fonte_Drive must NOT be erased');
  assert.ok(outSsXml.includes('Resumo Geral'), 'A2/B3 cell after self-closing cell must NOT be erased');
  assert.ok(
    outSsXml.includes('http://lattes.cnpq.br/1122334455667788'),
    'Docente Lattes link in 4_Docentes!H22 must NOT be erased'
  );
  // Redacted PII MUST be wiped from sharedStrings
  assert.ok(!outSsXml.includes('Carlos Eduardo Ferreira'), 'Discente name must be wiped');
  assert.ok(!outSsXml.includes('carlos.ferreira@gmail.com'), 'Discente email must be wiped');
  assert.ok(!outSsXml.includes('nilma.privado@gmail.com'), 'Docente private email must be wiped');

  // Exact sst/@count check
  const countMatch = outSsXml.match(/\bcount="(\d+)"/);
  assert.equal(Number(countMatch?.[1]), totalCellRefs, 'sst/@count must equal exact t="s" count');

  // Autoaudit passes cleanly on valid export
  const okIssues = await auditXlsxOoxmlIntegrity(outZip);
  assert.equal(okIssues.length, 0, `Valid export must have 0 OOXML issues, got: ${JSON.stringify(okIssues)}`);

  // Negative safety brake 2a: wiping an actively referenced <si> ("PAA-AP-001") MUST fail audit!
  const brokenRefZip = await JSZip.loadAsync(exportedBytes);
  brokenRefZip.file(
    'xl/sharedStrings.xml',
    outSsXml.replace('<si><t>PAA-AP-001</t></si>', '<si><t></t></si>'),
    { createFolders: false }
  );
  const emptyRefIssues = await auditXlsxOoxmlIntegrity(brokenRefZip);
  assert.ok(
    emptyRefIssues.some((i) => i.rule === 'SHARED_STRING_EMPTY_REF'),
    `Audit MUST fail with SHARED_STRING_EMPTY_REF when a t="s" cell points to an empty <si>: ${JSON.stringify(emptyRefIssues)}`
  );

  // Negative safety brake 2b: wrong sst/@count MUST fail audit!
  const brokenCountZip = await JSZip.loadAsync(exportedBytes);
  brokenCountZip.file(
    'xl/sharedStrings.xml',
    outSsXml.replace(/\bcount="\d+"/, 'count="1"'),
    { createFolders: false }
  );
  const countIssues = await auditXlsxOoxmlIntegrity(brokenCountZip);
  assert.ok(
    countIssues.some((i) => i.rule === 'SHARED_STRINGS_COUNT_MISMATCH'),
    'Audit MUST fail with SHARED_STRINGS_COUNT_MISMATCH when sst/@count differs from DOM t="s" count'
  );
});

test('Regression: 2_Cursistas_UNIAFRO_2009!T5 absorbs leading first name after "Homônimo" before discente tag', () => {
  const tag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;

  // 1) Direct post-rule check: "Homônimo Júlio [OCULTADO: ... Identidade Discente]" -> "Homônimo [OCULTADO: ... Identidade Discente]"
  const partialInput = `Possível duplicidade — Homônimo Júlio ${tag} descartado em 2026.`;
  const cleaned = applyPublicDiscenteFreeTextPostRules(partialInput, tag);
  assert.equal(cleaned, `Possível duplicidade — Homônimo ${tag} descartado em 2026.`);
  assert.ok(!cleaned.includes('Júlio'), 'First name "Júlio" after "Homônimo " must be absorbed!');

  // 2) Full detector check on a 2_Cursistas_UNIAFRO_2009 sheet where discente list contains "César Pereira"
  //    and Observacoes (T5) mentions "Homônimo Júlio César Pereira"
  const doc: ParsedDocument = {
    fileName: 'Diretorio_UNIAFRO.xlsx',
    format: 'xlsx',
    sizeBytes: 100,
    metadata: {},
    originalBytes: new Uint8Array(),
    sections: [
      {
        id: 'sec-cursistas',
        title: '2_Cursistas_UNIAFRO_2009',
        blocks: [
          {
            kind: 'table',
            id: 'tbl-1',
            rows: [
              [
                { id: 'h-nome', text: 'Nome_Completo', isHeader: true },
                { id: 'h-obs', text: 'Observacoes', isHeader: true },
              ],
              [
                { id: 'c-nome-1', text: 'César Pereira', isHeader: false, columnHeader: 'Nome_Completo' },
                {
                  id: 'c-obs-1',
                  text: 'Homônimo Júlio César Pereira localizado em busca web.',
                  isHeader: false,
                  columnHeader: 'Observacoes',
                },
              ],
            ],
          },
        ],
      },
    ],
  };

  const findings = analyzeDocument(doc, 'memoria_viva_publico');
  const obsFindings = findings.filter((f) => f.unitId === 'c-obs-1' && f.approved);
  assert.ok(obsFindings.length >= 1, 'Expected finding in Observacoes cell');
  const coveredFull = obsFindings.some((f) => f.matchedText === 'Júlio César Pereira');
  assert.equal(
    coveredFull,
    true,
    `Expected full span "Júlio César Pereira" to be matched (not just "César Pereira"), got: ${JSON.stringify(obsFindings.map((f) => f.matchedText))}`
  );
});

test('Stress test (.xlsx): apostrophe sender, COUNTIF without cached result, generic cover B4/B5, and MINOR_PROTECTION row', async () => {
  const wb = createExcelWorkbook();
  const cover = wb.addWorksheet('0_INSTRUCOES_E_RESUMO');
  cover.getCell('A1').value = 'RESTRITO — DIRETÓRIO DE CONTATOS MEMÓRIA VIVA';
  cover.getCell('A4').value = 'Proteção de Dados (LGPD)';
  cover.getCell('B4').value = 'Este arquivo contém dados pessoais e não deve ser publicado.';
  cover.getCell('A5').value = 'Como enviar e-mails';
  cover.getCell('B5').value = 'Copie a lista da Aba 6 e cole no Cco.';
  cover.getCell('A12').value = 'Lattes Alunos';
  // Formula with NO cached result (result: undefined)
  cover.getCell('B12').value = {
    formula: `COUNTIF('1_Alunos_Afirmacao_na_Pos'!K:K,"*lattes.cnpq.br*")`,
  };

  const alunos = wb.addWorksheet('1_Alunos_Afirmacao_na_Pos');
  alunos.getCell('A1').value = 'Nome_Completo';
  alunos.getCell('B1').value = 'Email_Principal';
  alunos.getCell('C1').value = 'Situacao_Academica';
  alunos.getCell('D1').value = 'Observacoes';
  alunos.getCell('K1').value = 'Link_Lattes_CNPq';

  alunos.getCell('A2').value = 'Carlos Henrique Dias';
  alunos.getCell('B2').value = 'carlos.dias@gmail.com';
  alunos.getCell('C2').value = 'Concluinte';
  alunos.getCell('D2').value = `Remetente: Bia D'Ávila <bia.davila@gmail.com> encaminhou comprovante.`;
  alunos.getCell('K2').value = 'http://lattes.cnpq.br/1111222233334444';

  alunos.getCell('A3').value = 'Mateus Oliveira Júnior';
  alunos.getCell('B3').value = 'mateus.jr@hotmail.com';
  alunos.getCell('C3').value = 'Cursista menor de 17 anos (ensino médio integrado)';
  alunos.getCell('D3').value = 'Autorização dos responsáveis arquivada.';
  alunos.getCell('K3').value = 'http://lattes.cnpq.br/5555666677778888';

  const inputArrayBuffer = await wb.xlsx.writeBuffer();
  const result = await redactMemoriaVivaXlsx(
    new Uint8Array(inputArrayBuffer),
    'Gestao-2026_Restrito-Stress_Test.xlsx',
    { profile: 'PUBLICO_ANONIMIZADO' }
  );

  assert.equal(
    result.audit.passed,
    true,
    `Stress .xlsx audit must pass: ${JSON.stringify(result.audit.issues)}`
  );

  const outWb = createExcelWorkbook();
  await outWb.xlsx.load(result.bytes!.buffer as ArrayBuffer);

  const outCover = outWb.getWorksheet('0_INSTRUCOES_E_RESUMO')!;
  const b4 = String(outCover.getCell('B4').value ?? '');
  const b5 = String(outCover.getCell('B5').value ?? '');
  assert.ok(b4.includes('aba de docentes/coordenação') && !b4.includes('Aba 4'));
  assert.ok(b5.includes('aba de listas Cco') && !b5.includes('Aba 6'));
  // COUNTIF without cached result MUST be frozen to programmatic count = 2
  assert.equal(outCover.getCell('B12').value, 2, 'B12 COUNTIF without result must freeze to exact pre-counted 2');

  const outAlunos = outWb.getWorksheet('1_Alunos_Afirmacao_na_Pos')!;
  const d2 = String(outAlunos.getCell('D2').value ?? '');
  assert.ok(!d2.includes("D'Ávila") && !d2.includes('Bia'), `Apostrophe sender must be redacted, got: ${d2}`);
  assert.ok(!d2.includes('bia.davila@gmail.com'), 'Sender email must be redacted');
  assert.ok(
    d2.includes(LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag),
    `Apostrophe sender should become DISCENTE_IDENTITY tag, got: ${d2}`
  );

  // Minor row gets MINOR_PROTECTION on Nome_Completo
  assert.equal(
    outAlunos.getCell('A3').value,
    LEGAL_REDACTION_CATALOG.MINOR_PROTECTION.cellTag,
    'Student row mentioning menor de 17 anos must receive MINOR_PROTECTION'
  );
  // Adult student row keeps DISCENTE_IDENTITY
  assert.equal(
    outAlunos.getCell('A2').value,
    LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag
  );
});

test('Stress test (.docx): split-run phones, incomplete email, 7-digit/bare/spaced phones, PIS/PASEP, horizontal attendance table + Passada 1/2, contextual discentes & minors, and UFMG/docente preservation', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdHdr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
  <Relationship Id="rIdFtr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  <Relationship Id="rIdMail" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:sigilo@gmail.com" TargetMode="External"/>
  <Relationship Id="rIdUfmg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://www.fae.ufmg.br" TargetMode="External"/>
</Relationships>`
  );
  zip.file(
    'word/header1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t>Cabeçalho restrito: coord.privado@gmail.com</w:t></w:r></w:p>
</w:hdr>`
  );
  zip.file(
    'word/footer1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p><w:r><w:t>Faculdade de Educação - FaE/UFMG — Av. Antônio Carlos, 6627 — CEP: 31270-901 — Tel.: (31) 3409-5300</w:t></w:r></w:p>
</w:ftr>`
  );
  zip.file(
    'word/comments.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:comment w:id="1" w:author="Revisora"><w:p><w:r><w:t>Ligar para 98441234</w:t></w:r></w:p></w:comment>
</w:comments>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:r><w:t>ATA DE REUNIÃO — Programa Ações Afirmativas na UFMG / Faculdade de Educação (FaE/UFMG)</w:t></w:r></w:p>
    <w:p><w:r><w:t>Na reunião na FaE/UFMG, o telefone informado em runs divididos foi </w:t></w:r><w:r><w:t>(31) 9</w:t></w:r><w:r><w:t>8877-</w:t></w:r><w:r><w:t>6655</w:t></w:r><w:r><w:t> e alternativo (31) 9 8877-6644.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Contatos em prosa: usuario@hotmail | 31 3224-512 | 98441234 | 98 76 54 32 | CPF: 11122233344 | PIS/PASEP: 123.45678.90-1 e avulso 234.56789.01-2.</w:t></w:r></w:p>
    <w:p><w:r><w:t>A cursista Mariana Alves Costa apresentou relato de estágio com Gabriel Henrique Mendes sob orientação do Prof. Dr. Rodrigo Ednilson de Jesus e da Profa. Dra. Nilma Lino Gomes.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Acompanhamento de menor de 16 anos: Lucas Ferreira Santos. Histórico apagado: </w:t></w:r><w:del w:id="1" w:author="Admin"><w:r><w:delText>secreto@uol.com.br</w:delText></w:r></w:del></w:p>
    <w:p><w:hyperlink r:id="rIdMail"><w:r><w:t>sigilo@gmail.com</w:t></w:r></w:hyperlink><w:r><w:t> e </w:t></w:r><w:hyperlink r:id="rIdUfmg"><w:r><w:t>Site FaE/UFMG</w:t></w:r></w:hyperlink></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Nome do Cursista</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>CPF</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>E-mail</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Telefone</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Observações</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Gabriel Henrique Mendes</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>99988877766</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>gabriel@yahoo</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>31 3224-512</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Concluinte</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Sofia Martins Pereira</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>88877766655</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>sofia@hotmail</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>98441234</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Menor de 16 anos</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Profa. Dra. Nilma Lino Gomes</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>77766655544</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>nilma.privado@gmail.com</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>(31) 99999-1111</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Coordenação</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>PIS/PASEP</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>345.67890.12-3</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Cor/Raça</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Preta</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const result = await redactMemoriaVivaDocx(inputBytes, 'Restrito_Ata_Stress_UNIAFRO.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
  });

  assert.equal(
    result.audit.passed,
    true,
    `Stress .docx audit must pass with 0 errors: ${JSON.stringify(result.audit.issues)}`
  );

  const outZip = await JSZip.loadAsync(result.bytes);
  const docXml = await outZip.file('word/document.xml')!.async('string');
  const hdrXml = await outZip.file('word/header1.xml')!.async('string');
  const ftrXml = await outZip.file('word/footer1.xml')!.async('string');
  const cmtXml = await outZip.file('word/comments.xml')!.async('string');
  const relsXml = await outZip.file('word/_rels/document.xml.rels')!.async('string');

  // 1) Zero leaks in body prose, split runs, header, comments, revisions, .rels
  for (const forbidden of [
    '8877-',
    '6655',
    '6644',
    'usuario@hotmail',
    '3224-512',
    '98441234',
    '98 76 54 32',
    '11122233344',
    '123.45678.90-1',
    '234.56789.01-2',
    '345.67890.12-3',
    'Mariana Alves Costa',
    'Gabriel Henrique Mendes',
    'Sofia Martins Pereira',
    'Lucas Ferreira Santos',
    '99988877766',
    '88877766655',
    '77766655544',
    'gabriel@yahoo',
    'sofia@hotmail',
    'nilma.privado@gmail.com',
    '99999-1111',
    'secreto@uol.com.br',
    'sigilo@gmail.com',
    'Preta',
  ]) {
    assert.ok(!docXml.includes(forbidden), `Leaked "${forbidden}" in word/document.xml`);
  }

  assert.ok(!hdrXml.includes('coord.privado@gmail.com'), 'Header email must be redacted');
  assert.ok(!cmtXml.includes('98441234'), 'Comments must be cleared');
  assert.ok(!relsXml.includes('mailto:'), 'mailto must be removed from .rels');
  assert.ok(relsXml.includes('https://www.fae.ufmg.br'), 'Institutional FaE/UFMG link preserved');

  // 2) Correct legal tags applied
  assert.ok(docXml.includes(LEGAL_REDACTION_CATALOG.MINOR_PROTECTION.cellTag), 'Minor protection tag must be applied');
  assert.ok(docXml.includes(LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag), 'Discente identity tag must be applied');
  assert.ok(docXml.includes(LEGAL_REDACTION_CATALOG.SENSITIVE_PERSONAL_DATA.cellTag), 'Cor/Raça must receive Dado Pessoal Sensível');
  assert.ok(docXml.includes(LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag), 'PIS/PASEP and CPF must receive Dado Cadastral');

  // 3) Preserved docentes, headers, and FaE/UFMG footer
  assert.ok(docXml.includes('Prof. Dr. Rodrigo Ednilson de Jesus'), 'Prof. Dr. must be preserved');
  assert.ok(docXml.includes('Profa. Dra. Nilma Lino Gomes'), 'Profa. Dra. must be preserved');
  assert.ok(docXml.includes('Nome do Cursista'), 'Horizontal table header must be preserved');
  assert.ok(docXml.includes('PIS/PASEP') && docXml.includes('Cor/Raça'), 'Vertical table labels must be preserved');
  assert.ok(
    ftrXml.includes('Av. Antônio Carlos, 6627') &&
      ftrXml.includes('31270-901') &&
      ftrXml.includes('(31) 3409-5300'),
    'FaE/UFMG institutional footer must be preserved intact'
  );
});

test('MV-DOC-004 audit (.docx): DD-XXXXXXXX phones, dotted CEP, residential complements/uncoloned Bairro, docente Lattes preservation, no duplicated CPF:, and public institution protection', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdDocenteLattes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://lattes.cnpq.br/1111222233334444" TargetMode="External"/>
  <Relationship Id="rIdDiscenteLattes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="http://lattes.cnpq.br/9999888877776666" TargetMode="External"/>
  <Relationship Id="rIdMail" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="mailto:privado.doc004@gmail.com" TargetMode="External"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:r><w:t>PROJETO UNIAFRO — MV-DOC-004</w:t></w:r></w:p>

    <!-- Telefones com hifen apos DDD e FAX -->
    <w:p><w:r><w:t>Telefone: 31-99751364 / FAX: 31-3409-5323</w:t></w:r></w:p>
    <w:p><w:r><w:t>Telefones: 31-99751364 - 31-3409-5323</w:t></w:r></w:p>

    <!-- CEP com ponto de milhar -->
    <w:p><w:r><w:t>CEP: 30.510-080</w:t></w:r></w:p>
    <w:p><w:r><w:t>Correspondência enviada para 30.510-080 em Belo Horizonte.</w:t></w:r></w:p>

    <!-- Complementos residenciais e bairro sem dois-pontos -->
    <w:p><w:r><w:t>Residente à Rua das Acácias, 450 / 801, Bl. 39 Ap. 203, Bairro Gutierrez</w:t></w:r></w:p>
    <w:p><w:r><w:t>Belo Horizonte - MG - CEP: 30.510-080</w:t></w:r></w:p>
    <w:p><w:r><w:t>Endereço Completo: Av. Amazonas, 1200 Ap. 1304 Bairro Nova Suíça, CEP: 30.510-080</w:t></w:r></w:p>
    <w:p><w:r><w:t>Residente à Rua Espírito Santo, 900</w:t></w:r></w:p>
    <w:p><w:r><w:t>Belo Horizonte, MG, CEP: 31.110-220</w:t></w:r></w:p>
    <w:p><w:r><w:t>Correspondência pessoal: 30510-080</w:t></w:r></w:p>

    <!-- Rotulo CPF nao pode duplicar -->
    <w:p><w:r><w:t>CPF: 123.456.789-01</w:t></w:r></w:p>
    <w:p><w:r><w:t>CPF: CPF: 234.567.890-12</w:t></w:r></w:p>

    <!-- Lattes de docente preservado vs Lattes de discente tarjado -->
    <w:p><w:r><w:t>Docentes do Curso</w:t></w:r></w:p>
    <w:p><w:r><w:t>Profa. Dra. Nilma Lino Gomes — Coordenação Pedagógica.</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>Currículo Lattes: </w:t></w:r>
      <w:hyperlink r:id="rIdDocenteLattes"><w:r><w:t>http://lattes.cnpq.br/1111222233334444</w:t></w:r></w:hyperlink>
    </w:p>
    <w:p>
      <w:r><w:t>E-mail pessoal: </w:t></w:r>
      <w:hyperlink r:id="rIdMail"><w:r><w:t>privado.doc004@gmail.com</w:t></w:r></w:hyperlink>
    </w:p>

    <w:p><w:r><w:t>Relação de Cursistas e Bolsistas</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>Cursista: João Pedro Almeida — Lattes: </w:t></w:r>
      <w:hyperlink r:id="rIdDiscenteLattes"><w:r><w:t>http://lattes.cnpq.br/9999888877776666</w:t></w:r></w:hyperlink>
    </w:p>

    <!-- Instituicoes publicas conhecidas -->
    <w:p><w:r><w:t>Universidade de São Paulo — Rua da Reitoria, 374, Cidade Universitária, CEP 05508-220, Tel.: (11) 3091-3116.</w:t></w:r></w:p>
    <w:p><w:r><w:t>PUC-SP — Pontifícia Universidade Católica de São Paulo</w:t></w:r></w:p>
    <w:p><w:r><w:t>Rua Monte Alegre, 984, Perdizes, São Paulo - SP, CEP: 05.014-901</w:t></w:r></w:p>
    <w:p><w:r><w:t>Pontifícia Universidade Católica de Minas Gerais — Av. Dom José Gaspar, 500, Coração Eucarístico, Tel.: (31) 3319-4444.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Museu Afro-Brasileiro — Parque do Ibirapuera, Portão 10, Av. Pedro Álvares Cabral, s/n, Tel.: (11) 3320-8900.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Faculdade de Educação da UFMG — Av. Antônio Carlos, 6627, Pampulha, CEP: 31.270-901, Tel.: (31) 3409-5300.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Casa das Áfricas — Rua Fradique Coutinho, 1280, Pinheiros, São Paulo, Tel.: (11) 3814-2200.</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const result = await redactMemoriaVivaDocx(inputBytes, 'MV-DOC-004_Projeto_UNIAFRO.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
  });

  assert.equal(
    result.audit.passed,
    true,
    `MV-DOC-004 .docx audit must pass with 0 errors: ${JSON.stringify(result.audit.issues)}`
  );

  const outZip = await JSZip.loadAsync(result.bytes);
  const docXml = await outZip.file('word/document.xml')!.async('string');
  const relsXml = await outZip.file('word/_rels/document.xml.rels')!.async('string');

  // 1, 2, 3, 4 (discente), 5: zero vazamentos (incluindo linha seguinte "Belo Horizonte - MG - CEP: XX.XXX-XXX")
  for (const forbidden of [
    '31-99751364',
    '99751364',
    '31-3409-5323',
    '3409-5323',
    '30.510-080',
    '31.110-220',
    '30510-080',
    'Rua das Acácias',
    '/ 801',
    'Bl. 39',
    'Ap. 203',
    'Gutierrez',
    'Av. Amazonas',
    'Ap. 1304',
    'Nova Suíça',
    'Rua Espírito Santo',
    '123.456.789-01',
    '234.567.890-12',
    'privado.doc004@gmail.com',
    '9999888877776666',
  ]) {
    assert.ok(!docXml.includes(forbidden), `Leaked "${forbidden}" in MV-DOC-004 word/document.xml`);
  }

  // 5) Nunca duplicar "CPF: CPF:"
  assert.doesNotMatch(docXml, /CPF\s*:\s*CPF\s*:/i, 'CPF label must never be duplicated as "CPF: CPF:"');

  // 4) Lattes de docente preservado (texto + .rels); Lattes discente e mailto removidos do .rels
  assert.ok(
    docXml.includes('http://lattes.cnpq.br/1111222233334444'),
    'Public Lattes URL of docente/coordinator must be preserved in text'
  );
  assert.ok(
    relsXml.includes('http://lattes.cnpq.br/1111222233334444'),
    'Public Lattes URL of docente/coordinator must be preserved in .rels'
  );
  assert.ok(
    !relsXml.includes('9999888877776666'),
    'Discente Lattes URL must be stripped from .rels'
  );
  assert.ok(!relsXml.includes('mailto:'), 'mailto: must be stripped from .rels');

  // 6) Endereços, CEPs e telefones institucionais públicos preservados intactos (USP, PUC-SP, UFMG, Museu Afro-Brasileiro, Casa das Áfricas)
  for (const expectedPublic of [
    'Rua da Reitoria, 374',
    '05508-220',
    '(11) 3091-3116',
    '05.014-901',
    'Av. Dom José Gaspar, 500',
    '(31) 3319-4444',
    'Parque do Ibirapuera',
    '(11) 3320-8900',
    'Av. Antônio Carlos, 6627',
    '31.270-901',
    '(31) 3409-5300',
    'Rua Fradique Coutinho, 1280',
    '(11) 3814-2200',
  ]) {
    assert.ok(
      docXml.includes(expectedPublic),
      `Known public institutional info "${expectedPublic}" should be preserved`
    );
  }

  // Negative audit gate: se restar um "Belo Horizonte - MG - CEP: 30.510-080" após "Residente à ...", a autoauditoria DEVE bloquear
  const tamperedZip = await JSZip.loadAsync(result.bytes);
  const tamperedDoc = docXml.replace(
    '</w:body>',
    '<w:p><w:r><w:t>Residente à [OCULTADO]</w:t></w:r></w:p><w:p><w:r><w:t>Belo Horizonte - MG - CEP: 30.510-080</w:t></w:r></w:p></w:body>'
  );
  tamperedZip.file('word/document.xml', tamperedDoc, { createFolders: false });
  const tamperedBytes = await tamperedZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const tamperedAudit = await auditRedactedDocx(tamperedBytes, {
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsCount: 1,
    removedHyperlinksCount: 0,
  });
  assert.equal(tamperedAudit.passed, false, 'Audit must fail when residential Belo Horizonte CEP leaks');
  assert.ok(
    tamperedAudit.issues.some((i) => i.rule === 'DOCX_CEP_LEAK'),
    `Expected DOCX_CEP_LEAK issue, got: ${JSON.stringify(tamperedAudit.issues)}`
  );
});

test('MV-DOC-008 FNDE merged-form (.xlsx): DIRIGENTE DO ÓRGÃO OU ENTIDADE PROPONENTE section persistence, 5 remaining fields (16/17/20/22/23/28), MG+CEP split, reitor@gabi.ufmg.br preservation, and PDF Certificate tag parity', async () => {
  const wb = createExcelWorkbook();
  const ws = wb.addWorksheet('Plano_Trabalho');

  // Título mesclado de ponta a ponta (colunas A:F)
  ws.getCell('A1').value = 'PLANO DE TRABALHO SIMPLIFICADO — FNDE / UNIAFRO';
  ws.mergeCells('A1:F1');

  // Seção institucional: CADASTRO DO ÓRGÃO OU ENTIDADE PROPONENTE (tudo do órgão público deve ser preservado)
  ws.getCell('A2').value = 'CADASTRO DO ÓRGÃO OU ENTIDADE PROPONENTE';
  ws.mergeCells('A2:F2');

  ws.getCell('A3').value = '01 CNPJ';
  ws.mergeCells('A3:B3');
  ws.getCell('C3').value = '02 RAZÃO SOCIAL';
  ws.mergeCells('C3:F3');

  ws.getCell('A4').value = '17.217.985/0001-04';
  ws.mergeCells('A4:B4');
  ws.getCell('C4').value = 'UNIVERSIDADE FEDERAL DE MINAS GERAIS';
  ws.mergeCells('C4:F4');

  ws.getCell('A5').value = '03 ENDEREÇO';
  ws.mergeCells('A5:C5');
  ws.getCell('D5').value = '07 CEP';
  ws.getCell('E5').value = '08 TELEFONE';
  ws.getCell('F5').value = '10 E-MAIL';

  ws.getCell('A6').value = 'AV. ANTÔNIO CARLOS, 6627';
  ws.mergeCells('A6:C6');
  ws.getCell('D6').value = '31.270-901';
  ws.getCell('E6').value = '(31) 3409-5300';
  ws.getCell('F6').value = 'reitoria@ufmg.br';

  // Seção de pessoa física com o título EXATO do formulário FNDE (contém "DIRIGENTE" E "ENTIDADE PROPONENTE")
  ws.getCell('A7').value = 'DIRIGENTE DO ÓRGÃO OU ENTIDADE PROPONENTE';
  ws.mergeCells('A7:F7');

  ws.getCell('A8').value = '14 CPF';
  ws.mergeCells('A8:B8');
  ws.getCell('C8').value = '15 NOME DO DIRIGENTE';
  ws.mergeCells('C8:F8');

  ws.getCell('A9').value = '123.456.789-01';
  ws.mergeCells('A9:B9');
  ws.getCell('C9').value = 'RONALDO TADEU PENA';
  ws.mergeCells('C9:F9');

  ws.getCell('A10').value = '16 ENDEREÇO';
  ws.mergeCells('A10:C10');
  ws.getCell('D10').value = '17 BAIRRO OU DISTRITO';
  ws.mergeCells('D10:F10');

  ws.getCell('A11').value = 'RUA DAS ACÁCIAS, 450, AP. 801';
  ws.mergeCells('A11:C11');
  ws.getCell('D11').value = 'GUTIERREZ';
  ws.mergeCells('D11:F11');

  ws.getCell('A12').value = '18 MUNICÍPIO';
  ws.mergeCells('A12:C12');
  ws.getCell('D12').value = '19 UF';
  ws.getCell('E12').value = '20 CEP';
  ws.mergeCells('E12:F12');

  ws.getCell('A13').value = 'BELO HORIZONTE';
  ws.mergeCells('A13:C13');
  ws.getCell('D13').value = 'MG 30.510-080';
  ws.getCell('E13').value = '30.510-080';
  ws.mergeCells('E13:F13');

  ws.getCell('A14').value = '22 TELEFONE';
  ws.mergeCells('A14:B14');
  ws.getCell('C14').value = '23 FAX';
  ws.getCell('D14').value = '24 E-MAIL';
  ws.mergeCells('D14:F14');

  ws.getCell('A15').value = '(31) 3224-5120';
  ws.mergeCells('A15:B15');
  ws.getCell('C15').value = '(31) 3224-5121';
  ws.getCell('D15').value = 'reitor@gabi.ufmg.br';
  ws.mergeCells('D15:F15');

  ws.getCell('A16').value = '25 NÚMERO DA CÉDULA DE IDENTIDADE';
  ws.mergeCells('A16:B16');
  ws.getCell('C16').value = '26 DATA DA EMISSÃO';
  ws.getCell('D16').value = '27 ÓRGÃO EXPEDIDOR';
  ws.getCell('E16').value = '28 MATRÍCULA';
  ws.getCell('F16').value = '29 CARGO';

  ws.getCell('A17').value = 'M-1.234.567';
  ws.mergeCells('A17:B17');
  ws.getCell('C17').value = new Date(Date.UTC(1976, 1, 25));
  ws.getCell('D17').value = 'SSP/MG';
  ws.getCell('E17').value = '0319874';
  ws.getCell('F17').value = 'REITOR';

  // Encerramento explícito da seção pessoal na linha 30 JUSTIFICATIVA
  ws.getCell('A18').value = '30 JUSTIFICATIVA';
  ws.mergeCells('A18:F18');

  ws.getCell('A19').value =
    'Natureza da despesa 33.90.39 vinculada ao CNPJ 17.217.985/0001-04. Observação avulsa: CPF 987.654.321-00, RG MG-12.345.678 e contato 5531 99887-6655.';
  ws.mergeCells('A19:F19');

  ws.getCell('A20').value = 'Data de Início';
  ws.getCell('B20').value = new Date(Date.UTC(2008, 7, 15));

  const buf = await wb.xlsx.writeBuffer();
  const result = await redactMemoriaVivaXlsx(
    new Uint8Array(buf as ArrayBuffer),
    'MV-DOC-008_Plano_Trabalho_FNDE.xlsx',
    {
      profile: 'PUBLICO_ANONIMIZADO',
      style: 'LEGAL_TAG',
    }
  );

  assert.equal(
    result.audit.passed,
    true,
    `MV-DOC-008 .xlsx audit must pass with 0 errors: ${JSON.stringify(result.audit.issues)}`
  );
  assert.equal(
    result.audit.nonEmptyCellsAfter,
    result.audit.nonEmptyCellsBefore,
    'nonEmptyCellsAfter must equal nonEmptyCellsBefore (master cells only)'
  );
  // 12 células mestres tarjadas: A9(CPF), A11(End), D11(Bairro), D13(MG+CEP), E13(CEP), A15(Tel), C15(Fax), A17(RG), C17(Data Emissão), D17(Órgão Exp), E17(Matrícula), A19(Justificativa fallback)
  assert.equal(
    result.audit.redactedCellsCount,
    12,
    `Expected exactly 12 unique redacted master cells, got ${result.audit.redactedCellsCount}`
  );

  const outWb = createExcelWorkbook();
  await outWb.xlsx.load(result.bytes!);
  const outWs = outWb.getWorksheet('Plano_Trabalho')!;

  const docIdTag = LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag;
  const contactTag = LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag;

  // Seção institucional preservada integralmente
  assert.equal(outWs.getCell('A4').value, '17.217.985/0001-04');
  assert.equal(outWs.getCell('C4').value, 'UNIVERSIDADE FEDERAL DE MINAS GERAIS');
  assert.equal(outWs.getCell('A6').value, 'AV. ANTÔNIO CARLOS, 6627');
  assert.equal(outWs.getCell('D6').value, '31.270-901');
  assert.equal(outWs.getCell('E6').value, '(31) 3409-5300');
  assert.equal(outWs.getCell('F6').value, 'reitoria@ufmg.br');

  // Seção DIRIGENTE DO ÓRGÃO OU ENTIDADE PROPONENTE: todos os campos sensíveis ocultados, dados institucionais/públicos preservados
  assert.equal(outWs.getCell('A9').value, docIdTag, '14 CPF must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('C9').value, 'RONALDO TADEU PENA', '15 NOME DO DIRIGENTE must be preserved');
  assert.equal(outWs.getCell('A11').value, docIdTag, '16 ENDEREÇO must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('D11').value, docIdTag, '17 BAIRRO OU DISTRITO must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('A13').value, 'BELO HORIZONTE', '18 MUNICÍPIO must be preserved');
  assert.equal(
    outWs.getCell('D13').value,
    `MG ${docIdTag}`,
    '19 UF with combined CEP must preserve MG and redact the CEP as Dado Cadastral'
  );
  assert.equal(outWs.getCell('E13').value, docIdTag, '20 CEP must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('A15').value, contactTag, '22 TELEFONE must be redacted as Contato Privado');
  assert.equal(outWs.getCell('C15').value, contactTag, '23 FAX must be redacted as Contato Privado');
  assert.equal(
    outWs.getCell('D15').value,
    'reitor@gabi.ufmg.br',
    '24 E-MAIL institutional (.ufmg.br) must be preserved'
  );
  assert.equal(outWs.getCell('A17').value, docIdTag, '25 IDENTIDADE must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('C17').value, docIdTag, '26 DATA DA EMISSÃO must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('D17').value, docIdTag, '27 ÓRGÃO EXPEDIDOR must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('E17').value, docIdTag, '28 MATRÍCULA must be redacted as Dado Cadastral');
  assert.equal(outWs.getCell('F17').value, 'REITOR', '29 CARGO must be preserved');

  // Fallback global após 30 JUSTIFICATIVA
  const justTxt = String(outWs.getCell('A19').value ?? '');
  assert.ok(justTxt.includes('33.90.39'), 'Natureza de despesa 33.90.39 must be preserved');
  assert.ok(justTxt.includes('17.217.985/0001-04'), 'CNPJ must be preserved');
  assert.ok(!justTxt.includes('987.654.321-00'), 'Formatted CPF must be redacted in free text');
  assert.ok(!justTxt.includes('MG-12.345.678'), 'State RG must be redacted in free text');
  assert.ok(!justTxt.includes('5531'), 'DDI+DDD prefix 5531 must not be left behind');
  assert.ok(!justTxt.includes('99887-6655'), 'Private phone must be redacted');

  // Confirma zero vazamento de endereço, bairro ou CEP residencial no texto inteiro da planilha
  const allSheetText: string[] = [];
  outWs.eachRow({ includeEmpty: false }, (r) => {
    r.eachCell({ includeEmpty: false }, (c) => {
      if (c.isMerged && c.master && c.master.address !== c.address) return;
      allSheetText.push(String(c.value ?? ''));
    });
  });
  const joinedAll = allSheetText.join('\n');
  assert.ok(!joinedAll.includes('ACÁCIAS'), 'Residential street must not leak');
  assert.ok(!joinedAll.includes('GUTIERREZ'), 'Residential neighborhood must not leak');
  assert.ok(!joinedAll.includes('30.510-080'), 'Residential CEP must not leak');
  assert.ok(!joinedAll.includes('0319874'), 'Matrícula must not leak');

  // Confirma exportação companheira em PDF e contagem real de etiquetas na Certidão Técnica (11 tags na seção dirigente + 3 na justificativa = 14)
  const pdfResult = await exportRedactedToPdf(result.bytes!, result.suggestedFileName, {
    originalFileName: 'MV-DOC-008_Plano_Trabalho_FNDE.xlsx',
    sourceFormat: 'xlsx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: result.audit.redactedCellsCount,
    sourceRedactedSha256: result.audit.sha256,
    includeAuditCertificatePage: true,
  });
  assert.equal(
    pdfResult.redactedTagsCount,
    14,
    `PDF Certificate tag counter must reflect all 14 real redacted tags (11 personal fields + 3 in justificativa), got ${pdfResult.redactedTagsCount}`
  );
  assert.ok(pdfResult.pageCount >= 2, 'PDF export must produce content + Certificate page');
});

test('DOCX discente name columns preserve TOTAL/SUBTOTAL/SOMA/RESUMO footer rows intact (e.g., TOTAL 13 bolsistas)', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Bolsista</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Curso</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Mariana Alves Pereira</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Pedagogia</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>TOTAL 13 bolsistas</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>100%</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>SUBTOTAL: 6 bolsistas</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Graduacao</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Soma 13 participantes</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Ativos</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Resumo geral do semestre</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>2009</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p><w:r><w:t>No relatório consta TOTAL 13 bolsistas e participação de Mariana Alves Pereira.</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array' });
  const result = await redactMemoriaVivaDocx(inputBytes, 'Relatorio_Bolsistas.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
  });

  assert.equal(result.audit.passed, true, `Audit must pass: ${JSON.stringify(result.audit.issues)}`);

  const outZip = await JSZip.loadAsync(result.bytes);
  const outXml = await outZip.file('word/document.xml')!.async('string');

  assert.ok(!outXml.includes('Mariana Alves Pereira'), 'Student name must be redacted in table and prose');
  assert.ok(outXml.includes(LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag), 'Discente tag must replace student name');
  assert.ok(outXml.includes('TOTAL 13 bolsistas'), 'TOTAL 13 bolsistas footer row must be preserved intact');
  assert.ok(outXml.includes('SUBTOTAL: 6 bolsistas'), 'SUBTOTAL footer row must be preserved intact');
  assert.ok(outXml.includes('Soma 13 participantes'), 'SOMA footer row must be preserved intact');
  assert.ok(outXml.includes('Resumo geral do semestre'), 'RESUMO footer row must be preserved intact');
});

test('MV-DOC-038 Termo de Cooperação MEC/FNDE (TC-1 & TC-2): dual org/dirigente alternation (14..28 & 43..57), un-dotted CPF fallback, universal PDF merge dedup, dd/mm/aaaa dates, and full-width 59 OBJETO E JUSTIFICATIVA', async () => {
  const wb = createExcelWorkbook();

  // ---------------- ABA TC-1 ----------------
  const tc1 = wb.addWorksheet('TC-1');
  tc1.getCell('A1').value = 'TERMO DE COOPERAÇÃO — MEC / FNDE';
  tc1.mergeCells('A1:F1');

  // Bloco 1: Órgão Concedente (Institucional -> preservar tudo)
  tc1.getCell('A2').value = 'DADOS DO ÓRGÃO OU ENTIDADE CONCEDENTE';
  tc1.mergeCells('A2:F2');
  tc1.getCell('A3').value = '01 CNPJ';
  tc1.mergeCells('A3:B3');
  tc1.getCell('C3').value = '02 RAZÃO SOCIAL';
  tc1.mergeCells('C3:F3');
  tc1.getCell('A4').value = '00.378.257/0001-81';
  tc1.mergeCells('A4:B4');
  tc1.getCell('C4').value = 'FUNDO NACIONAL DE DESENVOLVIMENTO DA EDUCAÇÃO - FNDE';
  tc1.mergeCells('C4:F4');
  tc1.getCell('A5').value = '03 ENDEREÇO';
  tc1.mergeCells('A5:B5');
  tc1.getCell('C5').value = '04 BAIRRO';
  tc1.getCell('D5').value = '07 CEP';
  tc1.getCell('E5').value = '08 TELEFONE';
  tc1.getCell('F5').value = '10 E-MAIL';
  tc1.getCell('A6').value = 'SBS QUADRA 2 BLOCO F';
  tc1.mergeCells('A6:B6');
  tc1.getCell('C6').value = 'ASA SUL';
  tc1.getCell('D6').value = '70.070-929';
  tc1.getCell('E6').value = '(61) 2022-4165';
  tc1.getCell('F6').value = 'gabinete@fnde.gov.br';

  // Bloco 2: Representante Legal do Concedente (Pessoa Física -> tarjar 14, 16, 17, 20, 22, 23, 25, 26, 27, 28)
  tc1.getCell('A7').value = 'REPRESENTANTE LEGAL DO ÓRGÃO OU ENTIDADE CONCEDENTE';
  tc1.mergeCells('A7:F7');
  tc1.getCell('A8').value = '14 CPF';
  tc1.mergeCells('A8:B8');
  tc1.getCell('C8').value = '15 NOME DO REPRESENTANTE LEGAL';
  tc1.mergeCells('C8:F8');
  tc1.getCell('A9').value = '111222333-44'; // CPF sem pontos
  tc1.mergeCells('A9:B9');
  tc1.getCell('C9').value = 'DANIEL SILVA BALABAN';
  tc1.mergeCells('C9:F9');
  tc1.getCell('A10').value = '16 ENDEREÇO';
  tc1.mergeCells('A10:B10');
  tc1.getCell('C10').value = '17 BAIRRO OU DISTRITO';
  tc1.getCell('D10').value = '18 MUNICÍPIO';
  tc1.getCell('E10').value = '19 UF';
  tc1.getCell('F10').value = '20 CEP';
  tc1.getCell('A11').value = 'SHIS QI 11 CONJUNTO 3 CASA 12';
  tc1.mergeCells('A11:B11');
  tc1.getCell('C11').value = 'LAGO SUL';
  tc1.getCell('D11').value = 'BRASÍLIA';
  tc1.getCell('E11').value = 'DF';
  tc1.getCell('F11').value = '71.625-230';
  tc1.getCell('A12').value = '22 TELEFONE';
  tc1.mergeCells('A12:B12');
  tc1.getCell('C12').value = '23 FAX';
  tc1.getCell('D12').value = '24 E-MAIL';
  tc1.mergeCells('D12:F12');
  tc1.getCell('A13').value = '(61) 3364-1234';
  tc1.mergeCells('A13:B13');
  tc1.getCell('C13').value = '(61) 3364-1235';
  tc1.getCell('D13').value = 'presidencia@fnde.gov.br';
  tc1.mergeCells('D13:F13');
  tc1.getCell('A14').value = '25 NÚMERO DA CÉDULA DE IDENTIDADE';
  tc1.mergeCells('A14:B14');
  tc1.getCell('C14').value = '26 DATA DA EMISSÃO';
  tc1.getCell('D14').value = '27 ÓRGÃO EXPEDIDOR';
  tc1.getCell('E14').value = '28 MATRÍCULA';
  tc1.getCell('F14').value = '29 CARGO';
  tc1.getCell('A15').value = '987654';
  tc1.mergeCells('A15:B15');
  tc1.getCell('C15').value = new Date(Date.UTC(1980, 4, 10));
  tc1.getCell('D15').value = 'SSP/DF';
  tc1.getCell('E15').value = '1029384';
  tc1.getCell('F15').value = 'PRESIDENTE';

  // Bloco 3: Órgão Executor (Alterna de volta para Institucional -> preservar tudo da UFMG)
  tc1.getCell('A16').value = 'DADOS DO ÓRGÃO OU ENTIDADE EXECUTOR';
  tc1.mergeCells('A16:F16');
  tc1.getCell('A17').value = '30 CNPJ';
  tc1.mergeCells('A17:B17');
  tc1.getCell('C17').value = '31 RAZÃO SOCIAL';
  tc1.mergeCells('C17:F17');
  tc1.getCell('A18').value = '17.217.985/0001-04';
  tc1.mergeCells('A18:B18');
  tc1.getCell('C18').value = 'UNIVERSIDADE FEDERAL DE MINAS GERAIS';
  tc1.mergeCells('C18:F18');
  tc1.getCell('A19').value = '32 ENDEREÇO';
  tc1.mergeCells('A19:B19');
  tc1.getCell('C19').value = '33 BAIRRO';
  tc1.getCell('D19').value = '36 CEP';
  tc1.getCell('E19').value = '38 TELEFONE';
  tc1.getCell('F19').value = '40 E-MAIL';
  tc1.getCell('A20').value = 'AV. ANTÔNIO CARLOS, 6627';
  tc1.mergeCells('A20:B20');
  tc1.getCell('C20').value = 'PAMPULHA';
  tc1.getCell('D20').value = '31.270-901';
  tc1.getCell('E20').value = '(31) 3409-5300';
  tc1.getCell('F20').value = 'reitoria@ufmg.br';

  // Bloco 4: Dirigente do Órgão Executor (Alterna para Pessoa Física -> tarjar 43, 45, 46, 48-CEP, 49, 51, 52, 54, 55, 56, 57)
  tc1.getCell('A21').value = 'DIRIGENTE DO ÓRGÃO OU ENTIDADE EXECUTOR';
  tc1.mergeCells('A21:F21');
  tc1.getCell('A22').value = '43 CPF';
  tc1.mergeCells('A22:B22');
  tc1.getCell('C22').value = '44 NOME DO DIRIGENTE';
  tc1.mergeCells('C22:F22');
  tc1.getCell('A23').value = '999.888.777-66';
  tc1.mergeCells('A23:B23');
  tc1.getCell('C23').value = 'RONALDO TADEU PENA';
  tc1.mergeCells('C23:F23');
  tc1.getCell('A24').value = '45 ENDEREÇO';
  tc1.mergeCells('A24:B24');
  tc1.getCell('C24').value = '46 BAIRRO OU DISTRITO';
  tc1.getCell('D24').value = '47 MUNICÍPIO';
  tc1.getCell('E24').value = '48 UF';
  tc1.getCell('F24').value = '49 CEP';
  tc1.getCell('A25').value = 'RUA DAS ACÁCIAS, 450, AP 801';
  tc1.mergeCells('A25:B25');
  tc1.getCell('C25').value = 'GUTIERREZ';
  tc1.getCell('D25').value = 'BELO HORIZONTE';
  tc1.getCell('E25').value = 'MG 30.510-080';
  tc1.getCell('F25').value = '30.510-080';
  tc1.getCell('A26').value = '51 TELEFONE';
  tc1.mergeCells('A26:B26');
  tc1.getCell('C26').value = '52 FAX';
  tc1.getCell('D26').value = '53 E-MAIL';
  tc1.mergeCells('D26:F26');
  tc1.getCell('A27').value = '(31) 3224-5120';
  tc1.mergeCells('A27:B27');
  tc1.getCell('C27').value = '(31) 3224-5121';
  tc1.getCell('D27').value = 'reitor@gabi.ufmg.br';
  tc1.mergeCells('D27:F27');
  tc1.getCell('A28').value = '54 NÚMERO DA CÉDULA DE IDENTIDADE';
  tc1.mergeCells('A28:B28');
  tc1.getCell('C28').value = '55 DATA DA EMISSÃO';
  tc1.getCell('D28').value = '56 ÓRGÃO EXPEDIDOR';
  tc1.getCell('E28').value = '57 MATRÍCULA';
  tc1.getCell('F28').value = '58 CARGO';
  tc1.getCell('A29').value = 'M-1.234.567';
  tc1.mergeCells('A29:B29');
  tc1.getCell('C29').value = new Date(Date.UTC(1976, 1, 25));
  tc1.getCell('D29').value = 'SSP/MG';
  tc1.getCell('E29').value = '0319874';
  tc1.getCell('F29').value = 'REITOR';

  // Bloco 5: 59 OBJETO E JUSTIFICATIVA (Encerra seção pessoal + fallback global de CPF sem pontos)
  tc1.getCell('A30').value = '59 OBJETO E JUSTIFICATIVA';
  tc1.mergeCells('A30:F30');
  tc1.getCell('A31').value =
    'Apoiar a execução do Programa Ações Afirmativas (UNIAFRO) vinculado ao CNPJ 17.217.985/0001-04 e MEC 00.378.257/0001-81. Nota avulsa: CPF sem pontos 555666777-88.';
  tc1.mergeCells('A31:F31');

  // ---------------- ABA TC-2 ----------------
  const tc2 = wb.addWorksheet('TC-2');
  tc2.getCell('A1').value = 'CRONOGRAMA E ASSINATURAS — TERMO DE COOPERAÇÃO';
  tc2.mergeCells('A1:F1');
  tc2.getCell('A2').value = 'DATA DA ASSINATURA';
  tc2.mergeCells('A2:B2');
  tc2.getCell('C2').value = new Date(Date.UTC(2008, 6, 31));
  tc2.mergeCells('C2:F2');
  tc2.getCell('A3').value = 'CONTATO MEC';
  tc2.getCell('B3').value = 'secad@mec.gov.br';
  tc2.mergeCells('B3:F3');

  const inputBuf = await wb.xlsx.writeBuffer();
  const result = await redactMemoriaVivaXlsx(
    new Uint8Array(inputBuf as ArrayBuffer),
    'MV-DOC-038_Termo_Cooperacao_MEC_FNDE.xlsx',
    {
      profile: 'PUBLICO_ANONIMIZADO',
      style: 'LEGAL_TAG',
    }
  );

  assert.equal(
    result.audit.passed,
    true,
    `MV-DOC-038 audit must pass with 0 errors: ${JSON.stringify(result.audit.issues)}`
  );
  assert.equal(
    result.audit.nonEmptyCellsAfter,
    result.audit.nonEmptyCellsBefore,
    'nonEmptyCellsAfter must equal nonEmptyCellsBefore (master cells only)'
  );
  // Exatamente 22 células mestres tarjadas: 10 no Bloco 2 + 11 no Bloco 4 + 1 na justificativa (sem multiplicar merges!)
  assert.equal(
    result.audit.redactedCellsCount,
    22,
    `Expected exactly 22 unique redacted master cells across both blocks + justificativa, got ${result.audit.redactedCellsCount}`
  );

  const outWb = createExcelWorkbook();
  await outWb.xlsx.load(result.bytes!);
  const outTc1 = outWb.getWorksheet('TC-1')!;
  const outTc2 = outWb.getWorksheet('TC-2')!;
  const docIdTag = LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag;
  const contactTag = LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag;

  // Bloco 1 (FNDE institucional) preservado
  assert.equal(outTc1.getCell('A4').value, '00.378.257/0001-81');
  assert.equal(outTc1.getCell('A6').value, 'SBS QUADRA 2 BLOCO F');
  assert.equal(outTc1.getCell('C6').value, 'ASA SUL');
  assert.equal(outTc1.getCell('D6').value, '70.070-929');
  assert.equal(outTc1.getCell('E6').value, '(61) 2022-4165');
  assert.equal(outTc1.getCell('F6').value, 'gabinete@fnde.gov.br');

  // Bloco 2 (Representante Legal FNDE) tarjado
  assert.equal(outTc1.getCell('A9').value, docIdTag, '14 CPF (un-dotted) redacted');
  assert.equal(outTc1.getCell('C9').value, 'DANIEL SILVA BALABAN', '15 NOME preserved');
  assert.equal(outTc1.getCell('A11').value, docIdTag, '16 ENDEREÇO redacted');
  assert.equal(outTc1.getCell('C11').value, docIdTag, '17 BAIRRO redacted');
  assert.equal(outTc1.getCell('D11').value, 'BRASÍLIA', '18 MUNICÍPIO preserved');
  assert.equal(outTc1.getCell('E11').value, 'DF', '19 UF preserved');
  assert.equal(outTc1.getCell('F11').value, docIdTag, '20 CEP redacted');
  assert.equal(outTc1.getCell('A13').value, contactTag, '22 TELEFONE redacted');
  assert.equal(outTc1.getCell('C13').value, contactTag, '23 FAX redacted');
  assert.equal(outTc1.getCell('D13').value, 'presidencia@fnde.gov.br', '24 @fnde.gov.br preserved');
  assert.equal(outTc1.getCell('A15').value, docIdTag, '25 IDENTIDADE redacted');
  assert.equal(outTc1.getCell('C15').value, docIdTag, '26 DATA DA EMISSÃO redacted');
  assert.equal(outTc1.getCell('D15').value, docIdTag, '27 ÓRGÃO EXPEDIDOR redacted');
  assert.equal(outTc1.getCell('E15').value, docIdTag, '28 MATRÍCULA redacted');
  assert.equal(outTc1.getCell('F15').value, 'PRESIDENTE', '29 CARGO preserved');

  // Bloco 3 (UFMG Executor institucional) preservado
  assert.equal(outTc1.getCell('A18').value, '17.217.985/0001-04');
  assert.equal(outTc1.getCell('A20').value, 'AV. ANTÔNIO CARLOS, 6627');
  assert.equal(outTc1.getCell('C20').value, 'PAMPULHA');
  assert.equal(outTc1.getCell('D20').value, '31.270-901');
  assert.equal(outTc1.getCell('E20').value, '(31) 3409-5300');
  assert.equal(outTc1.getCell('F20').value, 'reitoria@ufmg.br');

  // Bloco 4 (Dirigente UFMG) tarjado
  assert.equal(outTc1.getCell('A23').value, docIdTag, '43 CPF redacted');
  assert.equal(outTc1.getCell('C23').value, 'RONALDO TADEU PENA', '44 NOME preserved');
  assert.equal(outTc1.getCell('A25').value, docIdTag, '45 ENDEREÇO redacted');
  assert.equal(outTc1.getCell('C25').value, docIdTag, '46 BAIRRO redacted');
  assert.equal(outTc1.getCell('D25').value, 'BELO HORIZONTE', '47 MUNICÍPIO preserved');
  assert.equal(outTc1.getCell('E25').value, `MG ${docIdTag}`, '48 UF preserved + attached CEP redacted');
  assert.equal(outTc1.getCell('F25').value, docIdTag, '49 CEP redacted');
  assert.equal(outTc1.getCell('A27').value, contactTag, '51 TELEFONE redacted');
  assert.equal(outTc1.getCell('C27').value, contactTag, '52 FAX redacted');
  assert.equal(outTc1.getCell('D27').value, 'reitor@gabi.ufmg.br', '53 @gabi.ufmg.br preserved');
  assert.equal(outTc1.getCell('A29').value, docIdTag, '54 IDENTIDADE redacted');
  assert.equal(outTc1.getCell('C29').value, docIdTag, '55 DATA DA EMISSÃO redacted');
  assert.equal(outTc1.getCell('D29').value, docIdTag, '56 ÓRGÃO EXPEDIDOR redacted');
  assert.equal(outTc1.getCell('E29').value, docIdTag, '57 MATRÍCULA redacted');
  assert.equal(outTc1.getCell('F29').value, 'REITOR', '58 CARGO preserved');

  // Bloco 5 (59 OBJETO E JUSTIFICATIVA): CNPJs preservados, CPF sem pontos tarjado
  const objTxt = String(outTc1.getCell('A31').value ?? '');
  assert.ok(objTxt.includes('17.217.985/0001-04'), 'UFMG CNPJ must be preserved');
  assert.ok(objTxt.includes('00.378.257/0001-81'), 'FNDE CNPJ must be preserved');
  assert.ok(!objTxt.includes('555666777-88'), 'Un-dotted CPF must be redacted globally');

  // Aba TC-2: data nativa preservada como Date + e-mail @mec.gov.br preservado
  assert.ok(outTc2.getCell('C2').value instanceof Date, 'TC-2 native Date cell preserved');
  assert.equal(outTc2.getCell('B3').value, 'secad@mec.gov.br', '@mec.gov.br institutional email preserved');

  // Exportação PDF: deduplicação de merges em TC-1 e TC-2, contagem exata de 22 tags (sem multiplicar por merges!) e datas em dd/mm/aaaa
  const pdfResult = await exportRedactedToPdf(result.bytes!, result.suggestedFileName, {
    originalFileName: 'MV-DOC-038_Termo_Cooperacao_MEC_FNDE.xlsx',
    sourceFormat: 'xlsx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: result.audit.redactedCellsCount,
    sourceRedactedSha256: result.audit.sha256,
    includeAuditCertificatePage: true,
  });
  assert.equal(
    pdfResult.redactedTagsCount,
    22,
    `PDF Certificate tag counter must equal 22 (zero merge multiplication), got ${pdfResult.redactedTagsCount}`
  );
  assert.ok(pdfResult.pageCount >= 3, 'PDF must include TC-1, TC-2, and Certificate pages');
});

test('MV-DOC-041 FUNDEP/UFMG Cadastro de Bolsistas DOCX: glued Endereço, Data Expedição, Matricula SIAPE, banking clamp before Descrição da atividade da bolsa, and institutional Local da atividade / Vínculo Institucional', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>FUNDEP / UFMG — CADASTRO DE BOLSISTAS (MV-DOC-041)</w:t></w:r></w:p>

    <!-- Bloco 1: Vínculo Institucional (preservar endereço UFMG, tarjar Matricula SIAPE) -->
    <w:p><w:r><w:t>Vínculo Institucional</w:t></w:r></w:p>
    <w:p><w:r><w:t>Instituição: UFMG - FACULDADE DE EDUCACAO</w:t></w:r></w:p>
    <w:p><w:r><w:t>Endereço: Av. Antônio Carlos Número: 6627 Bairro: Pampulha Cidade: Belo Horizonte Cep: 31270-901</w:t></w:r></w:p>
    <w:p><w:r><w:t>Matricula SIAPE: 1452637</w:t></w:r></w:p>

    <!-- Bloco 2: Dados do Bolsista (reativa tarjamento residencial, Endereço colado, Data Expedição sem preposição) -->
    <w:p><w:r><w:t>Dados do Bolsista</w:t></w:r></w:p>
    <w:p><w:r><w:t>RG: M-1.234.567 Data Expedição: 14/03/2004 Órgão Expedidor: SSP/MG</w:t></w:r></w:p>
    <w:p><w:r><w:t>Data de Emissão: 05/08/2010 Matrícula SIAPE: 2987654</w:t></w:r></w:p>
    <w:p><w:r><w:t>EndereçoEndereço: RUA DAS FLORES, 120 Número: 120 Bairro: Centro Cidade: Belo Horizonte Cep: 30130-110 Telefone: (31) 99876-5432</w:t></w:r></w:p>

    <!-- Bloco 3: Dados Bancários seguidos de Descrição da atividade da bolsa na mesma linha -->
    <w:p><w:r><w:t>Dados Bancários</w:t></w:r></w:p>
    <w:p><w:r><w:t>Banco: Banco do Brasil Agência: 1615-2 Conta: 12345-6 Descrição da atividade da bolsa: Digitalização e catalogação do acervo histórico do Programa Ações Afirmativas.</w:t></w:r></w:p>

    <!-- Bloco 4: Local da atividade (preservar endereço UFMG mesmo com formato tabela 2 colunas) -->
    <w:p><w:r><w:t>Local da atividade</w:t></w:r></w:p>
    <w:p><w:r><w:t>Instituição: UFMG / FACULDADE DE EDUCAÇÃO</w:t></w:r></w:p>
    <w:p><w:r><w:t>EndereçoEndereço: Av. Antônio Carlos Número: 6627 Bairro: Pampulha Cidade: Belo Horizonte Cep: 31270-901</w:t></w:r></w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Data Expedição:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>21/09/2008</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Matricula SIAPE:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>3112233</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array' });
  const result = await redactMemoriaVivaDocx(inputBytes, 'MV-DOC-041_Cadastro_Bolsistas.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
  });

  const errors = result.audit.issues.filter((i) => i.severity === 'error');
  assert.equal(
    errors.length,
    0,
    `Audit must pass with 0 errors (institutional CEP preserved, residential CEP redacted): ${JSON.stringify(errors)}`
  );

  const outZip = await JSZip.loadAsync(result.bytes);
  const outXml = await outZip.file('word/document.xml')!.async('string');
  const paragraphs = (outXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? []).map((p) =>
    (p.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g) ?? [])
      .map((t) => t.replace(/<[^>]+>/g, ''))
      .join('')
  );
  const fullOut = paragraphs.join('\n');
  const docIdTag = LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag;
  const contactTag = LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag;

  // 1) Vínculo Institucional: endereço da UFMG preservado; Matricula SIAPE tarjada
  assert.ok(
    paragraphs.some(
      (p) =>
        p.includes('Av. Antônio Carlos') &&
        p.includes('6627') &&
        p.includes('Pampulha') &&
        p.includes('Belo Horizonte') &&
        p.includes('31270-901')
    ),
    'Vínculo Institucional university address must be preserved'
  );
  assert.ok(!fullOut.includes('1452637'), 'Matricula SIAPE inside Vínculo Institucional must be redacted');
  assert.ok(fullOut.includes(`Matricula SIAPE: ${docIdTag}`), 'Matricula SIAPE label preserved + Dado Cadastral tag');

  // 2) Dados do Bolsista: RG, Data Expedição, Data de Emissão, Órgão Expedidor, Matrícula SIAPE tarjados
  assert.ok(!fullOut.includes('M-1.234.567'), 'RG redacted');
  assert.ok(!fullOut.includes('14/03/2004'), 'Data Expedição (without de/da) redacted');
  assert.ok(!fullOut.includes('SSP/MG'), 'Órgão Expedidor redacted');
  assert.ok(!fullOut.includes('05/08/2010'), 'Data de Emissão redacted');
  assert.ok(!fullOut.includes('2987654'), 'Matrícula SIAPE redacted');
  assert.ok(
    fullOut.includes(`RG: ${docIdTag} Data Expedição: ${docIdTag} Órgão Expedidor: ${docIdTag}`),
    'RG must not swallow Data Expedição label; all 3 redacted cleanly'
  );

  // 3) EndereçoEndereço: colado + múltiplos campos na mesma linha tarjados sem perder rótulos
  assert.ok(!fullOut.includes('RUA DAS FLORES'), 'Glued EndereçoEndereço residential street redacted');
  assert.ok(!fullOut.includes('30130-110'), 'Residential CEP redacted');
  assert.ok(!fullOut.includes('99876-5432'), 'Residential phone redacted');
  assert.ok(
    paragraphs.some(
      (p) =>
        p.includes(`EndereçoEndereço: ${docIdTag}`) &&
        p.includes(`Número: ${docIdTag}`) &&
        p.includes(`Bairro: ${docIdTag}`) &&
        p.includes(`Cidade: ${docIdTag}`) &&
        p.includes(`Cep: ${docIdTag}`) &&
        p.includes(`Telefone: ${contactTag}`)
    ),
    'All residential fields on glued multi-field line must be individually redacted with labels preserved'
  );

  // 4) Banco/Agência/Conta não podem engolir Descrição da atividade da bolsa
  assert.ok(!fullOut.includes('Banco do Brasil'), 'Banco redacted');
  assert.ok(!fullOut.includes('1615-2'), 'Agência redacted');
  assert.ok(!fullOut.includes('12345-6'), 'Conta redacted');
  assert.ok(
    fullOut.includes(
      `Banco: ${docIdTag} Agência: ${docIdTag} Conta: ${docIdTag} Descrição da atividade da bolsa: Digitalização e catalogação do acervo histórico do Programa Ações Afirmativas.`
    ),
    'Descrição da atividade da bolsa must be preserved intact after Conta:'
  );

  // 5) Local da atividade: endereço da UFMG preservado (mesmo com EndereçoEndereço:) + tabela Data Expedição / Matricula SIAPE tarjadas
  assert.ok(
    paragraphs.some(
      (p) =>
        p.includes('EndereçoEndereço: Av. Antônio Carlos') &&
        p.includes('Número: 6627') &&
        p.includes('Bairro: Pampulha') &&
        p.includes('Cep: 31270-901')
    ),
    'Local da atividade university address must be preserved'
  );
  assert.ok(!fullOut.includes('21/09/2008'), 'Table cell Data Expedição redacted');
  assert.ok(!fullOut.includes('3112233'), 'Table cell Matricula SIAPE redacted');
});

test('DOCX micro-adjustments: restrict Número:/Nº: to address context and exclude Instâncias de Aprovação tables + signature lines from Identidade Discente', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>PROJETO DE EXTENSÃO — FAE/UFMG</w:t></w:r></w:p>

    <!-- 1) Falso positivo fora de endereço: deve preservar intacto -->
    <w:p><w:r><w:t>Público envolvido: Professores (número: 18) e Técnicos (nº: 4).</w:t></w:r></w:p>
    <w:p><w:r><w:t>Número: 45 vagas ofertadas no semestre.</w:t></w:r></w:p>

    <!-- 1b) Contexto legítimo de endereço residencial: deve tarjar -->
    <w:p><w:r><w:t>Endereço: Rua das Acácias   Nº: 412   Complemento: Apto 101   Bairro: Serra</w:t></w:r></w:p>
    <w:p><w:r><w:t>Professores (número: 22) atuando na rede municipal.</w:t></w:r></w:p>

    <!-- 2) Tabela de aprovação institucional: NÃO tarjar Nome/Assinatura nem linhas ___/--- -->
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Instâncias de Aprovação</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Data</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Nome</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Assinatura</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Câmara Departamental</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>___/___/____</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Carlos Eduardo Mendes</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>____________________</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>CENEX</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>12/05/2010</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Ana Beatriz Ferreira</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>--------------------</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Órgão de Deliberação</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>   </w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>_______________</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>_______________</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>

    <!-- 3) Tabela comum de cursistas continua tarjando discentes e preservando linhas de assinatura -->
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Nº</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Nome</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Assinatura</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Lucas Henrique Oliveira</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>_______________</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>_______________</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>---------------</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array' });
  const result = await redactMemoriaVivaDocx(inputBytes, 'Formulario_Aprovacao_CENEX.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
  });

  const errors = result.audit.issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 0, `Expected 0 audit errors: ${JSON.stringify(errors)}`);

  const outZip = await JSZip.loadAsync(result.bytes);
  const outXml = await outZip.file('word/document.xml')!.async('string');
  const paragraphs = (outXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? []).map((p) =>
    (p.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g) ?? [])
      .map((t) => t.replace(/<[^>]+>/g, ''))
      .join('')
  );
  const fullOut = paragraphs.join('\n');
  const docIdTag = LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag;
  const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;

  // 1) "Professores (número: 18)" / "(nº: 4)" / "(número: 22)" / "Número: 45 vagas" preservados
  assert.ok(
    fullOut.includes('Público envolvido: Professores (número: 18) e Técnicos (nº: 4).'),
    'Non-address número:/nº: occurrences must be preserved'
  );
  assert.ok(
    fullOut.includes('Número: 45 vagas ofertadas no semestre.'),
    'Standalone non-address Número: must be preserved'
  );
  assert.ok(
    fullOut.includes('Professores (número: 22) atuando na rede municipal.'),
    'Parenthesized Professores (número: 22) right after address line must still be preserved'
  );
  // Endereço legítimo com Nº: 412 continua tarjado
  assert.ok(!fullOut.includes('Rua das Acácias'), 'Residential street redacted');
  assert.ok(!fullOut.includes('412'), 'Residential Nº: 412 redacted');
  assert.ok(fullOut.includes(`Nº: ${docIdTag}`), 'Residential Nº: label preserved + Dado Cadastral tag');

  // 2) Tabela Instâncias de Aprovação preservada (nomes e linhas de assinatura)
  assert.ok(fullOut.includes('Câmara Departamental'), 'Câmara Departamental preserved');
  assert.ok(fullOut.includes('CENEX'), 'CENEX preserved');
  assert.ok(fullOut.includes('Órgão de Deliberação'), 'Órgão de Deliberação preserved');
  assert.ok(fullOut.includes('Carlos Eduardo Mendes'), 'Approval authority name preserved');
  assert.ok(fullOut.includes('Ana Beatriz Ferreira'), 'CENEX authority name preserved');
  assert.ok(fullOut.includes('____________________'), 'Underscore signature line preserved');
  assert.ok(fullOut.includes('--------------------'), 'Hyphen signature line preserved');

  // 3) Tabela de cursistas continua tarjando discentes e preservando células só de assinatura
  assert.ok(!fullOut.includes('Lucas Henrique Oliveira'), 'Discente in attendance table still redacted');
  assert.ok(fullOut.includes(discenteTag), 'Discente identity tag applied to student row');
  // Apenas 1 ocorrência de Identidade Discente (somente Lucas Henrique Oliveira, não a linha _______________)
  const discenteTagCount = fullOut.split(discenteTag).length - 1;
  assert.equal(discenteTagCount, 1, `Expected exactly 1 discente tag (not signature lines or approval table), got ${discenteTagCount}`);
});

test('MV-DOC-061 DOCX audit: - 2 Discentes numbered Nome: redaction (preserving - 1 Docentes & - 3 Entidades), non-greedy Endereço: (subitems, <w:br/>, Número de acessos:, 1-digit), and public federal repasse preservation (II. Dados do repasse de recursos)', async () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
  );

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <!-- 3) Seção II: Repasse federal público — preservar Ordem Bancária nº, Banco, Agência e Conta-corrente: Unica -->
    <w:p><w:r><w:t>II. Dados do repasse de recursos</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>Ordem Bancária nº: 2006OB901234</w:t></w:r>
      <w:r><w:br/></w:r>
      <w:r><w:t>Banco: 001 - Banco do Brasil</w:t></w:r>
      <w:r><w:br/></w:r>
      <w:r><w:t>Agência: 1615-2</w:t></w:r>
      <w:r><w:br/></w:r>
      <w:r><w:t>Conta-corrente: Unica</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Ordem Bancária nº:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>90456789</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Banco:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>Banco do Brasil</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>Agência:</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>3607-2</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>

    <!-- 2) Campo web 1.3.2 Endereço: 1 seguido de 1.3.3 Número de acessos (com <w:br/>, inline e em parágrafo seguinte) + endereço residencial não-guloso -->
    <w:p><w:r><w:t>III. Produtos e publicações eletrônicas</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>1.3.2 Endereço: 1</w:t></w:r>
      <w:r><w:br/></w:r>
      <w:r><w:t>1.3.3 Número de acessos: 0</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>1.3.2 Endereço: http://www.ufmg.br/acoesafirmativas 1.3.3 Número de acessos: 1450</w:t></w:r></w:p>
    <w:p><w:r><w:t>1.3.2 Endereço: -</w:t></w:r></w:p>
    <w:p><w:r><w:t>1.3.3 Número de acessos: 12</w:t></w:r></w:p>
    <w:p><w:r><w:t>1.4.1 Endereço: Rua dos Guajajaras, 550 1.4.2 Objetivos cumpridos na etapa</w:t></w:r></w:p>

    <!-- 1) Seção V: Equipe (- 1 Docentes preservado exceto e-mail; - 2 Discentes oculta Nome: com Identidade Discente; - 3 Entidades e VI. preservados) -->
    <w:p><w:r><w:t>V. Equipe envolvida no projeto</w:t></w:r></w:p>
    <w:p><w:r><w:t>- 1 Docentes</w:t></w:r></w:p>
    <w:p><w:r><w:t>1. Nome: Nilma Lino Gomes - Titulação: Doutora - E-mail: nilma@fae.ufmg.br - Atividades: Coordenação geral do programa</w:t></w:r></w:p>
    <w:p><w:r><w:t>2. Nome: Rodrigo Ednilson de Jesus - Titulação: Mestre - E-mail: rodrigo.jesus@gmail.com - Atividades: Organização de seminários</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>- 2 Discentes</w:t></w:r>
      <w:r><w:br/></w:r>
      <w:r><w:t>1. Nome: Ana Carolina Ferreira - Curso: Pedagogia - Período: 5º - E-mail: anacarolina@yahoo.com.br - Atividades: Monitoria de oficinas</w:t></w:r>
      <w:r><w:br/></w:r>
      <w:r><w:t>2. Nome: Marcos Vinícius Oliveira – Curso: História – Período: 3º – Endereço: Rua das Palmeiras, 45 – Atividades: Apoio pedagógico</w:t></w:r>
    </w:p>
    <w:p><w:r><w:t>3. Nome: Juliana Santos Costa - Curso: Letras - Período: 7º - E-mail: juliana.costa@hotmail.com - Atividades: Revisão documental</w:t></w:r></w:p>
    <w:p><w:r><w:t>12. Nome: Carlos Cristiano Mariano dos Santos - Curso: Letras - Período: 4º - Ano: 2006</w:t></w:r></w:p>
    <w:p><w:r><w:t>13. Nome: Juliano Adriano Luciano - Curso: História</w:t></w:r></w:p>
    <w:p><w:r><w:t>- 3 Entidades parceiras</w:t></w:r></w:p>
    <w:p><w:r><w:t>1. Nome: Secretaria Municipal de Educação de Belo Horizonte - Atividades: Formação continuada</w:t></w:r></w:p>
    <w:p><w:r><w:t>VI. Avaliação das metas</w:t></w:r></w:p>
    <w:p><w:r><w:t>1. Nome: Projeto Ações Afirmativas UFMG - Atividades: Consolidação institucional</w:t></w:r></w:p>

    <!-- Controle negativo: ficha bancária de pessoa física fora do repasse público CONTINUA sendo tarjada -->
    <w:p><w:r><w:t>Dados do Bolsista</w:t></w:r></w:p>
    <w:p><w:r><w:t>Banco: Caixa Econômica Federal Agência: 0084 Conta: 00012345-6</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  zip.file('word/document.xml', docXml);

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const result = await redactMemoriaVivaDocx(bytes, 'MV-DOC-061_Relatorio_MEC_2006.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
  });

  const errors = result.audit.issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 0, `Self-audit failed: ${JSON.stringify(errors)}`);

  const outZip = await JSZip.loadAsync(result.bytes);
  const outXml = await outZip.file('word/document.xml')!.async('string');
  const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;
  const contactTag = LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag;
  const docIdTag = LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag;

  // 1) Subseção - 1 Docentes: nomes e atividades preservados; apenas e-mails ocultados
  assert.ok(outXml.includes('Nilma Lino Gomes'), 'Docente 1 name preserved');
  assert.ok(outXml.includes('Rodrigo Ednilson de Jesus'), 'Docente 2 name preserved');
  assert.ok(outXml.includes('Coordenação geral do programa'), 'Docente 1 activities preserved');
  assert.ok(outXml.includes('Organização de seminários'), 'Docente 2 activities preserved');
  assert.ok(!outXml.includes('nilma@fae.ufmg.br'), 'Docente 1 email redacted');
  assert.ok(!outXml.includes('rodrigo.jesus@gmail.com'), 'Docente 2 email redacted');

  // 1b) Subseção - 2 Discentes: nomes ocultados com Identidade Discente; cursos, períodos e atividades preservados
  assert.ok(!outXml.includes('Ana Carolina Ferreira'), 'Discente 1 name redacted');
  assert.ok(!outXml.includes('Marcos Vinícius Oliveira'), 'Discente 2 name redacted');
  assert.ok(!outXml.includes('Juliana Santos Costa'), 'Discente 3 name redacted');
  assert.ok(!outXml.includes('Cristiano'), 'Discente 12 Cristiano redacted completely');
  assert.ok(!outXml.includes('Mariano'), 'Discente 12 Mariano redacted completely');
  assert.ok(!outXml.includes('ano dos Santos'), 'No mid-word -ano tail leak on discente 12');
  assert.ok(!outXml.includes('Juliano'), 'Discente 13 Juliano redacted completely');
  assert.ok(!outXml.includes('Adriano'), 'Discente 13 Adriano redacted completely');
  assert.ok(!outXml.includes('Luciano'), 'Discente 13 Luciano redacted completely');
  assert.ok(
    outXml.includes(`12. Nome: ${discenteTag} - Curso: Letras - Período: 4º - Ano: 2006`),
    'Discente 12 full name replaced cleanly before - Curso: Letras'
  );
  assert.ok(
    outXml.includes(`13. Nome: ${discenteTag} - Curso: História`),
    'Discente 13 full -ano names replaced cleanly before - Curso: História'
  );
  assert.ok(!outXml.includes('anacarolina@yahoo.com.br'), 'Discente 1 email redacted');
  assert.ok(!outXml.includes('juliana.costa@hotmail.com'), 'Discente 3 email redacted');
  assert.ok(!outXml.includes('Rua das Palmeiras'), 'Discente 2 residential address redacted');
  assert.ok(outXml.includes(`1. Nome: ${discenteTag}`), 'Discente 1 uses Identidade Discente tag');
  assert.ok(outXml.includes(`2. Nome: ${discenteTag}`), 'Discente 2 uses Identidade Discente tag');
  assert.ok(outXml.includes(`3. Nome: ${discenteTag}`), 'Discente 3 uses Identidade Discente tag');
  assert.ok(outXml.includes('Curso: Pedagogia - Período: 5º'), 'Discente 1 course/period preserved');
  assert.ok(outXml.includes('Atividades: Monitoria de oficinas'), 'Discente 1 activities preserved');
  assert.ok(outXml.includes('Atividades: Apoio pedagógico'), 'Discente 2 activities preserved');
  assert.ok(outXml.includes('Atividades: Revisão documental'), 'Discente 3 activities preserved');

  // 1c) Subseção - 3 Entidades e seção VI.: preservadas intactas
  assert.ok(outXml.includes('Secretaria Municipal de Educação de Belo Horizonte'), '- 3 Entidades name preserved');
  assert.ok(outXml.includes('Projeto Ações Afirmativas UFMG'), 'Section VI name preserved');

  // 2) Endereço não-guloso: 1.3.2 Endereço: 1, URL pública + 1.3.3 Número de acessos preservados; 1.4.2 Objetivos preservado
  assert.ok(outXml.includes('1.3.2 Endereço: 1'), '1.3.2 Endereço: 1 preserved');
  assert.ok(outXml.includes('1.3.3 Número de acessos: 0'), '1.3.3 Número de acessos: 0 preserved');
  assert.ok(outXml.includes('1.3.2 Endereço: http://www.ufmg.br/acoesafirmativas'), 'Public web URL Endereço preserved');
  assert.ok(outXml.includes('1.3.3 Número de acessos: 1450'), '1.3.3 Número de acessos: 1450 preserved');
  assert.ok(outXml.includes('1.3.2 Endereço: -'), '1.3.2 Endereço: - preserved');
  assert.ok(outXml.includes('1.3.3 Número de acessos: 12'), '1.3.3 Número de acessos: 12 preserved');
  assert.ok(!outXml.includes('Rua dos Guajajaras'), 'Real residential street after 1.4.1 Endereço redacted');
  assert.ok(outXml.includes('1.4.2 Objetivos cumpridos na etapa'), 'Subitem 1.4.2 NOT swallowed by 1.4.1 Endereço');

  // 3) II. Dados do repasse de recursos: Ordem Bancária nº, Banco, Agência e Conta-corrente: Unica preservados
  assert.ok(outXml.includes('Ordem Bancária nº: 2006OB901234'), 'Public Ordem Bancária nº preserved');
  assert.ok(outXml.includes('Banco: 001 - Banco do Brasil'), 'Public repasse Banco preserved');
  assert.ok(outXml.includes('Agência: 1615-2'), 'Public repasse Agência preserved');
  assert.ok(outXml.includes('Conta-corrente: Unica'), 'Public repasse Conta-corrente: Unica preserved');
  assert.ok(outXml.includes('90456789'), 'Table public Ordem Bancária number preserved');
  assert.ok(outXml.includes('Banco do Brasil'), 'Table public repasse Banco preserved');
  assert.ok(outXml.includes('3607-2'), 'Table public repasse Agência preserved');

  // Controle negativo: dados bancários pessoais do bolsista CONTINUAM ocultados
  assert.ok(!outXml.includes('Caixa Econômica Federal'), 'Personal bolsista Banco still redacted');
  assert.ok(!outXml.includes('0084'), 'Personal bolsista Agência still redacted');
  assert.ok(!outXml.includes('00012345-6'), 'Personal bolsista Conta still redacted');
  assert.ok(outXml.includes(`Banco: ${docIdTag}`), 'Personal bolsista Banco tagged as Dado Cadastral');
  assert.ok(outXml.includes(contactTag), 'Contact redactions applied');
});

test('MV-DOC-062 DOCX: split-run discente header, isolated name above 1- Curso:, core.xml/app.xml TitlesOfParts scrubbing, and sanitized filename/PDF certificate', async () => {
  const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;

  // Caso 1: Parágrafo inicial com 2 runs separados (`:` + nome completo da bolsista) + metadados vazados
  const zip1 = new JSZip();
  zip1.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`
  );
  zip1.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`
  );
  zip1.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>:</w:t></w:r><w:r><w:t>Camila Ferreira dos Santos</w:t></w:r></w:p>
    <w:p><w:r><w:t>1- Curso: Pedagogia</w:t></w:r></w:p>
    <w:p><w:r><w:t>2- Período: 6º período</w:t></w:r></w:p>
    <w:p><w:r><w:t>3- E-mail: camila.santos@gmail.com</w:t></w:r></w:p>
    <w:p><w:r><w:t>4- Atividades desenvolvidas pela bolsista Camila Ferreira dos Santos no Programa Ações Afirmativas na UFMG.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Orientação: Prof. Nilma Lino Gomes</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );
  zip1.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>Aí vão os meus dados:</dc:title>
  <dc:creator>Camila Ferreira</dc:creator>
  <cp:lastModifiedBy>windows_user_conversao</cp:lastModifiedBy>
</cp:coreProperties>`
  );
  zip1.file(
    'docProps/app.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <Company>PC-Casa-Camila</Company>
  <Manager>Usuario Local</Manager>
  <HeadingPairs>
    <vt:vector size="2" baseType="variant">
      <vt:variant><vt:lpstr>Título</vt:lpstr></vt:variant>
      <vt:variant><vt:i4>1</vt:i4></vt:variant>
    </vt:vector>
  </HeadingPairs>
  <TitlesOfParts>
    <vt:vector size="1" baseType="lpstr">
      <vt:lpstr>Aí vão os meus dados:</vt:lpstr>
    </vt:vector>
  </TitlesOfParts>
</Properties>`
  );

  const bytes1 = await zip1.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const res1 = await redactMemoriaVivaDocx(
    bytes1,
    'MV-DOC-062_Camila_Ferreira_dos_Santos.docx',
    {
      profile: 'PUBLICO_ANONIMIZADO',
      preservedDocenteNames: ['Nilma Lino Gomes'],
      preserveInstitutionalPhones: true,
      stripComments: true,
      scrubMetadata: true,
    }
  );

  assert.equal(res1.audit.passed, true, `Audit failed: ${JSON.stringify(res1.audit.issues)}`);
  assert.equal(
    res1.suggestedFileName,
    'MV-DOC-062_publico_anonimizado.docx',
    'Student name must be scrubbed from suggestedFileName'
  );
  assert.ok(
    res1.detectedDiscenteNames?.some((n) => n.includes('Camila Ferreira dos Santos')),
    'Header discente name must be collected in Passada 1'
  );

  const outZip1 = await JSZip.loadAsync(res1.bytes);
  const outDoc1 = await outZip1.file('word/document.xml')!.async('string');
  const outCore1 = await outZip1.file('docProps/core.xml')!.async('string');
  const outApp1 = await outZip1.file('docProps/app.xml')!.async('string');

  assert.ok(!outDoc1.includes('Camila'), 'Discente first name must not leak in document.xml');
  assert.ok(!outDoc1.includes('Ferreira dos Santos'), 'Discente surname must not leak in document.xml');
  assert.ok(!outDoc1.includes('camila.santos@gmail.com'), 'Personal email redacted');
  assert.ok(
    outDoc1.includes(`Nome: ${discenteTag}`),
    'Split-run `: <Nome>` header must be replaced cleanly without orphan leading colon'
  );
  assert.ok(outDoc1.includes('1- Curso: Pedagogia'), 'Course field preserved');
  assert.ok(outDoc1.includes('Nilma Lino Gomes'), 'Docente name preserved');

  // Metadados core.xml e app.xml (TitlesOfParts) higienizados
  assert.ok(!outCore1.includes('Aí vão os meus dados'), 'dc:title must be cleared');
  assert.ok(!outCore1.includes('windows_user_conversao'), 'cp:lastModifiedBy Windows user must be replaced');
  assert.ok(!outCore1.includes('Camila Ferreira'), 'dc:creator must be replaced');
  assert.ok(outCore1.includes('<dc:creator>Autoria Ocultada</dc:creator>'));
  assert.ok(outCore1.includes('<cp:lastModifiedBy>Programa Memória Viva</cp:lastModifiedBy>'));
  assert.ok(outCore1.includes('<dc:title></dc:title>'));
  assert.ok(!outApp1.includes('Aí vão os meus dados'), 'TitlesOfParts must be cleared');
  assert.ok(!outApp1.includes('PC-Casa-Camila'), 'Company must be cleared');
  assert.ok(!outApp1.includes('Usuario Local'), 'Manager must be cleared');
  assert.ok(
    outApp1.includes('<vt:vector size="1" baseType="lpstr">') && outApp1.includes('<vt:lpstr></vt:lpstr>'),
    'TitlesOfParts must preserve valid OOXML <vt:vector> structure'
  );

  // Autoauditoria deve bloquear metadados vazados em arquivo não higienizado
  const leakyMetaAudit = await auditRedactedDocx(bytes1, {
    profile: 'PUBLICO_ANONIMIZADO',
    outputFileName: 'MV-DOC-062_publico_anonimizado.docx',
    scrubMetadata: true,
    redactedCellsCount: 0,
    removedHyperlinksCount: 0,
  });
  assert.equal(leakyMetaAudit.passed, false);
  assert.ok(
    leakyMetaAudit.issues.some((i) => i.rule === 'DOCX_METADATA_LEAK' && i.message.includes('lastModifiedBy')),
    'Audit must detect leaked cp:lastModifiedBy'
  );
  assert.ok(
    leakyMetaAudit.issues.some((i) => i.rule === 'DOCX_METADATA_LEAK' && i.message.includes('dc:title')),
    'Audit must detect leaked dc:title'
  );
  assert.ok(
    leakyMetaAudit.issues.some((i) => i.rule === 'DOCX_METADATA_LEAK' && i.message.includes('TitlesOfParts')),
    'Audit must detect leaked TitlesOfParts'
  );

  // Exportação PDF derivada + Certidão Técnica: nome da discente NÃO pode vazar em Documento de origem nem no nome do PDF
  const pdfRes = await exportRedactedToPdf(res1.bytes, res1.suggestedFileName, {
    originalFileName: 'MV-DOC-062_Camila_Ferreira_dos_Santos.docx',
    sourceFormat: 'docx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: res1.audit.redactedCellsCount,
    sourceRedactedSha256: res1.audit.sha256,
    includeAuditCertificatePage: true,
  });
  assert.equal(pdfRes.suggestedFileName, 'MV-DOC-062_publico_anonimizado.pdf');
  const rawPdfLatin1 = Buffer.from(pdfRes.bytes).toString('latin1');
  assert.ok(!rawPdfLatin1.includes('Camila'), 'Discente name must not leak into PDF or Audit Certificate');
  assert.ok(!rawPdfLatin1.includes('Ferreira'), 'Discente surname must not leak into PDF or Audit Certificate');

  // Caso 2: Nome próprio isolado (sem `:`) imediatamente acima de `1- Curso:` + controle negativo docente/institucional
  const zip2 = new JSZip();
  zip2.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip2.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip2.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Rafael Henrique Oliveira</w:t></w:r></w:p>
    <w:p><w:r><w:t>1- Curso: História</w:t></w:r></w:p>
    <w:p><w:r><w:t>2- Período: 4º</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );
  const bytes2 = await zip2.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const res2 = await redactMemoriaVivaDocx(bytes2, 'MV-DOC-062_Rafael.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    scrubMetadata: true,
  });
  assert.equal(res2.audit.passed, true);
  assert.equal(res2.suggestedFileName, 'MV-DOC-062_publico_anonimizado.docx');
  const outDoc2 = await (await JSZip.loadAsync(res2.bytes)).file('word/document.xml')!.async('string');
  assert.ok(!outDoc2.includes('Rafael Henrique Oliveira'), 'Isolated student name above 1- Curso: must be redacted');
  assert.ok(outDoc2.includes(discenteTag));
  assert.ok(outDoc2.includes('1- Curso: História'));

  // Controle negativo: ficha docente NÃO deve ocultar nome de docente acima de Curso:
  const zip3 = new JSZip();
  zip3.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip3.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip3.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>: Prof. Rodrigo Ednilson de Jesus</w:t></w:r></w:p>
    <w:p><w:r><w:t>1- Curso: Pedagogia</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );
  const bytes3 = await zip3.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const res3 = await redactMemoriaVivaDocx(bytes3, 'Ficha_Docente_UFMG.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    preservedDocenteNames: ['Rodrigo Ednilson de Jesus'],
  });
  const outDoc3 = await (await JSZip.loadAsync(res3.bytes)).file('word/document.xml')!.async('string');
  assert.ok(outDoc3.includes('Rodrigo Ednilson de Jesus'), 'Docente name must remain preserved');
});

test('memoriaVivaXlsxRedactor preserves SIAFI/LOA budget codes (alphanumeric boundary + budget upper labels/headers) while still redacting real unpunctuated phones', async () => {
  const wb = createExcelWorkbook();
  const ws = wb.addWorksheet('TC-1');

  ws.getCell('A1').value = 'TERMO DE COOPERAÇÃO — DADOS ORÇAMENTÁRIOS';
  ws.mergeCells('A1:F1');

  ws.getCell('A2').value = '61 PROGRAMA DE TRABALHO';
  ws.getCell('B2').value = 'PTRES';
  ws.getCell('C2').value = 'AÇÃO';
  ws.getCell('D2').value = 'CÓD. UNID. GESTORA';
  ws.getCell('E2').value = 'CÓD. DA GESTÃO';
  ws.getCell('F2').value = 'NAT. DA DESPESA';

  ws.getCell('A3').value = '1236410732C680001';
  ws.getCell('B3').value = '312345678';
  ws.getCell('C3').value = '203559812';
  ws.getCell('D3').value = '1532540001';
  ws.getCell('E3').value = '1522900001';
  ws.getCell('F3').value = '33903900';

  // Código alfanumérico solto fora de rótulo orçamentário também não deve casar dígitos colados a letras
  ws.getCell('A5').value = 'Referência técnica: 1236410732C680001 / ABC31998765432';
  // Controle positivo: telefones reais sem pontuação (8-11 dígitos isolados) continuam tarjados
  ws.getCell('A6').value = 'Contato pessoal: 31998765432 e 353559812';

  const inputBytes = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  const res = await redactMemoriaVivaXlsx(inputBytes, 'MV-DOC-038_SIAFI.xlsx', {
    profile: 'PUBLICO_ANONIMIZADO',
    scrubMetadata: true,
  });

  assert.equal(res.audit.passed, true, `Audit failed: ${JSON.stringify(res.audit.issues)}`);
  assert.ok(res.bytes, 'Redacted XLSX bytes must be generated');
  assert.equal(
    res.audit.issues.filter((i) => i.rule === 'POSSIBLE_PHONE_LEAK').length,
    0,
    'SIAFI budget codes must not trigger POSSIBLE_PHONE_LEAK audit warnings'
  );

  const outWb = createExcelWorkbook();
  await outWb.xlsx.load(res.bytes!.buffer as ArrayBuffer);
  const outWs = outWb.getWorksheet('TC-1')!;

  assert.equal(outWs.getCell('A3').value, '1236410732C680001');
  assert.equal(outWs.getCell('B3').value, '312345678');
  assert.equal(outWs.getCell('C3').value, '203559812');
  assert.equal(outWs.getCell('D3').value, '1532540001');
  assert.equal(outWs.getCell('E3').value, '1522900001');
  assert.equal(outWs.getCell('F3').value, '33903900');
  assert.equal(
    outWs.getCell('A5').value,
    'Referência técnica: 1236410732C680001 / ABC31998765432'
  );
  const a6 = String(outWs.getCell('A6').value);
  assert.ok(!a6.includes('31998765432'), 'Real 11-digit unpunctuated phone must be redacted');
  assert.ok(!a6.includes('353559812'), 'Real 9-digit unpunctuated phone must be redacted');
  assert.ok(a6.includes(LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag));
});

test('MV-DOC-149 email DOCX audit: unclosed <email angle, all-lowercase civil names, institutional mailbox preservation, and discente closing-signature redaction', async () => {
  const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;
  const contactTag = LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag;

  // 1) Testes unitários diretos de findNominalSpansBeforeEmailAngle
  const preservedDocentes = new Set(['nilma lino gomes', 'rodrigo ednilson de jesus']);
  const directSpans = findNominalSpansBeforeEmailAngle(
    `Para: "Curso de Aperfeiçoamento Ed. Relações Étnico-Raciais" <curso@exemplo.com>, carmen gonçalves <carmen@exemplo.com>, Sílvia Miranda <silvia@exemplo.com`,
    preservedDocentes
  );
  assert.deepEqual(
    directSpans.map((s) => s.matchedText),
    ['carmen gonçalves', 'Sílvia Miranda'],
    'Should detect all-lowercase civil name and unclosed <email name while skipping institutional mailbox'
  );

  // Também funciona após substituição prévia do e-mail sem ">" de fechamento
  const postEmailUnclosed = `Sílvia Miranda <${contactTag}`;
  const postSpans = findNominalSpansBeforeEmailAngle(postEmailUnclosed, preservedDocentes);
  assert.deepEqual(
    postSpans.map((s) => s.matchedText),
    ['Sílvia Miranda'],
    'Should detect nominal span before unclosed <[OCULTADO: ... Contato Privado] at EOL'
  );

  // Também preserva caixa institucional sem aspas e rejeita prosa em minúsculas com stopwords
  const noFalsePositives = findNominalSpansBeforeEmailAngle(
    'Para: Coordenação do Programa Ações Afirmativas <coord@exemplo.com>; enviar lista <lista@exemplo.com>',
    preservedDocentes
  );
  assert.deepEqual(
    noFalsePositives,
    [],
    'Institutional unquoted mailbox and lowercase prose stopwords must not be redacted as Discente'
  );

  // 2) Teste end-to-end em DOCX de correspondência por e-mail (cenário completo MV-DOC-149)
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>De: Daisy Oliveira &lt;daisy@exemplo.com&gt;</w:t></w:r></w:p>
    <w:p><w:r><w:t>Enviadas: quinta-feira, 14 de maio de 2009 16:40</w:t></w:r></w:p>
    <w:p><w:r><w:t>Para: "Curso de Aperfeiçoamento Ed. Relações Étnico-Raciais" &lt;curso@exemplo.com&gt;; carmen gonçalves &lt;carmen@exemplo.com&gt;; Sílvia Miranda &lt;silvia@exemplo.com</w:t></w:r></w:p>
    <w:p><w:r><w:t>Assunto: Reunião de planejamento das oficinas</w:t></w:r></w:p>
    <w:p><w:r><w:t>Olá pessoal, segue em anexo a pauta do encontro do próximo sábado na FAE/UFMG.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Um grande abraço!</w:t></w:r></w:p>
    <w:p/>
    <w:p><w:r><w:t>Daisy</w:t></w:r></w:p>
    <w:p><w:r><w:t>Atenciosamente,</w:t></w:r></w:p>
    <w:p><w:r><w:t>Coordenação do Programa Ações Afirmativas</w:t></w:r></w:p>
    <w:p><w:r><w:t>De: Nilma Lino Gomes &lt;nilma@exemplo.com&gt;</w:t></w:r></w:p>
    <w:p><w:r><w:t>Para: "Curso de Aperfeiçoamento Ed. Relações Étnico-Raciais" &lt;curso@exemplo.com&gt;</w:t></w:r></w:p>
    <w:p><w:r><w:t>Assunto: Re: Reunião de planejamento das oficinas</w:t></w:r></w:p>
    <w:p><w:r><w:t>Confirmado o agendamento na sala 104.</w:t></w:r></w:p>
    <w:p><w:r><w:t>Um grande abraço!</w:t></w:r></w:p>
    <w:p><w:r><w:t>Nilma</w:t></w:r></w:p>
    <w:p><w:r><w:t>Obrigada,</w:t></w:r></w:p>
    <w:p><w:r><w:t>Prof. Rodrigo Ednilson de Jesus</w:t></w:r></w:p>
  </w:body>
</w:document>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const result = await redactMemoriaVivaDocx(inputBytes, 'MV-DOC-149_Email_Curso.docx', {
    profile: 'PUBLICO_ANONIMIZADO',
    redactionMode: 'legal',
    preservedDocenteNames: ['Nilma Lino Gomes', 'Rodrigo Ednilson de Jesus'],
  });

  const errors = result.audit.issues.filter((i) => i.severity === 'error');
  assert.equal(errors.length, 0, `MV-DOC-149 audit must pass with 0 errors: ${JSON.stringify(errors)}`);

  const outZip = await JSZip.loadAsync(result.bytes);
  const outXml = await outZip.file('word/document.xml')!.async('string');
  const paragraphs = (outXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? []).map((p) =>
    (p.match(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g) ?? [])
      .map((t) => t.replace(/<[^>]+>/g, ''))
      .join('')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
  );
  const fullOut = paragraphs.join('\n');

  // 1) Sem ">" de fechamento: Sílvia Miranda tarjada integralmente
  assert.ok(!fullOut.includes('Sílvia Miranda'), 'Unclosed <email name Sílvia Miranda must be redacted');
  assert.ok(!fullOut.includes('silvia@exemplo.com'), 'Unclosed email address must be redacted');

  // 2) Nome civil inteiramente em minúsculas antes de <email>: carmen gonçalves tarjado
  assert.ok(!fullOut.includes('carmen gonçalves'), 'All-lowercase civil name carmen gonçalves must be redacted');
  assert.ok(!fullOut.includes('carmen@exemplo.com'), 'carmen email must be redacted');

  // 3) Caixa institucional entre aspas preservada 100% intacta (zero falso positivo de Identidade Discente)
  assert.ok(
    fullOut.includes('"Curso de Aperfeiçoamento Ed. Relações Étnico-Raciais"'),
    'Institutional mailbox display name must remain completely intact'
  );
  assert.ok(
    !fullOut.includes(`"Curso de Aperfeiçoamento ${discenteTag}`),
    'Institutional mailbox must never be partially redacted as Discente'
  );

  // 4) Assinatura/primeiro nome discente após "Um grande abraço!" tarjada como Identidade Discente
  assert.ok(!fullOut.includes('Daisy Oliveira'), 'Discente sender Daisy Oliveira must be redacted');
  assert.ok(!/\bDaisy\b/.test(fullOut), 'Discente closing signature Daisy must be redacted');
  const daisyLineIdx = paragraphs.findIndex((p) => p.trim() === 'Um grande abraço!');
  assert.ok(daisyLineIdx >= 0, 'Closing formula Um grande abraço! must be preserved');
  assert.equal(
    paragraphs[daisyLineIdx + 1]?.trim(),
    discenteTag,
    'Paragraph immediately after Um grande abraço! (skipping empty <w:p/>) must be replaced with Discente tag'
  );

  // 5) Preservações obrigatórias: assinatura institucional e docentes preservados (Nilma / Prof. Rodrigo)
  assert.ok(
    fullOut.includes('Coordenação do Programa Ações Afirmativas'),
    'Institutional closing signature must be preserved'
  );
  assert.ok(fullOut.includes('Nilma Lino Gomes'), 'Preserved docente sender Nilma Lino Gomes must be preserved');
  assert.ok(
    paragraphs.some((p) => p.trim() === 'Nilma'),
    'Preserved docente first-name signature Nilma after Um grande abraço! must remain preserved'
  );
  assert.ok(
    paragraphs.some((p) => p.trim() === 'Prof. Rodrigo Ednilson de Jesus'),
    'Docente signature with Prof. title must remain preserved'
  );
});

test('MV-DOC-166 XLSX audit: embedded PNG image/drawing stripping + EMBEDDED_MEDIA_LEAK gate + numeric grades sheet (1..40, no Nome column) with B46:B48 Obs.: discente footnote list and Coordenação control', async () => {
  const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;

  // 1) Testes unitários diretos de redactNominalDiscenteListSegment e regra inline em applyPublicDiscenteFreeTextPostRules
  const seg1 = 'Aurea Carolina, Camila da Silva, Gabriela Nunes, João Paulo, Rogério Thiago';
  assert.equal(
    redactNominalDiscenteListSegment(seg1, discenteTag),
    `${discenteTag}, ${discenteTag}, ${discenteTag}, ${discenteTag}, ${discenteTag}`,
    'All 5 names on footnote line 1 must be replaced cleanly'
  );

  const seg2 =
    'Thalita Rodrigues, Vilmar Pereira, Wilimar Junior além de Cláudia Elisabeth (espanhol),';
  assert.equal(
    redactNominalDiscenteListSegment(seg2, discenteTag),
    `${discenteTag}, ${discenteTag}, ${discenteTag} além de ${discenteTag} (espanhol),`,
    'All 4 names on footnote line 2 must be replaced while preserving "além de" and "(espanhol),"'
  );

  const inlineObs =
    'Obs.: 8 Alunos aprovados no exame de proficiência em inglês, durante a realização do curso: Aurea Carolina, Camila da Silva além de Cláudia Elisabeth (espanhol).';
  assert.equal(
    applyPublicDiscenteFreeTextPostRules(inlineObs, discenteTag),
    `Obs.: 8 Alunos aprovados no exame de proficiência em inglês, durante a realização do curso: ${discenteTag}, ${discenteTag} além de ${discenteTag} (espanhol).`,
    'Inline Obs.: trigger followed by names after ":" must redact names and preserve statement/qualifiers'
  );

  const institutionalNote = 'Coordenação: Nilma Lino Gomes, Rodrigo Ednilson de Jesus';
  assert.equal(
    applyPublicDiscenteFreeTextPostRules(institutionalNote, discenteTag),
    institutionalNote,
    'Institutional Coordenação note must never be redacted as Discente'
  );

  // 2) Cenário completo MV-DOC-166 em planilha .xlsx:
  //    - Alunos numerados 1..40 sem coluna nominal textual (colunas B:E vazias)
  //    - Imagem PNG escaneada embutida (xl/media/image1.png + xl/drawings/drawing1.xml) ancorada em B1:E45
  //    - Notas/frequências em F:G e rodapé nominal de discentes em B46:B48
  const wb = createExcelWorkbook();
  const ws = wb.addWorksheet('Plan1');
  ws.getCell('A3').value = 'Nº';
  ws.getCell('F3').value = 'Nota Final';
  ws.getCell('G3').value = 'Frequência';

  for (let i = 1; i <= 40; i++) {
    const r = i + 3; // A4:A43
    ws.getCell(`A${r}`).value = i;
    ws.getCell(`F${r}`).value = 8.75;
    ws.getCell(`G${r}`).value = '95%';
  }

  // Anexa imagem PNG embutida sobre B1:E45 (simulando recorte escaneado de nomes de discentes)
  const imageId = wb.addImage({
    base64: Buffer.from(TINY_PNG_BYTES).toString('base64'),
    extension: 'png',
  });
  ws.addImage(imageId, 'B1:E45');

  // Rodapé de observação (B46 gatilho + B47:B48 com 9 nomes discentes)
  ws.getCell('B46').value =
    'Obs.: 8 Alunos aprovados no exame de proficiência em inglês, durante a realização do curso:';
  ws.getCell('B47').value = seg1;
  ws.getCell('B48').value = seg2;

  // Controle negativo institucional logo abaixo
  ws.getCell('B50').value = 'Coordenação: Nilma Lino Gomes, Rodrigo Ednilson de Jesus';

  const inputRawBuf = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  const inputBytes = new Uint8Array(inputRawBuf);

  // Confirma que a planilha de entrada realmente contém xl/media/* e xl/drawings/*
  const inputZip = await JSZip.loadAsync(inputBytes);
  const inputEntries = Object.keys(inputZip.files);
  assert.ok(
    inputEntries.some((p) => /^xl\/media\//i.test(p)),
    'Input XLSX fixture must include xl/media/image1.png'
  );
  assert.ok(
    inputEntries.some((p) => /^xl\/drawings\//i.test(p)),
    'Input XLSX fixture must include xl/drawings/drawing1.xml'
  );

  // Gate bloqueante: auditar o pacote não higienizado em PUBLICO_ANONIMIZADO DEVE falhar com EMBEDDED_MEDIA_LEAK
  const unredactedAudit = await auditRedactedXlsx(inputRawBuf, {
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsCount: 0,
    removedHyperlinksCount: 0,
    knownHandles: new Set(),
    preserveInstitutionalPhones: true,
    suggestedFileName: 'MV-DOC-166_PUBLICO_ANONIMIZADO.xlsx',
    preservedDocenteSet: new Set(),
  });
  assert.equal(
    unredactedAudit.passed,
    false,
    'auditRedactedXlsx must block public export when xl/media or xl/drawings remain'
  );
  assert.ok(
    unredactedAudit.issues.some((i) => i.severity === 'error' && i.rule === 'EMBEDDED_MEDIA_LEAK'),
    'Blocking gate must emit EMBEDDED_MEDIA_LEAK error'
  );

  // Executa o tarjamento público completo
  const result = await redactMemoriaVivaXlsx(inputBytes, 'MV-DOC-166_Notas_Ingles.xlsx', {
    profile: 'PUBLICO_ANONIMIZADO',
    style: 'LEGAL_TAG',
  });

  assert.equal(
    result.audit.passed,
    true,
    `MV-DOC-166 audit must pass with 0 errors: ${JSON.stringify(result.audit.issues)}`
  );
  assert.ok(
    result.audit.issues.some(
      (i) => i.severity === 'warning' && i.rule === 'EMBEDDED_MEDIA_STRIPPED'
    ),
    'Audit report must record EMBEDDED_MEDIA_STRIPPED informative warning'
  );
  assert.equal(
    result.audit.redactedCellsCount,
    3,
    `Expected 3 redacted cells (B47, B48, and stripped-image traceability cell), got ${result.audit.redactedCellsCount}`
  );
  assert.ok(result.bytes, 'Redacted XLSX bytes must be produced');

  // Inspeção binária do ZIP de saída: ZERO xl/media/*, ZERO xl/drawings/*, ZERO <drawing/> e OOXML 100% válido
  const outZip = await JSZip.loadAsync(result.bytes!);
  const outEntries = Object.keys(outZip.files).filter((p) => !outZip.files[p].dir);
  assert.equal(
    outEntries.some((p) => /^xl\/(?:media|drawings)\//i.test(p)),
    false,
    `Output XLSX must have ZERO xl/media/* or xl/drawings/* entries, found: ${outEntries.filter((p) => /^xl\/(?:media|drawings)\//i.test(p)).join(', ')}`
  );

  const sheet1Xml = await outZip.file('xl/worksheets/sheet1.xml')!.async('string');
  assert.equal(
    /<(?:legacy)?drawing\b/i.test(sheet1Xml),
    false,
    'xl/worksheets/sheet1.xml must not retain <drawing> or <legacyDrawing> references'
  );

  const sheet1Rels = outZip.file('xl/worksheets/_rels/sheet1.xml.rels');
  if (sheet1Rels) {
    const relsText = await sheet1Rels.async('string');
    assert.equal(
      /drawings\/|\/drawing"|\/vmlDrawing"/i.test(relsText),
      false,
      'sheet1.xml.rels must not retain drawing relationships'
    );
  }

  const contentTypesXml = await outZip.file('[Content_Types].xml')!.async('string');
  assert.equal(
    /\/xl\/drawings\//i.test(contentTypesXml),
    false,
    '[Content_Types].xml must not retain orphan /xl/drawings/ overrides'
  );

  const ooxmlIssues = await auditXlsxOoxmlIntegrity(outZip);
  assert.equal(
    ooxmlIssues.length,
    0,
    `Output XLSX after media stripping must pass 100% OOXML integrity: ${JSON.stringify(ooxmlIssues)}`
  );

  // Releitura integral no ExcelJS sem erros
  const outWb = createExcelWorkbook();
  await outWb.xlsx.load(result.bytes!);
  const outWs = outWb.getWorksheet('Plan1')!;
  assert.equal(
    outWs.getImages().length,
    0,
    'Reloaded worksheet must contain 0 embedded images'
  );

  // Nota de rastreabilidade gravada na célula-âncora livre (B1)
  const anchorNote = String(outWs.getCell('B1').value ?? '');
  assert.ok(
    anchorNote.includes(discenteTag),
    `Stripped image anchor cell B1 must record traceability tag, got "${anchorNote}"`
  );

  // Enunciado da observação B46 preservado intacto
  assert.equal(
    outWs.getCell('B46').value,
    'Obs.: 8 Alunos aprovados no exame de proficiência em inglês, durante a realização do curso:',
    'Obs.: introductory statement in B46 must remain completely intact'
  );

  // Todos os 9 nomes em B47:B48 substituídos por Identidade Discente (0 vazamentos)
  const outB47 = String(outWs.getCell('B47').value ?? '');
  const outB48 = String(outWs.getCell('B48').value ?? '');
  assert.equal(
    outB47,
    `${discenteTag}, ${discenteTag}, ${discenteTag}, ${discenteTag}, ${discenteTag}`,
    'Row B47 must have all 5 discente names redacted'
  );
  assert.equal(
    outB48,
    `${discenteTag}, ${discenteTag}, ${discenteTag} além de ${discenteTag} (espanhol),`,
    'Row B48 must have all 4 discente names redacted while preserving "além de" and "(espanhol),"'
  );

  const leakedNames = [
    'Aurea', 'Carolina', 'Camila', 'Silva', 'Gabriela', 'Nunes',
    'João', 'Paulo', 'Rogério', 'Thiago', 'Thalita', 'Rodrigues',
    'Vilmar', 'Pereira', 'Wilimar', 'Junior', 'Cláudia', 'Elisabeth',
  ];
  const combinedFootnotes = `${outB47}\n${outB48}`;
  for (const token of leakedNames) {
    assert.ok(!combinedFootnotes.includes(token), `Discente name token "${token}" must not leak`);
  }

  // Notas e frequências 1..40 preservadas intactas
  assert.equal(outWs.getCell('A4').value, 1, 'First student index 1 preserved');
  assert.equal(outWs.getCell('A43').value, 40, 'Last student index 40 preserved');
  assert.equal(outWs.getCell('F43').value, 8.75, 'Grades preserved');
  assert.equal(outWs.getCell('G43').value, '95%', 'Attendance preserved');

  // Controle institucional preservado intacto (zero falso positivo em Coordenação)
  assert.equal(
    outWs.getCell('B50').value,
    'Coordenação: Nilma Lino Gomes, Rodrigo Ednilson de Jesus',
    'Coordenação institutional note must not suffer false positives'
  );

  // Certidão Técnica PDF deve contabilizar exatamente as 10 etiquetas (9 nomes em B47:B48 + 1 nota da imagem removida em B1)
  const pdfResult = await exportRedactedToPdf(result.bytes!, result.suggestedFileName, {
    originalFileName: 'MV-DOC-166_Notas_Ingles.xlsx',
    sourceFormat: 'xlsx',
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsOrItems: result.audit.redactedCellsCount,
    sourceRedactedSha256: result.audit.sha256,
    includeAuditCertificatePage: true,
  });
  assert.equal(
    pdfResult.redactedTagsCount,
    10,
    `PDF Certificate tag counter must reflect all 10 redacted tags (9 footnote names + 1 stripped image note), got ${pdfResult.redactedTagsCount}`
  );
});








