import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeDocument,
  applyRedactionsToText,
  buildAuditReport,
  detectInText,
  formatReplacement,
  isPlausibleBrPhone,
  isValidCpf,
} from './detector';
import type { ParsedDocument } from './types';

test('isValidCpf validates Brazilian CPF check digits accurately', () => {
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('52998224725'), true);
  assert.equal(isValidCpf('111.444.777-35'), true);
  assert.equal(isValidCpf('111.111.111-11'), false);
  assert.equal(isValidCpf('529.982.247-26'), false);
  assert.equal(isValidCpf('12345'), false);
});

test('isPlausibleBrPhone detects unformatted Brazilian mobile and landline numbers', () => {
  assert.equal(isPlausibleBrPhone('11987654321'), true);
  assert.equal(isPlausibleBrPhone('+5511987654321'), true);
  assert.equal(isPlausibleBrPhone('(21)998877665'), true);
  assert.equal(isPlausibleBrPhone('11 3245-6789'), true);
  assert.equal(isPlausibleBrPhone('00987654321'), false);
});

test('detectInText catches unformatted CPF (no dots/hyphen), phones, RGs, free-form addresses, uppercase names, and notes', () => {
  const messy = [
    'NOME COMPLETO: MARIA APARECIDA DA SILVA',
    'cpf 12345678901 e outro cpf sem rotulo 52998224725 e com espacos 111 444 777 35',
    'rg 12345678, RG MG-14.555.222, identidade 4567890 SSP/DF, solto 38.492.110-7',
    'telefone 11987654321, cel (21)998877665, fone 32456789, whatsapp 987654321, solto 11991234567',
    'rua das flores 123 centro, av paulista 1500 apto 42, End.: Conjunto B Lote 12, cep 01304001',
    'Nota 8,5, Media 7.2, IRA 0,88, Frequência 96%, P1 6,5',
    'Nasc. 14-08-1996, Diagnóstico Clínico: CID-10 F32.1',
  ].join('\n');

  const matches = detectInText(messy);
  const found = (text: string) => matches.some((m) => m.matchedText.includes(text));

  // Unformatted CPFs
  assert.ok(found('12345678901'), 'should catch labeled CPF without punctuation even with invalid check digits');
  assert.ok(found('52998224725'), 'should catch standalone 11-digit valid CPF without punctuation');
  assert.ok(found('111 444 777 35'), 'should catch CPF separated by spaces');

  // RGs
  assert.ok(found('12345678'), 'should catch unformatted RG');
  assert.ok(found('MG-14.555.222'), 'should catch Minas Gerais RG format');
  assert.ok(found('4567890 SSP/DF'), 'should catch DF RG with SSP');
  assert.ok(found('38.492.110-7'), 'should catch standalone formatted RG');

  // Phones
  assert.ok(found('11987654321'), 'should catch labeled 11-digit phone without separators');
  assert.ok(found('(21)998877665'), 'should catch phone without space or hyphen');
  assert.ok(found('32456789'), 'should catch labeled 8-digit landline without hyphen');
  assert.ok(found('987654321'), 'should catch labeled 9-digit mobile without DDD/hyphen');
  assert.ok(found('11991234567'), 'should catch standalone 11-digit BR mobile without separators');

  // Addresses & CEP without hyphen
  assert.ok(found('rua das flores 123'), 'should catch lowercase address without nº or comma');
  assert.ok(found('av paulista 1500'), 'should catch abbreviated Av address without dot/nº');
  assert.ok(found('Conjunto B Lote 12'), 'should catch labeled free-form address');
  assert.ok(found('01304001'), 'should catch 8-digit CEP without hyphen');

  // Grades & Health & Uppercase name
  assert.ok(found('8,5'), 'should catch Nota without colon');
  assert.ok(found('7.2'), 'should catch Media without accent/colon');
  assert.ok(found('96%'), 'should catch percentage frequency');
  assert.ok(found('14-08-1996'), 'should catch birth date with hyphens');
  assert.ok(found('F32.1'), 'should catch full CID-10 F32.1');
  assert.ok(found('MARIA APARECIDA DA SILVA'), 'should catch ALL-CAPS name');

  // Regression: street address ending with unformatted CEP must redact the street address AND the CEP, without swallowing the next sentence
  const addrWithCep = detectInText('Mora na rua das flores 123 centro cep 01304001. Nota 8,5.');
  assert.ok(
    addrWithCep.some((m) => m.category === 'address' && m.matchedText === 'rua das flores 123 centro cep 01304001'),
    'should redact full street address including trailing unformatted CEP and stop at period'
  );
  assert.ok(
    addrWithCep.some((m) => m.category === 'grades' && m.matchedText === '8,5'),
    'should still detect grade in the following sentence'
  );
});

