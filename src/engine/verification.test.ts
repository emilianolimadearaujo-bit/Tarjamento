import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  analyzeDocument,
  applyRedactionsToText,
  formatReplacement,
} from './detector';
import {
  buildRedactedFileName,
  exportRedactedDocument,
  parseDocumentBytes,
} from './office';
import { verifyRedactedArtifact } from './verification';
import { redactMemoriaVivaXlsx } from '../utils/memoriaVivaXlsxRedactor';
import {
  LEGAL_REDACTION_CATALOG,
  UI_LEGAL_NOTICES,
  fixSummaryLattesFormula,
} from '../utils/legalRedactionCatalog';

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

async function buildMemoriaVivaAuditXlsx(): Promise<Uint8Array> {
  const zip = new JSZip();
  const sharedStrings: string[] = [];
  const addSst = (val: string): number => {
    const idx = sharedStrings.indexOf(val);
    if (idx >= 0) return idx;
    sharedStrings.push(val);
    return sharedStrings.length - 1;
  };

  interface SheetSpec {
    name: string;
    rows: string[][];
    hyperlinks?: Array<{ ref: string; url: string }>;
  }

  const sheets: SheetSpec[] = [
    {
      name: '0_INSTRUCOES_E_RESUMO',
      rows: [
        ['Campo', 'Descricao'],
        ['Projeto', 'Projeto Memória Viva — Diretório Operacional'],
        ['Aviso', 'NÃO PUBLICAR NEM MISTURAR COM A PLANILHA MESTRE'],
        [
          'Nota_LGPD',
          'Este arquivo contém endereço residencial, e-mails, telefones e vínculos acadêmicos protegidos pela LGPD.',
        ],
      ],
    },
    {
      name: '1_Alunos_Afirmacao_na_Pos',
      rows: [
        ['ID', 'Nome_Completo', 'Email_1', 'Portal_Lattes_CNPq', 'Observacoes'],
        [
          'PAA-AP-023',
          'Marliceia Gonzaga Pereira',
          'marliceiagonzaga@yahoo.com.br',
          'https://lattes.cnpq.br/',
          "Corrigido typo no prefixo 'marliceiagonzaga' conforme ficha original.",
        ],
        [
          'PAA-AP-119',
          'Camila Moreira Silva Lima',
          'camilamoreirasl@gmail.com',
          'https://lattes.cnpq.br/',
          "Normalizado de 'camilamoreirasl' na planilha de 2016.",
        ],
      ],
    },
    {
      name: '2_Cursistas_UNIAFRO_2009',
      rows: [
        [
          'ID',
          'Nome_Cursista',
          'Email_Pessoal',
          'Status_Veracidade_Email',
          'Telefone_1',
          'Telefone_2',
          'Link_Lattes_CNPq',
          'Observacoes',
        ],
        [
          'PAA-U09-001',
          'Maria Jose da Silva',
          'maria.silva@gmail',
          '[X] Erro de domínio na fonte (@gmail)',
          '88776655',
          '353559812',
          'Ver Lattes',
          "Telefone anotado como '353559812' na lista impressa; também citado cleidemeloufv",
        ],
        [
          'PAA-U09-005',
          'Cleide Melo Souza',
          'cleidemeloufv@hotmail.com',
          '[OK] Domínio válido',
          '98765-4321 / 8877-6655',
          '(31) 3223-816',
          'Perfil Escavador',
          'Perfil Escavador 11706371; tel. institucional SME (31) 3535-9414; menção a Paulo Henrique Maia Melgaço',
        ],
      ],
      hyperlinks: [
        { ref: 'G2', url: 'http://lattes.cnpq.br/1234567890123456' },
        { ref: 'G3', url: 'https://www.escavador.com/sobre/11706371/cleide-melo' },
      ],
    },
    {
      name: '4_Docentes_e_Coordenacao_Ref',
      rows: [
        ['ID', 'Nome_Docente', 'Status_Veracidade_Email', 'Telefone_Contato', 'Link_Lattes'],
        [
          'PAA-DOC-04',
          'Helena Maria Rodrigues',
          '[OK] Institucional (@fae.ufmg.br)',
          '(31) 3223-816',
          'Lattes Docente',
        ],
      ],
      hyperlinks: [
        { ref: 'E2', url: 'http://lattes.cnpq.br/9999888877776666' },
      ],
    },
    {
      name: '5_Emails_Sem_Nome_e_Inst',
      rows: [
        ['ID', 'Email', 'Observacao', 'Fonte_Drive'],
        [
          'PAA-EM-07',
          'equidade@ufmg.br',
          'Contato institucional do Programa Equidade na Pós-Graduação',
          'Convite-Oficina_2015.docx; Relatorio MEC 2006',
        ],
      ],
    },
    {
      name: '6_Listas_Copia_Rapida_Cco',
      rows: [
        ['Grupo_Destinatarios', 'Lista_Limpa_Para_Colar'],
        [
          'Lote 1 — Cursistas',
          'maria.silva@gmail.com; cleidemeloufv@hotmail.com; carlos@ufmg.br',
        ],
      ],
    },
    {
      name: '7_Auditoria_Emails_e_Provedores',
      rows: [
        ['Item', 'Situacao_2026'],
        [
          'Domínios externos',
          'Contas pessoais migradas (não são @fae.ufmg.br) para revisão posterior.',
        ],
        [
          'Anomalias telefônicas',
          "Registros com dígitos faltantes/extras: '353559812' e '31 3223-816'.",
        ],
      ],
    },
  ];

  const wbSheetsXml: string[] = [];
  const wbRelsXml: string[] = [];

  sheets.forEach((sheet, idx) => {
    const sheetNum = idx + 1;
    wbSheetsXml.push(
      `<sheet name="${xmlEscape(sheet.name)}" sheetId="${sheetNum}" r:id="rId${sheetNum}"/>`
    );
    wbRelsXml.push(
      `<Relationship Id="rId${sheetNum}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`
    );

    const rowsXml = sheet.rows
      .map((row, rIdx) => {
        const cellsXml = row
          .map((val, cIdx) => {
            const ref = `${colLetter(cIdx)}${rIdx + 1}`;
            const sstIdx = addSst(val);
            return `<c r="${ref}" t="s"><v>${sstIdx}</v></c>`;
          })
          .join('');
        return `<row r="${rIdx + 1}">${cellsXml}</row>`;
      })
      .join('');

    let hyperlinksXml = '';
    if (sheet.hyperlinks && sheet.hyperlinks.length > 0) {
      const hlTags: string[] = [];
      const relTags: string[] = [];
      sheet.hyperlinks.forEach((hl, hlIdx) => {
        const rId = `rId${hlIdx + 1}`;
        hlTags.push(`<hyperlink ref="${hl.ref}" r:id="${rId}"/>`);
        relTags.push(
          `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscape(hl.url)}" TargetMode="External"/>`
        );
      });
      hyperlinksXml = `<hyperlinks>${hlTags.join('')}</hyperlinks>`;
      zip.file(
        `xl/worksheets/_rels/sheet${sheetNum}.xml.rels`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTags.join('')}</Relationships>`
      );
    }

    zip.file(
      `xl/worksheets/sheet${sheetNum}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheetData>${rowsXml}</sheetData>
        ${hyperlinksXml}
      </worksheet>`
    );
  });

  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
      ${sharedStrings.map((s) => `<si><t>${xmlEscape(s)}</t></si>`).join('')}
    </sst>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets>${wbSheetsXml.join('')}</sheets>
    </workbook>`
  );

  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRelsXml.join('')}</Relationships>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:creator>Pesquisador Original</dc:creator>
      <cp:lastModifiedBy>Pesquisador Original</cp:lastModifiedBy>
    </cp:coreProperties>`
  );

  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

test('Canonical ASCII filename strips RESTRITO_ prefixes, accents, spaces, and applies profile-specific suffix', () => {
  assert.equal(
    buildRedactedFileName('RESTRITO_Diretório Contatos (1)_tarjado (2).xlsx'),
    'Diretorio_Contatos_tarjado.xlsx'
  );
  assert.equal(
    buildRedactedFileName('RESTRITO_Diretório Contatos (1).xlsx', 'memoria_viva_interno'),
    'Diretorio_Contatos_tarjado_interno.xlsx'
  );
  assert.equal(
    buildRedactedFileName('RESTRITO_Diretório Contatos (1).xlsx', 'memoria_viva_publico'),
    'Diretorio_Contatos_publico_anonimizado.xlsx'
  );
  assert.equal(
    buildRedactedFileName('CONFIDENCIAL - Planilha Alunos 2009.xlsx'),
    'Planilha_Alunos_2009_tarjado.xlsx'
  );
});

test('Constant-length bar redaction eliminates side-channel length leakage', () => {
  const shortBar = formatReplacement(
    { category: 'contact', matchedText: '88776655', pseudonymTag: '[CONTATO-01]' },
    'bar'
  );
  const longBar = formatReplacement(
    {
      category: 'contact',
      matchedText: 'maria.silva.pesquisadora.extensa@universidade.edu.br',
      pseudonymTag: '[CONTATO-02]',
    },
    'bar'
  );
  assert.equal(shortBar, '████████████');
  assert.equal(longBar, '████████████');
  assert.equal(shortBar.length, longBar.length);
});

test('Audit #2 Memória Viva PUBLICO_ANONIMIZADO: closes all 9 remaining defects with 0 errors and clean XML', async () => {
  const inputBytes = await buildMemoriaVivaAuditXlsx();
  const doc = await parseDocumentBytes(
    inputBytes,
    'RESTRITO_Diretorio_Contatos_PAA_2026 (1).xlsx'
  );
  const findings = analyzeDocument(doc, 'memoria_viva_publico', [], [], {
    preserveInstitutionalPhones: true,
  });

  const inSheet = (name: string) => findings.filter((f) => f.sectionTitle === name);

  // 1. Sheet 0 (Nota LGPD): 0 false positives
  assert.equal(inSheet('0_INSTRUCOES_E_RESUMO').length, 0);

  // 2. Sheet 1 (Passada 2 handles + Portal_Lattes_CNPq protection)
  const s1Approved = inSheet('1_Alunos_Afirmacao_na_Pos')
    .filter((f) => f.approved)
    .map((f) => f.matchedText);
  assert.ok(s1Approved.includes('Marliceia Gonzaga Pereira'), 'Student name redacted in PUBLICO');
  assert.ok(s1Approved.includes('marliceiagonzaga'), 'Passada 2 caught un-@ handle marliceiagonzaga');
  assert.ok(s1Approved.includes('camilamoreirasl'), 'Passada 2 caught un-@ handle camilamoreirasl');
  assert.ok(
    !s1Approved.some((t) => t.includes('https://lattes.cnpq.br/')),
    'Generic Portal_Lattes_CNPq URL must NOT be redacted'
  );

  // 3. Sheet 2 (Protected Status_Veracidade_Email, anomalous 9-digit & DDD+7 phones, Escavador ID protection, institutional SME phone, Passada 2 cleidemeloufv)
  const s2Findings = inSheet('2_Cursistas_UNIAFRO_2009');
  const s2Approved = s2Findings.filter((f) => f.approved).map((f) => f.matchedText);

  assert.ok(!s2Approved.some((t) => t.includes('Erro de domínio')), 'Status_Veracidade_Email must stay intact');
  assert.ok(s2Approved.includes('88776655'), '8-digit historical mobile redacted');
  assert.ok(s2Approved.includes('353559812'), 'Anomalous 9-digit phone starting with 3 redacted');
  assert.ok(s2Approved.includes('cleidemeloufv'), 'Passada 2 caught cleidemeloufv handle');
  assert.ok(s2Approved.includes('Ver Lattes'), 'Student Lattes link cell redacted in PUBLICO');
  assert.ok(s2Approved.includes('Perfil Escavador'), 'Student Escavador link cell redacted in PUBLICO');
  assert.ok(!s2Approved.some((t) => t.includes('11706371')), 'Escavador ID 11706371 must NOT be redacted as phone');
  assert.ok(!s2Approved.some((t) => t.includes('Melgaço')), 'Proper noun Melgaço must NOT be corrupted');

  const smePhone = s2Findings.find((f) => f.matchedText.includes('3535-9414'));
  assert.ok(smePhone, 'Institutional SME phone surfaced for human check');
  assert.equal(smePhone.confidence, 'média');
  assert.equal(smePhone.approved, false, 'Institutional SME phone preserved when option is checked');

  // Verify unchecking preserveInstitutionalPhones auto-approves the SME phone
  const findingsNoPreserve = analyzeDocument(doc, 'memoria_viva_publico', [], [], {
    preserveInstitutionalPhones: false,
  });
  const smePhoneStrict = findingsNoPreserve.find((f) => f.matchedText.includes('3535-9414'));
  assert.ok(smePhoneStrict && smePhoneStrict.approved, 'SME phone redacted when preserveInstitutionalPhones is false');

  // 4. Sheet 4 (Docentes: Status_Veracidade_Email, faculty name & Lattes preserved 100%; ONLY personal phone redacted)
  const s4Findings = inSheet('4_Docentes_e_Coordenacao_Ref');
  assert.ok(
    !s4Findings.some((f) => f.approved && f.matchedText.includes('Institucional')),
    'Docentes Status_Veracidade_Email must stay intact'
  );
  assert.ok(
    !s4Findings.some((f) => f.matchedText === 'Helena Maria Rodrigues'),
    'Faculty name on Aba 4 is preserved without redaction in Memória Viva profiles'
  );
  assert.ok(
    !s4Findings.some((f) => f.matchedText === 'Lattes Docente'),
    'Faculty Lattes link on Aba 4 is preserved without redaction in Memória Viva profiles'
  );
  const facultyPhone = s4Findings.find((f) => f.matchedText === '(31) 3223-816');
  assert.ok(facultyPhone && facultyPhone.approved, 'Faculty anomalous DDD+7 phone redacted');

  // 5. Sheet 5 (Programa Equidade & Fonte_Drive protected despite equidade@ufmg.br!)
  const s5Findings = inSheet('5_Emails_Sem_Nome_e_Inst');
  assert.ok(
    s5Findings.some((f) => f.matchedText === 'equidade@ufmg.br' && f.approved),
    'Email cell redacted'
  );
  assert.ok(
    !s5Findings.some((f) => f.matchedText.toLowerCase() === 'equidade'),
    'STOP_HANDLES + Proper Noun guard must protect "Programa Equidade na Pós-Graduação"'
  );
  assert.ok(
    !s5Findings.some((f) => f.matchedText.includes('Convite-Oficina_2015.docx')),
    'Fonte_Drive archival reference intact'
  );

  // 6. Sheet 6 (Listas Cco replaced with clean LGPD tag)
  const s6Findings = inSheet('6_Listas_Copia_Rapida_Cco');
  const s6Table = doc.sections[5].blocks[0];
  assert.equal(s6Table.kind, 'table');
  const ccoCell = s6Table.rows[1][1];
  const redactedCco = applyRedactionsToText(
    ccoCell.text,
    s6Findings.filter((f) => f.unitId === ccoCell.id),
    'bar'
  );
  assert.equal(redactedCco, LEGAL_REDACTION_CATALOG.BULK_CONTACT_LIST.cellTag);

  // 7. Sheet 7 (7_Auditoria_Emails_e_Provedores: '(não são @fae.ufmg.br)' intact, AND '353559812' & '31 3223-816' redacted!)
  const s7Findings = inSheet('7_Auditoria_Emails_e_Provedores');
  const s7Table = doc.sections[6].blocks[0];
  assert.equal(s7Table.kind, 'table');
  const domainNoteCell = s7Table.rows[1][1];
  const redactedDomainNote = applyRedactionsToText(
    domainNoteCell.text,
    s7Findings.filter((f) => f.unitId === domainNoteCell.id),
    'bar'
  );
  assert.ok(
    redactedDomainNote.includes('(não são @fae.ufmg.br)'),
    `Bare domain note must NOT be corrupted: ${redactedDomainNote}`
  );
  const anomPhonesCell = s7Table.rows[2][1];
  const redactedAnomPhones = applyRedactionsToText(
    anomPhonesCell.text,
    s7Findings.filter((f) => f.unitId === anomPhonesCell.id),
    'bar'
  );
  assert.ok(!redactedAnomPhones.includes('353559812'), 'Free-text 353559812 redacted in Sheet 7');
  assert.ok(!redactedAnomPhones.includes('31 3223-816'), 'Free-text 31 3223-816 redacted in Sheet 7');

  // 8. Export & Auto-Audit Verification Gate
  const exportedBytes = await exportRedactedDocument(
    doc,
    findings,
    'bar',
    true,
    'memoria_viva_publico'
  );
  const report = await verifyRedactedArtifact(doc, findings, exportedBytes, true, {
    preserveInstitutionalPhones: true,
    profileId: 'memoria_viva_publico',
  });

  assert.equal(report.passed, true, `Verification gate failed: ${JSON.stringify(report.issues)}`);
  assert.equal(report.compressionMethod, 'DEFLATE');
  assert.equal(report.residualPlaintextCount, 0);
  assert.equal(report.residualHyperlinkCount, 0);
  assert.ok(report.redactedCellsCount > 0);
  assert.ok(report.emptiedSharedStringsCount > 0);
  assert.equal(report.removedHyperlinksCount, 2, '2 student hyperlinks removed in PUBLICO profile');
  assert.equal(
    report.issues.filter((i) => i.severity === 'error').length,
    0,
    `Unexpected errors: ${JSON.stringify(report.issues)}`
  );

  // Confirm cover sheet derived-copy banner cleanly replaced & stripped student links in ExcelJS workbook
  const outZip = await JSZip.loadAsync(exportedBytes);
  const outParsed = await parseDocumentBytes(exportedBytes, 'out_public.xlsx');
  const coverText = JSON.stringify(outParsed.sections[0]);
  assert.ok(
    coverText.includes('CÓPIA DERIVADA ANONIMIZADA PARA ACESSO PÚBLICO'),
    'Cover sheet should include PUBLICO derived-copy notice'
  );
  assert.ok(
    !coverText.includes('NÃO PUBLICAR NEM MISTURAR'),
    'Cover sheet B2/B3 must replace restrictive warning without contradicting PUBLICO status'
  );
  const outSheet3 = await outZip.file('xl/worksheets/sheet3.xml')!.async('string');
  assert.ok(!outSheet3.includes('ref="G2"'), 'Student Lattes hyperlink G2 stripped');
  assert.ok(!outSheet3.includes('ref="G3"'), 'Student Escavador hyperlink G3 stripped');
  const outSheet4 = await outZip.file('xl/worksheets/sheet4.xml')!.async('string');
  assert.ok(outSheet4.includes('ref="E2"'), 'Faculty Lattes hyperlink E2 preserved for review');
});

test('Audit #2 Memória Viva INTERNO_SEM_CONTATOS preserves student names & links while redacting 100% of contacts', async () => {
  const inputBytes = await buildMemoriaVivaAuditXlsx();
  const doc = await parseDocumentBytes(
    inputBytes,
    'RESTRITO_Diretorio_Contatos_PAA_2026.xlsx'
  );
  const findings = analyzeDocument(doc, 'memoria_viva_interno', [], [], {
    preserveInstitutionalPhones: true,
  });

  // Student names & Lattes links must NOT be auto-redacted in INTERNO_SEM_CONTATOS
  const studentName = findings.find((f) => f.matchedText === 'Maria Jose da Silva');
  assert.ok(!studentName || !studentName.approved, 'Student name kept in INTERNO profile');

  const studentLink = findings.find((f) => f.matchedText === 'Ver Lattes');
  assert.ok(!studentLink || !studentLink.approved, 'Student Lattes link kept in INTERNO profile');

  // Contacts, incomplete emails, anomalous phones, Passada 2 handles, and Cco lists MUST be auto-redacted
  const approvedTexts = findings.filter((f) => f.approved).map((f) => f.matchedText);
  assert.ok(approvedTexts.includes('maria.silva@gmail'));
  assert.ok(approvedTexts.includes('88776655'));
  assert.ok(approvedTexts.includes('353559812'));
  assert.ok(approvedTexts.includes('marliceiagonzaga'));
  assert.ok(approvedTexts.includes('camilamoreirasl'));
  assert.ok(approvedTexts.includes('cleidemeloufv'));

  const exportedBytes = await exportRedactedDocument(
    doc,
    findings,
    'bar',
    true,
    'memoria_viva_interno'
  );
  const report = await verifyRedactedArtifact(doc, findings, exportedBytes, true, {
    preserveInstitutionalPhones: true,
    profileId: 'memoria_viva_interno',
  });

  assert.equal(report.passed, true, `INTERNO gate failed: ${JSON.stringify(report.issues)}`);
  assert.equal(report.removedHyperlinksCount, 0, 'Hyperlinks kept intact in INTERNO profile');

  const outParsedInterno = await parseDocumentBytes(exportedBytes, 'out_interno.xlsx');
  const coverInternoText = JSON.stringify(outParsedInterno.sections[0]);
  assert.ok(
    coverInternoText.includes('CÓPIA DERIVADA DE USO INTERNO CONTROLADO'),
    'Cover sheet should include INTERNO derived-copy notice'
  );
});

test('Standalone memoriaVivaXlsxRedactor schema helpers classify columns, sheets, and filenames accurately', async () => {
  const {
    isProtectedMetadataColumn,
    isBulkCcoSheet,
    isDiscenteIdentityColumn,
    isFullContactColumn,
    normalizeAsciiFilename,
  } = await import('../utils/memoriaVivaXlsxRedactor');

  assert.equal(isProtectedMetadataColumn('Status_Veracidade_Email'), true);
  assert.equal(isProtectedMetadataColumn('Fonte_Drive'), true);
  assert.equal(isProtectedMetadataColumn('Portal_Lattes_CNPq'), true);
  assert.equal(isProtectedMetadataColumn('Email_1'), false);

  assert.equal(isFullContactColumn('Email_Pessoal'), true);
  assert.equal(isFullContactColumn('Telefone_2'), true);
  assert.equal(isFullContactColumn('Lista_Limpa_Para_Colar'), true);
  assert.equal(isFullContactColumn('Status_Veracidade_Email'), false);

  assert.equal(isBulkCcoSheet('6_Listas_Copia_Rapida_Cco'), true);
  assert.equal(isDiscenteIdentityColumn('Nome_Completo'), true);
  assert.equal(isDiscenteIdentityColumn('Link_Lattes_CNPq'), true);
  assert.equal(
    normalizeAsciiFilename('RESTRITO_Diretório Contatos (1).xlsx', 'PUBLICO_ANONIMIZADO'),
    'Diretorio_Contatos_publico_anonimizado.xlsx'
  );
  assert.equal(
    normalizeAsciiFilename('RESTRITO_Diretório Contatos (1).xlsx', 'INTERNO_SEM_CONTATOS'),
    'Diretorio_Contatos_tarjado_interno.xlsx'
  );

  const inputBytes = await buildMemoriaVivaAuditXlsx();
  const resPublic = await redactMemoriaVivaXlsx(
    inputBytes,
    'RESTRITO_Diretorio_Contatos_PAA_2026 (1).xlsx',
    { profile: 'PUBLICO_ANONIMIZADO', preserveInstitutionalPhones: true }
  );
  assert.equal(resPublic.audit.passed, true, `ExcelJS standalone audit failed: ${JSON.stringify(resPublic.audit.issues)}`);
  assert.ok((resPublic.audit.nonEmptyCellsBefore ?? 0) > 0, 'nonEmptyCellsBefore tracked');
  assert.equal(
    resPublic.audit.nonEmptyCellsAfter,
    resPublic.audit.nonEmptyCellsBefore,
    'ExcelJS standalone export preserves 100% of non-empty cells'
  );
});

test('Audit #3 fixes: Bug 1 (B33/E7 zero exceptions), Bug 2 (Docentes preserved), Bug 3 (Bolsista Ford PAA intact), Bug 4 (Passada 2 names, COUNTIF freeze, legal tags, blocking gate)', async () => {
  const zip = new JSZip();
  const sharedStrings: string[] = [];
  const addSst = (val: string): number => {
    const idx = sharedStrings.indexOf(val);
    if (idx >= 0) return idx;
    sharedStrings.push(val);
    return sharedStrings.length - 1;
  };

  // Build cover sheet with B2 restrictive banner, B3 citing student name, and COUNTIF Lattes formulas
  const s1Rows = [
    `<row r="1"><c r="A1" t="s"><v>${addSst('Campo')}</v></c><c r="B1" t="s"><v>${addSst('Valor')}</v></c></row>`,
    `<row r="2"><c r="A2" t="s"><v>${addSst('Classificacao')}</v></c><c r="B2" t="s"><v>${addSst('RESTRITO — NÃO PUBLICAR NEM MISTURAR COM A PLANILHA MESTRE')}</v></c></row>`,
    `<row r="3"><c r="A3" t="s"><v>${addSst('Nota')}</v></c><c r="B3" t="s"><v>${addSst('Incluída atualização de Gleice Cardoso de Jesus e coordenação de Nilma Lino Gomes.')}</v></c></row>`,
    `<row r="12"><c r="A12" t="s"><v>${addSst('Lattes Alunos')}</v></c><c r="B12"><f>COUNTIF('1_Alunos_Afirmacao_na_Pos'!K:K,"*lattes.cnpq.br*")</f><v>6</v></c></row>`,
    `<row r="16"><c r="A16" t="s"><v>${addSst('Lattes Cursistas')}</v></c><c r="B16"><f>COUNTIF('2_Cursistas_UNIAFRO_2009'!K:K,"*lattes.cnpq.br*")</f><v>1</v></c></row>`,
    `<row r="20"><c r="A20" t="s"><v>${addSst('Lattes Bolsistas')}</v></c><c r="B20"><f>COUNTIF('3_Bolsistas_PosGrad_PAA_e_PR'!K:K,"*lattes.cnpq.br*")</f><v>14</v></c></row>`,
    `<row r="23"><c r="A23" t="s"><v>${addSst('Lattes Docentes')}</v></c><c r="B23"><f>COUNTIF('4_Docentes_e_Coordenacao_Ref'!K:K,"*lattes.cnpq.br*")</f><v>17</v></c></row>`,
  ].join('');

  const makeSimpleSheetXml = (rows: string[][]) =>
    rows
      .map((row, rIdx) => {
        const cells = row
          .map((v, cIdx) =>
            v === ''
              ? `<c r="${colLetter(cIdx)}${rIdx + 1}"/>`
              : `<c r="${colLetter(cIdx)}${rIdx + 1}" t="s"><v>${addSst(v)}</v></c>`
          )
          .join('');
        return `<row r="${rIdx + 1}">${cells}</row>`;
      })
      .join('');

  const s2Xml = makeSimpleSheetXml([
    ['ID', 'Nome_Completo', 'Categoria_Turma', 'Email_1', 'Observacoes'],
    ['PAA-U09-032', 'Suelene D. M. Louzada', 'Cursista UNIAFRO 2009', 'suelene.louzada@gmail.com', 'Conferido com Gleice Cardoso de Jesus'],
    ['PAA-U09-012', 'Gleice Cardoso de Jesus', 'Cursista UNIAFRO 2009', 'gleice@ufmg.br', 'Mistura Gleice/Sílvia na ata; ver Andreia, Lóren e Suely'],
    ['PAA-U09-015', 'Andreia Mendes Costa', 'Cursista UNIAFRO 2009', 'andreia@gmail.com', ''],
    ['PAA-U09-016', 'Lóren Ferreira Dias', 'Cursista UNIAFRO 2009', 'loren@gmail.com', ''],
    ['PAA-U09-017', 'Suely Rocha Lima', 'Cursista UNIAFRO 2009', 'suely@gmail.com', ''],
  ]);

  const s3Xml = makeSimpleSheetXml([
    ['ID', 'Nome_Completo', 'Categoria_Turma', 'Email_1', 'Email_2', 'Fonte_Drive'],
    ['PAA-BP-004', 'Beatriz Gabardo Silva', 'Bolsista Ford PAA', 'beatriz@ufpr.br', 'jeustbrito@uol.com.br', 'beatriz gabardo.doc'],
    ['PAA-BP-007', 'Lucilene Aparecida Soares', 'Bolsista IC UFPR', 'lucilene@ufpr.br', '', 'Lucilene Aparecida Soares.rtf'],
  ]);

  const s4Xml = makeSimpleSheetXml([
    ['ID', 'Nome_Completo', 'Email_1', 'Telefone_1', 'Link_Lattes_CNPq', 'Perfil_Academico_Alternativo'],
    ['PAA-DOC-01', 'Nilma Lino Gomes', 'nilma.privado@gmail.com', '31 99887-6655', 'http://lattes.cnpq.br/1111222233334444', 'https://orcid.org/0000-0001-2345-6789'],
  ]);

  const s5Xml = makeSimpleSheetXml([
    ['Item', 'Observacoes'],
    ['Auditoria', 'Conflito para Gleice e Beatriz Gabardo Silva; coordenadora Nilma Lino Gomes confirmou.'],
  ]);

  const sheetSpecs = [
    { name: '0_INSTRUCOES_E_RESUMO', rowsXml: s1Rows },
    { name: '2_Cursistas_UNIAFRO_2009', rowsXml: s2Xml },
    { name: '3_Bolsistas_PosGrad_PAA_e_PR', rowsXml: s3Xml },
    { name: '4_Docentes_e_Coordenacao_Ref', rowsXml: s4Xml },
    { name: '7_Auditoria_Emails_e_Provedores', rowsXml: s5Xml },
  ];

  const wbSheetsXml: string[] = [];
  const wbRelsXml: string[] = [];
  sheetSpecs.forEach((s, idx) => {
    const n = idx + 1;
    wbSheetsXml.push(`<sheet name="${xmlEscape(s.name)}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRelsXml.push(
      `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`
    );
    zip.file(
      `xl/worksheets/sheet${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${s.rowsXml}</sheetData></worksheet>`
    );
  });

  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((s) => `<si><t>${xmlEscape(s)}</t></si>`).join('')}</sst>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheetsXml.join('')}</sheets></workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRelsXml.join('')}</Relationships>`
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Autor Teste</dc:creator></cp:coreProperties>`
  );

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const doc = await parseDocumentBytes(bytes, 'RESTRITO_Auditoria3.xlsx');
  const findings = analyzeDocument(doc, 'memoria_viva_publico', [], [], {
    preserveInstitutionalPhones: true,
  });

  // Bug 1: Zero exceptions on B33 ('Suelene D. M. Louzada') and E7 ('jeustbrito@uol.com.br')
  const suelene = findings.find((f) => f.matchedText === 'Suelene D. M. Louzada');
  assert.ok(suelene && suelene.approved, 'Suelene D. M. Louzada with initials MUST be redacted');
  assert.equal(
    formatReplacement(suelene, 'legal'),
    LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag
  );

  const jeust = findings.find((f) => f.matchedText === 'jeustbrito@uol.com.br');
  assert.ok(jeust && jeust.approved, 'jeustbrito@uol.com.br in Email_2 MUST be redacted');
  assert.equal(
    formatReplacement(jeust, 'legal'),
    LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag
  );

  // Bug 2: Aba 4 (Docentes) preserves Nome_Completo, Link_Lattes_CNPq, Perfil_Academico_Alternativo; redacts ONLY email & phone
  const s4 = findings.filter((f) => f.sectionTitle === '4_Docentes_e_Coordenacao_Ref');
  assert.ok(!s4.some((f) => f.matchedText.includes('Nilma Lino Gomes')), 'Docente name preserved');
  assert.ok(!s4.some((f) => f.matchedText.includes('lattes.cnpq.br')), 'Docente Lattes preserved');
  assert.ok(!s4.some((f) => f.matchedText.includes('orcid.org')), 'Docente ORCID preserved');
  assert.ok(s4.some((f) => f.matchedText === 'nilma.privado@gmail.com' && f.approved), 'Docente private email redacted');
  assert.ok(s4.some((f) => f.matchedText.includes('99887-6655') && f.approved), 'Docente private phone redacted');

  // Bug 3: Categoria_Turma ("Bolsista Ford PAA", "Bolsista IC UFPR") NEVER corrupted
  const s3 = findings.filter((f) => f.sectionTitle === '3_Bolsistas_PosGrad_PAA_e_PR');
  assert.ok(!s3.some((f) => f.matchedText.includes('Ford PAA')), 'Bolsista Ford PAA must stay intact');
  assert.ok(!s3.some((f) => f.matchedText.includes('IC UFPR')), 'Bolsista IC UFPR must stay intact');

  // Bug 4: Passada 2 redacts discente names across Aba 0, Fonte_Drive, Observacoes, Aba 7 — while preserving Nilma Lino Gomes
  const s0 = findings.filter((f) => f.sectionTitle === '0_INSTRUCOES_E_RESUMO');
  assert.ok(s0.some((f) => f.matchedText === 'Gleice Cardoso de Jesus' && f.approved), 'Discente name redacted in Aba 0!B3');
  assert.ok(!s0.some((f) => f.matchedText.includes('Nilma Lino Gomes')), 'Docente name preserved in Aba 0!B3');
  assert.ok(s3.some((f) => f.matchedText.toLowerCase() === 'beatriz gabardo' && f.approved), 'Discente filename redacted in Fonte_Drive');
  assert.ok(s3.some((f) => f.matchedText === 'Lucilene Aparecida Soares' && f.approved), 'Discente full name redacted in Fonte_Drive');

  const s5 = findings.filter((f) => f.sectionTitle === '7_Auditoria_Emails_e_Provedores');
  assert.ok(s5.some((f) => f.matchedText === 'Gleice' && f.approved), 'Passada 2b catches first-name discente mention in Aba 7');
  assert.ok(s5.some((f) => f.matchedText === 'Beatriz Gabardo Silva' && f.approved), 'Passada 2 catches full discente name in Aba 7');
  assert.ok(!s5.some((f) => f.matchedText.includes('Nilma Lino Gomes')), 'Docente name preserved in Aba 7');

  // Export with legal tags & verify COUNTIF freeze + clean B2 banner + 0 XML leaks
  const exported = await exportRedactedDocument(doc, findings, 'legal', true, 'memoria_viva_publico');
  const report = await verifyRedactedArtifact(doc, findings, exported, true, {
    preserveInstitutionalPhones: true,
    profileId: 'memoria_viva_publico',
  });
  assert.equal(report.passed, true, `Audit #3 verification failed: ${JSON.stringify(report.issues)}`);

  const outZip = await JSZip.loadAsync(exported);
  const outS1 = await outZip.file('xl/worksheets/sheet1.xml')!.async('string');
  const outSst = await outZip.file('xl/sharedStrings.xml')!.async('string');
  const outParsed3 = await parseDocumentBytes(exported, 'out_audit3.xlsx');
  const outCover3Text = outParsed3.sections[0].blocks
    .flatMap((b) => (b.kind === 'table' ? b.rows.flat().map((c) => c.text) : [b.text]))
    .join('\n');

  assert.ok(
    outCover3Text.includes(UI_LEGAL_NOTICES.coverBannerPublic),
    'B2 replaced with clean PUBLICO banner'
  );
  assert.ok(!outCover3Text.includes('NÃO PUBLICAR NEM MISTURAR'), 'No contradictory NÃO PUBLICAR text in B2');
  assert.ok(/<c\b[^>]*r="B12"[^>]*><v>6<\/v><\/c>/.test(outS1), 'B12 COUNTIF Lattes frozen at 6');
  assert.ok(/<c\b[^>]*r="B16"[^>]*><v>1<\/v><\/c>/.test(outS1), 'B16 COUNTIF Lattes frozen at 1');
  assert.ok(/<c\b[^>]*r="B20"[^>]*><v>14<\/v><\/c>/.test(outS1), 'B20 COUNTIF Lattes frozen at 14');
  assert.ok(
    outS1.replace(/&apos;/g, "'").includes("COUNTIF('4_Docentes_e_Coordenacao_Ref'!K:K"),
    'B23 Docentes COUNTIF kept live as formula'
  );

  assert.ok(!outSst.includes('jeustbrito@uol.com.br'), 'jeustbrito@uol.com.br removed from sharedStrings');
  assert.ok(!outSst.includes('Suelene D. M. Louzada'), 'Suelene D. M. Louzada removed from sharedStrings');
  assert.ok(outSst.includes('Nilma Lino Gomes'), 'Nilma Lino Gomes preserved in sharedStrings');
  assert.ok(outSst.includes('Bolsista Ford PAA'), 'Bolsista Ford PAA preserved in sharedStrings');

  // Verify fixSummaryLattesFormula directly
  assert.deepEqual(
    fixSummaryLattesFormula(`COUNTIF('1_Alunos_Afirmacao_na_Pos'!K:K,"*lattes.cnpq.br*")`, '6'),
    { keepAsFormula: false, frozenValue: 6 }
  );
  assert.deepEqual(
    fixSummaryLattesFormula(`COUNTIF('4_Docentes_e_Coordenacao_Ref'!K:K,"*lattes.cnpq.br*")`, '17'),
    { keepAsFormula: true }
  );

  // Hard blocker test: if user unchecks an email or a discente name under memoria_viva_publico, verification MUST fail!
  const unapprovedFindings = findings.map((f) =>
    f.matchedText === 'jeustbrito@uol.com.br' || f.matchedText === 'Suelene D. M. Louzada'
      ? { ...f, approved: false }
      : f
  );
  const leakyExport = await exportRedactedDocument(
    doc,
    unapprovedFindings,
    'legal',
    true,
    'memoria_viva_publico'
  );
  const leakyReport = await verifyRedactedArtifact(doc, unapprovedFindings, leakyExport, true, {
    preserveInstitutionalPhones: true,
    profileId: 'memoria_viva_publico',
  });
  assert.equal(leakyReport.passed, false, 'Hard blocker MUST fail when email or discente name leaks in PUBLICO');
  assert.ok(
    leakyReport.issues.some((i) => i.rule === 'EMAIL_LEAK_XML' && i.severity === 'error'),
    'Must report EMAIL_LEAK_XML error'
  );
  assert.ok(
    leakyReport.issues.some((i) => i.rule === 'DISCENTE_NAME_LEAK_XML' && i.severity === 'error'),
    'Must report DISCENTE_NAME_LEAK_XML error'
  );
});

