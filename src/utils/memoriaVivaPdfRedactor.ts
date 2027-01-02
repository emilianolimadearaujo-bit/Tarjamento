import { textItemRect } from '../security/pdfGeometry';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from 'pdf-lib';
import {
  buildDiscenteNamePatterns,
  LEGAL_REDACTION_CATALOG,
  normalizeAsciiFilename,
  SHORT_PDF_LEGAL_TAGS,
  stripNameAnnotations,
  type LegalRedactionCategory,
} from './legalRedactionCatalog';
import {
  redactDocxParagraphText,
  type ParagraphSpanReplacement,
} from '../core/paragraphRedactor';
import { computeSha256Hex } from '../core/hash';
import type {
  AuditIssue,
  RedactionAuditReport,
  RedactionProfile,
  RedactionResult,
} from '../core/redactionTypes';

export interface NormalizedPdfRect {
  /** Coordenada X normalizada [0..1] a partir da borda esquerda */
  x: number;
  /** Coordenada Y normalizada [0..1] a partir do topo da página */
  y: number;
  /** Largura normalizada [0..1] */
  width: number;
  /** Altura normalizada [0..1] */
  height: number;
}

export interface PdfRedactionBox {
  id: string;
  pageIndex: number;
  rect: NormalizedPdfRect;
  matchedText: string;
  category: LegalRedactionCategory;
  shortTag: string;
  legalTag: string;
  reason: string;
  confidence: 'alta' | 'média';
  approved: boolean;
  manual: boolean;
}

export interface PdfPageMeta {
  pageIndex: number;
  widthPt: number;
  heightPt: number;
  linkAnnotationsCount: number;
  mailtoOrPersonalLinksCount: number;
}

export interface PdfMetadataInfo {
  title?: string;
  author?: string;
  subject?: string;
  creator?: string;
  producer?: string;
}

export interface PdfAnalysisResult {
  fileName: string;
  sizeBytes: number;
  pageCount: number;
  pages: PdfPageMeta[];
  metadata: PdfMetadataInfo;
  boxes: PdfRedactionBox[];
  originalSha256: string;
  originalBytes: Uint8Array;
  hasTextLayer: boolean;
}

export interface PdfRedactionOptions {
  profile: RedactionProfile;
  /** Resolução mínima obrigatória: 200 DPI (padrão 200; suporta 200–300 DPI) */
  dpi?: number;
  /** Lista auxiliar de nomes discentes a ocultar (1 por item, insensível a acentos NFD) */
  discenteNames?: string[];
  /** Lista auxiliar de docentes/coordenação a preservar (1 por item) */
  preservedDocenteNames?: string[];
  /** Termos extras manuais */
  customTerms?: string[];
  /** Preserva telefones precedidos por rótulo institucional explícito */
  preserveInstitutionalPhones?: boolean;
  /** Limpa metadados internos do PDF (Author/Creator/Producer/XMP). Padrão: true */
  scrubMetadata?: boolean;
  /** Caixas já revisadas (incluindo caixas manuais desenhadas pelo pesquisador) */
  boxes?: PdfRedactionBox[];
  /** Callback de progresso durante a rasterização irreversível */
  onProgress?: (currentPage: number, totalPages: number) => void;
}

export interface PdfRedactionDetailedResult extends RedactionResult {
  bytes: Uint8Array;
  originalSha256: string;
  dpiUsed: number;
  pagesRasterized: number;
  pagesPreservedVector: number;
  removedAnnotationsCount: number;
}

const MIN_PDF_DPI = 200;

let pdfjsModulePromise: Promise<typeof import('pdfjs-dist')> | null = null;
let pdfjsWorkerQueue: Promise<unknown> = Promise.resolve();

/**
 * Serializa o acesso ao worker global do `pdfjs-dist` para evitar corridas entre
 * prévia interativa, reanálise e exportação irreversível (inclusive sob React StrictMode).
 */
function withPdfJsLock<T>(task: () => Promise<T>): Promise<T> {
  const next = pdfjsWorkerQueue.then(task, task);
  pdfjsWorkerQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

/**
 * Carrega `pdfjs-dist` sob demanda e configura o worker local no navegador via `import.meta.url`
 * (sem dependências externas ou CDN), mantendo compatibilidade com execução em Node.
 */
async function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = (async () => {
      const pdfjs = await import('pdfjs-dist');
      if (typeof window !== 'undefined' && pdfjs.GlobalWorkerOptions) {
        if (!pdfjs.GlobalWorkerOptions.workerSrc) {
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url
          ).toString();
        }
      }
      return pdfjs;
    })();
  }
  return pdfjsModulePromise;
}

function foldAscii(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}


function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function isPersonalOrMailtoUrl(url: string): boolean {
  const low = url.trim().toLowerCase();
  return (
    low.startsWith('mailto:') ||
    low.includes('lattes.cnpq.br') ||
    low.includes('buscatextual.cnpq.br') ||
    low.includes('orcid.org') ||
    low.includes('escavador.com') ||
    low.includes('linkedin.com/in/') ||
    low.includes('instagram.com') ||
    low.includes('facebook.com') ||
    low.includes('wa.me') ||
    low.includes('api.whatsapp.com')
  );
}

// ---------------------------------------------------------------------------
// 1. EXTRAÇÃO DE TEXTO + POSIÇÕES E DETECÇÃO AUTOMÁTICA POR LINHA VISUAL
// ---------------------------------------------------------------------------

export interface PositionedTextItem {
  str: string;
  x: number;
  yTop: number;
  width: number;
  height: number;
}

export interface VisualLine {
  yTop: number;
  height: number;
  items: PositionedTextItem[];
}

