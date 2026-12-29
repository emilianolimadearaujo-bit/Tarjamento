import JSZip from 'jszip';
import { encodeXmlEntities } from './office';

export interface SampleDocumentInfo {
  id: 'ata_docx' | 'planilha_xlsx' | 'slides_pptx';
  label: string;
  fileName: string;
  formatLabel: string;
  description: string;
}

export const SAMPLE_DOCUMENTS: SampleDocumentInfo[] = [
  {
    id: 'ata_docx',
    label: 'Ata de Defesa (.docx)',
    fileName: 'ata-defesa-dissertacao.docx',
    formatLabel: 'Word (.docx)',
    description: 'Ata acadêmica com CPF, endereço, notas da banca, RA, bolsa e dados sensíveis.',
  },
  {
    id: 'planilha_xlsx',
    label: 'Planilha de Notas (.xlsx)',
    fileName: 'planilha-coleta-notas.xlsx',
    formatLabel: 'Excel (.xlsx)',
    description: 'Coleta de pesquisa com participantes, CPF, notas P1/Final, IRA e observações clínicas.',
  },
  {
    id: 'slides_pptx',
    label: 'Seminário CEP (.pptx)',
    fileName: 'seminario-pesquisa-cep.pptx',
    formatLabel: 'PowerPoint (.pptx)',
    description: 'Apresentação de 3 slides com relatos nominais, endereço, ORCID e protocolo CAAE.',
  },
];

function docxParagraph(
  text: string,
  options?: { style?: string; bold?: boolean }
): string {
  const pPr = options?.style
    ? `<w:pPr><w:pStyle w:val="${options.style}"/></w:pPr>`
    : '';
  const rPr = options?.bold ? '<w:rPr><w:b/></w:rPr>' : '';
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${encodeXmlEntities(
    text
  )}</w:t></w:r></w:p>`;
}

function docxTable(rows: string[][]): string {
  const trs = rows
    .map((row, rIdx) => {
      const tcs = row
        .map(
          (cell) =>
            `<w:tc><w:tcPr>${
              rIdx === 0 ? '<w:shd w:val="clear" w:fill="EFECE6"/>' : ''
            }</w:tcPr>${docxParagraph(cell, { bold: rIdx === 0 })}</w:tc>`
        )
        .join('');
      return `<w:tr>${tcs}</w:tr>`;
    })
    .join('');
  return `<w:tbl><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CCCCCC"/><w:bottom w:val="single" w:sz="4" w:color="CCCCCC"/><w:insideH w:val="single" w:sz="4" w:color="DDDDDD"/></w:tblBorders></w:tblPr>${trs}</w:tbl>`;
}

export async function generateSampleDocxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/">
  <dc:title>Ata de Defesa e Histórico Parcial — PPG Saúde Coletiva</dc:title>
  <dc:creator>Profa. Dra. Helena Vasconcelos</dc:creator>
  <cp:lastModifiedBy>Secretaria PPGSC</cp:lastModifiedBy>
  <dcterms:created>2026-03-14T14:20:00Z</dcterms:created>
