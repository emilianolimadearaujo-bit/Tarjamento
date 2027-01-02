import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createExcelWorkbook, redactMemoriaVivaXlsx } from './memoriaVivaXlsxRedactor';

test('A10 XLSX: cabecalho na linha 3 com Nome do Aluno tarja dados e Passada 2', async () => {
  const wb = createExcelWorkbook();
  const ws = wb.addWorksheet('Turma_A');
  ws.addRow(['PROGRAMA ACOES AFIRMATIVAS - RELATORIO 2010']);
  ws.addRow(['Turma de Aperfeicoamento']);
  ws.addRow(['Nº', 'Nome do Aluno', 'E-mail', 'Telefone']);
  ws.addRow([1, 'Carla Beatriz Nogueira', 'carla.nogueira@gmail.com', '(31) 98765-4321']);
  ws.addRow([2, 'Marcos Vinicius Prado', 'marcos.prado@hotmail.com', '(31) 99123-4567']);

  const ws2 = wb.addWorksheet('Observacoes_Gerais');
  ws2.addRow(['Registro']);
  ws2.addRow(['A aluna Carla Beatriz Nogueira entregou o trabalho final.']);

  const rawBuf = await wb.xlsx.writeBuffer();
  const res = await redactMemoriaVivaXlsx(new Uint8Array(rawBuf), 'turma_a10.xlsx', {
    profile: 'PUBLICO_ANONIMIZADO',
  });

  assert.equal(res.audit.passed, true, JSON.stringify(res.audit.issues));

  const outWb = createExcelWorkbook();
  await outWb.xlsx.load(res.bytes!.buffer.slice(res.bytes!.byteOffset, res.bytes!.byteOffset + res.bytes!.byteLength));
  const outWs = outWb.getWorksheet('Turma_A')!;
  const outWs2 = outWb.getWorksheet('Observacoes_Gerais')!;

  assert.equal(outWs.getRow(1).getCell(1).value, 'PROGRAMA ACOES AFIRMATIVAS - RELATORIO 2010');
  assert.equal(outWs.getRow(3).getCell(2).value, 'Nome do Aluno');
  assert.match(String(outWs.getRow(4).getCell(2).value), /\[OCULTADO:/);
  assert.ok(!String(outWs2.getRow(2).getCell(1).value).includes('Carla Beatriz Nogueira'));

  const zip = await JSZip.loadAsync(res.bytes!);
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || !/\.xml$/i.test(name)) continue;
    const xml = await entry.async('string');
    assert.ok(!xml.includes('Carla Beatriz Nogueira'), `vazou nome em ${name}`);
    assert.ok(!xml.includes('Marcos Vinicius Prado'), `vazou nome 2 em ${name}`);
    assert.ok(!xml.includes('carla.nogueira@gmail.com'), `vazou email em ${name}`);
    assert.ok(!xml.includes('98765-4321'), `vazou telefone em ${name}`);
  }
});
