import type { LegalRedactionCategory } from '../utils/legalRedactionCatalog';

export type SupportedFormat =
  | 'docx'
  | 'doc'
  | 'xlsx'
  | 'xls'
  | 'pptx'
  | 'ppt'
  | 'rtf'
  | 'odt'
  | 'ods'
  | 'odp'
  | 'csv'
  | 'html'
  | 'txt'
  | 'md';

export type SensitiveCategory =
  | 'cpf'
  | 'rg_doc'
  | 'address'
  | 'grades'
  | 'student_id'
  | 'contact'
  | 'birth_date'
  | 'financial'
  | 'health_sensitive'
  | 'academic_id'
  | 'custom';

export type NormProfileId =
  | 'memoria_viva_interno'
  | 'memoria_viva_publico'
  | 'lgpd_ethics'
  | 'double_blind'
  | 'open_data';

export type RedactionStyle = 'legal' | 'bar' | 'label' | 'pseudonym';

export interface TextRunStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface StyledSegment {
  text: string;
  style?: TextRunStyle;
}

export interface ParagraphBlock {
  kind: 'paragraph';
  id: string;
  text: string;
  runs?: StyledSegment[];
  headingLevel?: 1 | 2 | 3;
  listItem?: boolean;
  /** Internal XML location reference for format-preserving export */
  xmlRef?: {
    zipPath: string;
    paragraphIndex: number;
  };
}

export interface TableCellData {
  id: string;
  text: string;
  isHeader?: boolean;
  columnHeader?: string;
  /** Label from the cell immediately to the left (for key-value forms/tables in Word/Excel) */
  rowLabel?: string;
  /** External hyperlink URL attached to this spreadsheet cell (if any) */
  hyperlinkUrl?: string;
  xmlRef?: {
    zipPath: string;
    paragraphIndex?: number;
    paragraphIndices?: Array<{ index: number; start: number; end: number }>;
    cellRef?: string;
    sharedStringIndex?: number;
    isNumeric?: boolean;
  };
}

export interface TableBlock {
  kind: 'table';
  id: string;
  caption?: string;
  rows: TableCellData[][];
}

export type DocumentBlock = ParagraphBlock | TableBlock;

export interface DocumentSection {
  id: string;
  title: string;
  blocks: DocumentBlock[];
}

export interface DocumentMetadata {
  author?: string;
  lastModifiedBy?: string;
  title?: string;
  created?: string;
}

export interface ParsedDocument {
  fileName: string;
  format: SupportedFormat;
  sizeBytes: number;
  sections: DocumentSection[];
  metadata: DocumentMetadata;
  /** Original binary buffer retained so export preserves 100% of original formatting */
  originalBytes: Uint8Array;
}

export interface Finding {
  id: string;
  /** Block ID (for paragraphs) or Cell ID (for tables) */
  unitId: string;
  sectionId: string;
  sectionTitle: string;
  category: SensitiveCategory;
  matchedText: string;
  start: number;
  end: number;
  contextSnippet: string;
  normCitation: string;
  reason: string;
  confidence: 'alta' | 'média';
  approved: boolean;
  pseudonymTag: string;
  /** Present when this finding was created by direct user text selection */
  manualSpanId?: string;
  /** Optional fixed override text (e.g. "[LISTA OCULTADA: LGPD Art. 6º III e Art. 46 — Contatos em Massa]") */
  customReplacement?: string;
  /** Marks findings flagged as institutional/faculty governance review */
  institutionalReview?: boolean;
  /** Standardized LGPD/LAI category for legal redaction identifiers */
  legalCategory?: LegalRedactionCategory;
}

export interface ManualRedactionSpan {
  id: string;
  unitId: string;
  start: number;
  end: number;
  text: string;
  category: SensitiveCategory;
}

export interface CategoryMeta {
  id: SensitiveCategory;
  label: string;
  shortTag: string;
  normCitation: string;
  description: string;
  accentHex: string;
  tintClass: string;
  borderClass: string;
  textClass: string;
}

export interface NormProfileSpec {
  id: NormProfileId;
  label: string;
  shortLabel: string;
  legalBasis: string;
  description: string;
  defaultCategories: SensitiveCategory[];
  scrubMetadataByDefault: boolean;
}