</cp:coreProperties>`
  );

  const body = [
    docxParagraph('ATA DE DEFESA DE DISSERTAÇÃO DE MESTRADO', {
      style: 'Heading1',
      bold: true,
    }),
    docxParagraph(
      'Programa de Pós-Graduação em Saúde Coletiva — Sessão Pública nº 42/2026. Este registro destina-se ao arquivamento institucional e posterior divulgação em repositório aberto, observadas as normas da LGPD (Lei nº 13.709/2018) e da Resolução CNS nº 510/2016.'
    ),
    docxParagraph('1. Identificação do Candidato e Orientação', {
      style: 'Heading2',
      bold: true,
    }),
    docxParagraph(
      'Discente: Mariana Oliveira Santos, portadora do CPF 529.982.247-25, RG 38.492.110-7 SSP/SP, RA: 202401982, nascida em 14/08/1996. Residente na Rua Augusta, nº 1420, Apto 82, Consolação, São Paulo/SP, CEP 01304-001.'
    ),
    docxParagraph(
      'Contatos declarados para homologação: e-mail mariana.santos@usp.br e telefone (11) 98765-4321. Orientadora: Helena Vasconcelos (ORCID 0000-0002-1825-0097, https://lattes.cnpq.br/4920184729103847). Bolsa CAPES: R$ 2.100,00 creditada em Agência 3412-8, Conta Corrente 44821-0.'
    ),
    docxParagraph('2. Desempenho Acadêmico e Avaliação da Banca', {
      style: 'Heading2',
      bold: true,
    }),
    docxParagraph(
      'Conforme histórico anexado ao processo FAPESP 2024/11842-9, a candidata obteve Média Final: 9,4, CR: 8,85 e Frequência: 96% nas disciplinas obrigatórias. Nota da Banca: 9,6 (Conceito: A).'
    ),
    docxTable([
      ['Disciplina / Etapa', 'Matrícula', 'Nota Final', 'Conceito', 'Situação'],
      ['Epidemiologia Social II', '202401982', '9,5', 'A', 'Aprovada'],
      ['Bioética e Pesquisa Clínica', '202401982', '9,2', 'A', 'Aprovada'],
      ['Seminário de Dissertação', '202401982', '9,6', 'A', 'Aprovada'],
    ]),
    docxParagraph('3. Nota Ética sobre Participantes do Estudo de Campo', {
      style: 'Heading2',
      bold: true,
    }),
    docxParagraph(
      'Durante a entrevista piloto registrada sob CAAE 68291023.4.0000.5404, o participante Roberto Almeida (CPF 111.444.777-35, telefone (21) 97612-8840) relatou histórico de Diagnóstico Clínico: CID-10 F32.1 com Medicação em uso: Sertralina 50mg. Os dados individuais não devem figurar na versão pública da dissertação.'
    ),
  ].join('');

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${body}</w:body>
</w:document>`
  );

  return await zip.generateAsync({ type: 'uint8array' });
}

export async function generateSampleXlsxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();

  const rows: Array<Array<string | number>> = [
    [
      'Participante',
      'CPF',
      'E-mail',
      'Endereço',
      'Nota P1',
      'Nota Final',
      'IRA',
      'Observação Clínica',
    ],
    [
      'Lucas Ferreira Lima',
      '529.982.247-25',
      'lucas.lima@unicamp.br',
      'Av. Barão Geraldo, nº 410, Campinas/SP',
      8.5,
      9.1,
      0.892,
      'CID-10 F41.1 — Ansiedade generalizada',
    ],
    [
      'Beatriz Nogueira Dias',
      '111.444.777-35',
      'bia.dias@ufmg.br',
      'Rua da Bahia, nº 980, Belo Horizonte/MG',
      7.2,
      7.8,
      0.815,
      'Sem alterações',
    ],
    [
      'Thiago Mendes Rocha',
      '714.287.938-60',
      'thiago.rocha@ufrj.br',
      'Rua Marquês de Abrantes, nº 155, Rio de Janeiro/RJ',
      6.4,
      6.9,
      0.742,
      'Diagnóstico: Hipertensão arterial crônica',
    ],
    [
      'Camila Duarte Peixoto',
      '390.533.447-05',
      'camila.peixoto@unb.br',
      'SQN 308, Bloco B, nº 204, Brasília/DF',
      9.3,
      9.6,
      0.941,
      'Medicação: Metformina 850mg',
    ],
  ];

  const sharedStrings: string[] = [];
  const getSsIndex = (text: string): number => {
    const existing = sharedStrings.indexOf(text);
    if (existing >= 0) return existing;
    sharedStrings.push(text);
    return sharedStrings.length - 1;
  };

  const colLetter = (c: number) => String.fromCharCode(65 + c);

  const sheetRowsXml = rows
    .map((row, rIdx) => {
      const cellsXml = row
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rIdx + 1}`;
          const styleAttr = rIdx === 0 ? 's="1"' : 's="0"';
          if (typeof val === 'number') {
            return `<c r="${ref}" ${styleAttr}><v>${val}</v></c>`;
          }
          const ssIdx = getSsIndex(val);
          return `<c r="${ref}" ${styleAttr} t="s"><v>${ssIdx}</v></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    })
    .join('');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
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
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
  );

  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Coleta_Notas_2026" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
  );

  zip.file(
    'xl/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFECE6"/></patternFill></fill>
  </fills>
  <borders count="1"><border/></borders>
  <cellXfs count="2">
    <xf fontId="0" fillId="0" borderId="0"/>
    <xf fontId="1" fillId="1" borderId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`
  );

  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
  ${sharedStrings
    .map((s) => `<si><t xml:space="preserve">${encodeXmlEntities(s)}</t></si>`)
    .join('')}
</sst>`
  );

  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${sheetRowsXml}</sheetData>