test('Audit #4 fixes: anywhere-Restrito filename, accent-insensitive Passada 2, sender before <email>, pasta Orientacoes, confirmed full name, homonyms in Situacao_2026, surname-tail absorption, cover A1/B4, reinforced autoaudit, and optional hideObservationsInPublic', async () => {
  // 1) Filename normalization: strip Restrito/Confidencial/Sigiloso in ANY position (including _Restrito-)
  assert.equal(
    buildRedactedFileName(
      'Gestao-2026_UFMG_MEMORIA-VIVA_Restrito-Diretorio-Contatos-Lattes-Egressos-PAA-v3_2026.xlsx',
      'memoria_viva_publico',
      'xlsx'
    ),
    'Gestao-2026_UFMG_MEMORIA-VIVA_Diretorio-Contatos-Lattes-Egressos-PAA-v3_2026_publico_anonimizado.xlsx'
  );
  assert.equal(
    buildRedactedFileName(
      'Arquivo-Confidencial_2026_Sigiloso.xlsx',
      'memoria_viva_publico',
      'xlsx'
    ),
    'Arquivo-2026_publico_anonimizado.xlsx'
  );

  const { normalizeAsciiFilename } = await import('../utils/memoriaVivaXlsxRedactor');
  assert.equal(
    normalizeAsciiFilename(
      'Gestao-2026_UFMG_MEMORIA-VIVA_Restrito-Diretorio-Contatos-Lattes-Egressos-PAA-v3_2026.xlsx',
      'PUBLICO_ANONIMIZADO'
    ),
    'Gestao-2026_UFMG_MEMORIA-VIVA_Diretorio-Contatos-Lattes-Egressos-PAA-v3_2026_publico_anonimizado.xlsx'
  );

  // 2) Build synthetic Audit #4 XLSX reproducing every reported cell & edge case
  const zip = new JSZip();
  const sharedStrings: string[] = [];
  const addSst = (val: string): number => {
    const idx = sharedStrings.indexOf(val);
    if (idx >= 0) return idx;
    sharedStrings.push(val);
    return sharedStrings.length - 1;
  };

  const makeRowsXml = (rows: string[][]) =>
    rows
      .map((row, rIdx) => {
        const cells = row
          .map((v, cIdx) =>
            v === ''
              ? `<c r="${colLetter(cIdx)}${rIdx + 1}"/>`
              : `<c r="${colLetter(cIdx)}${rIdx + 1}" t="s"><v>${addSst(v)}</v></c>`
          )
          .join('');
        return `<row r="${rIdx + 1}">${cells}</row>`;
      })
      .join('');

  const sheets = [
    {
      name: '0_INSTRUCOES_E_RESUMO',
      rows: [
        ['RESTRITO — PROJETO MEMÓRIA VIVA — DIRETÓRIO DE CONTATOS', ''],
        ['Classificação', 'NÃO PUBLICAR | ARQUIVO ÚNICO RESTRITO'],
        ['Nota de Revisão', 'Incluído registro de Patrícia A. Rezende (UFMG) e coordenação de Nilma Lino Gomes.'],
        ['Proteção de Dados (LGPD)', 'Este arquivo contém nomes históricos, e-mails e telefones pessoais. Uso restrito à equipe.'],
      ],
    },
    {
      name: '1_Alunos_Afirmacao_na_Pos',
      rows: [
        ['ID', 'Nome_Completo', 'Email_1', 'Observacoes'],
        [
          'PAA-AP-061',
          'Patrícia Almeida Rezende da Silva',
          'patricia.rezende@gmail.com',
          'Remetente: Fernanda Oliveira Prado <fernanda.alt@gmail.com>; ver pasta \'MARIANA COSTA\' em Orientações.',
        ],
        [
          'PAA-AP-161',
          'Sônia Aparecida Ferreira (homônima)',
          'sonia.ferreira@uol.com.br',
          'Menção a Patrícia A. Rezende da Silva — Sind-UTE Betim, Repositório UFMG; nota sem PII preservada.',
        ],
      ],
    },
    {
      name: '2_Cursistas_UNIAFRO_2009',
      rows: [
        ['ID', 'Nome_Completo', 'Email_1', 'Observacoes'],
        [
          'PAA-U09-025',
          'Cláudia Regina Duarte (1)',
          'claudia.duarte@yahoo.com.br',
          'Turma UNIAFRO: Sônia A. Ferreira de Betim; tel. institucional SME (31) 3535-9414.',
        ],
      ],
    },
    {
      name: '3_Bolsistas_PosGrad_PAA_e_PR',
      rows: [
        ['ID', 'Nome_Completo', 'Fonte_Drive', 'Observacoes'],
        [
          'PAA-BP-014',
          'José Antônio da Conceição',
          'jose antonio da conceicao.doc',
          'Nome completo confirmado na publicação: Robson Eduardo dos Santos Júnior (2014).',
        ],
      ],
    },
    {
      name: '4_Docentes_e_Coordenacao_Ref',
      rows: [
        ['ID', 'Nome_Completo', 'Email_1', 'Observacoes'],
        [
          'PAA-DOC-01',
          'Nilma Lino Gomes',
          'nilma.privado@gmail.com',
          'Coord. Nilma Lino Gomes <nilma.privado@gmail.com> — nota docente preservada.',
        ],
      ],
    },
    {
      name: '7_Auditoria_Emails_e_Provedores',
      rows: [
        ['Item', 'Dominio_ou_ID', 'Situacao_2026'],
        [
          'C13',
          'yahoo.com.br',
          'Rejeição em Carla Mendes Ribeiro <carla.mendes@yahoo.com.br>',
        ],
        [
          'C14',
          'homonimos',
          'Turma 4: conferir homônimas Sônia Aparecida Ferreira e Cláudia Regina Duarte.',
        ],
      ],
    },
  ];

  const wbSheetsXml: string[] = [];
  const wbRelsXml: string[] = [];
  sheets.forEach((s, idx) => {
    const n = idx + 1;
    wbSheetsXml.push(`<sheet name="${xmlEscape(s.name)}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRelsXml.push(
      `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`
    );
    zip.file(
      `xl/worksheets/sheet${n}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${makeRowsXml(s.rows)}</sheetData></worksheet>`
    );
  });

  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((s) => `<si><t>${xmlEscape(s)}</t></si>`).join('')}</sst>`
  );
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheetsXml.join('')}</sheets></workbook>`
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRelsXml.join('')}</Relationships>`
  );
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Autor Original</dc:creator></cp:coreProperties>`
  );

  const inputBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  const inputName =
    'Gestao-2026_UFMG_MEMORIA-VIVA_Restrito-Diretorio-Contatos-Lattes-Egressos-PAA-v3_2026.xlsx';
  const doc = await parseDocumentBytes(inputBytes, inputName);

  const findings = analyzeDocument(doc, 'memoria_viva_publico', [], [], {
    preserveInstitutionalPhones: true,
    hideObservationsInPublic: false,
  });
  const exported = await exportRedactedDocument(
    doc,
    findings,
    'legal',
    true,
    'memoria_viva_publico'
  );
  const outName = buildRedactedFileName(inputName, 'memoria_viva_publico', doc.format);
  const report = await verifyRedactedArtifact(doc, findings, exported, true, {
    preserveInstitutionalPhones: true,
    profileId: 'memoria_viva_publico',
    outputFileName: outName,
  });

  assert.equal(
    report.passed,
    true,
    `Audit #4 export MUST pass verification gate: ${JSON.stringify(report.issues)}`
  );

  const outZip = await JSZip.loadAsync(exported);
  const s1Xml = await outZip.file('xl/worksheets/sheet1.xml')!.async('string');
  const s2Xml = await outZip.file('xl/worksheets/sheet2.xml')!.async('string');
  const s3Xml = await outZip.file('xl/worksheets/sheet3.xml')!.async('string');
  const s4Xml = await outZip.file('xl/worksheets/sheet4.xml')!.async('string');
  const s5Xml = await outZip.file('xl/worksheets/sheet5.xml')!.async('string');
  const s6Xml = await outZip.file('xl/worksheets/sheet6.xml')!.async('string');
  const sstXml = await outZip.file('xl/sharedStrings.xml')!.async('string');
  const allSheetsText = [s1Xml, s2Xml, s3Xml, s4Xml, s5Xml, s6Xml, sstXml].join('\n');

  const outParsed4 = await parseDocumentBytes(exported, 'out_audit4.xlsx');
  const extractSectionText = (idx: number) =>
    outParsed4.sections[idx].blocks
      .flatMap((b) => (b.kind === 'table' ? b.rows.flat().map((c) => c.text) : [b.text]))
      .join('\n');
  const sec1Text = extractSectionText(0);
  const sec2Text = extractSectionText(1);
  const sec3Text = extractSectionText(2);
  const sec5Text = extractSectionText(4);

  // Cover A1 & B4 checks
  assert.ok(sec1Text.includes('PÚBLICO ANONIMIZADO — PROJETO MEMÓRIA VIVA'), 'A1 replaced RESTRITO with PÚBLICO ANONIMIZADO');
  assert.ok(!sec1Text.includes('RESTRITO —'), 'A1 has no leftover RESTRITO');
  assert.ok(sec1Text.includes(UI_LEGAL_NOTICES.coverLgpdNotePublic), 'B4 replaced with coherent public LGPD/LAI note');

  // Zero escaped student names / fragments across entire XML
  for (const forbidden of [
    'jose antonio da conceicao',
    'Fernanda Oliveira Prado',
    'Carla Mendes Ribeiro',
    'Robson Eduardo',
    'MARIANA COSTA',
    'Sônia Aparecida Ferreira',
    'Cláudia Regina Duarte',
    'Patrícia',
    'Rezende',
    'Ferreira',
  ]) {
    assert.ok(
      !allSheetsText.toLowerCase().includes(forbidden.toLowerCase()),
      `Forbidden leaked fragment "${forbidden}" found in exported XML!`
    );
  }

  // Protected institutional/geographic terms & docentes MUST remain intact
  assert.ok(sec1Text.includes('(UFMG)'), 'Aba 0 (UFMG) preserved');
  assert.ok(sec1Text.includes('Nilma Lino Gomes'), 'Docente Nilma Lino Gomes preserved on Aba 0');
  assert.ok(sec2Text.includes('Sind-UTE Betim, Repositório UFMG'), 'Institutional/geographic stopwords preserved after tail absorption');
  assert.ok(sec3Text.includes('de Betim'), 'Preposition + city "de Betim" preserved after tail absorption');
  assert.ok(sec3Text.includes('(31) 3535-9414'), 'Institutional SME phone preserved');
  assert.ok(sec5Text.includes('Nilma Lino Gomes'), 'Docente Nilma Lino Gomes preserved on Aba 4 even before <email>');
  assert.ok(!sec5Text.includes('nilma.privado@gmail.com'), 'Docente private email redacted on Aba 4');

  // 3) Negative tests for the 3 new reinforced autoaudit error rules
  const badFilenameReport = await verifyRedactedArtifact(doc, findings, exported, true, {
    preserveInstitutionalPhones: true,
    profileId: 'memoria_viva_publico',
    outputFileName: 'Gestao-2026_Restrito-Diretorio_publico_anonimizado.xlsx',
  });
  assert.equal(badFilenameReport.passed, false);
  assert.ok(badFilenameReport.issues.some((i) => i.rule === 'RESTRICTED_FILENAME' && i.severity === 'error'));

  // Inject deliberate cover A1 RESTRITO, nominal before <[OCULTADO:, and exposed surname tail into a tampered zip
  const tamperedZip = await JSZip.loadAsync(exported);
  const discenteTag = LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag;
  const contactTag = LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag;
  const tamperedSst = sstXml.replace(
    'PÚBLICO ANONIMIZADO — PROJETO MEMÓRIA VIVA',
    'RESTRITO — PROJETO MEMÓRIA VIVA'
  );
  const tamperedS6 = s6Xml.replace(
    '</sheetData>',
    `<row r="9"><c r="C9" t="inlineStr"><is><t>Enviado por Lucas Martins Pereira &lt;${xmlEscape(contactTag)}&gt;</t></is></c></row>` +
      `<row r="10"><c r="C10" t="inlineStr"><is><t>Aluno ${xmlEscape(discenteTag)} A. Oliveira</t></is></c></row></sheetData>`
  );
  tamperedZip.file('xl/sharedStrings.xml', tamperedSst);
  tamperedZip.file('xl/worksheets/sheet6.xml', tamperedS6);
  const tamperedBytes = await tamperedZip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });

  const tamperedReport = await verifyRedactedArtifact(doc, findings, tamperedBytes, true, {
    preserveInstitutionalPhones: true,
    profileId: 'memoria_viva_publico',
    outputFileName: outName,
  });
  assert.equal(tamperedReport.passed, false, 'Tampered XLSX MUST fail reinforced autoaudit');
  assert.ok(
    tamperedReport.issues.some((i) => i.rule === 'RESTRICTED_COVER_TITLE' && i.severity === 'error'),
    'Must flag RESTRICTED_COVER_TITLE'
  );
  assert.ok(
    tamperedReport.issues.some((i) => i.rule === 'NOMINAL_BEFORE_REDACTED_EMAIL' && i.severity === 'error'),
    'Must flag NOMINAL_BEFORE_REDACTED_EMAIL'
  );
  assert.ok(
    tamperedReport.issues.some((i) => i.rule === 'EXPOSED_SURNAME_TAIL' && i.severity === 'error'),
    'Must flag EXPOSED_SURNAME_TAIL'
  );

  // 4) Optional LGPD Art. 12 checkbox: hideObservationsInPublic=true hides student Observacoes while preserving Aba 4 docentes
  const findingsHideObs = analyzeDocument(doc, 'memoria_viva_publico', [], [], {
    preserveInstitutionalPhones: true,
    hideObservationsInPublic: true,
  });
  const exportedHideObs = await exportRedactedDocument(
    doc,
    findingsHideObs,
    'legal',
    true,
    'memoria_viva_publico'
  );
  const hideObsParsed = await parseDocumentBytes(exportedHideObs, 'out_hide_obs.xlsx');
  const hideObsSec2 = hideObsParsed.sections[1].blocks
    .flatMap((b) => (b.kind === 'table' ? b.rows.flat().map((c) => c.text) : [b.text]))
    .join('\n');
  const hideObsSec5 = hideObsParsed.sections[4].blocks
    .flatMap((b) => (b.kind === 'table' ? b.rows.flat().map((c) => c.text) : [b.text]))
    .join('\n');

  assert.ok(
    hideObsSec2.includes(LEGAL_REDACTION_CATALOG.DISCENTE_INDIRECT_ID.cellTag),
    'Student Observacoes replaced with DISCENTE_INDIRECT_ID when hideObservationsInPublic is checked'
  );
  assert.ok(
    !hideObsSec2.includes('nota sem PII preservada'),
    'Student Observacoes free-text completely hidden when hideObservationsInPublic is checked'
  );
  assert.ok(
    hideObsSec5.includes('nota docente preservada'),
    'Aba 4 (Docentes) Observacoes MUST stay preserved even when hideObservationsInPublic is checked'
  );
});

