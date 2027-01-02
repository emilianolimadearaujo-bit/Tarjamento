import test from 'node:test';
import assert from 'node:assert/strict';
import { LEGAL_REDACTION_CATALOG } from './legalRedactionCatalog';
import { parseCsvMatrix, redactMemoriaVivaCsv } from './memoriaVivaCsvRedactor';

test('Etapa 1.3a CSV: colunas CPF, RG, Endereco e Conta_Bancaria recebem Dado Cadastral (nao Contato Privado)', async () => {
  const csv = [
    'Nome_Completo;CPF;RG;Endereco_Residencial;Conta_Bancaria;Email;Telefone',
    'Joana Pereira;529.982.247-25;MG-12.345.678;Rua das Flores 100;Ag 1234 CC 56789-0;joana@gmail.com;(31) 98765-4321',
  ].join('\n');

  const res = await redactMemoriaVivaCsv(new TextEncoder().encode(csv), 'cadastros.csv', {
    profile: 'PUBLICO_ANONIMIZADO',
  });

  assert.equal(res.audit.passed, true, JSON.stringify(res.audit.issues));
  const outText = new TextDecoder('utf-8').decode(res.bytes).replace(/^\uFEFF/, '');
  const cols = parseCsvMatrix(outText.trim(), ';')[1];

  assert.equal(cols[0], LEGAL_REDACTION_CATALOG.DISCENTE_IDENTITY.cellTag);
  assert.equal(cols[1], LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag, 'CPF -> Dado Cadastral');
  assert.equal(cols[2], LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag, 'RG -> Dado Cadastral');
  assert.equal(cols[3], LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag, 'Endereco -> Dado Cadastral');
  assert.equal(cols[4], LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag, 'Conta_Bancaria -> Dado Cadastral');
  assert.equal(cols[5], LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag, 'Email -> Contato Privado');
  assert.equal(cols[6], LEGAL_REDACTION_CATALOG.PRIVATE_CONTACT.cellTag, 'Telefone -> Contato Privado');
});
