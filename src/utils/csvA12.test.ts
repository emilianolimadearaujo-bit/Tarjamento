import test from 'node:test';
import assert from 'node:assert/strict';
import { redactMemoriaVivaCsv } from './memoriaVivaCsvRedactor';

function encodeUtf16LeWithBom(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    bytes[2 + i * 2] = c & 0xff;
    bytes[2 + i * 2 + 1] = (c >> 8) & 0xff;
  }
  return bytes;
}

test('A12: CSV UTF-16 LE com BOM e decodificado e tarjado', async () => {
  const csv = 'Nome;CPF;Email\r\nJoana Pereira;529.982.247-25;joana.privado@gmail.com\r\n';
  const bytes = encodeUtf16LeWithBom(csv);
  const res = await redactMemoriaVivaCsv(bytes, 'utf16.csv', { profile: 'PUBLICO_ANONIMIZADO' });
  const out = new TextDecoder('utf-8').decode(res.bytes);
  assert.ok(!out.includes('529.982.247-25'), 'CPF em CSV UTF-16 deve ser tarjado');
  assert.ok(!out.includes('joana.privado@gmail.com'), 'e-mail em CSV UTF-16 deve ser tarjado');
  assert.ok(out.includes('Nome;') || out.includes('Nome,'), 'cabecalho deve sobreviver');
});

test('A12: CSV com bytes nulos e recusado', async () => {
  const bytes = new Uint8Array([0x41, 0x00, 0x42]);
  await assert.rejects(
    () => redactMemoriaVivaCsv(bytes, 'nulo.csv', { profile: 'PUBLICO_ANONIMIZADO' }),
    /bytes nulos/i
  );
});
