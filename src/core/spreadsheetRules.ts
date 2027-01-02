/**
 * Regras de classificação de colunas e abas tabulares compartilhadas entre
 * os motores XLSX, CSV, ODS e o motor principal de análise/verificação.
 */

/** Colunas cujo conteúdo deve ser 100% substituído (sem depender de regex) */
export const FULL_CONTACT_COL_PATTERNS: RegExp[] = [
  /^e-?mails?/i,
  /email_(?:principal|alternativo|atualizado|pessoal|fonte|contato)/i,
  /email_/i,
  /^emails?_/i,
  /^telefone/i,
  /^celular/i,
  /^whatsapp/i,
  /^wpp/i,
  /^zap/i,
  /^fone/i,
  /^contato(?:s)?$/i,
  /lista_limpa_para_colar/i,
  /^cpf$/i,
  /^rg$/i,
  /^nis$/i,
  /^masp$/i,
  /endere[cç]o/i,
  /conta_banc/i,
];

/**
 * Colunas de diagnóstico/metadados que NUNCA devem sofrer tarjamento integral
 * (evita apagar etiquetas como "[X] Erro de domínio na fonte (@uai.com)").
 */
export const PROTECTED_METADATA_COL_PATTERNS: RegExp[] = [
  /^id_/i,
  /^id$/i,
  /^status_/i,
  /^categoria/i,
  /^situacao/i,
  /^situa[çc][ãa]o/i,
  /^classificacao/i,
  /^classifica[çc][ãa]o/i,
  /^fonte_drive$/i,
  /^dominio_ou_id$/i,
  /^dom[íi]nio_ou_id$/i,
  /^qtd_/i,
  /^grupo_destinatarios$/i,
  /^grupo_destinat[áa]rios$/i,
  /^portal_lattes/i,
  /^data_contato$/i,
  /^papel_institucional$/i,
];

export const DISCENTE_NAME_COL_PATTERNS: RegExp[] = [
  /^nome[\s_-]+completo$/i,
  /^nome[\s_-]+(?:d[oa](?:\([oa]\))?[\s_-]+)?(?:cursista|alun[oa](?:\(a\))?|discente|bolsista|estudante|participante)s?$/i,
  /^(?:alun[oa](?:\(a\))?|discente|cursista)$/i,
  /^nome$/i,
];

export const DISCENTE_INDIRECT_ID_COL_PATTERNS: RegExp[] = [
  /^link_lattes/i,
  /^perfil_academico/i,
  /^perfil_acad[êe]mico/i,
  /^orcid$/i,
];

/** Colunas que identificam discentes e devem ser anonimizadas no perfil PUBLICO_ANONIMIZADO */
export const DISCENTE_IDENTITY_COL_PATTERNS: RegExp[] = [
  ...DISCENTE_NAME_COL_PATTERNS,
  ...DISCENTE_INDIRECT_ID_COL_PATTERNS,
];

/** Abas institucionais (docentes/coordenação com papel autoral mantêm nome pela regra do projeto) */
export const INSTITUTIONAL_SHEET_PATTERNS: RegExp[] = [
  /docente/i,
  /coordenac/i,
  /coordena[çc]/i,
  /instrucoes/i,
  /instru[çc][õo]es/i,
  /resumo/i,
  /auditoria/i,
];

/** Abas operacionais de disparo Cco (substituídas por marcador único LGPD) */
export const BULK_CCO_SHEET_PATTERNS: RegExp[] = [
  /listas?_copia_rapida/i,
  /listas?_c[óo]pia_r[áa]pida/i,
  /_cco$/i,
];

export function matchesAnyPattern(value: string, patterns: RegExp[]): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return patterns.some((re) => re.test(trimmed));
}

export function isProtectedMetadataColumn(header?: string): boolean {
  if (!header) return false;
  return matchesAnyPattern(header, PROTECTED_METADATA_COL_PATTERNS);
}

export function isBulkCcoSheet(sheetTitle?: string): boolean {
  if (!sheetTitle) return false;
  return matchesAnyPattern(sheetTitle, BULK_CCO_SHEET_PATTERNS);
}

export function isSummaryCoverSheet(sheetTitle?: string): boolean {
  if (!sheetTitle) return false;
  return /^0_|instruc|instru[çc]|resumo/i.test(sheetTitle.trim());
}

export function isDiscenteIdentityColumn(header?: string): boolean {
  if (!header) return false;
  return matchesAnyPattern(header, DISCENTE_IDENTITY_COL_PATTERNS);
}

export function isFullContactColumn(header?: string): boolean {
  if (!header) return false;
  if (isProtectedMetadataColumn(header)) return false;
  return matchesAnyPattern(header, FULL_CONTACT_COL_PATTERNS);
}

/** Subconjunto de colunas de identificacao documental/cadastral (etiqueta Dado Cadastral) */
export const CADASTRAL_DATA_COL_PATTERNS: RegExp[] = [
  /^cpf$/i,
  /^rg$/i,
  /^nis$/i,
  /^masp$/i,
  /^pis/i,
  /^pasep/i,
  /endere[cç]o/i,
  /^cep$/i,
  /conta_banc/i,
  /dados_banc/i,
];

export function isCadastralDataColumn(header?: string): boolean {
  if (!header) return false;
  if (isProtectedMetadataColumn(header)) return false;
  return matchesAnyPattern(header, CADASTRAL_DATA_COL_PATTERNS);
}

export function isBulkContactListColumn(header?: string): boolean {
  if (!header) return false;
  return /lista_limpa_para_colar/i.test(header.trim());
}