test('detectInText catches values from rowLabel (key-value tables) and previous-line labels', () => {
  const kvCpf = detectInText('00011122233', { rowLabel: 'CPF' });
  assert.equal(kvCpf[0]?.category, 'cpf');

  const kvRg = detectInText('9876543', { rowLabel: 'RG' });
  assert.equal(kvRg[0]?.category, 'rg_doc');

  const kvPhone = detectInText('32456789', { rowLabel: 'Telefone' });
  assert.equal(kvPhone[0]?.category, 'contact');

  const kvAddr = detectInText('QNM 18 Bloco C Casa 4', { rowLabel: 'Endereço' });
  assert.equal(kvAddr[0]?.category, 'address');

  const prevLineCpf = detectInText('99988877766', { previousBlockText: 'CPF:' });
  assert.equal(prevLineCpf[0]?.category, 'cpf');
});

test('analyzeDocument supports custom manual redaction terms and norm profiles', () => {
  const doc: ParsedDocument = {
    fileName: 'teste.txt',
    format: 'txt',
    sizeBytes: 120,
    metadata: { author: 'Prof. Teste' },
    originalBytes: new Uint8Array(),
    sections: [
      {
        id: 's1',
        title: 'Seção 1',
        blocks: [
          {
            kind: 'paragraph',
            id: 'p1',
            text: 'Autor: Carlos Silva. Escola Estadual Dom Pedro II. CPF 52998224725.',
          },
        ],
      },
    ],
  };

  const findings = analyzeDocument(doc, 'lgpd_ethics', ['Dom Pedro II']);
  assert.ok(
    findings.some((f) => f.category === 'custom' && f.matchedText === 'Dom Pedro II' && f.approved),
    'Custom term should be detected and approved'
  );
  assert.ok(
    findings.some((f) => f.category === 'cpf' && f.matchedText === '52998224725' && f.approved),
    'Unformatted CPF should be detected and approved'
  );

  const blindFindings = analyzeDocument(doc, 'double_blind');
  assert.equal(
    blindFindings.find((f) => f.category === 'academic_id')?.approved,
    true
  );
});

test('applyRedactionsToText supports bar, label, and pseudonym styles without leaking PII in audit report', () => {
  const text = 'CPF 52998224725 e Nota 9,5.';
  const doc: ParsedDocument = {
    fileName: 'nota.txt',
    format: 'txt',
    sizeBytes: text.length,
    metadata: {},
    originalBytes: new Uint8Array(),
    sections: [
      {
        id: 's1',
        title: 'Doc',
        blocks: [{ kind: 'paragraph', id: 'p1', text }],
      },
    ],
  };

  const findings = analyzeDocument(doc, 'lgpd_ethics');
  assert.equal(
    applyRedactionsToText(text, findings, 'label'),
    'CPF [TARJADO: CPF] e Nota [TARJADO: NOTA].'
  );
  assert.equal(
    applyRedactionsToText(text, findings, 'pseudonym'),
    'CPF [CPF-01] e Nota [NOTA-01].'
  );
  assert.ok(formatReplacement(findings[0], 'bar').startsWith('█'));

  const report = buildAuditReport(doc, findings, 'lgpd_ethics', 'label', true);
  assert.ok(!JSON.stringify(report).includes('52998224725'));
});