function groupTextItemsIntoLines(items: PositionedTextItem[]): VisualLine[] {
  const nonEmpty = items.filter((it) => it.str.length > 0);
  if (nonEmpty.length === 0) return [];

  // Ordenar por Y (topo -> base), depois X (esquerda -> direita)
  const sorted = [...nonEmpty].sort((a, b) => {
    const yDiff = a.yTop - b.yTop;
    if (Math.abs(yDiff) > Math.max(3, Math.min(a.height, b.height) * 0.45)) {
      return yDiff;
    }
    return a.x - b.x;
  });

  const lines: VisualLine[] = [];
  for (const item of sorted) {
    const existing = lines.find(
      (line) => Math.abs(line.yTop - item.yTop) <= Math.max(3.5, Math.max(line.height, item.height) * 0.55)
    );
    if (existing) {
      existing.items.push(item);
      existing.height = Math.max(existing.height, item.height);
    } else {
      lines.push({ yTop: item.yTop, height: item.height, items: [item] });
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }
  lines.sort((a, b) => a.yTop - b.yTop);
  return lines;
}

/**
 * Divide uma linha visual em segmentos horizontais independentes sempre que houver
 * uma distância horizontal significativa (`gap > 1.5 * avgCharW`), impedindo que
 * colunas distintas de tabelas históricas (ex.: 1719 | 1818) sejam concatenadas em
 * falsos telefones ou CPFs.
 */
export function splitLineIntoHorizontalSegments(line: VisualLine): VisualLine[] {
  if (line.items.length <= 1) return [line];

  const segments: VisualLine[] = [];
  let current: PositionedTextItem[] = [line.items[0]];

  for (let i = 1; i < line.items.length; i++) {
    const prev = line.items[i - 1];
    const item = line.items[i];
    const gap = item.x - (prev.x + prev.width);

    const prevLen = Math.max(1, prev.str.length);
    const itemLen = Math.max(1, item.str.length);
    const prevCharW = prev.width > 0 ? prev.width / prevLen : prev.height * 0.45;
    const itemCharW = item.width > 0 ? item.width / itemLen : item.height * 0.45;
    const fallbackCharW = Math.min(prev.height, item.height) * 0.45;
    const avgCharW = Math.max(2.5, (prevCharW + itemCharW) / 2 || fallbackCharW);

    if (gap > avgCharW * 1.5) {
      segments.push({
        yTop: line.yTop,
        height: Math.max(...current.map((c) => c.height)),
        items: current,
      });
      current = [item];
    } else {
      current.push(item);
    }
  }

  if (current.length > 0) {
    segments.push({
      yTop: line.yTop,
      height: Math.max(...current.map((c) => c.height)),
      items: current,
    });
  }

  return segments;
}

const PUBLIC_PDF_EDITORIAL_CONTEXT_PATTERNS: RegExp[] = [
  /\bfale\s*\/\s*ufmg\b/i,
  /\bfae\s*\/\s*ufmg\b/i,
  /\bfale\s*[-–—]\s*ufmg\b/i,
  /\bfae\s*[-–—]\s*ufmg\b/i,
  /\bsetor\s+de\s+publica(?:c|ç)(?:o|õ)es\b/i,
  /\bendere(?:c|ç)o\s+para\s+correspond(?:e|ê)ncia\b/i,
  /\bedi(?:c|ç)(?:o|õ)es\b/i,
  /\bimprensa\s+universit(?:a|á)ria\b/i,
  /\biss[n]\b/i,
  /\bisbn\b/i,
  /\beditora\s+ufmg\b/i,
  /\bficha\s+catalogr(?:a|á)fica\b/i,
  /\bcataloga(?:c|ç)(?:a|ã)o\s+na\s+publica(?:c|ç)(?:a|ã)o\b/i,
  /\b(?:cdu|cdd)\s*[:.]?\s*\d/i,
  /\bav\.?\s+ant(?:o|ô)nio\s+carlos,?\s*6627\b/i,
  /\bcampus\s+pampulha\b/i,
  /\bcep\s*31\.?270-?901\b/i,
  /\buniversidade\s+federal\s+de\s+minas\s+gerais\b/i,
  /\bunesp\b/i,
  /\bufscar\b/i,
  /\bfaac\b/i,
  /\bn[úu]cleo\s+pela\s+toler[âa]ncia\b/i,
  /\b(?:depto\.?|departamento)\s+(?:de\s+)?ci[êe]ncias\s+humanas\b/i,
  /\buniversidade\s+(?:estadual\s+paulista|do\s+estado\s+de\s+minas\s+gerais|federal\s+de\s+s[ãa]o\s+carlos)\b/i,
  /\b(?:campus|c[âa]mpus)\s+(?:de\s+)?(?:bauru|pampulha|s[ãa]o\s+carlos|araraquara|mar[íi]lia|assis|franca|presidente\s+prudente|rio\s+claro|botucatu|ilha\s+solteira|belo\s+horizonte|montes\s+claros|divin[óo]polis|barbacena|ibirit[ée]|diamantina)\b/i,
  /\b(?:ufmg|uemg|unesp|ufscar|usp|unicamp|ufrj|unb|ufba|ufpr|ufrgs|ufpe|ufc|uff|uerj)\b[^\n]{0,60}\b(?:campus|c[âa]mpus|depto\.?|departamento|faculdade|instituto|n[úu]cleo|pr[óo]-reitoria|reitoria|faac|fale|fae|fafich)\b/i,
  /\b(?:campus|c[âa]mpus|depto\.?|departamento|faculdade|instituto|n[úu]cleo|pr[óo]-reitoria|reitoria|faac|fale|fae|fafich)\b[^\n]{0,60}\b(?:ufmg|uemg|unesp|ufscar|usp|unicamp|ufrj|unb|ufba|ufpr|ufrgs|ufpe|ufc|uff|uerj)\b/i,
  /\b(?:ufmg|uemg|unesp|ufscar)\b[^\n]{0,80}\b(?:fone|tel(?:efone)?|fax|cep|caixa\s+postal|av\.|avenida|rua|rodovia)\b/i,
];

const PUBLIC_EDITORIAL_EMAIL_RE =
  /@(?:[a-z0-9.-]*\.)?(?:ufmg\.br|letras\.ufmg\.br|fae\.ufmg\.br|editoraufmg\.com\.br|unesp\.br|uemg\.br|ufscar\.br|usp\.br|unicamp\.br|gov\.br|edu\.br)\b|^(?:publicacoes|editora|vivavoz|fale|fae|imprensa|biblioteca|secretaria|coordenacao)@/i;

const PERSONAL_CONTACT_OVERRIDE_RE =
  /@(?:gmail|hotmail|outlook|yahoo|uol|bol|ig|live|icloud|terra|globo)\.(?:com|com\.br|net)\b|\b(?:contato|e-?mail|telefone|celular)\s+pessoal\b|\b(?:endere[çc]o|fone|telefone|cep)\s+residencial\b/i;

const EDITORIAL_BLOCK_BOUNDARY_RE =
  /^\s*(?:cap[ií]tulo|se[cç][aã]o|parte\s+[ivx\d]+|anexo|ap[eê]ndice)\b/i;

const PDF_URL_OR_BIB_TOKEN_RE =
  /(?:https?:\/\/|www\.|scielo\.br|scielo\.php|lattes\.cnpq\.br|doi\.org|dx\.doi\.org|\bpid=|\bscript=|\bissn=|\bisbn=)/i;

const PDF_PREV_LINE_URL_TAIL_RE =
  /(?:https?:\/\/\S+|www\.\S+|scielo\.br\S*|lattes\.cnpq\.br\S*|[?&](?:pid|script|lng|nrm|tlng)=?\S*)$/i;

const PDF_BIBLIOGRAPHY_HEADING_RE =
  /^\s*(?:\d+(?:\.\d+)*\.?\s*[-–—.]?\s*)?(?:REFER[ÊE]NCIAS(?:\s+BIBLIOGR[ÁA]FICAS)?|BIBLIOGRAFIA(?:\s+(?:CONSULTADA|CITADA|B[ÁA]SICA|COMPLEMENTAR))?|OBRAS\s+CITADAS|FONTES\s+BIBLIOGR[ÁA]FICAS)\s*:?\s*$/i;

const PDF_POST_BIBLIOGRAPHY_SECTION_RE =
  /^\s*(?:ANEXOS?|AP[ÊE]NDICES?|FICHA\s+CADASTRAL|FORMUL[ÁA]RIO\b|CADASTRO\s+DE\b)/i;

const PDF_CADASTRAL_FORM_CUE_RE =
  /\b(?:c\.?p\.?f\.?|r\.?g\.?|identidade|data\s+(?:de\s+)?nasc(?:imento)?|endere[çc]o\s+residencial|matr[íi]cula|ficha\s+cadastral|cadastro\s+de\s+bolsistas?|autodeclara[çc][ãa]o|conta\s+corrente|ag[êe]ncia)\s*[:\-]?/i;

const IBGE_SELF_DECLARATION_VALUE_RE =
  /^(?:\(\s*[xX]?\s*\)\s*)?(?:pret[ao]s?|pard[ao]s?|negr[ao]s?|branc[ao]s?|amarel[ao]s?|ind[íi]genas?|quilombolas?|afrodescendentes?|n[ãa]o\s+(?:declarad[ao]|informad[ao]))(?:\s*[\/,;]\s*(?:pret[ao]s?|pard[ao]s?|negr[ao]s?|branc[ao]s?|amarel[ao]s?|ind[íi]genas?|quilombolas?))*\.?$/i;

const RACE_COLOR_ETNIA_LABEL_TAIL_RE =
  /(?:^|[\s|;,(\[•\-–—])((?:cor\s*\/\s*ra[çc]a|ra[çc]a\s*\/\s*cor|cor|ra[çc]a|etnia)\s*[:\-]\s*)$/i;

const BANK_AGENCY_LABELED_RE =
  /\b(?:n[º°o.]*\s*(?:da\s+)?ag[eê]ncia|n[úu]mero\s+da\s+ag[eê]ncia|ag[eê]ncia(?:\s*\/\s*dv)?|ag\.)\s*[:=\-]?\s*([0-9][0-9.\-]{2,8}(?:-[0-9Xx])?)/gi;

const BANK_AGENCY_CODE_RE = /(?<![\d\-./])\d{4}-[0-9Xx](?![\d\-./])/g;

const NON_BANK_CODE_CONTEXT_RE =
  /\b(?:isbn|issn|doi|cep|cnpj|processo|portaria|edital|lei|decreto|resolu[çc][ãa]o|protocolo|cdu|cdd|c[óo]digo\s+postal|siape)\b/i;

/**
 * Detecta números de agência bancária em linhas/segmentos de PDF, tanto rotulados
 * (`Nº da agência: 1514-8`, `Agência: 1514-8`) quanto isolados em colunas de fichas
 * cadastrais (`\b\d{4}-\d\b`, ex.: `1514-8`), sem colidir com ISBN/ISSN/CEP/anos.
 */
export function findPdfBankAgencySpans(
  text: string,
  options: { isEditorialBlock?: boolean } = {}
): ParagraphSpanReplacement[] {
  if (!text) return [];
  const spans: ParagraphSpanReplacement[] = [];
  const legalTag = LEGAL_REDACTION_CATALOG.SENSITIVE_DOCUMENT_ID.cellTag;

  const overlapsExisting = (start: number, end: number) =>
    spans.some((s) => start < s.end && end > s.start);

  // 1) Rótulo explícito ("Nº da agência: 1514-8", "Agência: 1514", "Ag.: 0001-9")
  const labeledRe = new RegExp(BANK_AGENCY_LABELED_RE.source, BANK_AGENCY_LABELED_RE.flags);
  let m: RegExpExecArray | null;
  while ((m = labeledRe.exec(text)) !== null) {
    const val = (m[1] ?? '').trim();
    if (!val || !/\d{3,}/.test(val)) continue;
    const relIdx = m[0].lastIndexOf(val);
    const start = m.index + Math.max(0, relIdx);
    const end = start + val.length;
    if (!overlapsExisting(start, end)) {
      spans.push({
        start,
        end,
        original: val,
        replacement: legalTag,
        category: 'SENSITIVE_DOCUMENT_ID',
      });
    }
  }

  // 2) Código de agência isolado em tabela/coluna de PDF (ex.: "1514-8")
  if (!options.isEditorialBlock) {
    const codeRe = new RegExp(BANK_AGENCY_CODE_RE.source, BANK_AGENCY_CODE_RE.flags);
    while ((m = codeRe.exec(text)) !== null) {
      const val = m[0];
      const start = m.index;
      const end = start + val.length;
      if (overlapsExisting(start, end)) continue;
      const surrounding = text.slice(Math.max(0, start - 32), Math.min(text.length, end + 16));
      if (NON_BANK_CODE_CONTEXT_RE.test(surrounding)) continue;
      spans.push({
        start,
        end,
        original: val,
        replacement: legalTag,
        category: 'SENSITIVE_DOCUMENT_ID',
      });
    }
  }

  return spans;
}

/**
 * Identifica se uma linha de PDF pertence a um bloco de expediente editorial / ficha catalográfica
 * institucional pública (FALE/UFMG, FAE/UFMG, Setor de Publicações, ISBN/ISSN, Imprensa Universitária),
 * evitando falsos positivos em telefones, endereços e expedientes institucionais públicos.
 */
export function isProtectedPdfEditorialContext(
  lineTexts: string[],
  lineIndex: number
): boolean {
  const current = lineTexts[lineIndex] ?? '';
  if (!current) return false;
  if (PERSONAL_CONTACT_OVERRIDE_RE.test(current)) return false;
  if (PUBLIC_PDF_EDITORIAL_CONTEXT_PATTERNS.some((re) => re.test(current))) {
    return true;
  }

  // Verificar até 3 linhas acima sem atravessar divisores de capítulo/seção ou bloco pessoal
  for (let i = lineIndex - 1; i >= Math.max(0, lineIndex - 3); i--) {
    const raw = lineTexts[i] ?? '';
    if (!raw) continue;
    if (EDITORIAL_BLOCK_BOUNDARY_RE.test(raw) || PERSONAL_CONTACT_OVERRIDE_RE.test(raw)) break;
    if (PUBLIC_PDF_EDITORIAL_CONTEXT_PATTERNS.some((re) => re.test(raw))) {
      return true;
    }
  }

  // Verificar até 2 linhas abaixo sem atravessar divisores de capítulo/seção ou bloco pessoal
  for (let i = lineIndex + 1; i <= Math.min(lineTexts.length - 1, lineIndex + 2); i++) {
    const raw = lineTexts[i] ?? '';
    if (!raw) continue;
    if (EDITORIAL_BLOCK_BOUNDARY_RE.test(raw) || PERSONAL_CONTACT_OVERRIDE_RE.test(raw)) break;
    if (PUBLIC_PDF_EDITORIAL_CONTEXT_PATTERNS.some((re) => re.test(raw))) {
      return true;
    }
  }

  return false;
}

function isPdfCadastralFormPage(lineTexts: string[]): boolean {
  const matchedCues = new Set<string>();
  for (const line of lineTexts) {
    const m = line.match(PDF_CADASTRAL_FORM_CUE_RE);
    if (m) {
      matchedCues.add(foldAscii(m[0]).replace(/[^a-z]/g, ''));
      if (matchedCues.size >= 2) return true;
    }
  }
  return false;
}

function isNumericMatchInUrlOrAlnumGlued(
  text: string,
  rep: ParagraphSpanReplacement,
  prevLineText?: string
): boolean {
  const isNumericContact =
    rep.category === 'PRIVATE_CONTACT' &&
    !rep.original.includes('@') &&
    !/^mailto:/i.test(rep.original);
  const isNumericDocId =
    rep.category === 'SENSITIVE_DOCUMENT_ID' &&
    /\d/.test(rep.original) &&
    !/[A-Za-zÀ-ÿ@]{3,}/.test(rep.original);

  if (!isNumericContact && !isNumericDocId) return false;

  // 1) Fronteira negativa de alfanumérico: nunca casar dígitos colados diretamente a letras/dígitos
  //    (ex.: `pid=S0101-546X2002000100008` -> `X` colado antes ou dígito colado depois)
  const charBefore = rep.start > 0 ? text[rep.start - 1] : '';
  const charAfter = rep.end < text.length ? text[rep.end] : '';
  if (/[A-Za-z0-9]/.test(charBefore) || /[A-Za-z0-9]/.test(charAfter)) {
    return true;
  }

  // 2) Contido dentro de URL ou identificador bibliográfico (http://, https://, www., scielo.br, pid=, lattes.cnpq.br)
  let tokStart = rep.start;
  while (tokStart > 0 && !/\s/.test(text[tokStart - 1])) tokStart--;
  let tokEnd = rep.end;
  while (tokEnd < text.length && !/\s/.test(text[tokEnd])) tokEnd++;
  const token = text.slice(tokStart, tokEnd);
  if (PDF_URL_OR_BIB_TOKEN_RE.test(token)) {
    return true;
  }

  // Caso o PDF.js tenha inserido espaço estreito dentro de URL entre `<...>` ou logo após `pid=`/`scielo.br`
  const precedingWindow = text.slice(Math.max(0, rep.start - 80), rep.start);
  if (
    /<[^>]*(?:https?:\/\/|www\.|scielo\.br|lattes\.cnpq\.br|pid=)/i.test(precedingWindow) ||
    /(?:https?:\/\/|www\.|scielo\.br|lattes\.cnpq\.br|\bpid=)\S*\s?$/i.test(precedingWindow)
  ) {
    return true;
  }

  // Continuação de URL quebrada na linha anterior (ex.: `http://www.scielo.br/...&` + `pid=...`)
  if (
    prevLineText &&
    PDF_PREV_LINE_URL_TAIL_RE.test(prevLineText.trim()) &&
    tokStart === 0 &&
    (/[=&/?]/.test(token) ||
      /[A-Za-z]/.test(token) ||
      /^\d{10,20}$/.test(token.replace(/[.,;>)]+$/, '')))
  ) {
    return true;
  }

  return false;
}

/**
 * Filtra falsos positivos específicos de PDFs acadêmicos (MV-DOC-127):
 * 1) Matches numéricos (CPF/telefone/CEP) dentro de URLs ou colados a caracteres alfanuméricos;
 * 2) Falsos positivos de `Cor:` / `Raça:` / `Etnia:` em referências bibliográficas ou títulos de obras;
 * 3) Endereços, fones, faxes e e-mails institucionais em blocos/rodapés de universidades públicas.
 */
export function filterPdfLineReplacements(
  text: string,
  replacements: ParagraphSpanReplacement[],
  context: {
    isEditorialBlock: boolean;
    inBibliographySection: boolean;
    isCadastralFormPage: boolean;
    prevLineText?: string;
  }
): ParagraphSpanReplacement[] {
  const kept: ParagraphSpanReplacement[] = [];

  for (const rep of replacements) {
    // 1) Nunca disparar CPF/telefone/CEP dentro de URLs ou colado a alfanumérico
    if (isNumericMatchInUrlOrAlnumGlued(text, rep, context.prevLineText)) {
      continue;
    }

    // 2) Restringir `Cor:` / `Raça:` / `Etnia:` a fichas cadastrais ou valores curtos IBGE,
    //    nunca em REFERÊNCIAS/BIBLIOGRAFIA nem no meio de títulos de livros/artigos
    if (rep.category === 'SENSITIVE_PERSONAL_DATA') {
      const prefix = text.slice(0, rep.start);
      const labelMatch = prefix.match(RACE_COLOR_ETNIA_LABEL_TAIL_RE);
      if (labelMatch) {
        if (context.inBibliographySection) {
          continue;
        }
        const labelStart = prefix.length - labelMatch[1].length;
        const beforeLabel = prefix.slice(0, labelStart).trim();
        const isProseOrTitleBefore =
          /\b(?:e|ou|de|da|do|das|dos|em|na|no|sobre|como|entre|para|por|com|a|o|as|os)\s*$/i.test(
            beforeLabel
          ) ||
          /[A-ZÀ-Ý]{2,},\s+[A-ZÀ-Ý]/.test(beforeLabel) ||
          (beforeLabel.length > 0 &&
            !/(?:^|\s)\d{1,2}\s*[.)\-–—]?$/.test(beforeLabel) &&
            !/[|;•\-–—:]$/.test(beforeLabel) &&
            /[a-zà-ÿ]{2,}\s+[a-zà-ÿ]{2,}$/i.test(beforeLabel));
        if (isProseOrTitleBefore) {
          continue;
        }

        const val = rep.original.trim();
        const isIbgeValue = IBGE_SELF_DECLARATION_VALUE_RE.test(val);
        if (!isIbgeValue) {
          const isShortFormAnswer =
            context.isCadastralFormPage &&
            val.length <= 25 &&
            val.split(/\s+/).length <= 3 &&
            (beforeLabel === '' || /^(?:\d{1,2}\s*[.)\-–—]?|.*[|;•\-–—])$/.test(beforeLabel));
          if (!isShortFormAnswer) {
            continue;
          }
        }
      }
    }

    // 3) Proteger expedientes editoriais e rodapés institucionais de universidades públicas
    //    (UFMG, UEMG, UNESP, UFSCar, FAAC, FALE, FAE, Depto de Ciências Humanas, Núcleo Pela Tolerância)
    if (context.isEditorialBlock) {
      const isExplicitCpf =
        rep.category === 'SENSITIVE_DOCUMENT_ID' &&
        /\d{3}\.?\d{3}\.?\d{3}-?\d{2}/.test(rep.original);
      const isExplicitDiscente = rep.category === 'DISCENTE_IDENTITY';
      if (!isExplicitCpf && !isExplicitDiscente) {
        const isEmail = rep.original.includes('@');
        if (!isEmail || PUBLIC_EDITORIAL_EMAIL_RE.test(rep.original.trim())) {
          continue;
        }
      }
    }

    kept.push(rep);
  }

  return kept;
}

