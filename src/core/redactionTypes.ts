/**
 * Tipos e constantes compartilhados de tarjamento, perfis normativos e auditoria
 * do Protocolo Memória Viva (UEMG/UFMG).
 */

export type RedactionProfile = 'INTERNO_SEM_CONTATOS' | 'PUBLICO_ANONIMIZADO';
export type RedactionStyle = 'LEGAL_TAG' | 'CLASSIC_MASK';

export interface RedactionOptions {
  profile: RedactionProfile;
  /** Estilo principal: 'LEGAL_TAG' (Etiqueta Jurídica LGPD/LAI) ou 'CLASSIC_MASK' (████████████) */
  style?: RedactionStyle;
  /** Alias legado de estilo ('legal' | 'bar') mantido para compatibilidade */
  redactionMode?: 'legal' | 'bar';
  /** Marcador customizado quando style === 'CLASSIC_MASK' ou redactionMode === 'bar' */
  mask?: string;
  /** Preserva telefones precedidos por rótulo institucional (ex.: "tel. institucional SME") */
  preserveInstitutionalPhones?: boolean;
  /** Oculta integralmente a coluna Observacoes nas abas discentes no perfil público (LGPD Art. 12) */
  hideObservationsInPublic?: boolean;
  /** Mantido para compatibilidade de interface */
  stripBulkEmailSheets?: boolean;
  /** Limpa metadados de autoria em docProps/core.xml e docProps/app.xml (padrão: true) */
  scrubMetadata?: boolean;
  /** Termos adicionais informados manualmente pelo usuário */
  customTerms?: string[];
  /** Nome gravado em docProps/core.xml (cp:lastModifiedBy) */
  modifiedByLabel?: string;
}

export interface AuditIssue {
  severity: 'error' | 'warning';
  sheet: string;
  cell?: string;
  rule: string;
  message: string;
}

export interface RedactionAuditReport {
  passed: boolean;
  profile: RedactionProfile;
  sha256: string;
  outputSizeBytes: number;
  redactedCellsCount: number;
  emptiedSharedStringsCount: number;
  removedHyperlinksCount: number;
  nonEmptyCellsBefore?: number;
  nonEmptyCellsAfter?: number;
  issues: AuditIssue[];
}

export interface RedactionResult {
  blob: Blob;
  bytes?: Uint8Array;
  originalSha256?: string;
  suggestedFileName: string;
  audit: RedactionAuditReport;
}

export const DEFAULT_FIXED_MASK = '████████████'; // 12 caracteres fixos