</worksheet>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>Planilha de Coleta — Coorte Universitária 2026</dc:title>
  <dc:creator>Prof. Dr. Ricardo Nogueira</dc:creator>
  <cp:lastModifiedBy>Lab Dados Educacionais</cp:lastModifiedBy>
</cp:coreProperties>`
  );

  return await zip.generateAsync({ type: 'uint8array' });
}

function buildPptxSlideXml(paragraphs: string[]): string {
  const ps = paragraphs
    .map(
      (text) =>
        `<a:p><a:r><a:t>${encodeXmlEntities(text)}</a:t></a:r></a:p>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          ${ps}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

export async function generateSamplePptxBytes(): Promise<Uint8Array> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide3.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>Resultados Preliminares — Seminário CEP 2026</dc:title>
  <dc:creator>Dra. Renata Alencar</dc:creator>
  <cp:lastModifiedBy>Dra. Renata Alencar</cp:lastModifiedBy>
</cp:coreProperties>`
  );

  zip.file(
    'ppt/slides/slide1.xml',
    buildPptxSlideXml([
      'Estudo Longitudinal de Permanência Estudantil no Ensino Superior',
      'Autora: Renata Alencar · ORCID 0000-0003-2194-7821 · renata.alencar@ufba.br',
      'Apoio: Processo CNPq 408219/2025-3 · Aprovação CAAE 74192825.1.0000.5531',
    ])
  );

  zip.file(
    'ppt/slides/slide2.xml',
    buildPptxSlideXml([
      'Estudo de Caso — Relato Qualitativo de Entrevistado',
      'Entrevistado: Paulo Henrique Souza (CPF 529.982.247-25, Matrícula: 202310482)',
      'Residência: Rua das Laranjeiras, nº 215, Salvador/BA, CEP 40026-010 · Contato: (71) 99124-5509',
      'Desempenho no semestre anterior: Média Geral: 6,8 e Frequência: 82%.',
    ])
  );

  zip.file(
    'ppt/slides/slide3.xml',
    buildPptxSlideXml([
      'Encaminhamentos e Proteção de Dados (LGPD)',
      'Dados de saúde relatados em entrevista (Diagnóstico Clínico: CID-10 F43.2) devem ser anonimizados antes da disponibilização dos slides nos anais.',
      'Dúvidas sobre o comitê de ética: secretaria.cep@ufba.br ou Chave PIX: 529.982.247-25 (ressarcimento de transporte).',
    ])
  );

  return await zip.generateAsync({ type: 'uint8array' });
}

export async function loadSampleDocumentBytes(
  id: SampleDocumentInfo['id']
): Promise<{ bytes: Uint8Array; fileName: string }> {
  if (id === 'ata_docx') {
    return {
      bytes: await generateSampleDocxBytes(),
      fileName: 'ata-defesa-dissertacao.docx',
    };
  }
  if (id === 'planilha_xlsx') {
    return {
      bytes: await generateSampleXlsxBytes(),
      fileName: 'planilha-coleta-notas.xlsx',
    };
  }
  return {
    bytes: await generateSamplePptxBytes(),
    fileName: 'seminario-pesquisa-cep.pptx',
  };
}