function buildLineWithOffsets(line: VisualLine): {
  text: string;
  slices: Array<{ item: PositionedTextItem; start: number; end: number }>;
} {
  let text = '';
  const slices: Array<{ item: PositionedTextItem; start: number; end: number }> = [];

  for (let i = 0; i < line.items.length; i++) {
    const item = line.items[i];
    if (i > 0) {
      const prev = line.items[i - 1];
      const gap = item.x - (prev.x + prev.width);
      const needsSpace =
        gap > Math.max(1.5, Math.min(prev.height, item.height) * 0.16) &&
        !text.endsWith(' ') &&
        !item.str.startsWith(' ');
      if (needsSpace) {
        text += ' ';
      }
    }
    const start = text.length;
    text += item.str;
    slices.push({ item, start, end: text.length });
  }

  return { text, slices };
}

function estimateGlyphAdvance(ch: string): number {
  if (ch === ' ') return 0.28;
  if ('iIljtf!|.,;:\'`'.includes(ch)) return 0.30;
  if ('r()[]{}-/\\"'.includes(ch)) return 0.36;
  if ('mw'.includes(ch)) return 0.82;
  if ('MW@%&'.includes(ch)) return 0.94;
  if (ch >= 'A' && ch <= 'Z') return 0.70;
  if (ch >= '0' && ch <= '9') return 0.56;
  return 0.54;
}