test('ExcelJS standalone redactMemoriaVivaXlsx preserves cells, freezes Lattes formulas, hides discente PII, strips mailto hyperlinks, and passes reload audit', async () => {
  const { createExcelWorkbook } = await import('../utils/memoriaVivaXlsxRedactor');
  const wb = createExcelWorkbook();
  wb.creator = 'Autor Original Privado';
  wb.company = 'Empresa Privada';

  const s0 = wb.addWorksheet('0_INSTRUCOES_E_RESUMO');
  s0.getCell('A1').value = 'RESTRITO — PROJETO MEMÓRIA VIVA (UFMG)';
  s0.getCell('A2').value = 'Classificacao';
  s0.getCell('B2').value = 'RESTRITO — NÃO PUBLICAR NEM MISTURAR COM A PLANILHA MESTRE';
  s0.getCell('A12').value = 'Lattes Alunos';
  s0.getCell('B12').value = { formula: `COUNTIF('1_Alunos_Afirmacao_na_Pos'!D:D,"*lattes.cnpq.br*")`, result: 6 };
  s0.getCell('A23').value = 'Lattes Docentes';
  s0.getCell('B23').value = { formula: `COUNTIF('4_Docentes_e_Coordenacao_Ref'!D:D,"*lattes.cnpq.br*")`, result: 17 };

  const s1 = wb.addWorksheet('1_Alunos_Afirmacao_na_Pos');
  s1.addRow(['ID', 'Nome_Completo', 'Email_1', 'Link_Lattes_CNPq', 'Fonte_Drive', 'Observacoes']);
  s1.addRow([
    'PAA-AP-001',
    'José Antônio da Conceição',
    { text: 'jose.antonio@gmail.com', hyperlink: 'mailto:jose.antonio@gmail.com' },
    { text: 'http://lattes.cnpq.br/1111222233334444', hyperlink: 'http://lattes.cnpq.br/1111222233334444' },
    'ficha jose antonio da conceicao.doc',
    'Homônimo Júlio José Antônio da Conceição Rezende (Sind-UTE Betim); tel. institucional SME (31) 3535-9414',
  ]);

  const s4 = wb.addWorksheet('4_Docentes_e_Coordenacao_Ref');
  s4.addRow(['ID', 'Nome_Completo', 'Email_1', 'Link_Lattes_CNPq', 'Observacoes']);
  s4.addRow([
    'PAA-DOC-01',
    'Nilma Lino Gomes',
    { text: 'nilma.privado@gmail.com', hyperlink: 'mailto:nilma.privado@gmail.com' },
    { text: 'http://lattes.cnpq.br/9999888877776666', hyperlink: 'http://lattes.cnpq.br/9999888877776666' },
    'Coordenação Nilma Lino Gomes preservada',
  ]);

  const inputRaw = await wb.xlsx.writeBuffer();
  const res = await redactMemoriaVivaXlsx(
    new Uint8Array(inputRaw as ArrayBuffer),
    'Gestao-2026_Restrito-Diretorio_v3.xlsx',
    {
      profile: 'PUBLICO_ANONIMIZADO',
      style: 'LEGAL_TAG',
      preserveInstitutionalPhones: true,
      hideObservationsInPublic: false,
    }
  );

  assert.equal(res.audit.passed, true, `ExcelJS audit failed: ${JSON.stringify(res.audit.issues)}`);
  assert.equal(res.suggestedFileName, 'Gestao-2026_Diretorio_v3_publico_anonimizado.xlsx');
  assert.equal(res.audit.nonEmptyCellsAfter, res.audit.nonEmptyCellsBefore, 'Zero cell loss on reload');
  assert.ok(res.audit.removedHyperlinksCount >= 3, 'All 3 redacted hyperlinks (2 mailto + 1 student Lattes) stripped');

  const outWb = createExcelWorkbook();
  await outWb.xlsx.load(await res.blob.arrayBuffer());
  assert.equal(outWb.creator, 'Autoria Ocultada');

  const outS0 = outWb.getWorksheet('0_INSTRUCOES_E_RESUMO')!;
  assert.ok(String(outS0.getCell('A1').value).includes('PÚBLICO ANONIMIZADO'));
  assert.equal(outS0.getCell('B12').value, 6, 'B12 frozen at numeric 6');
  assert.equal(
    typeof outS0.getCell('B23').value === 'object' && 'formula' in (outS0.getCell('B23').value as object),
    true,
    'B23 Docentes formula preserved'
  );

  const outS1 = outWb.getWorksheet('1_Alunos_Afirmacao_na_Pos')!;
  assert.equal(outS1.getCell('B2').value, LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag);
  assert.equal(outS1.getCell('C2').value, LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag);
  assert.equal(outS1.getCell('D2').value, LEGAL_REDACTION_CATALOG.DISCENTE_INDIRECT_ID.cellTag);
  assert.ok(!String(outS1.getCell('E2').value).toLowerCase().includes('jose antonio'));
  const obsText = String(outS1.getCell('F2').value);
  assert.ok(!obsText.includes('Júlio') && !obsText.includes('Rezende'), `Tail/leading name leaked: ${obsText}`);
  assert.ok(obsText.includes('Sind-UTE Betim') && obsText.includes('(31) 3535-9414'), `Institutional terms preserved: ${obsText}`);

  const outS4 = outWb.getWorksheet('4_Docentes_e_Coordenacao_Ref')!;
  assert.equal(outS4.getCell('B2').value, 'Nilma Lino Gomes', 'Docente name preserved');
  assert.equal(outS4.getCell('C2').value, LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag, 'Docente email redacted');
  const docLinkVal = outS4.getCell('D2').value as { text?: string; hyperlink?: string };
  assert.equal(docLinkVal?.hyperlink, 'http://lattes.cnpq.br/9999888877776666', 'Docente Lattes link preserved');
});

