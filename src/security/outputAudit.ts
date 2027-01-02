/** Auditoria independente da SAÍDA (A3): varre todas as entradas e falha na dúvida. */
import JSZip from 'jszip';
import { normalizeForDetection, RE_CPF_LOOSE, RE_EMAIL_LOOSE } from './normalizeForDetection';

export interface Leak { part: string; kind: 'known-value' | 'cpf' | 'email' | 'unverifiable' }
export interface OutputAuditInput {
  bytes: Uint8Array;
  /** valores aprovados para tarja e nomes das listas auxiliares */
  forbidden: string[];
  /** valores que o usuário liberou explicitamente */
  allowed?: string[];
}

const TEXT_PART = /\.(xml|rels|vml|txt|csv|html?|rtf|json)$|^mimetype$/i;
const fold = (s: string) =>
  normalizeForDetection(s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).clean
    .toLowerCase().replace(/ +/g, ' ');

const decodeEntities = (s: string) =>
  s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function isValidCpfDigits(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
  let rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  if (rem !== Number(digits[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
  rem = (sum * 10) % 11;
  if (rem === 10) rem = 0;
  return rem === Number(digits[10]);
}

function scan(part: string, raw: string, input: OutputAuditInput): Leak[] {
  const rawDecoded = decodeEntities(raw);
  const views = [rawDecoded, rawDecoded.replace(/<[^>]*>/g, ''), rawDecoded.replace(/<[^>]*>/g, ' ')]
    .map((v) => fold(v));
  const allowed = new Set((input.allowed ?? []).map(fold));
  const leaks = new Set<Leak['kind']>();
  for (const value of input.forbidden.map(fold)) {
    if (value.length >= 3 && !allowed.has(value) && views.some((v) => v.includes(value))) {
      leaks.add('known-value');
    }
  }
  for (const v of views) {
    for (const m of v.match(RE_CPF_LOOSE) ?? []) {
      const digits = m.replace(/\D/g, '');
      if (isValidCpfDigits(digits) && !allowed.has(m)) leaks.add('cpf');
    }
  }
  const INSTITUTIONAL_EMAIL_RE = /@(?:[a-z0-9-]+\.)*(?:ufmg\.br|uemg\.br|fnde\.gov\.br|mec\.gov\.br|gov\.br|edu\.br)$/i;
  for (const v of views) {
    for (const m of v.match(RE_EMAIL_LOOSE) ?? []) {
      const normalizedMail = m.replace(/\s+/g, '');
      if (!allowed.has(m) && !allowed.has(normalizedMail) && !INSTITUTIONAL_EMAIL_RE.test(normalizedMail)) leaks.add('email');
    }
  }
  return [...leaks].map((kind) => ({ part, kind }));
}

export async function auditOutput(input: OutputAuditInput): Promise<{ passed: boolean; leaks: Leak[] }> {
  const leaks: Leak[] = [];
  const { bytes } = input;
  try {
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const zip = await JSZip.loadAsync(bytes);
      for (const entry of Object.values(zip.files)) {
        if (entry.dir) continue;
        leaks.push(...scan('nome de entrada', entry.name, input));
        if (TEXT_PART.test(entry.name)) {
          leaks.push(...scan(entry.name, await entry.async('string'), input));
        } else {
          leaks.push({ part: entry.name, kind: 'unverifiable' });
        }
      }
    } else {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text.includes('\0')) throw new Error('binário');
      leaks.push(...scan('arquivo', text, input));
    }
  } catch {
    leaks.push({ part: 'arquivo', kind: 'unverifiable' });
  }
  return { passed: leaks.length === 0, leaks };
}