function cumulativeGlyphAdvance(str: string, endIndex: number): number {
  let sum = 0;
  const limit = Math.min(str.length, Math.max(0, endIndex));
  for (let i = 0; i < limit; i++) {
    sum += estimateGlyphAdvance(str[i]);
  }
  return sum;
}

function computeSpanNormalizedRect(
  rep: ParagraphSpanReplacement,
  slices: Array<{ item: PositionedTextItem; start: number; end: number }>,
  pageWidthPt: number,
  pageHeightPt: number
): NormalizedPdfRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxItemHeight = 10;

  for (const s of slices) {
    if (rep.end <= s.start || rep.start >= s.end) continue;
    const str = s.item.str;
    const itemLen = Math.max(1, s.end - s.start);
    const localStart = Math.max(0, rep.start - s.start);
    const localEnd = Math.min(itemLen, rep.end - s.start);

    const totalAdv = Math.max(0.01, cumulativeGlyphAdvance(str, str.length));
    const fracStart = cumulativeGlyphAdvance(str, localStart) / totalAdv;
    const fracEnd = cumulativeGlyphAdvance(str, localEnd) / totalAdv;

    const ix0 = s.item.x + s.item.width * fracStart;
    const ix1 = s.item.x + s.item.width * fracEnd;
    const iy0 = s.item.yTop;
    const iy1 = s.item.yTop + s.item.height;

    if (ix0 < minX) minX = ix0;
    if (ix1 > maxX) maxX = ix1;
    if (iy0 < minY) minY = iy0;
    if (iy1 > maxY) maxY = iy1;
    if (s.item.height > maxItemHeight) maxItemHeight = s.item.height;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;

  // Margem de segurança proporcional ao corpo da fonte para cobrir 100% dos glifos nas bordas
  const padX = Math.max(3.5, maxItemHeight * 0.30);
  const padY = Math.max(2.0, maxItemHeight * 0.16);
  const x = clamp01((minX - padX) / pageWidthPt);
  const y = clamp01((minY - padY) / pageHeightPt);
  const x2 = clamp01((maxX + padX) / pageWidthPt);
  const y2 = clamp01((maxY + padY) / pageHeightPt);

  return {
    x,
    y,
    width: Math.max(0.015, x2 - x),
    height: Math.max(0.012, y2 - y),
  };
}

/**
 * Analisa um arquivo `.pdf` localmente no navegador (via `pdfjs-dist`), extraindo páginas,
 * metadados, anotações clicáveis (`mailto:`/URLs) e posições exatas de dados sensíveis e
 * nomes da lista auxiliar de discentes para revisão humana antes da queima irreversível.
 */
