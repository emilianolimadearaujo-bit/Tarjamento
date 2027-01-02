import { inspectLegacyBinaryOffice } from '../engine/legacyOffice';
import {
  redactMemoriaVivaCsv,
  type CsvRedactionOptions,
} from './memoriaVivaCsvRedactor';
import {
  redactMemoriaVivaDocx,
  type DocxRedactionOptions,
} from './memoriaVivaDocxRedactor';
import {
  detectSupportedImageFormat,
  isUnsupportedImageExtension,
} from './memoriaVivaImageRedactor';
import {
  redactMemoriaVivaOdf,
  type OdfRedactionOptions,
} from './memoriaVivaOdfRedactor';
import {
  redactMemoriaVivaPdf,
  type PdfRedactionOptions,
} from './memoriaVivaPdfRedactor';
import {
  redactMemoriaVivaPptx,
  type PptxRedactionOptions,
} from './memoriaVivaPptxRedactor';
import {
  redactMemoriaVivaXlsx,
  type RedactionOptions,
  type RedactionProfile,
  type RedactionResult,
} from './memoriaVivaXlsxRedactor';

export type MemoriaVivaFileKind =
  | 'xlsx'
  | 'docx'
  | 'pptx'
  | 'pdf'
  | 'odt'
  | 'ods'
  | 'odp'
  | 'csv'
  | 'image'
  | 'unsupported_image'
  | 'legacy_binary'
  | 'other';

/**
 * Roteador simples por extensão de arquivo para os módulos isolados
 * (.xlsx | .docx | .pptx | .pdf | .odt | .ods | .odp | .csv | .tsv | imagens)
 * sem acoplamento entre lógicas internas.
 */
export function detectMemoriaVivaFileKind(
  fileName: string,
  mimeType?: string
): MemoriaVivaFileKind {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.pptx') || lower.endsWith('.ppsx') || lower.endsWith('.potx')) return 'pptx';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.odt')) return 'odt';
  if (lower.endsWith('.ods')) return 'ods';
  if (lower.endsWith('.odp')) return 'odp';
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) return 'csv';
  if (detectSupportedImageFormat(fileName, mimeType) !== null) return 'image';
  if (isUnsupportedImageExtension(fileName, mimeType)) return 'unsupported_image';
  if (lower.endsWith('.doc') || lower.endsWith('.xls') || lower.endsWith('.ppt')) {
    return 'legacy_binary';
  }
  return 'other';
}

/**
 * Converte texto colado/carregado (1 nome por linha ou separado por `;`) em lista limpa
 * de nomes para os módulos auxiliares `.docx`, `.pptx`, `.odt`, `.odp` e `.pdf`.
 */
export function parseAuxiliaryNameList(rawText: string): string[] {
  if (!rawText.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of rawText.split(/[\r\n;]+/)) {
    const cleaned = line.replace(/^[\-\*•\d.)\s]+/, '').trim();
    if (cleaned.length < 3) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export interface UnifiedMemoriaVivaRedactionOptions {
  profile: RedactionProfile;
  redactionMode?: 'legal' | 'bar';
  preserveInstitutionalPhones?: boolean;
  hideObservationsInPublic?: boolean;
  scrubMetadata?: boolean;
  discenteNames?: string[];
  preservedDocenteNames?: string[];
  customTerms?: string[];
  pdfDpi?: number;
}

/**
 * Roteia a execução isolada conforme a extensão do arquivo, mantendo os módulos
 * `.xlsx` e `.docx` 100% congelados e independentes e bloqueando reconstrução
 * destrutiva de binários legados Office 97–2003 (`.ppt`, `.xls`, `.doc`).
 */
export async function redactMemoriaVivaFile(
  file: File,
  options: UnifiedMemoriaVivaRedactionOptions
): Promise<RedactionResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const legacyCheck = inspectLegacyBinaryOffice(bytes, file.name);
  if (legacyCheck) {
    throw new Error(`${legacyCheck.title}: ${legacyCheck.message}`);
  }

  const kind = detectMemoriaVivaFileKind(file.name);

  if (kind === 'xlsx') {
    const xlsxOpts: RedactionOptions = {
      profile: options.profile,
      redactionMode: options.redactionMode ?? 'legal',
      preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
      hideObservationsInPublic: options.hideObservationsInPublic ?? false,
    };
    return await redactMemoriaVivaXlsx(bytes, file.name, xlsxOpts);
  }

  if (kind === 'docx') {
    const docxOpts: DocxRedactionOptions = {
      profile: options.profile,
      redactionMode: options.redactionMode ?? 'legal',
      preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
      scrubMetadata: options.scrubMetadata ?? true,
      discenteNames: options.discenteNames,
      preservedDocenteNames: options.preservedDocenteNames,
      customTerms: options.customTerms,
    };
    return await redactMemoriaVivaDocx(bytes, file.name, docxOpts);
  }

  if (kind === 'pptx') {
    const pptxOpts: PptxRedactionOptions = {
      profile: options.profile,
      redactionMode: options.redactionMode ?? 'legal',
      preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
      scrubMetadata: options.scrubMetadata ?? true,
      discenteNames: options.discenteNames,
      preservedDocenteNames: options.preservedDocenteNames,
      customTerms: options.customTerms,
    };
    return await redactMemoriaVivaPptx(bytes, file.name, pptxOpts);
  }

  if (kind === 'odt' || kind === 'ods' || kind === 'odp') {
    const odfOpts: OdfRedactionOptions = {
      profile: options.profile,
      redactionMode: options.redactionMode ?? 'legal',
      preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
      hideObservationsInPublic: options.hideObservationsInPublic ?? false,
      scrubMetadata: options.scrubMetadata ?? true,
      discenteNames: options.discenteNames,
      preservedDocenteNames: options.preservedDocenteNames,
      customTerms: options.customTerms,
    };
    return await redactMemoriaVivaOdf(bytes, file.name, odfOpts);
  }

  if (kind === 'csv') {
    const csvOpts: CsvRedactionOptions = {
      profile: options.profile,
      redactionMode: options.redactionMode ?? 'legal',
      preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
      hideObservationsInPublic: options.hideObservationsInPublic ?? false,
      discenteNames: options.discenteNames,
      preservedDocenteNames: options.preservedDocenteNames,
      customTerms: options.customTerms,
    };
    return await redactMemoriaVivaCsv(bytes, file.name, csvOpts);
  }

  if (kind === 'pdf') {
    const pdfOpts: PdfRedactionOptions = {
      profile: options.profile,
      dpi: options.pdfDpi ?? 200,
      preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
      scrubMetadata: options.scrubMetadata ?? true,
      discenteNames: options.discenteNames,
      preservedDocenteNames: options.preservedDocenteNames,
      customTerms: options.customTerms,
    };
    return await redactMemoriaVivaPdf(bytes, file.name, pdfOpts);
  }

  throw new Error(
    `Extensão não roteada no módulo Memória Viva (.xlsx | .docx | .pptx | .pdf | .odt | .ods | .odp | .csv | .tsv): "${file.name}".`
  );
}
