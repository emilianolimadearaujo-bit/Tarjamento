import fs from 'node:fs';

let p1 = 'src/utils/pdfBinaryAudit.ts';
let s1 = fs.readFileSync(p1, 'utf8');
if (!s1.includes('allowZeroText')) {
  s1 = s1.replace('requireCleanMetadata?: boolean;', 'requireCleanMetadata?: boolean;\n    allowZeroText?: boolean;');
  const anchor = 'const foldedPages = pageTexts.map(foldAscii);';
  if (!s1.includes(anchor)) throw new Error('anchor foldedPages missing');
  s1 = s1.replace(anchor, `if (pageCount > 0 && extractedChars === 0 && !options.allowZeroText) {
      leaks.push({ kind: 'no-text-layer', page: null, sample: 'PDF sem camada de texto (possivel digitalizacao) - auditoria textual impossivel' });
    }

    ${anchor}`);
  fs.writeFileSync(p1, s1);
  console.log('OK pdfBinaryAudit');
} else {
  console.log('SKIP pdfBinaryAudit');
}

let p2 = 'src/hooks/usePdfRedactionFlow.ts';
let s2 = fs.readFileSync(p2, 'utf8');
const oldCall = 'auditPdfBinaryArtifact(pdfExportResult.bytes, {})';
if (s2.includes(oldCall)) {
  s2 = s2.replace(oldCall, 'auditPdfBinaryArtifact(pdfExportResult.bytes, { allowZeroText: true, discenteNames: parsedAuxDiscenteNames })');
  fs.writeFileSync(p2, s2);
  console.log('OK usePdfRedactionFlow');
} else {
  console.log('AVISO: chamada auditPdfBinaryArtifact nao encontrada no formato esperado');
}