export async function analyzePdfDocument(
  inputBytes: Uint8Array,
  fileName: string,
  options: {
    profile: RedactionProfile;
    discenteNames?: string[];
    preservedDocenteNames?: string[];
    customTerms?: string[];
    preserveInstitutionalPhones?: boolean;
  }
): Promise<PdfAnalysisResult> {
  return withPdfJsLock(async () => {
  const originalSha256 = await computeSha256Hex(inputBytes);
  const pdfjs = await loadPdfJs();

  // Passar uma cópia do buffer para o pdfjs (o worker pode transferir o ArrayBuffer)
  const loadingCopy = new Uint8Array(inputBytes.byteLength);
  loadingCopy.set(inputBytes);

  const loadingTask = pdfjs.getDocument({
    data: loadingCopy,
    useSystemFonts: true,
  });
  const pdfDoc = await loadingTask.promise;

  const discenteList = (options.discenteNames ?? [])
    .map(stripNameAnnotations)
    .filter((n) => n.length >= 4);
  const docenteList = (options.preservedDocenteNames ?? [])
    .map(stripNameAnnotations)
    .filter((n) => n.length >= 4);
  const preservedDocenteSet = new Set(docenteList.map(foldAscii));
  const discentePatterns =
    options.profile === 'PUBLICO_ANONIMIZADO' && discenteList.length > 0
      ? buildDiscenteNamePatterns(discenteList, docenteList)
      : [];

  let metadata: PdfMetadataInfo = {};
  try {
    const meta = await pdfDoc.getMetadata();
    const info = (meta?.info ?? {}) as Record<string, unknown>;
    metadata = {
      title: typeof info.Title === 'string' && info.Title.trim() ? info.Title.trim() : undefined,
      author: typeof info.Author === 'string' && info.Author.trim() ? info.Author.trim() : undefined,
      subject: typeof info.Subject === 'string' && info.Subject.trim() ? info.Subject.trim() : undefined,
      creator: typeof info.Creator === 'string' && info.Creator.trim() ? info.Creator.trim() : undefined,
      producer: typeof info.Producer === 'string' && info.Producer.trim() ? info.Producer.trim() : undefined,
    };
  } catch {
    // Metadata optional
  }

  const pages: PdfPageMeta[] = [];
  const boxes: PdfRedactionBox[] = [];
  let boxCounter = 1;
  let totalTextItems = 0;
  let inBibliographySection = false;

  for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const pageWidthPt = viewport.width;
    const pageHeightPt = viewport.height;

    const textContent = await page.getTextContent();
    const positionedItems: PositionedTextItem[] = [];

    for (const rawItem of textContent.items) {
      if (!('str' in rawItem) || !rawItem.str) continue;
      totalTextItems++;
      const rect = textItemRect(viewport.transform, {
        transform: rawItem.transform,
        width: rawItem.width,
        height: rawItem.height,
      });
      positionedItems.push({
        str: rawItem.str,
        x: rect.x,
        yTop: rect.y,
        width: Math.max(4, rect.width),
        height: Math.max(6, rect.height),
      });
    }

    const lines = groupTextItemsIntoLines(positionedItems);
    const fullLineTexts = lines.map((l) => buildLineWithOffsets(l).text);
    const isCadastralFormPage = isPdfCadastralFormPage(fullLineTexts);

    for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
      const line = lines[lineIdx];
      const fullLineTrimmed = (fullLineTexts[lineIdx] ?? '').trim();
      if (PDF_BIBLIOGRAPHY_HEADING_RE.test(fullLineTrimmed)) {
        inBibliographySection = true;
      } else if (inBibliographySection && PDF_POST_BIBLIOGRAPHY_SECTION_RE.test(fullLineTrimmed)) {
        inBibliographySection = false;
      }

      const isEditorialBlock = isProtectedPdfEditorialContext(fullLineTexts, lineIdx);
      const prevLineText = lineIdx > 0 ? fullLineTexts[lineIdx - 1] : undefined;
      const segments = splitLineIntoHorizontalSegments(line);

      for (const segment of segments) {
        const { text, slices } = buildLineWithOffsets(segment);
        if (!text.trim()) continue;

        const detected = redactDocxParagraphText(text, {
          profile: options.profile,
          redactionMode: 'legal',
          barMask: '████████████',
          preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
          discentePatterns,
          preservedDocenteSet,
          customTerms: options.customTerms ?? [],
        });

        const bankSpans = findPdfBankAgencySpans(text, { isEditorialBlock });
        const mergedReplacements: ParagraphSpanReplacement[] = [...detected.replacements];
        for (const bs of bankSpans) {
          const overlaps = mergedReplacements.some((r) => bs.start < r.end && bs.end > r.start);
          if (!overlaps) {
            mergedReplacements.push(bs);
          }
        }

        const filteredReplacements = filterPdfLineReplacements(text, mergedReplacements, {
          isEditorialBlock,
          inBibliographySection,
          isCadastralFormPage,
          prevLineText,
        });

        for (const rep of filteredReplacements) {
          const rect = computeSpanNormalizedRect(rep, slices, pageWidthPt, pageHeightPt);
          if (!rect) continue;
          boxes.push({
            id: `pdf-box-${boxCounter++}`,
            pageIndex: pageNum - 1,
            rect,
            matchedText: rep.original,
            category: rep.category,
            shortTag: SHORT_PDF_LEGAL_TAGS[rep.category],
            legalTag: LEGAL_REDACTION_CATALOG[rep.category].cellTag,
            reason: LEGAL_REDACTION_CATALOG[rep.category].shortLabel,
            confidence: 'alta',
            approved: true,
            manual: false,
          });
        }
      }
    }

    // Inspecionar anotações clicáveis (Link / mailto: / URLs pessoais)
    let linkAnnotationsCount = 0;
    let mailtoOrPersonalLinksCount = 0;
    try {
      const annotations = await page.getAnnotations();
      for (const annot of annotations) {
        if (annot.subtype !== 'Link') continue;
        linkAnnotationsCount++;
        const url = String(annot.url ?? annot.unsafeUrl ?? '');
        if (url && isPersonalOrMailtoUrl(url)) {
          mailtoOrPersonalLinksCount++;
          // Se o link ainda não estiver coberto por uma caixa de texto, adicionar caixa na área do link
          if (Array.isArray(annot.rect) && annot.rect.length === 4) {
            const [rx1, ry1, rx2, ry2] = annot.rect as number[];
            const t = viewport.transform as unknown as number[];
            const rectPts = [
              [rx1, ry1],
              [rx1, ry2],
              [rx2, ry1],
              [rx2, ry2],
            ].map(([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]);
            const vx1 = Math.min(...rectPts.map((q) => q[0]));
            const vy1 = Math.min(...rectPts.map((q) => q[1]));
            const vx2 = Math.max(...rectPts.map((q) => q[0]));
            const vy2 = Math.max(...rectPts.map((q) => q[1]));
            const normRect: NormalizedPdfRect = {
              x: clamp01(vx1 / pageWidthPt),
              y: clamp01(vy1 / pageHeightPt),
              width: Math.max(0.02, clamp01((vx2 - vx1) / pageWidthPt)),
              height: Math.max(0.014, clamp01((vy2 - vy1) / pageHeightPt)),
            };
            const alreadyCovered = boxes.some(
              (b) =>
                b.pageIndex === pageNum - 1 &&
                Math.abs(b.rect.x - normRect.x) < 0.04 &&
                Math.abs(b.rect.y - normRect.y) < 0.02
            );
            if (!alreadyCovered) {
              const cat: LegalRedactionCategory = url.toLowerCase().startsWith('mailto:')
                ? 'PRIVATE_CONTACT'
                : 'DISCENTE_INDIRECT_ID';
              boxes.push({
                id: `pdf-box-${boxCounter++}`,
                pageIndex: pageNum - 1,
                rect: normRect,
                matchedText: url,
                category: cat,
                shortTag: SHORT_PDF_LEGAL_TAGS[cat],
                legalTag: LEGAL_REDACTION_CATALOG[cat].cellTag,
                reason: `Link ativo detectado em anotação PDF (${cat === 'PRIVATE_CONTACT' ? 'mailto:' : 'perfil pessoal'})`,
                confidence: 'alta',
                approved: true,
                manual: false,
              });
            }
          }
        }
      }
    } catch {
      // Annotations optional
    }

    pages.push({
      pageIndex: pageNum - 1,
      widthPt: pageWidthPt,
      heightPt: pageHeightPt,
      linkAnnotationsCount,
      mailtoOrPersonalLinksCount,
    });
  }

  await loadingTask.destroy();

  return {
    fileName,
    sizeBytes: inputBytes.byteLength,
    pageCount: pages.length,
    pages,
    metadata,
    boxes,
    originalSha256,
    originalBytes: inputBytes,
    hasTextLayer: totalTextItems > 0,
  };
  });
}

// ---------------------------------------------------------------------------
// 2. RENDERIZAÇÃO DE PÁGINA PARA PRÉVIA INTERATIVA OU QUEIMA EM >= 200 DPI
// ---------------------------------------------------------------------------

/**
 * Escolhe o rótulo e o tamanho de fonte ideais para uma caixa de tarja no PDF,
 * reduzindo a fonte automaticamente ou alternando para o rótulo compacto
 * `OCULTADO (LGPD/LAI)` (e `OCULTADO`) em caixas estreitas, sem cortar bordas.
 */
export function selectPdfBoxLabel(params: {
  category: LegalRedactionCategory;
  shortTag?: string;
  availW: number;
  availH: number;
  canvasHeight: number;
  measureWidth: (text: string, fontSizePx: number) => number;
}): { text: string; fontSize: number } | null {
  const { category, shortTag, availW, availH, canvasHeight, measureWidth } = params;
  if (availW < 16 || availH < 6) return null;

  const candidates = [
    shortTag || SHORT_PDF_LEGAL_TAGS[category],
    'OCULTADO (LGPD/LAI)',
    'OCULTADO (LGPD)',
    'OCULTADO',
  ];

  // Margem de folga horizontal de 6% para nunca encostar nem cortar nas bordas
  const safeMaxW = availW * 0.94;
  const maxFontSize = Math.max(
    5,
    Math.min(Math.floor(availH * 0.68), Math.max(10, Math.round(canvasHeight * 0.0095)))
  );
  const minFontSize = 5;

  for (const candidate of candidates) {
    let size = maxFontSize;
    while (size >= minFontSize) {
      if (measureWidth(candidate, size) <= safeMaxW) {
        return { text: candidate, fontSize: size };
      }
      size -= 0.5;
    }
  }

  return null;
}

/**
 * Desenha fisicamente as caixas de tarja irreversível com a etiqueta legal curta legível
 * diretamente sobre os pixels do canvas (destruindo qualquer caractere subjacente).
 */
export function burnRedactionBoxesOntoCanvas(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  boxes: PdfRedactionBox[]
): void {
  for (const box of boxes) {
    if (!box.approved) continue;

    // Margem mínima em pixels para garantir cobertura total de ascendentes/descendentes
    const bleed = Math.max(2, Math.round(canvasWidth * 0.0015));
    const rx = Math.max(0, Math.floor(box.rect.x * canvasWidth) - bleed);
    const ry = Math.max(0, Math.floor(box.rect.y * canvasHeight) - bleed);
    const rw = Math.min(canvasWidth - rx, Math.ceil(box.rect.width * canvasWidth) + bleed * 2);
    const rh = Math.min(canvasHeight - ry, Math.ceil(box.rect.height * canvasHeight) + bleed * 2);

    ctx.save();
    // Preenchimento opaco escuro (tarja física irreversível)
    ctx.fillStyle = '#171A18';
    ctx.fillRect(rx, ry, rw, rh);

    // Moldura sutil para legibilidade arquivística
    ctx.strokeStyle = '#333B36';
    ctx.lineWidth = Math.max(1, Math.round(canvasWidth / 1200));
    ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));

    // Etiqueta jurídica curta legível ajustada proporcionalmente ao retângulo (sem cortes nas bordas)
    const padX = Math.max(4, Math.round(rw * 0.05));
    const padY = Math.max(2, Math.round(rh * 0.12));
    const availW = rw - padX * 2;
    const availH = rh - padY * 2;

    const chosen = selectPdfBoxLabel({
      category: box.category,
      shortTag: box.shortTag,
      availW,
      availH,
      canvasHeight,
      measureWidth: (text, size) => {
        ctx.font = `600 ${size}px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        return ctx.measureText(text).width;
      },
    });

    if (chosen) {
      ctx.font = `600 ${chosen.fontSize}px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx.fillStyle = '#F5F2EB';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.beginPath();
      ctx.rect(rx + padX - 1, ry + 1, Math.max(1, rw - (padX - 1) * 2), Math.max(1, rh - 2));
      ctx.clip();
      ctx.fillText(
        chosen.text,
        Math.round(rx + rw / 2),
        Math.round(ry + rh / 2),
        Math.max(1, Math.floor(availW))
      );
    }
    ctx.restore();
  }
}

/**
 * Renderiza uma única página de PDF para um elemento `<canvas>` no navegador (para visualização na mesa).
 */
