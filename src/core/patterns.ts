/**
 * Expressões regulares endurecidas e validadores compartilhados entre múltiplos formatos
 * do Protocolo Memória Viva (UEMG/UFMG).
 */

export const RE_URL = /https?:\/\/[^\s<>)'"]+/gi;

/** E-mail completo (exige parte local colada antes de '@' — nunca consome palavra anterior com espaço) */
export const RE_FULL_EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?![A-Za-z0-9.-])/gi;

/** E-mail incompleto sem TLD (ex.: usuario@hotmail ou usuario@gmail sem .com) */
export const RE_INCOMPLETE_EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:gmail|hotmail|yahoo|outlook|live|msn|uol|bol|ig|terra|oi|globo|uai)(?![A-Za-z0-9.-])/gi;

/**
 * CPF formatado (XXX.XXX.XXX-XX) ou sem pontos (XXXXXXXXX-XX) em texto livre.
 * Nunca casa CNPJ (XX.XXX.XXX/XXXX-XX) nem natureza de despesa (33.90.39).
 */
export const RE_CPF_FORMATTED =
  /(?<![\d./])\d{3}\.?\d{3}\.?\d{3}-\d{2}(?!\d|[./]\d)/g;

/**
 * RG estadual / padrão MG em texto livre (ex.: M-1.234.567, MG-12.345.678, M 1234567, MG12345678, M-1234567-).
 */
export const RE_RG_STATE =
  /\bM[G]?(?:[-.\s]?\d{1,2}\.\d{3}\.\d{3}(?:-[\dXx])?|[-.\s]?\d{6,8}(?:-[\dXx])?-?)(?![A-Za-z0-9])/g;

/**
 * Telefones em texto livre:
 * - DDI opcional (+55 / 55) + DDD + 7 a 9 dígitos (evita sobrar "5531" antes da tarja)
 * - Com DDD + 7 a 9 dígitos (inclusive anômalos históricos como "31 3223-816" ou "31-99751364")
 * - Com hífen (4-4 ou 5-4)
 * - Isolados de 8 ou 9 dígitos sem hífen (ex.: "353559812" ou celulares antigos)
 */
export const RE_PHONE_IN_TEXT =
  /(?<!\d)(?:(?:\+?55[\s.-]?)?(?:\([1-9]\d\)[\s.-]*(?:9?\d{4}[-.\s]\d{3,4}|\d{8,9})|[1-9]\d[\s.-]+(?:9?\d{4}[-.\s]\d{3,4}|\d{8,9})|9?\d{4}-\d{4})|(?<![A-Za-z0-9])(?:\+?55[\s.-]?)?(?:[1-9]\d(?:9\d{8}|[2-9]\d{7})|[2-9]\d{7,8})(?![A-Za-z0-9]))(?!\d)/g;

/** Rótulos/cabeçalhos orçamentários SIAFI/LOA cujos códigos numéricos não devem disparar detecção genérica de telefone */
export const SIAFI_BUDGET_LABEL_RE =
  /\b(?:PROGRAMA\s+DE\s+TRABALHO|PTRES|A[ÇC][ÃA]O|C[ÓO]D\.?\s*UNID\.?\s*GESTORA|C[ÓO]D\.?\s*(?:DA\s+)?GEST[ÃA]O|NAT\.?\s*(?:DA\s+)?DESPESA)\b/i;

export const RE_PROTECTED_NUMBER_CONTEXT =
  /(?:escavador|lattes|orcid|doi|issn|isbn|processo|edital|lei|portaria|decreto|cep|cnpq|siape|protocolo)\s*[:#nº.]*\s*$/i;

export const RE_INSTITUTIONAL_PHONE_CONTEXT =
  /(?:tel\.?\s*institucional|telefone\s*institucional|secretaria(?:\s+(?:municipal|estadual|de\s+educa[çc][ãa]o|de\s+sa[úu]de))?|sme|ufmg|uemg|prefeitura|minist[ée]rio|reitoria|pr[óo]-reitoria|ramal|ouvidoria|gabinete|setor|0800)\s*[:#-]?\s*$/i;

/** Palavras comuns que não devem entrar no índice de prefixos de e-mail (Passada 2) */
export const STOP_HANDLES = new Set([
  'contato', 'secretaria', 'coordenacao', 'diretoria', 'programa', 'projeto',
  'acoes', 'afirmativas', 'ufmg', 'uemg', 'educacao', 'historia', 'pesquisa',
  'extensao', 'aluno', 'alunos', 'curso', 'cursos', 'equipe', 'bolsista',
  'equidade', 'fundacao', 'universidade', 'instituto', 'faculdade', 'departamento',
  'colegiado', 'graduacao', 'posgraduacao', 'mestrado', 'doutorado', 'proreitoria',
]);

/** Valida dígitos verificadores de CPF brasileiro (11 dígitos numéricos). */
export function isValidBrCpfDigits(digits: string): boolean {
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