test('detectInText catches tricky Brazilian RGs, phones (9 XXXX-XXXX, 0XX, no DDD), multiple emails, Unicode dashes, and inline addresses', () => {
  const tricky = [
    'Contatos: maria@usp.br, joão.silva@gmail.com, mailto:terceiro@hotmail.com.br e quarto@yahoo.com.br (não são @fae.ufmg.br)',
    'Telefones: (11) 9 8765-4321 / (011) 98765–4321 / (21)-99123-4567 / 98877-6655 / 3245-6789 / 1132456789',
    'Documentos: Cédula de Identidade 1.234.567, RG (SSP/SP): 12.345.678–9, 4567890 SSP/GO, MG 14.555.222, 23.456.789',
    'Endereço: Rua das Acácias, 45, Centro - RG: 55.666.777-8 - Tel: (31) 9 9123-4567 - E-mail: quinto@ufmg.br',
    'Invisíveis: C\u00A0P\u00A0F 529\u200B.982.247\u201325 e tel (11)\u00A09\u200B8765\u20134321',
  ].join('\n');

  const matches = detectInText(tricky);
  const has = (sub: string) => matches.some((m) => m.matchedText.includes(sub));

  // Multiple emails including accented & mailto; prose before bare @domain MUST NOT be corrupted
  assert.ok(has('maria@usp.br'), 'email 1');
  assert.ok(has('joão.silva@gmail.com'), 'email 2 (accented)');
  assert.ok(has('terceiro@hotmail.com.br'), 'email 3 (mailto)');
  assert.ok(has('quarto@yahoo.com.br'), 'email 4 (attached @)');
  assert.ok(!has('são @fae.ufmg.br'), 'prose word before bare @domain must NEVER be swallowed');
  assert.ok(has('quinto@ufmg.br'), 'email 5 (same line after Endereço:)');

  // Tricky phones
  assert.ok(has('(11) 9 8765-4321'), 'phone with space after 9');
  assert.ok(has('(011) 98765–4321'), 'phone with 0XX DDD and en-dash');
  assert.ok(has('(21)-99123-4567'), 'phone with hyphen after paren');
  assert.ok(has('98877-6655'), '9-digit mobile without DDD');
  assert.ok(has('3245-6789'), '8-digit landline without DDD');
  assert.ok(has('1132456789'), 'unformatted 10-digit landline');
  assert.ok(has('(31) 9 9123-4567'), 'phone on same line after Endereço:');

  // Tricky RGs
  assert.ok(has('1.234.567'), '7-digit Cédula de Identidade');
  assert.ok(has('12.345.678–9'), 'RG with (SSP/SP) before colon and en-dash');
  assert.ok(has('4567890 SSP/GO'), 'standalone RG with SSP/GO without RG label');
  assert.ok(has('MG 14.555.222'), 'standalone UF-prefixed RG');
  assert.ok(has('23.456.789'), 'standalone 8-digit dotted RG without check digit');
  assert.ok(has('55.666.777-8'), 'RG on same line after Endereço:');

  // Address didn't swallow RG/Tel/Email
  const addrMatch = matches.find(
    (m) => m.category === 'address' && m.matchedText.includes('Rua das Acácias')
  );
  assert.ok(addrMatch, 'address found');
  assert.ok(!addrMatch!.matchedText.includes('quinto@ufmg.br'), 'address must stop before E-mail');

  // Invisible Unicode characters (zero-width + NBSP + en-dash)
  assert.ok(has('529\u200B.982.247\u201325'), 'CPF with zero-width space and en-dash');
});

test('analyzeDocument scans table Row 0 for PII and supports direct ManualRedactionSpan', () => {
  const doc: ParsedDocument = {
    fileName: 'ficha.docx',
    format: 'docx',
    sizeBytes: 200,
    metadata: {},
    originalBytes: new Uint8Array(),
    sections: [
      {
        id: 's1',
        title: 'Ficha',
        blocks: [
          {
            kind: 'paragraph',
            id: 'p1',
            text: 'Observação livre sobre Hospital São Lucas.',
          },
          {
            kind: 'table',
            id: 't1',
            rows: [
              [
                { id: 'c00', text: 'RG: 12.345.678-9', isHeader: true },
                { id: 'c01', text: 'Tel: (11) 9 8765-4321', isHeader: true },
                { id: 'c02', text: 'contato@unicamp.br', isHeader: true },
              ],
            ],
          },
        ],
      },
    ],
  };

  const manualSpans = [
    {
      id: 'ms-1',
      unitId: 'p1',
      start: 23,
      end: 41,
      text: 'Hospital São Lucas',
      category: 'custom' as const,
    },
  ];

  const findings = analyzeDocument(doc, 'lgpd_ethics', [], manualSpans);
  assert.ok(findings.some((f) => f.unitId === 'c00' && f.matchedText.includes('12.345.678-9')));
  assert.ok(findings.some((f) => f.unitId === 'c01' && f.matchedText.includes('(11) 9 8765-4321')));
  assert.ok(findings.some((f) => f.unitId === 'c02' && f.matchedText === 'contato@unicamp.br'));
  assert.ok(
    findings.some(
      (f) => f.unitId === 'p1' && f.matchedText === 'Hospital São Lucas' && f.approved && f.manualSpanId === 'ms-1'
    ),
    'manual span should be redacted, approved, and retain manualSpanId'
  );
});