export async function renderPdfPageToCanvas(
  pdfBytes: Uint8Array,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  scale = 1.4
): Promise<{ widthPx: number; heightPx: number }> {
  return withPdfJsLock(async () => {
    const pdfjs = await loadPdfJs();
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const loadingTask = pdfjs.getDocument({
      data: copy,
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;

    try {
      const page = await pdfDoc.getPage(pageIndex + 1);
      const viewport = page.getViewport({ scale });
      const w = Math.max(1, Math.floor(viewport.width));
      const h = Math.max(1, Math.floor(viewport.height));
      const offscreen = document.createElement('canvas');
      offscreen.width = w;
      offscreen.height = h;
      const offCtx = offscreen.getContext('2d');
      if (!offCtx) throw new Error('Contexto 2D indisponível para renderizar página PDF.');
      offCtx.fillStyle = '#FFFFFF';
      offCtx.fillRect(0, 0, w, h);
      await page.render({ canvasContext: offCtx, viewport, canvas: offscreen }).promise;

      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Contexto 2D indisponível para exibir página PDF.');
      ctx.drawImage(offscreen, 0, 0);
      offscreen.width = 0;
      offscreen.height = 0;
      return { widthPx: w, heightPx: h };
    } finally {
      await loadingTask.destroy();
    }
  });
}

/**
 * Remonta um PDF limpo e irreversível (via `pdf-lib`) a partir de imagens rasterizadas por página,
 * sem camada de texto, sem links clicáveis (`/Annots` / `/URI` / `mailto:`), sem AcroForm e com
 * metadados internos (Author/Creator/Producer/XMP) higienizados.
 */
export async function buildIrreversiblePdfFromRasterPages(
  rasterPages: Array<{
    widthPt: number;
    heightPt: number;
    imageBytes: Uint8Array;
    format: 'png' | 'jpeg';
  }>,
  options: { scrubMetadata?: boolean } = {}
): Promise<Uint8Array> {
  const outDoc = await PDFDocument.create();

  for (const rp of rasterPages) {
    const page = outDoc.addPage([rp.widthPt, rp.heightPt]);
    const embedded =
      rp.format === 'png'
        ? await outDoc.embedPng(rp.imageBytes)
        : await outDoc.embedJpg(rp.imageBytes);
    page.drawImage(embedded, {
      x: 0,
      y: 0,
      width: rp.widthPt,
      height: rp.heightPt,
    });
    // Garantir remoção explícita de qualquer array /Annots (inclusive vazio criado pelo pdf-lib)
    page.node.delete(PDFName.of('Annots'));
  }

  if (options.scrubMetadata !== false) {
    outDoc.setTitle('');
    outDoc.setAuthor('Autoria Ocultada');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setCreator('Programa Memória Viva — Tarjamento Visual Irreversível');
    outDoc.setProducer('Programa Memória Viva (LGPD/LAI)');
    // Remover eventual stream XMP (/Metadata), AcroForm e ações interativas do catálogo
    outDoc.catalog.delete(PDFName.of('Metadata'));
    outDoc.catalog.delete(PDFName.of('AcroForm'));
    outDoc.catalog.delete(PDFName.of('JavaScript'));
    outDoc.catalog.delete(PDFName.of('OpenAction'));
    outDoc.catalog.delete(PDFName.of('Outlines'));
    outDoc.catalog.delete(PDFName.of('Names'));
    outDoc.catalog.delete(PDFName.of('Dests'));
    outDoc.catalog.delete(PDFName.of('StructTreeRoot'));
  }

  return await outDoc.save();
}

export interface SelectiveRasterPageInput {
  widthPt: number;
  heightPt: number;
  imageBytes: Uint8Array;
  format: 'png' | 'jpeg';
}

/**
 * Monta um PDF com RASTERIZAÇÃO SELETIVA por página via `pdf-lib`:
 * - Páginas presentes em `rasterizedPagesByIndex` são substituídas por imagem rasterizada
 *   irreversível (0 camada de texto, 0 `/Annots`/links).
 * - Páginas sem nenhuma ocultação são copiadas INTACTAS (vetoriais, com Ctrl+F e peso original).
 * - Metadados globais (`Author: Autoria Ocultada`, `Producer: Programa Memória Viva (LGPD/LAI)`)
 *   são sempre higienizados.
 */
export async function buildSelectiveRedactedPdf(
  originalPdfBytes: Uint8Array,
  rasterizedPagesByIndex: Map<number, SelectiveRasterPageInput>,
  options: { scrubMetadata?: boolean } = {}
): Promise<Uint8Array> {
  const srcDoc = await PDFDocument.load(originalPdfBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const outDoc = await PDFDocument.create();
  const pageCount = srcDoc.getPageCount();

  for (let i = 0; i < pageCount; i++) {
    const rp = rasterizedPagesByIndex.get(i);
    if (rp) {
      const page = outDoc.addPage([rp.widthPt, rp.heightPt]);
      const embedded =
        rp.format === 'png'
          ? await outDoc.embedPng(rp.imageBytes)
          : await outDoc.embedJpg(rp.imageBytes);
      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: rp.widthPt,
        height: rp.heightPt,
      });
      page.node.delete(PDFName.of('Annots'));
    } else {
      const srcPageNode = srcDoc.getPage(i).node;
      for (const key of ['Annots', 'AA', 'B', 'StructParents']) {
        srcPageNode.delete(PDFName.of(key));
      }
      const [copied] = await outDoc.copyPages(srcDoc, [i]);
      for (const key of ['Annots', 'AA', 'B', 'StructParents']) {
        copied.node.delete(PDFName.of(key));
      }
      outDoc.addPage(copied);
    }
  }

  if (options.scrubMetadata !== false) {
    outDoc.setTitle('');
    outDoc.setAuthor('Autoria Ocultada');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setCreator('Programa Memória Viva — Tarjamento Visual Irreversível');
    outDoc.setProducer('Programa Memória Viva (LGPD/LAI)');
    outDoc.catalog.delete(PDFName.of('Metadata'));
    outDoc.catalog.delete(PDFName.of('AcroForm'));
    outDoc.catalog.delete(PDFName.of('JavaScript'));
    outDoc.catalog.delete(PDFName.of('OpenAction'));
  }

  return await outDoc.save();
}

// ---------------------------------------------------------------------------
function decodePdfHexBytes(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (clean.length < 2) return '';
  const even = clean.length % 2 === 0 ? clean : `${clean}0`;
  const bytes = new Uint8Array(even.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(even.slice(i * 2, i * 2 + 2), 16);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  if (bytes.length >= 4 && bytes.length % 2 === 0 && bytes[0] === 0) {
    let zeroEven = 0;
    for (let i = 0; i < bytes.length; i += 2) {
      if (bytes[i] === 0) zeroEven++;
    }
    if (zeroEven >= bytes.length / 4) {
      let out = '';
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      }
      return out;
    }
  }
  return new TextDecoder('latin1').decode(bytes);
}

/**
 * Varre TODOS os objetos indiretos e streams descomprimidos (não-imagem/não-fonte)
 * do PDF via pdf-lib, decodificando strings literais e hexadecimais para detectar
 * vazamentos em objetos órfãos ou streams FlateDecode.
 */
export function extractAllPdfStreamsText(pdfDoc: PDFDocument): string {
  const chunks: string[] = [];
  const latin1 = new TextDecoder('latin1');

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const subtype = obj.dict.lookup(PDFName.of('Subtype'));
      if (
        subtype === PDFName.of('Image') ||
        subtype === PDFName.of('Type1C') ||
        subtype === PDFName.of('CIDFontType0C') ||
        subtype === PDFName.of('OpenType') ||
        obj.dict.has(PDFName.of('Length1'))
      ) {
        continue;
      }

      let decodedBytes: Uint8Array;
      try {
        decodedBytes = decodePDFRawStream(obj).decode();
      } catch {
        decodedBytes = obj.contents;
      }

      const raw = latin1.decode(decodedBytes);
      chunks.push(raw);

      const hexRe = /<([0-9A-Fa-f\s]{4,})>/g;
      let hm: RegExpExecArray | null;
      while ((hm = hexRe.exec(raw)) !== null) {
        const txt = decodePdfHexBytes(hm[1]);
        if (txt.trim()) chunks.push(txt);
      }

      const litRe = /\(((?:\\.|[^\\()])+)\)/g;
      let lm: RegExpExecArray | null;
      while ((lm = litRe.exec(raw)) !== null) {
        const txt = lm[1].replace(/\\([()\\])/g, '$1');
        if (txt.trim()) chunks.push(txt);
      }
    } else if (obj instanceof PDFString) {
      chunks.push(obj.decodeText());
    } else if (obj instanceof PDFHexString) {
      chunks.push(obj.decodeText());
    }
  }

  return chunks.join(' ');
}

// 3. AUTOAUDITORIA PÓS-GRAVAÇÃO OBRIGATÓRIA PARA PDF
// ---------------------------------------------------------------------------

