import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  auditRedactedXlsx,
  createExcelWorkbook,
  redactMemoriaVivaXlsx,
} from './memoriaVivaXlsxRedactor';

test('A11 XLSX: limpa comentarios, validacao literal e hyperlink com parametro sensivel', async () => {
  const wb = createExcelWorkbook();
  const ws = wb.addWorksheet('Registros');
  ws.addRow(['Link', 'Status']);
  ws.addRow([
    {
      text: 'Abrir ficha',
      hyperlink: 'https://sistema.exemplo.org/ficha?cpf=529.982.247-25&nome=Joana',
    },
    'Aprovado',
  ]);
  ws.getCell('B2').note = 'Nota interna: 529.982.247-25';
  ws.getCell('B2').dataValidation = {
    type: 'list',
    allowBlank: true,
    formulae: ['"Joana Pereira,Carlos Souza"'],
  };

  const rawBuf = await wb.xlsx.writeBuffer();
  const res = await redactMemoriaVivaXlsx(new Uint8Array(rawBuf), 'a11_clean.xlsx', {
    profile: 'PUBLICO_ANONIMIZADO',
  });

  assert.equal(res.audit.passed, true, JSON.stringify(res.audit.issues));

  const outZip = await JSZip.loadAsync(res.bytes!);
  const commentEntries = Object.keys(outZip.files).filter((k) =>
    /^xl\/(?:comments|threadedComments|persons)/i.test(k)
  );
  assert.equal(commentEntries.length, 0, 'comentarios devem ser removidos');

  for (const [name, entry] of Object.entries(outZip.files)) {
    if (entry.dir || !/\.(xml|rels)$/i.test(name)) continue;
    const xml = await entry.async('string');
    assert.ok(!xml.includes('529.982.247-25'), `CPF vazou em ${name}`);
    assert.ok(!xml.includes('Joana Pereira'), `lista literal vazou em ${name}`);
  }
});

test('A11 XLSX: aba oculta bloqueia copia publica (XLSX_HIDDEN_SHEET_LEAK)', async () => {
  const wb = createExcelWorkbook();
  const ws1 = wb.addWorksheet('Resumo_Publico');
  ws1.addRow(['Item', 'Valor']);
  ws1.addRow(['Total', 10]);

  const wsHidden = wb.addWorksheet('Controle_Oculto', { state: 'hidden' });
  wsHidden.addRow(['Nota']);
  wsHidden.addRow(['Controle interno']);

  const rawBuf = await wb.xlsx.writeBuffer();
  const res = await redactMemoriaVivaXlsx(new Uint8Array(rawBuf), 'a11_hidden.xlsx', {
    profile: 'PUBLICO_ANONIMIZADO',
  });

  const rules = res.audit.issues.filter((i) => i.severity === 'error').map((i) => i.rule);
  assert.equal(res.audit.passed, false);
  assert.ok(rules.includes('XLSX_HIDDEN_SHEET_LEAK'));
});

test('A11 XLSX: portoes bloqueiam comentarios, objetos, miniatura, custom.xml, definedName, validacao e link sensivel', async () => {
  const wb = createExcelWorkbook();
  const ws = wb.addWorksheet('Dados');
  ws.addRow(['Coluna', 'Valor']);
  ws.addRow(['Teste', 1]);
  const baseRes = await redactMemoriaVivaXlsx(
    new Uint8Array(await wb.xlsx.writeBuffer()),
    'a11_base.xlsx',
    { profile: 'PUBLICO_ANONIMIZADO' }
  );

  const zip = await JSZip.loadAsync(baseRes.bytes!);
  zip.file(
    'xl/comments1.xml',
    '<?xml version="1.0" encoding="UTF-8"?><comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>A</author></authors><commentList/></comments>'
  );
  zip.file('xl/embeddings/oleObject1.bin', new Uint8Array([1, 2]));
  zip.file('docProps/thumbnail.jpeg', new Uint8Array([1, 2]));
  zip.file(
    'docProps/custom.xml',
    '<?xml version="1.0" encoding="UTF-8"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"><property name="Autor"><vt:lpwstr xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">Fulano</vt:lpwstr></property></Properties>'
  );

  const wbXml = await zip.file('xl/workbook.xml')!.async('string');
  zip.file(
    'xl/workbook.xml',
    wbXml.replace(
      '</workbook>',
      '<definedNames><definedName name="Segredo">"Joana"</definedName></definedNames></workbook>'
    )
  );

  const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  zip.file(
    'xl/worksheets/sheet1.xml',
    sheetXml.replace(
      '</worksheet>',
      '<dataValidations count="1"><dataValidation type="list" sqref="B2"><formula1>"Joana,Carlos"</formula1></dataValidation></dataValidations></worksheet>'
    )
  );

  zip.file(
    'xl/worksheets/_rels/sheet1.xml.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://exemplo.org/f?cpf=529.982.247-25" TargetMode="External"/></Relationships>'
  );

  const tamperedBuf = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  const audit = await auditRedactedXlsx(tamperedBuf, {
    profile: 'PUBLICO_ANONIMIZADO',
    redactedCellsCount: 1,
    removedHyperlinksCount: 0,
    nonEmptyCellsBefore: 4,
    knownHandles: new Set<string>(),
    preserveInstitutionalPhones: true,
    suggestedFileName: 'a11_tampered_publico_anonimizado.xlsx',
    preservedDocenteSet: new Set<string>(),
  });

  const rules = audit.issues.filter((i) => i.severity === 'error').map((i) => i.rule);
  assert.equal(audit.passed, false);
  for (const expected of [
    'XLSX_COMMENTS_LEAK',
    'XLSX_EMBEDDED_OBJECT_LEAK',
    'XLSX_THUMBNAIL_LEAK',
    'XLSX_CUSTOM_PROPS_LEAK',
    'XLSX_DEFINED_NAME_LEAK',
    'XLSX_DATA_VALIDATION_LEAK',
    'XLSX_SENSITIVE_HYPERLINK_LEAK',
  ]) {
    assert.ok(rules.includes(expected), `esperava regra ${expected}, veio: ${rules.join(', ')}`);
  }
});