test('Audit regressions: JSON report never leaks custom terms, neighbor rowLabel with digits does not miscategorize, council IDs & second phone caught', () => {
  // 1. Custom term must NOT leak into JSON audit report
  const doc: ParsedDocument = {
    fileName: 'sigilo.txt',
    format: 'txt',
    sizeBytes: 120,
    metadata: {},
    originalBytes: new Uint8Array(),
    sections: [
      {
        id: 's1',
        title: 'Texto',
        blocks: [
          {
            kind: 'paragraph',
            id: 'p1',
            text: 'Paciente atendido na Clínica Secreta XYZ. CRM-SP 123456, OAB/RJ 98.765, CRP 06/54321. Tel: 32456789 / 987654321.',
          },
          {
            kind: 'table',
            id: 't1',
            rows: [
              [
                { id: 'r0c0', text: 'RG: 99.888.777-6', isHeader: true },
                { id: 'r0c1', text: 'Tel: (21) 9 9988-7766', isHeader: true, rowLabel: 'RG: 99.888.777-6' },
                { id: 'r0c2', text: 'topo@unicamp.br', isHeader: true, rowLabel: 'RG: 99.888.777-6' },
              ],
            ],
          },
        ],
      },
    ],
  };

  const findings = analyzeDocument(doc, 'lgpd_ethics', ['Clínica Secreta XYZ']);
  const reportJson = JSON.stringify(
    buildAuditReport(doc, findings, 'lgpd_ethics', 'label', true)
  );
  assert.ok(
    !reportJson.includes('Clínica Secreta XYZ'),
    'JSON audit report must NEVER echo custom redacted terms in reason or anywhere else'
  );

  // 2. Professional council IDs caught under rg_doc
  assert.ok(
    findings.some((f) => f.category === 'rg_doc' && f.matchedText === '123456'),
    'CRM-SP 123456 caught'
  );
  assert.ok(
    findings.some((f) => f.category === 'rg_doc' && f.matchedText === '98.765'),
    'OAB/RJ 98.765 caught'
  );
  assert.ok(
    findings.some((f) => f.category === 'rg_doc' && f.matchedText === '06/54321'),
    'CRP 06/54321 caught'
  );

  // 3. Both unformatted phones after single Tel: label caught
  assert.ok(
    findings.some((f) => f.category === 'contact' && f.matchedText === '32456789'),
    'First labeled unformatted phone caught'
  );
  assert.ok(
    findings.some((f) => f.category === 'contact' && f.matchedText === '987654321'),
    'Second unformatted phone after slash caught'
  );

  // 4. Neighbor cell with digits in rowLabel must NOT miscategorize Tel cell as rg_doc
  const telCellFinding = findings.find((f) => f.unitId === 'r0c1');
  assert.equal(
    telCellFinding?.category,
    'contact',
    'Tel cell beside "RG: 99.888.777-6" must stay categorized as contact, not rg_doc'
  );

  // 5. Stacked key:value paragraphs must NEVER bleed previous line's label onto next line
  const stackedDoc: ParsedDocument = {
    fileName: 'ficha.txt',
    format: 'txt',
    sizeBytes: 200,
    metadata: {},
    originalBytes: new Uint8Array(),
    sections: [
      {
        id: 's1',
        title: 'Ficha',
        blocks: [
          { kind: 'paragraph', id: 'l1', text: 'CPF: 52998224725' },
          { kind: 'paragraph', id: 'l2', text: 'RG: 12.345.678-9 SSP/SP' },
          { kind: 'paragraph', id: 'l3', text: 'Telefone: (11) 9 8765-4321' },
          { kind: 'paragraph', id: 'l4', text: 'E-mail: joao.pereira@usp.br' },
          { kind: 'paragraph', id: 'l5', text: 'Endereço: Rua Augusta, 1420, CEP 01304001' },
          { kind: 'paragraph', id: 'l6', text: 'Nota Final: 9,4' },
        ],
      },
    ],
  };
  const stackedFindings = analyzeDocument(stackedDoc, 'lgpd_ethics');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l1')?.category, 'cpf');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l2')?.category, 'rg_doc');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l2')?.matchedText, '12.345.678-9 SSP/SP');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l3')?.category, 'contact');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l3')?.matchedText, '(11) 9 8765-4321');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l4')?.category, 'contact');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l4')?.matchedText, 'joao.pereira@usp.br');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l5')?.category, 'address');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l6')?.category, 'grades');
  assert.equal(stackedFindings.find((f) => f.unitId === 'l6')?.matchedText, '9,4');
});