export async function auditRedactedPdf(
  redactedPdfBytes: Uint8Array,
  options: {
    profile: RedactionProfile;
    outputFileName?: string;
    redactedTerms?: string[];
    discenteNames?: string[];
    scrubMetadata?: boolean;
    redactedBoxesCount: number;
    removedAnnotationsCount?: number;
    /** Índices 0-based das páginas rasterizadas. Se omitido, assume todas as páginas rasterizadas. */
    rasterizedPageIndices?: number[];
  }
): Promise<RedactionAuditReport> {
  const issues: AuditIssue[] = [];
  const isPublic = options.profile === 'PUBLICO_ANONIMIZADO';
  const scrubMeta = options.scrubMetadata ?? true;
  const sha256 = await computeSha256Hex(redactedPdfBytes);

  // 1) Nome do arquivo no perfil público
  if (
    isPublic &&
    options.outputFileName &&
    /(?<![A-Za-z0-9])(?:RESTRITO|CONFIDENCIAL|SIGILOSO)(?![A-Za-z0-9])/i.test(
      options.outputFileName
    )
  ) {
    issues.push({
      severity: 'error',
      sheet: 'Arquivo',
      rule: 'RESTRICTED_FILENAME',
      message: `O nome de saída "${options.outputFileName}" ainda contém rótulo restrito no perfil público.`,
    });
  }

  // 2) Inspeção estrutural via pdf-lib (anotações, links URI/mailto, AcroForm, metadados)
  let pdfLibDoc: PDFDocument;
  try {
    pdfLibDoc = await PDFDocument.load(redactedPdfBytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
  } catch (err) {
    issues.push({
      severity: 'error',
      sheet: 'PDF',
      rule: 'PDF_STRUCTURE_INVALID',
      message: `Falha ao reabrir o PDF gerado para auditoria: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
    return {
      passed: false,
      profile: options.profile,
      sha256,
      outputSizeBytes: redactedPdfBytes.byteLength,
      redactedCellsCount: options.redactedBoxesCount,
      emptiedSharedStringsCount: 0,
      removedHyperlinksCount: options.removedAnnotationsCount ?? 0,
      issues,
    };
  }

  // Verificar metadados internos globais
  if (scrubMeta) {
    const author = (pdfLibDoc.getAuthor() ?? '').trim();
    if (author && author !== 'Autoria Ocultada') {
      issues.push({
        severity: 'error',
        sheet: 'Metadados PDF',
        rule: 'PDF_METADATA_LEAK',
        message: `Campo Author ainda expõe autoria original ("${author}").`,
      });
    }
    const producer = (pdfLibDoc.getProducer() ?? '').trim();
    if (producer && producer !== 'Programa Memória Viva (LGPD/LAI)') {
      issues.push({
        severity: 'warning',
        sheet: 'Metadados PDF',
        rule: 'PDF_PRODUCER_MISMATCH',
        message: `Campo Producer divergente do padrão higienizado ("${producer}").`,
      });
    }
    const title = (pdfLibDoc.getTitle() ?? '').trim();
    const subject = (pdfLibDoc.getSubject() ?? '').trim();
    if (title || subject) {
      issues.push({
        severity: 'warning',
        sheet: 'Metadados PDF',
        rule: 'PDF_METADATA_RESIDUAL',
        message: 'Campos Title/Subject ainda preenchidos nos metadados do PDF.',
      });
    }
  }

  const pages = pdfLibDoc.getPages();
  const rasterizedSet = new Set<number>(
    options.rasterizedPageIndices !== undefined
      ? options.rasterizedPageIndices
      : pages.map((_, idx) => idx)
  );
  const allPagesRasterized = rasterizedSet.size === pages.length;

  // Verificar ausência total de /Annots não-vazios em TODAS as páginas rasterizadas
  for (let i = 0; i < pages.length; i++) {
    if (!rasterizedSet.has(i)) continue;
    const annots = pages[i].node.lookup(PDFName.of('Annots'));
    const hasAnnots =
      annots instanceof PDFArray ? annots.size() > 0 : Boolean(annots);
    if (hasAnnots) {
      issues.push({
        severity: 'error',
        sheet: `Página ${i + 1}`,
        rule: 'PDF_ANNOTATIONS_LEAK',
        message: 'Anotações/links clicáveis (/Annots) ainda presentes na página rasterizada.',
      });
    }
  }

  // Verificar ausência de dicionários /Type /Page órfãos (ex.: página tarjada arrastada por link interno)
  const activePageRefs = new Set<string>(pages.map((p) => p.ref.toString()));
  let orphanPageCount = 0;
  for (const [ref, obj] of pdfLibDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.lookup(PDFName.of('Type')) === PDFName.of('Page')) {
      if (!activePageRefs.has(ref.toString())) {
        orphanPageCount++;
      }
    }
  }
  if (orphanPageCount > 0) {
    issues.push({
      severity: 'error',
      sheet: 'Objetos PDF',
      rule: 'PDF_ORPHAN_PAGE_LEAK',
      message: `${orphanPageCount} objeto(s) /Type /Page órfão(s) detectado(s) fora da árvore ativa de páginas (possível vazamento de página tarjada).`,
    });
  }

  const allStreamsText = extractAllPdfStreamsText(pdfLibDoc);

  // Verificar ausência de formulários interativos (/AcroForm) ou /JavaScript
  if (pdfLibDoc.catalog.get(PDFName.of('AcroForm'))) {
    issues.push({
      severity: 'error',
      sheet: 'Catálogo PDF',
      rule: 'PDF_ACROFORM_LEAK',
      message: 'Formulário interativo (/AcroForm) ainda presente no PDF final.',
    });
  }
  if (pdfLibDoc.catalog.get(PDFName.of('JavaScript')) || pdfLibDoc.catalog.get(PDFName.of('OpenAction'))) {
    issues.push({
      severity: 'error',
      sheet: 'Catálogo PDF',
      rule: 'PDF_SCRIPT_LEAK',
      message: 'Ação/script interativo ainda presente no catálogo do PDF.',
    });
  }

  // 3) Varredura estrutural rápida O(N) (Latin-1 via TextDecoder, ignorando payloads binários de imagem)
  const fullLatin1 = new TextDecoder('latin1').decode(redactedPdfBytes);
  let structuralLatin1 = '';
  let scanPos = 0;
  while (scanPos < fullLatin1.length) {
    const imgIdx = fullLatin1.indexOf('/Subtype /Image', scanPos);
    const imgTightIdx = fullLatin1.indexOf('/Subtype/Image', scanPos);
    const nextImg =
      imgIdx === -1
        ? imgTightIdx
        : imgTightIdx === -1
          ? imgIdx
          : Math.min(imgIdx, imgTightIdx);
    if (nextImg === -1) {
      structuralLatin1 += fullLatin1.slice(scanPos);
      break;
    }
    const streamIdx = fullLatin1.indexOf('stream', nextImg);
    if (streamIdx === -1) {
      structuralLatin1 += fullLatin1.slice(scanPos);
      break;
    }
    const endStreamIdx = fullLatin1.indexOf('endstream', streamIdx + 6);
    if (endStreamIdx === -1) {
      structuralLatin1 += fullLatin1.slice(scanPos, streamIdx);
      break;
    }
    structuralLatin1 += fullLatin1.slice(scanPos, streamIdx) + ' ';
    scanPos = endStreamIdx + 9;
  }

  if (/mailto:/i.test(structuralLatin1) || /mailto:/i.test(allStreamsText)) {
    issues.push({
      severity: 'error',
      sheet: 'Bytes PDF',
      rule: 'PDF_MAILTO_LEAK',
      message: 'String "mailto:" residual encontrada nos bytes do PDF exportado.',
    });
  }
  if (allPagesRasterized && /\/Subtype\s*\/Link|\/S\s*\/URI/i.test(structuralLatin1)) {
    issues.push({
      severity: 'error',
      sheet: 'Bytes PDF',
      rule: 'PDF_URI_OBJECT_LEAK',
      message: 'Objeto de link /URI residual detectado nos bytes do PDF.',
    });
  }

  // 4) Reextração textual via pdfjs-dist nas páginas rasterizadas (0 camada de texto obrigatória)
  const termsToCheck = new Set<string>();
  for (const t of options.redactedTerms ?? []) {
    const clean = t.trim();
    if (clean.length >= 4) termsToCheck.add(foldAscii(clean));
  }
  if (isPublic) {
    for (const n of options.discenteNames ?? []) {
      const clean = stripNameAnnotations(n);
      if (clean.length >= 5) termsToCheck.add(foldAscii(clean));
    }
  }

  let extractedRasterText = '';
  try {
    if (typeof window !== 'undefined' && rasterizedSet.size > 0) {
      extractedRasterText = await withPdfJsLock(async () => {
        const pdfjs = await loadPdfJs();
        const copy = new Uint8Array(redactedPdfBytes.byteLength);
        copy.set(redactedPdfBytes);
        const checkTask = pdfjs.getDocument({
          data: copy,
          useSystemFonts: true,
        });
        const docCheck = await checkTask.promise;
        let acc = '';
        try {
          for (let p = 1; p <= docCheck.numPages; p++) {
            if (!rasterizedSet.has(p - 1)) continue;
            const pg = await docCheck.getPage(p);
            const tc = await pg.getTextContent();
            const pageStr = tc.items
              .map((it) => ('str' in it ? it.str : ''))
              .join(' ')
              .trim();
            if (pageStr.length > 0) {
              issues.push({
                severity: 'error',
                sheet: `Página ${p}`,
                rule: 'PDF_RASTER_TEXT_LAYER_LEAK',
                message: 'Camada de texto residual detectada em página rasterizada.',
              });
              acc += ` ${pageStr}`;
            }
          }
        } finally {
          await checkTask.destroy();
        }
        return acc;
      });
    }
  } catch {
    // Em ambiente headless sem DOM/worker, seguimos com a inspeção estrutural + bytes brutos
  }

  // Varre camada textual, bytes estruturais e TODOS os streams descomprimidos (inclusive em tarjamento seletivo)
  const searchableCombined = foldAscii(
    `${extractedRasterText} ${allStreamsText} ${allPagesRasterized ? structuralLatin1 : ''}`
  );

  for (const term of termsToCheck) {
    if (term.length >= 5 && searchableCombined.includes(term)) {
      issues.push({
        severity: 'error',
        sheet: 'Camada textual / Bytes PDF',
        rule: 'PDF_PLAINTEXT_LEAK',
        message: `Dado tarjado ainda recuperável no PDF exportado ("${term.slice(0, 32)}").`,
      });
    }
  }

  if (extractedRasterText.trim().length > 0) {
    if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(extractedRasterText)) {
      issues.push({
        severity: 'error',
        sheet: 'Camada textual PDF',
        rule: 'PDF_EMAIL_TEXT_LEAK',
        message: 'E-mail recuperável na camada de texto de página rasterizada.',
      });
    }
    if (/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(extractedRasterText)) {
      issues.push({
        severity: 'error',
        sheet: 'Camada textual PDF',
        rule: 'PDF_CPF_TEXT_LEAK',
        message: 'CPF recuperável na camada de texto de página rasterizada.',
      });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    passed: !hasErrors,
    profile: options.profile,
    sha256,
    outputSizeBytes: redactedPdfBytes.byteLength,
    redactedCellsCount: options.redactedBoxesCount,
    emptiedSharedStringsCount: 0,
    removedHyperlinksCount: options.removedAnnotationsCount ?? 0,
    issues,
  };
}

// ---------------------------------------------------------------------------
// 4. PIPELINE COMPLETO DE EXPORTAÇÃO IRREVERSÍVEL COM RASTERIZAÇÃO SELETIVA
// ---------------------------------------------------------------------------

async function canvasToJpegBytes(
  canvas: HTMLCanvasElement,
  quality = 0.92
): Promise<Uint8Array> {
  // Usar toDataURL evita starvation do IdleTask scheduler (CanvasAsyncBlobCreator)
  // em navegadores quando há animações CSS (spinner/modal) ativas na tela.
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Não foi possível rasterizar a página do PDF em imagem.');
  }
  const binary = atob(dataUrl.slice(commaIdx + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Executa o fluxo completo de tarjamento irreversível SELETIVO em PDF no navegador:
 * 1) Reutiliza as caixas revisadas pelo pesquisador (ou analisa automaticamente)
 * 2) Rasteriza em >= 200 DPI e queima tarjas SOMENTE nas páginas que receberam >= 1 ocultação
 * 3) Copia INTACTAS (vetoriais, com Ctrl+F e peso original) todas as páginas sem tarjas via `pdf-lib`
 * 4) Higieniza metadados globais (`Author: Autoria Ocultada`, `Producer: Programa Memória Viva (LGPD/LAI)`)
 * 5) Executa autoauditoria pós-gravação obrigatória (bloqueando se houver qualquer erro)
 */
export async function redactMemoriaVivaPdf(
  input: File | Blob | ArrayBuffer | Uint8Array,
  originalFileName: string,
  options: PdfRedactionOptions
): Promise<PdfRedactionDetailedResult> {
  const inputBytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(await input.arrayBuffer());

  const dpi = Math.max(MIN_PDF_DPI, options.dpi ?? MIN_PDF_DPI);
  const scale = dpi / 72;

  const analysis =
    options.boxes !== undefined
      ? null
      : await analyzePdfDocument(inputBytes, originalFileName, {
          profile: options.profile,
          discenteNames: options.discenteNames,
          preservedDocenteNames: options.preservedDocenteNames,
          customTerms: options.customTerms,
          preserveInstitutionalPhones: options.preserveInstitutionalPhones ?? true,
        });

  const originalSha256 = analysis?.originalSha256 ?? (await computeSha256Hex(inputBytes));
  const activeBoxes = (options.boxes ?? analysis?.boxes ?? []).filter((b) => b.approved);

  const pagesToRasterize = new Set<number>();
  for (const box of activeBoxes) {
    pagesToRasterize.add(box.pageIndex);
  }

  const rasterizedPagesByIndex = new Map<number, SelectiveRasterPageInput>();
  let removedAnnotationsCount = 0;
  let totalPageCount = analysis?.pageCount ?? 0;

  if (pagesToRasterize.size > 0) {
    const sortedTargets = Array.from(pagesToRasterize).sort((a, b) => a - b);

    await withPdfJsLock(async () => {
      const pdfjs = await loadPdfJs();
      const copy = new Uint8Array(inputBytes.byteLength);
      copy.set(inputBytes);
      const srcTask = pdfjs.getDocument({
        data: copy,
        useSystemFonts: true,
      });
      const srcPdf = await srcTask.promise;
      totalPageCount = srcPdf.numPages;

      try {
        for (let idx = 0; idx < sortedTargets.length; idx++) {
          const pageIndex = sortedTargets[idx];
          if (pageIndex < 0 || pageIndex >= srcPdf.numPages) continue;
          options.onProgress?.(idx + 1, sortedTargets.length);

          const page = await srcPdf.getPage(pageIndex + 1);
          const baseViewport = page.getViewport({ scale: 1 });
          const hiResViewport = page.getViewport({ scale });

          try {
            const annots = await page.getAnnotations();
            removedAnnotationsCount += annots.filter((a) => a.subtype === 'Link').length;
          } catch {
            // Ignore
          }

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(hiResViewport.width));
          canvas.height = Math.max(1, Math.floor(hiResViewport.height));
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            throw new Error('Contexto gráfico 2D indisponível para tarjamento irreversível do PDF.');
          }

          // Fundo branco opaco + renderização em >= 200 DPI
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport: hiResViewport, canvas }).promise;

          // Queimar fisicamente as tarjas desta página
          const pageBoxes = activeBoxes.filter((b) => b.pageIndex === pageIndex);
          if (pageBoxes.length > 0) {
            burnRedactionBoxesOntoCanvas(ctx, canvas.width, canvas.height, pageBoxes);
          }

          const jpegBytes = await canvasToJpegBytes(canvas, 0.92);
          rasterizedPagesByIndex.set(pageIndex, {
            widthPt: baseViewport.width,
            heightPt: baseViewport.height,
            imageBytes: jpegBytes,
            format: 'jpeg',
          });

          // Liberar memória de canvas imediatamente
          canvas.width = 0;
          canvas.height = 0;
        }
      } finally {
        await srcTask.destroy();
      }
    });
  } else {
    const srcProbe = await PDFDocument.load(inputBytes, { ignoreEncryption: true });
    totalPageCount = srcProbe.getPageCount();
    options.onProgress?.(1, 1);
  }

  const outputBytes = await buildSelectiveRedactedPdf(inputBytes, rasterizedPagesByIndex, {
    scrubMetadata: options.scrubMetadata ?? true,
  });

  const suggestedFileName = normalizeAsciiFilename(originalFileName, options.profile, 'pdf');
  const rasterizedIndices = Array.from(rasterizedPagesByIndex.keys()).sort((a, b) => a - b);

  const audit = await auditRedactedPdf(outputBytes, {
    profile: options.profile,
    outputFileName: suggestedFileName,
    redactedTerms: activeBoxes.map((b) => b.matchedText).filter((t) => t.length >= 4),
    discenteNames: options.discenteNames,
    scrubMetadata: options.scrubMetadata ?? true,
    redactedBoxesCount: activeBoxes.length,
    removedAnnotationsCount,
    rasterizedPageIndices: rasterizedIndices,
  });

  const blobBytes = new Uint8Array(outputBytes.byteLength);
  blobBytes.set(outputBytes);
  const blob = new Blob([blobBytes.buffer], { type: 'application/pdf' });

  return {
    blob,
    bytes: outputBytes,
    originalSha256,
    suggestedFileName,
    audit,
    dpiUsed: dpi,
    pagesRasterized: rasterizedIndices.length,
    pagesPreservedVector: Math.max(0, totalPageCount - rasterizedIndices.length),
    removedAnnotationsCount,
  };
}