test('detectInText distinguishes confirmed (alta) vs uncertain/review (média) findings', () => {
  const sample =
    'CPF válido 529.982.247-25, sequência 123.456.789-00, RG solto 38.492.110-7, ramal 3245-6789, data 14/05/1992 e Protocolo nº 84729103.';
  const matches = detectInText(sample);

  const byText = (t: string) => matches.find((m) => m.matchedText === t);
  assert.equal(byText('529.982.247-25')?.confidence, 'alta');
  assert.equal(byText('123.456.789-00')?.confidence, 'média');
  assert.equal(byText('38.492.110-7')?.confidence, 'média');
  assert.equal(byText('3245-6789')?.confidence, 'média');
  assert.equal(byText('14/05/1992')?.confidence, 'média');
  assert.equal(byText('84729103')?.confidence, 'média');
});

test('detectInText catches all sequential phone numbers (num1 / num2 / num3) across slash, comma, space, unformatted, glued DDD, and legacy 8-digit formats', () => {
  const cases: Array<[string, string[]]> = [
    ['98765-4321/99888-7766', ['98765-4321', '99888-7766']],
    ['(11) 98765-4321/99888-7766', ['(11) 98765-4321', '99888-7766']],
    ['(11) 98765-4321 / 998887766', ['(11) 98765-4321', '998887766']],
    ['(11) 3245-6789/3245-6790', ['(11) 3245-6789', '3245-6790']],
    ['Tel: 32456789 / 32456790 / 987654321', ['32456789', '32456790', '987654321']],
    ['Tel: (11) 98765-4321 / 9876-5432 / 8877-6655', ['(11) 98765-4321', '9876-5432', '8877-6655']],
    ['Tel: (11) 98765-4321 (WhatsApp) / 998887766 (recado)', ['(11) 98765-4321', '998887766']],
    ['1198765-4321 / 1199888-7766', ['1198765-4321', '1199888-7766']],
    ['(11) 9876-5432 / (11) 8877-6655', ['(11) 9876-5432', '(11) 8877-6655']],
    ['9876-5432 / 8877-6655', ['9876-5432', '8877-6655']],
    ['3245-6789/6790/6791', ['3245-6789', '6790', '6791']],
    ['Contato: 99123-4567/99234-5678/99345-6789', ['99123-4567', '99234-5678', '99345-6789']],
    ['98765.4321 / 99888.7766', ['98765.4321', '99888.7766']],
    ['Tel: 9988-7766 / 8877-6655 / 7766-5544', ['9988-7766', '8877-6655', '7766-5544']],
    ['(61) 3333-4444 / 9999-8888 / 8123-4567', ['(61) 3333-4444', '9999-8888', '8123-4567']],
    ['987654321/998887766', ['987654321', '998887766']],
    ['Tel: 987654321/998887766/977776666', ['987654321', '998887766', '977776666']],
    ['Telefone residencial: 32456789 / Celular 2: 998887766', ['32456789', '998887766']],
    ['Tel 1: 32456789 / Tel 2: 987654321', ['32456789', '987654321']],
  ];

  for (const [sample, expected] of cases) {
    const contacts = detectInText(sample)
      .filter((m) => m.category === 'contact')
      .map((m) => m.matchedText);
    assert.deepEqual(
      contacts,
      expected,
      `Failed sequential phone detection for: "${sample}"`
    );
  }
});

test('sequential phone detection avoids false positives on year ranges, ORCIDs, CNPJs, CEPs, laws, and valid CPFs', () => {
  const safeText =
    'Período 2018-2024 e 1990-1998. Lei nº 13.709/2018 e Resolução 466/2012. CNPJ 12.345.678/0001-99. ORCID 0000-0002-1825-0097. CEP 01304-001. Tel: (11) 98765-4321 / 52998224725.';
  const matches = detectInText(safeText);
  const contacts = matches.filter((m) => m.category === 'contact').map((m) => m.matchedText);

  assert.deepEqual(contacts, ['(11) 98765-4321']);
  assert.ok(
    matches.some((m) => m.category === 'cpf' && m.matchedText === '52998224725'),
    'valid CPF after phone slash must remain categorized as cpf'
  );
  assert.ok(
    !matches.some((m) => m.matchedText === '2018-2024' || m.matchedText === '1990-1998'),
    'year ranges must not be flagged as phone numbers'
  );
  assert.ok(
    !matches.some((m) => m.matchedText.includes('0001-99')),
    'CNPJ suffix must not be flagged as phone number'
  );
});




