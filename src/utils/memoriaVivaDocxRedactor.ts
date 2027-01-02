import JSZip from 'jszip';
import {
  buildDiscenteNamePatterns,
  findNominalSpansBeforeEmailAngle,
  INSTITUTIONAL_MAILBOX_PREFIX_RE,
  normalizeAsciiFilename,
  stripNameAnnotations,
  TAIL_NON_SURNAME_WORDS,
  type DiscenteNamePattern,
} from './legalRedactionCatalog';
import { computeSha256Hex } from '../core/hash';
import {
  ADDRESS_PRECEDING_CONTEXT_RE,
  BLANK_CELL_RE,
  CEP_AUDIT_RE,
  computeInDocenteLattesContext,
  CPF_FORMATTED_RE,
  DISCENTE_LIST_SECTION_END_HEADING_RE,
  DISCENTE_LIST_SECTION_INLINE_END_RE,
  DOCENTE_TITLE_PREFIX_RE,
  DOCX_MINOR_SIGNAL_RE,
  EMAIL_RE,
  EMAIL_SIGNATURE_NON_NAME_WORDS,
  foldAscii,
  INCOMPLETE_EMAIL_RE,
  isEmailClosingFormula,
  isIndividualDiscenteFormDocument,
  isInstitutionalCepContext,
  isInstitutionalPhoneAt,
  isPersonalDiscenteTargetUrl,
  isPlausiblePhoneMatch,
  isPlausibleStandaloneCep,
  LATTES_URL_RE,
  matchIndividualDiscenteHeaderParagraph,
  PERSONAL_RESIDENTIAL_LINE_SIGNAL_RE,
  PHONE_8_9_BARE_RE,
  PHONE_LOCAL_HYPHEN_RE,
  PHONE_WITH_DDD_RE,
  PIS_PASEP_STANDALONE_RE,
  PUBLIC_REPASSE_SECTION_START_RE,
  redactDocxParagraphText,
  TABLE_SUMMARY_ROW_RE,
  updateDiscenteListSection,
  updateFormAddressSection,
  updatePublicRepasseSection,
  updateRoleSectionContext,
  type FormAddressSection,
  type HorizontalTableColRole,
  type ParagraphSpanReplacement,
  type RoleSectionContext,
} from '../core/paragraphRedactor';
import { isValidBrCpfDigits } from '../core/patterns';
import type {
  AuditIssue,
  RedactionAuditReport,
  RedactionProfile,
  RedactionResult,
} from '../core/redactionTypes';
import {
  auditDocxOoxmlIntegrity,
  ensureXmlDeclaration,
  hasInvalidXml10Chars,
  REL_NS,
  repackZipCleanUint8Array,
  sanitizeXml10,
  WORD_NS,
  XML_NS,
} from './ooxmlPackaging';
import {
  classifyCadastralTableLabel,
  isDocenteWordDocument,
  isProtectedUfmgFooterContext,
  MG_AND_STATE_RG_RE,
  SPACED_PAIR_PHONE_RE,
} from './wordCadastralRules';

export { isValidBrCpfDigits };
export {
  redactDocxParagraphText,
  type HorizontalTableColRole,
  type ParagraphSpanReplacement,
} from '../core/paragraphRedactor';

export interface DocxRedactionOptions {
  profile: RedactionProfile;
  /** Estilo de substituição: 'legal' (Etiqueta LGPD/LAI — padrão) ou 'bar' (████████████) */
  redactionMode?: 'legal' | 'bar';
  /** Marcador de comprimento fixo quando redactionMode === 'bar' */
  mask?: string;
  /** Lista auxiliar de nomes discentes a ocultar (1 por item, insensível a acentos NFD) */
  discenteNames?: string[];
  /** Lista auxiliar de docentes/coordenação a preservar (1 por item) */
  preservedDocenteNames?: string[];
  /** Termos extras informados manualmente pelo pesquisador */
  customTerms?: string[];
  /** Preserva telefones precedidos por rótulo institucional explícito (ex.: "tel. institucional SME") */
  preserveInstitutionalPhones?: boolean;
  /** Remove comentários internos de revisão (`word/comments.xml` e marcadores). Padrão: true */
  stripComments?: boolean;
  /** Limpa metadados de autoria em `docProps/core.xml` e `docProps/app.xml`. Padrão: true */
  scrubMetadata?: boolean;
  /** Nome gravado em docProps/core.xml */
  modifiedByLabel?: string;
}

export interface DocxRedactionDetailedResult extends RedactionResult {
  bytes: Uint8Array;
  originalSha256: string;
  removedRevisionsCount: number;
  removedCommentsCount: number;
  xmlPartsProcessed: number;
  /** Nomes discentes coletados/confirmados (auxiliares + tabelas + cabeçalho individual) para higienização de nome de arquivo e Certidão PDF */
  detectedDiscenteNames?: string[];
}

const FIXED_BAR_MASK = '████████████';

// Tabelas de aprovação institucional (não aplicar ocultação discente na coluna Nome / Assinatura)
const INSTITUTIONAL_APPROVAL_TABLE_HEADER_RE =
  /\b(?:inst[âa]ncias?\s+de\s+aprova[çc][ãa]o|aprova[çc][ãa]o\s+institucional|c[âa]mara\s+departamental|\bcenex\b)\b|(?<![A-Za-zÀ-Úà-ú])[óo]rg[ãa]os?\s+de\s+delibera[çc][ãa]o\b/i;
const INSTITUTIONAL_APPROVAL_TABLE_BODY_RE =
  /\b(?:c[âa]mara\s+departamental|\bcenex\b|congrega[çc][ãa]o|colegiado|pr[óo]-reitoria|\bproex\b)\b|(?<![A-Za-zÀ-Úà-ú])[óo]rg[ãa]os?\s+de\s+delibera[çc][ãa]o\b/i;

// ---------------------------------------------------------------------------
// 2. UTILITÁRIOS XML OOXML
// ---------------------------------------------------------------------------

function escapeXml(str: string): string {
  return sanitizeXml10(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXmlText(str: string): string {
  return sanitizeXml10(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}


// ---------------------------------------------------------------------------
// 2.5. CLASSIFICAÇÃO DE TABELAS HORIZONTAIS (LISTAS DE PRESENÇA / CURSISTAS)
// ---------------------------------------------------------------------------

function classifyHorizontalHeaderCell(rawHeader: string): HorizontalTableColRole | 'aux_header' | null {
  const h = rawHeader.trim().replace(/:+$/, '').trim();
  if (!h || h.length > 52) return null;
  if (
    /^(?:nome\s+d[oa]\s+(?:docente|professor(?:a)?|coordenador(?:a)?|orientador(?:a)?)|docente|professor(?:a)?|coordenador(?:a)?|orientador(?:a)?)$/i.test(
      h
    )
  ) {
    return 'docente_name';
  }
  if (
    /^(?:nome(?:\s+completo|\s+d[oa]\s+(?:cursista|alun[oa]|discente|bolsista|participante|egress[oa]|estudante))?|cursista|alun[oa]|discente|bolsista|participante|estudante)$/i.test(
      h
    )
  ) {
    return 'discente_name';
  }
  if (
    /^(?:c\.?p\.?f\.?|r\.?g\.?|identidade|pis(?:\s*\/\s*pasep)?|pasep|nis|nit|matr[íi]cula|ra|masp|endere[çc]o(?:\s+residencial)?|cep|data\s+(?:de\s+)?nasc(?:imento)?\.?)$/i.test(
      h
    )
  ) {
    return 'document_id';
  }
  if (
    /^(?:e-?mails?(?:\s+(?:pessoal|principal|alternativo|contato))?|telefones?|celular(?:es)?|whatsapp|wpp|fone|contatos?)$/i.test(
      h
    )
  ) {
    return 'contact';
  }
  if (/^(?:cor\s*\/\s*ra[çc]a|ra[çc]a\s*\/\s*cor|cor|ra[çc]a|etnia)$/i.test(h)) {
    return 'sensitive_data';
  }
  if (
    /^(?:observa[çc](?:[ãa]o|[õo]es)|obs\.?|situa[çc][ãa]o(?:\s+acad[êe]mica)?|notas?|idade|faixa\s+et[áa]ria|categoria)$/i.test(
      h
    )
  ) {
    return 'minor_context';
  }
  if (
    /^(?:n[º°.]?|#|item|ordem|turma|assinatura|presen[çc]a|frequ[êe]ncia|polo|munic[íi]pio|cidade|escola|curso|status|v[íi]nculo|papel|institui[çc][ãa]o|fun[çc][ãa]o|cargo|data)$/i.test(
      h
    )
  ) {
    return 'aux_header';
  }
  return null;
}

function analyzeHorizontalTableHeaders(
  firstRowTexts: string[],
  isDocenteDocument = false,
  bodyLeadTexts: string[] = []
): {
  isHorizontal: boolean;
  isDocenteTable: boolean;
  colRoles: HorizontalTableColRole[];
} {
  if (firstRowTexts.length < 2) {
    return { isHorizontal: false, isDocenteTable: false, colRoles: [] };
  }
  const classified = firstRowTexts.map((t) => classifyHorizontalHeaderCell(t));
  const recognizedCount = classified.filter((c) => c !== null).length;
  const hasSchemaSignal = classified.some(
    (c) =>
      c === 'discente_name' ||
      c === 'docente_name' ||
      c === 'document_id' ||
      c === 'contact' ||
      c === 'sensitive_data'
  );

  // Em tabelas de 2 colunas, garantir que não é uma linha de ficha "Rótulo | Valor" (ex.: "CPF | 123.456.789-00")
  if (firstRowTexts.length === 2) {
    const col1Val = firstRowTexts[1]?.trim() ?? '';
    const looksLikeKeyValue =
      recognizedCount < 2 ||
      /\d|@/.test(col1Val) ||
      classifyCadastralTableLabel(firstRowTexts[0], col1Val) !== null;
    if (looksLikeKeyValue) {
      return { isHorizontal: false, isDocenteTable: false, colRoles: [] };
    }
  }

  const isHorizontal = hasSchemaSignal && recognizedCount >= 2;
  if (!isHorizontal) {
    return { isHorizontal: false, isDocenteTable: false, colRoles: [] };
  }

  const isInstitutionalApprovalTable =
    firstRowTexts.some((t) => INSTITUTIONAL_APPROVAL_TABLE_HEADER_RE.test(t)) ||
    bodyLeadTexts.some((t) => INSTITUTIONAL_APPROVAL_TABLE_BODY_RE.test(t));

  const hasExplicitStudentHeader = firstRowTexts.some((t) =>
    /\b(?:cursista|alun[oa]|discente|bolsista|participante|estudante|egress[oa])\b/i.test(t)
  );
  const isDocenteTable =
    isInstitutionalApprovalTable ||
    classified.includes('docente_name') ||
    (isDocenteDocument && !hasExplicitStudentHeader);

  const colRoles: HorizontalTableColRole[] = classified.map((c) => {
    if (!c || c === 'aux_header') return 'other';
    if (c === 'discente_name' && isInstitutionalApprovalTable) return 'other';
    if (c === 'discente_name' && isDocenteTable) return 'docente_name';
    return c;
  });

  return { isHorizontal: true, isDocenteTable, colRoles };
}

/**
 * Passada 1 em `.docx`: coleta nomes completos de discentes/cursistas das colunas nominais de
 * tabelas horizontais (ex.: listas de presença) para que sejam tarjados também na prosa da ata.
 */
function extractHorizontalTableDiscenteNamesFromXml(
  rawXml: string,
  isDocenteDocument: boolean,
  preservedDocenteSet: Set<string>
): string[] {
  const cleanXml = sanitizeXml10(rawXml)
    .replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')
    .replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/g, '');
  const collected: string[] = [];

  const maybePushName = (rawName: string) => {
    const trimmed = rawName.trim();
    if (trimmed.length < 4 || BLANK_CELL_RE.test(trimmed) || TABLE_SUMMARY_ROW_RE.test(trimmed)) return;
    if (DOCENTE_TITLE_PREFIX_RE.test(trimmed)) return;
    const cleaned = stripNameAnnotations(trimmed);
    if (cleaned.length < 4 || !/\s/.test(cleaned)) return;
    if (preservedDocenteSet.has(foldAscii(cleaned))) return;
    collected.push(cleaned);
  };

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(cleanXml, 'application/xml');
    if (!doc.getElementsByTagName('parsererror')[0]) {
      const tables = Array.from(doc.getElementsByTagName('w:tbl'));
      for (const tbl of tables) {
        const directRows = Array.from(tbl.childNodes).filter(
          (n): n is Element => n.nodeType === 1 && n.nodeName === 'w:tr'
        );
        if (directRows.length < 2) continue;
        const getRowTexts = (tr: Element): string[] =>
          Array.from(tr.childNodes)
            .filter((n): n is Element => n.nodeType === 1 && n.nodeName === 'w:tc')
            .map((tc) =>
              Array.from(tc.getElementsByTagName('w:t'))
                .map((t) => t.textContent ?? '')
                .join('')
                .trim()
            );

        const headerTexts = getRowTexts(directRows[0]);
        const bodyLeadTexts = directRows.slice(1).flatMap((tr) => getRowTexts(tr).slice(0, 2));
        const analysis = analyzeHorizontalTableHeaders(headerTexts, isDocenteDocument, bodyLeadTexts);
        if (!analysis.isHorizontal || analysis.isDocenteTable) continue;

        for (let r = 1; r < directRows.length; r++) {
          const rowTexts = getRowTexts(directRows[r]);
          for (let c = 0; c < rowTexts.length; c++) {
            if (analysis.colRoles[c] === 'discente_name') {
              maybePushName(rowTexts[c]);
            }
          }
        }
      }
      return collected;
    }
  }

  // Node fallback regex parser for flat Word tables
  const extractCellText = (tcXml: string): string => {
    let out = '';
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    while ((m = tRe.exec(tcXml)) !== null) {
      out += decodeXmlEntities(m[1]);
    }
    return out.trim();
  };

  const tblRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  let tblM: RegExpExecArray | null;
  while ((tblM = tblRe.exec(cleanXml)) !== null) {
    const trMatches = tblM[0].match(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g) ?? [];
    if (trMatches.length < 2) continue;
    const rows = trMatches.map((trXml) =>
      (trXml.match(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g) ?? []).map(extractCellText)
    );
    const bodyLeadTexts = rows.slice(1).flatMap((r) => r.slice(0, 2));
    const analysis = analyzeHorizontalTableHeaders(rows[0] ?? [], isDocenteDocument, bodyLeadTexts);
    if (!analysis.isHorizontal || analysis.isDocenteTable) continue;
    for (let r = 1; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        if (analysis.colRoles[c] === 'discente_name') {
          maybePushName(rows[r][c]);
        }
      }
    }
  }
  return collected;
}

// ---------------------------------------------------------------------------
// 2.6. COLETA XML DE CABEÇALHO DISCENTE EM RELATÓRIOS/FICHAS INDIVIDUAIS (MV-DOC-062)
// ---------------------------------------------------------------------------

/**
 * Passada 1 em relatórios/fichas individuais de discente (`.docx`):
 * avalia o texto consolidado por parágrafo `<w:p>` (NÃO por `<w:r>` isolado) nas primeiras linhas
 * do documento para coletar o nome completo da bolsista/discente antes da Passada 2 e da geração
 * do nome de arquivo derivado.
 */
function extractIndividualDiscenteHeaderNamesFromXml(
  rawXml: string,
  isDocenteDocument: boolean,
  isIndividualDiscenteDoc: boolean,
  preservedDocenteSet: Set<string>
): string[] {
  if (isDocenteDocument) return [];
  const cleanXml = sanitizeXml10(rawXml)
    .replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')
    .replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/g, '');

  const lines: string[] = [];
  const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(cleanXml)) !== null && lines.length < 10) {
    const pXml = pm[0];
    let seg = '';
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(?:br|cr)\b[^>]*\/?>/g;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRe.exec(pXml)) !== null) {
      if (tok[1] !== undefined) {
        seg += sanitizeXml10(decodeXmlEntities(tok[1]));
      } else {
        if (seg.trim().length > 0) {
          lines.push(seg);
        }
        seg = '';
      }
    }
    if (seg.trim().length > 0) {
      lines.push(seg);
    }
  }

  const collected: string[] = [];
  const maxInspect = Math.min(lines.length, 6);
  for (let i = 0; i < maxInspect; i++) {
    const nextLines: string[] = [];
    if (lines[i + 1]) nextLines.push(lines[i + 1]);
    if (lines[i + 2]) nextLines.push(lines[i + 2]);
    const match = matchIndividualDiscenteHeaderParagraph(lines[i], {
      isIndividualDiscenteDoc,
      isLeadParagraph: i < 6,
      nextLineTexts: nextLines,
      isDocenteDocument,
      preservedDocenteSet,
    });
    if (match) {
      collected.push(stripNameAnnotations(match.name));
    }
  }
  return collected;
}

// ---------------------------------------------------------------------------
// 2.7. CONTEXTO DE CORRESPONDÊNCIA POR E-MAIL E PRIMEIRO NOME DISCENTE (MV-DOC-149)
// ---------------------------------------------------------------------------

const EMAIL_HEADER_FROM_RE = /^\s*(?:De|From)\s*:/i;
const EMAIL_HEADER_TO_RE = /^\s*(?:Para|To|Cc|Cco)\s*:/i;
const EMAIL_HEADER_SENT_RE = /^\s*(?:Enviad[oa]s?|Sent|Data|Date)\s*:/i;
const EMAIL_HEADER_SUBJECT_RE = /^\s*(?:Assunto|Subject)\s*:/i;
const EMAIL_NAME_PARTICLES_SET = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

function isEmailFromLineDocente(line: string, preservedDocenteSet: Set<string>): boolean {
  const afterColon = line.replace(EMAIL_HEADER_FROM_RE, '').trim();
  const senderDisplay = afterColon
    .split(/[<\[(\r\n]/)[0]
    .replace(/^[\s"'‘’“”]+|[\s"'‘’“”]+$/g, '')
    .trim();
  if (!senderDisplay) return false;
  if (DOCENTE_TITLE_PREFIX_RE.test(senderDisplay)) return true;
  if (preservedDocenteSet.size === 0) return false;

  const folded = foldAscii(senderDisplay);
  if (preservedDocenteSet.has(folded)) return true;
  const sig = folded
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !EMAIL_NAME_PARTICLES_SET.has(w));
  const firstLast = sig.length >= 2 ? `${sig[0]} ${sig[sig.length - 1]}` : '';
  for (const docName of preservedDocenteSet) {
    if (docName === folded || (folded.length >= 5 && docName.includes(folded))) {
      return true;
    }
    const docSig = docName
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !EMAIL_NAME_PARTICLES_SET.has(w));
    if (firstLast && docSig.length >= 2 && `${docSig[0]} ${docSig[docSig.length - 1]}` === firstLast) {
      return true;
    }
  }
  return false;
}

function extractEmailCorrespondenceContextFromXml(
  rawXml: string,
  isDocenteDocument: boolean,
  preservedDocenteSet: Set<string>,
  existingDiscenteNames: string[]
): {
  isEmailCorrespondenceDoc: boolean;
  senderDiscenteNames: string[];
  discenteFirstNames: Set<string>;
} {
  const cleanXml = sanitizeXml10(rawXml)
    .replace(/<w:del\b[^>]*>[\s\S]*?<\/w:del>/g, '')
    .replace(/<w:moveFrom\b[^>]*>[\s\S]*?<\/w:moveFrom>/g, '');

  const lines: string[] = [];
  const pRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let pm: RegExpExecArray | null;
  while ((pm = pRe.exec(cleanXml)) !== null) {
    const pXml = pm[0];
    let seg = '';
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(?:br|cr)\b[^>]*\/?>/g;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRe.exec(pXml)) !== null) {
      if (tok[1] !== undefined) {
        seg += sanitizeXml10(decodeXmlEntities(tok[1]));
      } else {
        if (seg.trim().length > 0) lines.push(seg);
        seg = '';
      }
    }
    if (seg.trim().length > 0) lines.push(seg);
  }

  let hasFrom = false;
  let hasTo = false;
  let hasSent = false;
  let hasSubject = false;
  for (const line of lines) {
    if (EMAIL_HEADER_FROM_RE.test(line)) hasFrom = true;
    if (EMAIL_HEADER_TO_RE.test(line)) hasTo = true;
    if (EMAIL_HEADER_SENT_RE.test(line)) hasSent = true;
    if (EMAIL_HEADER_SUBJECT_RE.test(line)) hasSubject = true;
  }

  const headerSignals = Number(hasFrom) + Number(hasTo) + Number(hasSent) + Number(hasSubject);
  const isEmailCorrespondenceDoc = headerSignals >= 2 && (hasFrom || hasTo);
  if (!isEmailCorrespondenceDoc || isDocenteDocument) {
    return {
      isEmailCorrespondenceDoc: false,
      senderDiscenteNames: [],
      discenteFirstNames: new Set<string>(),
    };
  }

  const docenteFirstNames = new Set<string>();
  for (const docName of preservedDocenteSet) {
    const sig = docName
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !EMAIL_NAME_PARTICLES_SET.has(w));
    if (sig[0] && sig[0].length >= 3) {
      docenteFirstNames.add(sig[0]);
    }
  }

  const senderDiscenteNames: string[] = [];
  const seenSenderFold = new Set<string>();
  const discenteFirstNames = new Set<string>();

  const maybeRegisterFirstName = (rawWord: string) => {
    const folded = foldAscii(rawWord.replace(/\.$/, '').trim());
    if (folded.length < 3 || !/^[a-z]{3,}$/.test(folded)) return;
    if (EMAIL_NAME_PARTICLES_SET.has(folded)) return;
    if (EMAIL_SIGNATURE_NON_NAME_WORDS.has(folded) || TAIL_NON_SURNAME_WORDS.has(folded)) return;
    if (docenteFirstNames.has(folded)) return;
    discenteFirstNames.add(folded);
  };

  for (const line of lines) {
    if (!EMAIL_HEADER_FROM_RE.test(line)) continue;
    if (isEmailFromLineDocente(line, preservedDocenteSet)) continue;

    const afterColon = line.replace(EMAIL_HEADER_FROM_RE, '').trim();
    const senderDisplay = afterColon
      .split(/[<\[(\r\n]/)[0]
      .replace(/^[\s"'‘’“”]+|[\s"'‘’“”]+$/g, '')
      .trim();
    if (senderDisplay && INSTITUTIONAL_MAILBOX_PREFIX_RE.test(foldAscii(senderDisplay))) {
      continue;
    }

    const angleSpans = findNominalSpansBeforeEmailAngle(line, preservedDocenteSet);
    if (angleSpans.length > 0) {
      for (const sp of angleSpans) {
        const cleaned = stripNameAnnotations(sp.matchedText);
        const key = foldAscii(cleaned);
        if (cleaned && !seenSenderFold.has(key)) {
          seenSenderFold.add(key);
          senderDiscenteNames.push(cleaned);
        }
        const firstTok = cleaned.split(/\s+/)[0];
        if (firstTok) maybeRegisterFirstName(firstTok);
      }
      continue;
    }

    // Fallback para remetente de 1 palavra (ex.: `De: Daisy <daisy@exemplo.com>`) ou nome sem `<email>`
    if (senderDisplay && !/\d|@/.test(senderDisplay)) {
      const words = senderDisplay.split(/\s+/).filter(Boolean);
      if (words.length === 1) {
        maybeRegisterFirstName(words[0]);
      } else if (
        words.length >= 2 &&
        words.length <= 5 &&
        words.every(
          (w) =>
            EMAIL_NAME_PARTICLES_SET.has(foldAscii(w)) ||
            /^[A-Za-zÀ-ÖØ-öø-ÿ]{2,}(?:['’][A-Za-zÀ-ÖØ-öø-ÿ]{1,})?$/.test(w)
        )
      ) {
        const nonParticles = words.filter((w) => !EMAIL_NAME_PARTICLES_SET.has(foldAscii(w)));
        const hasBlocked = nonParticles.some((w) => {
          const f = foldAscii(w);
          return EMAIL_SIGNATURE_NON_NAME_WORDS.has(f) || TAIL_NON_SURNAME_WORDS.has(f);
        });
        if (nonParticles.length >= 2 && !hasBlocked) {
          const cleaned = stripNameAnnotations(senderDisplay);
          const key = foldAscii(cleaned);
          if (!seenSenderFold.has(key)) {
            seenSenderFold.add(key);
            senderDiscenteNames.push(cleaned);
          }
          maybeRegisterFirstName(nonParticles[0]);
        }
      }
    }
  }

  for (const fullName of existingDiscenteNames) {
    const cleaned = stripNameAnnotations(fullName);
    const firstTok = cleaned.split(/\s+/)[0];
    if (firstTok) maybeRegisterFirstName(firstTok);
  }

  return {
    isEmailCorrespondenceDoc: true,
    senderDiscenteNames,
    discenteFirstNames,
  };
}



/**
 * Coleta os r:id de `<w:hyperlink>` cujo alvo em `.rels` seja um Currículo Lattes público
 * (`lattes.cnpq.br` / `buscatextual.cnpq.br`) dentro de bloco/parágrafo de docente ou coordenação,
 * para preservar o link docente enquanto todos os links de discentes e `mailto:` continuam bloqueados.
 */
function collectPreservedDocenteLattesRIds(
  _rawXml: string,
  _relsXml: string | undefined,
  _isDocenteDocument: boolean,
  _preservedDocenteSet: Set<string>
): Set<string> {
  return new Set<string>();
}




// ---------------------------------------------------------------------------
// 4. MANIPULAÇÃO XML DE PARÁGRAFOS `<w:p>` COM RECONSTRUÇÃO DE `<w:t>` DIVIDIDOS
// ---------------------------------------------------------------------------

interface RunSlice {
  start: number;
  end: number;
  text: string;
}

/**
 * Distribui a versão tarjada de volta nos nós `<w:t>` de um parágrafo preservando a formatação
 * básica de runs inalterados quando possível, ou consolidando de forma limpa quando pós-regras
 * alteram fronteiras entre runs.
 */
function distributeRedactedParagraphToRuns(
  runs: RunSlice[],
  fullOriginal: string,
  fullRedacted: string,
  replacements: ParagraphSpanReplacement[]
): string[] {
  if (runs.length === 0) return [];
  if (fullOriginal === fullRedacted) return runs.map((r) => r.text);

  // Tenta mapeamento cirúrgico run-a-run se a aplicação direta de `replacements` reproduz `fullRedacted`
  let surgicalCheck = '';
  let cur = 0;
  for (const rep of replacements) {
    surgicalCheck += fullOriginal.slice(cur, rep.start) + rep.replacement;
    cur = rep.end;
  }
  surgicalCheck += fullOriginal.slice(cur);

  if (surgicalCheck === fullRedacted && replacements.length > 0) {
    const updatedRuns = runs.map((r) => r.text);
    // Aplicar de trás para frente para manter offsets exatos em cada `<w:t>`
    for (let i = replacements.length - 1; i >= 0; i--) {
      const rep = replacements[i];
      let placedReplacement = false;
      for (let rIdx = 0; rIdx < runs.length; rIdx++) {
        const run = runs[rIdx];
        if (rep.end <= run.start || rep.start >= run.end) continue;
        const localStart = Math.max(0, rep.start - run.start);
        const localEnd = Math.min(run.text.length, rep.end - run.start);
        const current = updatedRuns[rIdx];
        // Como aplicamos do fim para o início, offsets à direita podem já ter mudado;
        // usamos slice com base no delta apenas na primeira porção (sempre <= localStart)
        const prefix = current.slice(0, localStart);
        const suffix = current.slice(localEnd);
        if (!placedReplacement) {
          updatedRuns[rIdx] = prefix + rep.replacement + suffix;
          placedReplacement = true;
        } else {
          updatedRuns[rIdx] = prefix + suffix;
        }
      }
    }
    return updatedRuns;
  }

  // Fallback seguro (quando pós-regras alteraram fronteiras de texto):
  // preserva o estilo do primeiro run não-vazio com `xml:space="preserve"` e esvazia os demais `<w:t>`
  const out = runs.map(() => '');
  const anchorIdx = runs.findIndex((r) => r.text.trim().length > 0);
  out[anchorIdx >= 0 ? anchorIdx : 0] = fullRedacted;
  return out;
}

/**
 * Processa um arquivo XML do Word (`document.xml`, `header*.xml`, `footer*.xml`, `footnotes.xml`,
 * `endnotes.xml`, `comments.xml`) usando DOMParser no navegador (ou fallback XML puro em Node):
 * - Remove `<w:del>`, `<w:moveFrom>` (histórico de alterações)
 * - Remove marcadores de comentários quando `stripComments` está ativo
 * - Desembrulha `<w:hyperlink>` cujos `r:id` foram removidos do `.rels`
 * - Reconstrói texto por `<w:p>` e substitui dados pessoais mantendo formatação básica
 */
function repairEmptyTableCellsRegex(xml: string): { xml: string; repaired: number } {
  if (!xml.includes('<w:tc')) return { xml, repaired: 0 };
  let repaired = 0;
  // Walk balanced <w:tc>...</w:tc> innermost-first using a stack so nested tables are handled cleanly
  const tokenRe = /<(\/?)w:tc(?=[\s/>])([^>]*)>/g;
  const openStack: Array<{ start: number; innerStart: number }> = [];
  const patches: Array<{ insertAt: number }> = [];
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(xml)) !== null) {
    const isClose = m[1] === '/';
    const isSelfClose = !isClose && /\/\s*$/.test(m[2]);
    if (isSelfClose) continue;
    if (!isClose) {
      openStack.push({ start: m.index, innerStart: tokenRe.lastIndex });
    } else if (openStack.length > 0) {
      const top = openStack.pop()!;
      const inner = xml.slice(top.innerStart, m.index);
      // Strip nested tables before checking whether this <w:tc> has a direct <w:p>
      let depth = 0;
      let stripped = '';
      let lastPos = 0;
      let cutStart = -1;
      const tblRe = /<(\/?)w:tbl(?=[\s/>])([^>]*)>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tblRe.exec(inner)) !== null) {
        const tblClose = tm[1] === '/';
        const tblSelf = !tblClose && /\/\s*$/.test(tm[2]);
        if (tblSelf) continue;
        if (!tblClose) {
          if (depth === 0) cutStart = tm.index;
          depth++;
        } else if (depth > 0) {
          depth--;
          if (depth === 0 && cutStart >= 0) {
            stripped += inner.slice(lastPos, cutStart);
            lastPos = tblRe.lastIndex;
            cutStart = -1;
          }
        }
      }
      stripped += inner.slice(lastPos);
      if (!/<w:p(?:\s|>|\/)/i.test(stripped)) {
        patches.push({ insertAt: m.index });
      }
    }
  }

  if (patches.length === 0) return { xml, repaired: 0 };
  patches.sort((a, b) => b.insertAt - a.insertAt);
  let out = xml;
  for (const p of patches) {
    out = `${out.slice(0, p.insertAt)}<w:p/>${out.slice(p.insertAt)}`;
    repaired++;
  }
  return { xml: out, repaired };
}

const DOCX_ALT_TEXT_ATTR_LOCAL_NAMES = new Set(['descr', 'title', 'alt']);
const DOCX_ALT_TEXT_ATTR_IN_TAG_RE =
  /(\s(?:[A-Za-z0-9_-]+:)?(?:descr|title|alt)=)("([^"]*)"|'([^']*)')/gi;

function extractAltTextAttributesFromXml(
  rawXml: string
): Array<{ attrName: string; value: string }> {
  const results: Array<{ attrName: string; value: string }> = [];
  const tagRe = /<(?!\?|!|\/)[^>]+>/g;
  let tm: RegExpExecArray | null;
  while ((tm = tagRe.exec(rawXml)) !== null) {
    const tag = tm[0];
    if (!/(?:descr|title|alt)=/i.test(tag)) continue;
    DOCX_ALT_TEXT_ATTR_IN_TAG_RE.lastIndex = 0;
    let am: RegExpExecArray | null;
    while ((am = DOCX_ALT_TEXT_ATTR_IN_TAG_RE.exec(tag)) !== null) {
      const attrName = am[1].trim().replace(/=$/, '');
      const rawVal = am[3] ?? am[4] ?? '';
      const decoded = sanitizeXml10(decodeXmlEntities(rawVal)).trim();
      if (decoded) {
        results.push({ attrName, value: decoded });
      }
    }
  }
  return results;
}

function processWordXmlPart(
  xmlText: string,
  removedHyperlinkRIds: Set<string>,
  validRelIds: Set<string> | null,
  options: {
    profile: RedactionProfile;
    redactionMode: 'legal' | 'bar';
    barMask: string;
    preserveInstitutionalPhones: boolean;
    stripComments: boolean;
    discentePatterns: DiscenteNamePattern[];
    preservedDocenteSet: Set<string>;
    customTerms: string[];
    isDocenteDocument?: boolean;
    isIndividualDiscenteDoc?: boolean;
    isEmailCorrespondenceDoc?: boolean;
    emailDiscenteFirstNames?: Set<string>;
    isFooterPart?: boolean;
  }
): {
  xml: string;
  redactedParagraphs: number;
  removedRevisions: number;
  removedCommentRefs: number;
  unwrappedHyperlinks: number;
  repairedTableCells: number;
  sanitizedControlChars: boolean;
} {
  let redactedParagraphs = 0;
  let removedRevisions = 0;
  let removedCommentRefs = 0;
  let unwrappedHyperlinks = 0;
  let repairedTableCells = 0;

  // Sanitizar caracteres proibidos pelo XML 1.0 antes de qualquer parse ou gravação
  const cleanInputXml = sanitizeXml10(xmlText);
  const sanitizedControlChars = cleanInputXml !== xmlText;

  // Caminho principal no navegador: DOMParser + XMLSerializer (exigência técnica do projeto)
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const parser = new DOMParser();
    const serializer = new XMLSerializer();
    const xmlDoc = parser.parseFromString(cleanInputXml, 'application/xml');
    const parseErr = xmlDoc.getElementsByTagName('parsererror')[0];

    if (!parseErr) {
      // 1) Remover histórico de alterações que escondem dados apagados (<w:del>, <w:moveFrom>, <w:rPrChange>, <w:pPrChange>)
      for (const tag of ['w:del', 'w:moveFrom', 'w:rPrChange', 'w:pPrChange', 'w:tblPrChange']) {
        const nodes = Array.from(xmlDoc.getElementsByTagName(tag));
        for (const node of nodes) {
          node.parentNode?.removeChild(node);
          removedRevisions++;
        }
      }

      // Higienizar atributo w:author em <w:ins> remanescentes usando namespace OOXML oficial
      const insNodes = Array.from(xmlDoc.getElementsByTagName('w:ins'));
      for (const ins of insNodes) {
        if (ins.hasAttributeNS(WORD_NS, 'author') || ins.hasAttribute('w:author')) {
          ins.setAttributeNS(WORD_NS, 'w:author', 'Autoria Ocultada');
        }
      }

      // 2) Remover referências a comentários internos se stripComments estiver ativo
      if (options.stripComments) {
        for (const tag of ['w:commentRangeStart', 'w:commentRangeEnd', 'w:commentReference']) {
          const nodes = Array.from(xmlDoc.getElementsByTagName(tag));
          for (const node of nodes) {
            node.parentNode?.removeChild(node);
            removedCommentRefs++;
          }
        }
      }

      // 3) Desembrulhar qualquer <w:hyperlink> cujo r:id foi removido OU está ausente no .rels correspondente
      const hyperlinks = Array.from(xmlDoc.getElementsByTagName('w:hyperlink'));
      for (const hl of hyperlinks) {
        const rId =
          hl.getAttributeNS(REL_NS, 'id') ||
          hl.getAttribute('r:id') ||
          '';
        const isRemoved = Boolean(rId && removedHyperlinkRIds.has(rId));
        const isOrphan = Boolean(rId && validRelIds !== null && !validRelIds.has(rId));
        if (isRemoved || isOrphan) {
          const parent = hl.parentNode;
          if (parent) {
            const parentName = parent.nodeName;
            const needsParagraphWrap = parentName === 'w:tc' || parentName === 'w:body';
            if (needsParagraphWrap) {
              const wrapperP = xmlDoc.createElementNS(WORD_NS, 'w:p');
              while (hl.firstChild) {
                wrapperP.appendChild(hl.firstChild);
              }
              parent.insertBefore(wrapperP, hl);
            } else {
              while (hl.firstChild) {
                parent.insertBefore(hl.firstChild, hl);
              }
            }
            parent.removeChild(hl);
            unwrappedHyperlinks++;
          }
        }
      }

      // 4) Reconstruir texto por parágrafo (<w:p>) e tarjar ocorrências divididas entre múltiplos <w:t>
      //    Suporta tabelas horizontais por esquema de coluna (listas de presença) e tabelas verticais 2 colunas (fichas)
      const getDirectCellText = (tc: Element): string => {
        const tNodes = Array.from(tc.getElementsByTagName('w:t'));
        return tNodes.map((n) => n.textContent ?? '').join('').trim();
      };

      const horizontalCellMeta = new Map<
        Element,
        { isHeader: boolean; colRole: HorizontalTableColRole; rowHasMinorSignal: boolean }
      >();
      const domTables = Array.from(xmlDoc.getElementsByTagName('w:tbl'));
      for (const tbl of domTables) {
        const directRows = Array.from(tbl.childNodes).filter(
          (n): n is Element => n.nodeType === 1 && n.nodeName === 'w:tr'
        );
        if (directRows.length < 2) continue;
        const getDirectCells = (tr: Element): Element[] =>
          Array.from(tr.childNodes).filter(
            (n): n is Element => n.nodeType === 1 && n.nodeName === 'w:tc'
          );
        const headerCells = getDirectCells(directRows[0]);
        const bodyLeadTexts = directRows.slice(1).flatMap((tr) =>
          getDirectCells(tr)
            .slice(0, 2)
            .map(getDirectCellText)
        );
        const analysis = analyzeHorizontalTableHeaders(
          headerCells.map(getDirectCellText),
          options.isDocenteDocument,
          bodyLeadTexts
        );
        if (!analysis.isHorizontal) continue;

        for (const htc of headerCells) {
          horizontalCellMeta.set(htc, {
            isHeader: true,
            colRole: 'other',
            rowHasMinorSignal: false,
          });
        }
        for (let r = 1; r < directRows.length; r++) {
          const rowCells = getDirectCells(directRows[r]);
          const rowTexts = rowCells.map(getDirectCellText);
          const rowHasMinorSignal = rowTexts.some((t) => DOCX_MINOR_SIGNAL_RE.test(t));
          for (let c = 0; c < rowCells.length; c++) {
            horizontalCellMeta.set(rowCells[c], {
              isHeader: false,
              colRole: analysis.colRoles[c] ?? 'other',
              rowHasMinorSignal,
            });
          }
        }
      }

      const getPrecedingCellLabel = (p: Element): string | undefined => {
        const parent = p.parentNode;
        if (!parent || parent.nodeName !== 'w:tc') return undefined;
        if (horizontalCellMeta.has(parent as Element)) return undefined;
        let prev = parent.previousSibling;
        while (prev && prev.nodeName !== 'w:tc') {
          prev = prev.previousSibling;
        }
        if (!prev || prev.nodeType !== 1) return undefined;
        const label = getDirectCellText(prev as Element);
        if (label.length >= 2 && label.length <= 48) return label;
        return undefined;
      };

      const recentParagraphs: string[] = [];
      let sectionRoleCtx: RoleSectionContext = options.isDocenteDocument ? 'docente' : 'unknown';
      let formAddressSection: FormAddressSection = 'default';
      let discenteListSection = false;
      let publicRepasseSection = false;
      const pushRecent = (txt: string) => {
        const t = txt.trim();
        if (!t) return;
        sectionRoleCtx = updateRoleSectionContext(t, sectionRoleCtx);
        recentParagraphs.push(t);
        if (recentParagraphs.length > 6) recentParagraphs.shift();
      };

      const collectParagraphLineSegmentsDom = (pEl: Element): Element[][] => {
        const segments: Element[][] = [[]];
        const walk = (node: Element) => {
          for (let i = 0; i < node.childNodes.length; i++) {
            const ch = node.childNodes[i];
            if (ch.nodeType !== 1) continue;
            const el = ch as Element;
            const nn = el.nodeName;
            if (
              nn === 'w:p' ||
              nn === 'w:del' ||
              nn === 'w:moveFrom' ||
              nn === 'w:pPr' ||
              nn === 'w:rPr'
            ) {
              continue;
            }
            if (nn === 'w:br' || nn === 'w:cr') {
              if (segments[segments.length - 1].length > 0) {
                segments.push([]);
              }
              continue;
            }
            if (nn === 'w:t') {
              segments[segments.length - 1].push(el);
              continue;
            }
            walk(el);
          }
        };
        walk(pEl);
        return segments.filter((seg) => seg.length > 0);
      };

      const domLineEntries: Array<{
        p: Element;
        tNodes: Element[];
        runs: RunSlice[];
        fullText: string;
      }> = [];

      const paragraphs = Array.from(xmlDoc.getElementsByTagName('w:p'));
      for (const p of paragraphs) {
        const segments = collectParagraphLineSegmentsDom(p);
        for (const segTNodes of segments) {
          const runs: RunSlice[] = [];
          let fullText = '';
          for (const tNode of segTNodes) {
            const txt = sanitizeXml10(tNode.textContent ?? '');
            runs.push({ start: fullText.length, end: fullText.length + txt.length, text: txt });
            fullText += txt;
          }
          if (fullText.trim().length === 0) continue;
          domLineEntries.push({ p, tNodes: segTNodes, runs, fullText });
        }
      }

      const modifiedDomParagraphs = new Set<Element>();
      let prevParagraphWasEmailClosing = false;
      let currentEmailSenderIsDocente = false;
      for (let eIdx = 0; eIdx < domLineEntries.length; eIdx++) {
        const entry = domLineEntries[eIdx];
        const { p, tNodes: segTNodes, runs, fullText } = entry;
        const nextLineTexts: string[] = [];
        if (domLineEntries[eIdx + 1]?.fullText) nextLineTexts.push(domLineEntries[eIdx + 1].fullText);
        if (domLineEntries[eIdx + 2]?.fullText) nextLineTexts.push(domLineEntries[eIdx + 2].fullText);

        if (options.isEmailCorrespondenceDoc && EMAIL_HEADER_FROM_RE.test(fullText)) {
          currentEmailSenderIsDocente = isEmailFromLineDocente(fullText, options.preservedDocenteSet);
          prevParagraphWasEmailClosing = false;
        }

        formAddressSection = updateFormAddressSection(fullText, formAddressSection);
        const inInstitutionalAddressSection = formAddressSection === 'institutional_block';
        const prevDiscenteListSection = discenteListSection;
        discenteListSection = updateDiscenteListSection(fullText, discenteListSection);
        publicRepasseSection = updatePublicRepasseSection(fullText, publicRepasseSection);

        const parentTc =
          p.parentNode && p.parentNode.nodeName === 'w:tc'
            ? (p.parentNode as Element)
            : null;
        const hMeta = parentTc ? horizontalCellMeta.get(parentTc) : undefined;
        // Preservar linha de cabeçalho de tabelas horizontais
        if (hMeta?.isHeader) {
          pushRecent(fullText);
          prevParagraphWasEmailClosing = false;
          continue;
        }

        const prevIsPersonalResidential =
          recentParagraphs.length > 0 &&
          PERSONAL_RESIDENTIAL_LINE_SIGNAL_RE.test(recentParagraphs[recentParagraphs.length - 1]);
        const recentForInst =
          formAddressSection === 'personal_block' && !options.isFooterPart
            ? []
            : recentParagraphs.slice(-2);
        const inUfmgFooter =
          !prevIsPersonalResidential &&
          isProtectedUfmgFooterContext(
            fullText,
            recentForInst,
            Boolean(options.isFooterPart)
          );
        const inInstitutionalCepContext =
          inInstitutionalAddressSection ||
          isInstitutionalCepContext(
            fullText,
            recentForInst,
            Boolean(options.isFooterPart)
          );
        const inDocenteLattesContext = computeInDocenteLattesContext(
          fullText,
          recentParagraphs,
          sectionRoleCtx,
          Boolean(options.isDocenteDocument),
          options.preservedDocenteSet
        );
        const tableLabel = getPrecedingCellLabel(p);
        const inRecentAddressContext = recentParagraphs
          .slice(-3)
          .some((rp) => ADDRESS_PRECEDING_CONTEXT_RE.test(rp));

        const { redactedText, replacements, changed } = redactDocxParagraphText(fullText, {
          profile: options.profile,
          redactionMode: options.redactionMode,
          barMask: options.barMask,
          preserveInstitutionalPhones: options.preserveInstitutionalPhones,
          discentePatterns: options.discentePatterns,
          preservedDocenteSet: options.preservedDocenteSet,
          customTerms: options.customTerms,
          isDocenteDocument: options.isDocenteDocument,
          inDocenteLattesContext,
          inUfmgFooter,
          inInstitutionalCepContext,
          inInstitutionalAddressSection,
          inRecentAddressContext,
          inDiscenteListSection:
            discenteListSection ||
            (prevDiscenteListSection &&
              !DISCENTE_LIST_SECTION_END_HEADING_RE.test(fullText.trim()) &&
              DISCENTE_LIST_SECTION_INLINE_END_RE.test(fullText)),
          inPublicRepasseSection: publicRepasseSection,
          isIndividualDiscenteDoc: options.isIndividualDiscenteDoc,
          isEmailCorrespondenceDoc: options.isEmailCorrespondenceDoc,
          emailDiscenteFirstNames: options.emailDiscenteFirstNames,
          prevParagraphWasEmailClosing:
            Boolean(options.isEmailCorrespondenceDoc) &&
            prevParagraphWasEmailClosing &&
            !currentEmailSenderIsDocente,
          isLeadParagraph: eIdx < 6,
          nextLineTexts,
          tableLabel,
          horizontalColRole: hMeta?.colRole,
          rowHasMinorSignal: hMeta?.rowHasMinorSignal,
        });

        pushRecent(fullText);
        prevParagraphWasEmailClosing =
          Boolean(options.isEmailCorrespondenceDoc) && isEmailClosingFormula(fullText);

        if (!changed) continue;
        if (!modifiedDomParagraphs.has(p)) {
          modifiedDomParagraphs.add(p);
          redactedParagraphs++;
        }

        const nextRunTexts = distributeRedactedParagraphToRuns(
          runs,
          fullText,
          redactedText,
          replacements
        );
        for (let i = 0; i < segTNodes.length; i++) {
          const tNode = segTNodes[i];
          const nextVal = sanitizeXml10(nextRunTexts[i] ?? '');
          if (tNode.textContent !== nextVal) {
            tNode.textContent = nextVal;
            if (nextVal.length > 0) {
              tNode.setAttributeNS(XML_NS, 'xml:space', 'preserve');
            }
          }
        }
      }

      // 4.5) Tarjar atributos de texto alternativo (descr, title, o:title, alt) em desenhos/imagens/shapes
      const allDomEls = Array.from(xmlDoc.getElementsByTagName('*'));
      for (const el of allDomEls) {
        if (!el.attributes || el.attributes.length === 0) continue;
        for (const attr of Array.from(el.attributes)) {
          const localAttr = (attr.localName || attr.name.split(':').pop() || '').toLowerCase();
          if (!DOCX_ALT_TEXT_ATTR_LOCAL_NAMES.has(localAttr)) continue;
          const attrText = sanitizeXml10(attr.value);
          if (!attrText.trim()) continue;
          const altRes = redactDocxParagraphText(attrText, {
            profile: options.profile,
            redactionMode: options.redactionMode,
            barMask: options.barMask,
            preserveInstitutionalPhones: options.preserveInstitutionalPhones,
            discentePatterns: options.discentePatterns,
            preservedDocenteSet: options.preservedDocenteSet,
            customTerms: options.customTerms,
            isDocenteDocument: options.isDocenteDocument,
            isIndividualDiscenteDoc: options.isIndividualDiscenteDoc,
          });
          if (altRes.changed) {
            attr.value = sanitizeXml10(altRes.redactedText);
            redactedParagraphs++;
          }
        }
      }

      // 5) Garantir conformidade estrutural OOXML: todo <w:tc> precisa ter ao menos um <w:p> direto
      const tableCells = Array.from(xmlDoc.getElementsByTagName('w:tc'));
      for (const tc of tableCells) {
        const directParagraphs = Array.from(tc.getElementsByTagName('w:p')).filter((pNode) => {
          let anc = pNode.parentNode;
          while (anc && anc !== tc) {
            if (anc.nodeName === 'w:tc' || anc.nodeName === 'w:tbl') return false;
            anc = anc.parentNode;
          }
          return anc === tc;
        });
        if (directParagraphs.length === 0) {
          tc.appendChild(xmlDoc.createElementNS(WORD_NS, 'w:p'));
          repairedTableCells++;
        }
      }

      return {
        xml: ensureXmlDeclaration(sanitizeXml10(serializer.serializeToString(xmlDoc))),
        redactedParagraphs,
        removedRevisions,
        removedCommentRefs,
        unwrappedHyperlinks,
        repairedTableCells,
        sanitizedControlChars,
      };
    }
  }

  // Fallback determinístico XML puro (para execução headless em Node / node:test)
  let xml = cleanInputXml;

  // 1) Remover <w:del>...</w:del>, <w:moveFrom>...</w:moveFrom> e tags de histórico
  for (const tag of ['w:del', 'w:moveFrom', 'w:rPrChange', 'w:pPrChange', 'w:tblPrChange']) {
    const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'g');
    xml = xml.replace(pairRe, () => {
      removedRevisions++;
      return '';
    });
  }
  xml = xml.replace(/(<w:ins\b[^>]*\bw:author=")[^"]*(")/g, '$1Autoria Ocultada$2');

  // 2) Remover referências a comentários internos
  if (options.stripComments) {
    xml = xml.replace(/<w:comment(?:RangeStart|RangeEnd|Reference)\b[^>]*\/>/g, () => {
      removedCommentRefs++;
      return '';
    });
  }

  // 3) Desembrulhar <w:hyperlink> cujo r:id foi removido OU está ausente no .rels correspondente
  xml = xml.replace(
    /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>/g,
    (full, attrs: string, inner: string) => {
      const idMatch = attrs.match(/\b(?:r:|[A-Za-z0-9_-]+:)id="([^"]+)"/i);
      const rId = idMatch?.[1] ?? '';
      const isRemoved = Boolean(rId && removedHyperlinkRIds.has(rId));
      const isOrphan = Boolean(rId && validRelIds !== null && !validRelIds.has(rId));
      if (isRemoved || isOrphan) {
        unwrappedHyperlinks++;
        return inner;
      }
      return full;
    }
  );

  // 4) Reconstruir cada <w:p> e substituir nos seus <w:t> (com janela de rodapé UFMG e rótulo de tabela 2 colunas)
  const extractXmlPlainText = (fragment: string): string => {
    let out = '';
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    while ((m = tRe.exec(fragment)) !== null) {
      out += sanitizeXml10(decodeXmlEntities(m[1]));
    }
    return out.trim();
  };

  // Mapear metadados por offset de <w:p> tanto para tabelas horizontais quanto para tabelas verticais 2 colunas
  const tableLabelByParagraphOffset = new Map<number, string>();
  const horizontalMetaByParagraphOffset = new Map<
    number,
    { isHeader: boolean; colRole: HorizontalTableColRole; rowHasMinorSignal: boolean }
  >();

  const tblRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g;
  let tblMatch: RegExpExecArray | null;
  while ((tblMatch = tblRe.exec(xml)) !== null) {
    const tblStart = tblMatch.index;
    const tblXml = tblMatch[0];
    const trList: Array<{ start: number; xml: string; cells: Array<{ start: number; xml: string; text: string }> }> = [];
    const trRe = /<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g;
    let trMatch: RegExpExecArray | null;
    while ((trMatch = trRe.exec(tblXml)) !== null) {
      const trAbsStart = tblStart + trMatch.index;
      const trXml = trMatch[0];
      const cells: Array<{ start: number; xml: string; text: string }> = [];
      const tcRe = /<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g;
      let tcMatch: RegExpExecArray | null;
      while ((tcMatch = tcRe.exec(trXml)) !== null) {
        cells.push({
          start: trAbsStart + tcMatch.index,
          xml: tcMatch[0],
          text: extractXmlPlainText(tcMatch[0]),
        });
      }
      trList.push({ start: trAbsStart, xml: trXml, cells });
    }
    if (trList.length === 0) continue;

    const bodyLeadTexts = trList.slice(1).flatMap((r) => r.cells.slice(0, 2).map((c) => c.text));
    const analysis = analyzeHorizontalTableHeaders(
      trList[0].cells.map((c) => c.text),
      options.isDocenteDocument,
      bodyLeadTexts
    );

    if (analysis.isHorizontal && trList.length >= 2) {
      for (const hCell of trList[0].cells) {
        const pInTcRe = /<w:p\b[^>]*>/g;
        let pm: RegExpExecArray | null;
        while ((pm = pInTcRe.exec(hCell.xml)) !== null) {
          horizontalMetaByParagraphOffset.set(hCell.start + pm.index, {
            isHeader: true,
            colRole: 'other',
            rowHasMinorSignal: false,
          });
        }
      }
      for (let r = 1; r < trList.length; r++) {
        const rowCells = trList[r].cells;
        const rowHasMinorSignal = rowCells.some((c) => DOCX_MINOR_SIGNAL_RE.test(c.text));
        for (let c = 0; c < rowCells.length; c++) {
          const cell = rowCells[c];
          const pInTcRe = /<w:p\b[^>]*>/g;
          let pm: RegExpExecArray | null;
          while ((pm = pInTcRe.exec(cell.xml)) !== null) {
            horizontalMetaByParagraphOffset.set(cell.start + pm.index, {
              isHeader: false,
              colRole: analysis.colRoles[c] ?? 'other',
              rowHasMinorSignal,
            });
          }
        }
      }
    } else {
      for (const row of trList) {
        let prevCellText = '';
        for (const cell of row.cells) {
          if (prevCellText.length >= 2 && prevCellText.length <= 48) {
            const pInTcRe = /<w:p\b[^>]*>/g;
            let pm: RegExpExecArray | null;
            while ((pm = pInTcRe.exec(cell.xml)) !== null) {
              tableLabelByParagraphOffset.set(cell.start + pm.index, prevCellText);
            }
          }
          prevCellText = cell.text;
        }
      }
    }
  }

  const recentParagraphsFallback: string[] = [];
  let sectionRoleFallback: RoleSectionContext = options.isDocenteDocument ? 'docente' : 'unknown';
  let formAddressSectionFallback: FormAddressSection = 'default';
  let discenteListSectionFallback = false;
  let publicRepasseSectionFallback = false;
  const pushRecentFallback = (txt: string) => {
    const t = txt.trim();
    if (!t) return;
    sectionRoleFallback = updateRoleSectionContext(t, sectionRoleFallback);
    recentParagraphsFallback.push(t);
    if (recentParagraphsFallback.length > 6) recentParagraphsFallback.shift();
  };

  interface XmlTMatch {
    openTag: string;
    innerDecoded: string;
    nextVal?: string;
    index: number;
    length: number;
  }
  interface XmlPRecord {
    start: number;
    end: number;
    pXml: string;
    allTMatches: XmlTMatch[];
    changed: boolean;
  }
  interface XmlLineEntry {
    pRec: XmlPRecord;
    tMatches: XmlTMatch[];
    runs: RunSlice[];
    fullText: string;
  }

  const pRecords: XmlPRecord[] = [];
  const xmlLineEntries: XmlLineEntry[] = [];
  const pGlobalRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pGlobalRe.exec(xml)) !== null) {
    const pXml = pMatch[0];
    const pRec: XmlPRecord = {
      start: pMatch.index,
      end: pMatch.index + pXml.length,
      pXml,
      allTMatches: [],
      changed: false,
    };
    const segments: XmlTMatch[][] = [[]];
    const tokenRe = /(<w:t\b[^>]*>)([\s\S]*?)(<\/w:t>)|<w:(?:br|cr)\b[^>]*\/?>/g;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRe.exec(pXml)) !== null) {
      if (tok[1] !== undefined) {
        const item: XmlTMatch = {
          openTag: tok[1],
          innerDecoded: sanitizeXml10(decodeXmlEntities(tok[2])),
          index: tok.index,
          length: tok[0].length,
        };
        pRec.allTMatches.push(item);
        segments[segments.length - 1].push(item);
      } else if (segments[segments.length - 1].length > 0) {
        segments.push([]);
      }
    }
    pRecords.push(pRec);

    for (const segMatches of segments) {
      if (segMatches.length === 0) continue;
      const runs: RunSlice[] = [];
      let fullText = '';
      for (const tmItem of segMatches) {
        runs.push({
          start: fullText.length,
          end: fullText.length + tmItem.innerDecoded.length,
          text: tmItem.innerDecoded,
        });
        fullText += tmItem.innerDecoded;
      }
      if (fullText.trim().length === 0) continue;
      xmlLineEntries.push({ pRec, tMatches: segMatches, runs, fullText });
    }
  }

  let prevParagraphWasEmailClosingFallback = false;
  let currentEmailSenderIsDocenteFallback = false;
  for (let eIdx = 0; eIdx < xmlLineEntries.length; eIdx++) {
    const entry = xmlLineEntries[eIdx];
    const { pRec, tMatches, runs, fullText } = entry;
    const nextLineTexts: string[] = [];
    if (xmlLineEntries[eIdx + 1]?.fullText) nextLineTexts.push(xmlLineEntries[eIdx + 1].fullText);
    if (xmlLineEntries[eIdx + 2]?.fullText) nextLineTexts.push(xmlLineEntries[eIdx + 2].fullText);

    if (options.isEmailCorrespondenceDoc && EMAIL_HEADER_FROM_RE.test(fullText)) {
      currentEmailSenderIsDocenteFallback = isEmailFromLineDocente(fullText, options.preservedDocenteSet);
      prevParagraphWasEmailClosingFallback = false;
    }

    formAddressSectionFallback = updateFormAddressSection(fullText, formAddressSectionFallback);
    const inInstitutionalAddressSection = formAddressSectionFallback === 'institutional_block';
    const prevDiscenteListSection = discenteListSectionFallback;
    discenteListSectionFallback = updateDiscenteListSection(fullText, discenteListSectionFallback);
    publicRepasseSectionFallback = updatePublicRepasseSection(fullText, publicRepasseSectionFallback);

    const hMeta = horizontalMetaByParagraphOffset.get(pRec.start);
    if (hMeta?.isHeader) {
      pushRecentFallback(fullText);
      prevParagraphWasEmailClosingFallback = false;
      continue;
    }

    const prevIsPersonalResidentialFallback =
      recentParagraphsFallback.length > 0 &&
      PERSONAL_RESIDENTIAL_LINE_SIGNAL_RE.test(
        recentParagraphsFallback[recentParagraphsFallback.length - 1]
      );
    const recentForInstFallback =
      formAddressSectionFallback === 'personal_block' && !options.isFooterPart
        ? []
        : recentParagraphsFallback.slice(-2);
    const inUfmgFooter =
      !prevIsPersonalResidentialFallback &&
      isProtectedUfmgFooterContext(
        fullText,
        recentForInstFallback,
        Boolean(options.isFooterPart)
      );
    const inInstitutionalCepContext =
      inInstitutionalAddressSection ||
      isInstitutionalCepContext(
        fullText,
        recentForInstFallback,
        Boolean(options.isFooterPart)
      );
    const inDocenteLattesContext = computeInDocenteLattesContext(
      fullText,
      recentParagraphsFallback,
      sectionRoleFallback,
      Boolean(options.isDocenteDocument),
      options.preservedDocenteSet
    );
    const tableLabel = tableLabelByParagraphOffset.get(pRec.start);
    const inRecentAddressContext = recentParagraphsFallback
      .slice(-3)
      .some((rp) => ADDRESS_PRECEDING_CONTEXT_RE.test(rp));

    const { redactedText, replacements, changed } = redactDocxParagraphText(fullText, {
      profile: options.profile,
      redactionMode: options.redactionMode,
      barMask: options.barMask,
      preserveInstitutionalPhones: options.preserveInstitutionalPhones,
      discentePatterns: options.discentePatterns,
      preservedDocenteSet: options.preservedDocenteSet,
      customTerms: options.customTerms,
      isDocenteDocument: options.isDocenteDocument,
      inDocenteLattesContext,
      inUfmgFooter,
      inInstitutionalCepContext,
      inInstitutionalAddressSection,
      inRecentAddressContext,
      inDiscenteListSection:
        discenteListSectionFallback ||
        (prevDiscenteListSection &&
          !DISCENTE_LIST_SECTION_END_HEADING_RE.test(fullText.trim()) &&
          DISCENTE_LIST_SECTION_INLINE_END_RE.test(fullText)),
      inPublicRepasseSection: publicRepasseSectionFallback,
      isIndividualDiscenteDoc: options.isIndividualDiscenteDoc,
      isEmailCorrespondenceDoc: options.isEmailCorrespondenceDoc,
      emailDiscenteFirstNames: options.emailDiscenteFirstNames,
      prevParagraphWasEmailClosing:
        Boolean(options.isEmailCorrespondenceDoc) &&
        prevParagraphWasEmailClosingFallback &&
        !currentEmailSenderIsDocenteFallback,
      isLeadParagraph: eIdx < 6,
      nextLineTexts,
      tableLabel,
      horizontalColRole: hMeta?.colRole,
      rowHasMinorSignal: hMeta?.rowHasMinorSignal,
    });
    pushRecentFallback(fullText);
    prevParagraphWasEmailClosingFallback =
      Boolean(options.isEmailCorrespondenceDoc) && isEmailClosingFormula(fullText);
    if (!changed) continue;
    if (!pRec.changed) {
      pRec.changed = true;
      redactedParagraphs++;
    }

    const nextRunTexts = distributeRedactedParagraphToRuns(
      runs,
      fullText,
      redactedText,
      replacements
    );
    for (let i = 0; i < tMatches.length; i++) {
      tMatches[i].nextVal = sanitizeXml10(nextRunTexts[i] ?? '');
    }
  }

  if (pRecords.some((r) => r.changed)) {
    let outXml = '';
    let xmlCursor = 0;
    for (const pRec of pRecords) {
      if (!pRec.changed) continue;
      outXml += xml.slice(xmlCursor, pRec.start);
      let rebuilt = '';
      let pos = 0;
      for (const item of pRec.allTMatches) {
        if (item.nextVal === undefined) continue;
        rebuilt += pRec.pXml.slice(pos, item.index);
        const nextVal = item.nextVal;
        let openTag = item.openTag;
        if (nextVal.length > 0 && !/xml:space=/.test(openTag)) {
          openTag = openTag.replace(/>$/, ' xml:space="preserve">');
        }
        rebuilt += `${openTag}${escapeXmlText(nextVal)}</w:t>`;
        pos = item.index + item.length;
      }
      rebuilt += pRec.pXml.slice(pos);
      outXml += rebuilt;
      xmlCursor = pRec.end;
    }
    outXml += xml.slice(xmlCursor);
    xml = outXml;
  }

  // 4.5) Tarjar atributos de texto alternativo (descr, title, o:title, alt) em desenhos/imagens/shapes
  if (/(?:descr|title|alt)=/i.test(xml)) {
    xml = xml.replace(/<(?!\?|!|\/)[^>]+>/g, (tag) => {
      if (!/(?:descr|title|alt)=/i.test(tag)) return tag;
      return tag.replace(
        DOCX_ALT_TEXT_ATTR_IN_TAG_RE,
        (fullAttr, prefix: string, _quoted: string, dblVal?: string, sglVal?: string) => {
          const rawVal = dblVal ?? sglVal ?? '';
          const decoded = sanitizeXml10(decodeXmlEntities(rawVal));
          if (!decoded.trim()) return fullAttr;
          const altRes = redactDocxParagraphText(decoded, {
            profile: options.profile,
            redactionMode: options.redactionMode,
            barMask: options.barMask,
            preserveInstitutionalPhones: options.preserveInstitutionalPhones,
            discentePatterns: options.discentePatterns,
            preservedDocenteSet: options.preservedDocenteSet,
            customTerms: options.customTerms,
            isDocenteDocument: options.isDocenteDocument,
            isIndividualDiscenteDoc: options.isIndividualDiscenteDoc,
          });
          if (!altRes.changed) return fullAttr;
          redactedParagraphs++;
          return `${prefix}"${escapeXml(altRes.redactedText)}"`;
        }
      );
    });
  }

  // 5) Garantir que todo <w:tc> contenha ao menos um <w:p> direto após remoção de <w:del>
  const tcRepair = repairEmptyTableCellsRegex(xml);
  xml = tcRepair.xml;
  repairedTableCells = tcRepair.repaired;

  return {
    xml: ensureXmlDeclaration(sanitizeXml10(xml)),
    redactedParagraphs,
    removedRevisions,
    removedCommentRefs,
    unwrappedHyperlinks,
    repairedTableCells,
    sanitizedControlChars,
  };
}

// ---------------------------------------------------------------------------
// 5. LIMPEZA DE .rels E METADADOS (core.xml / app.xml)
// ---------------------------------------------------------------------------

function scrubWordRelsXml(
  relsXml: string,
  profile: RedactionProfile,
  preservedDocenteLattesRIds: Set<string> = new Set()
): { xml: string; removedIds: Set<string>; remainingIds: Set<string> } {
  const removedIds = new Set<string>();
  const remainingIds = new Set<string>();
  const isPublic = profile === 'PUBLICO_ANONIMIZADO';

  const shouldRemoveTarget = (id: string, target: string, type: string): boolean => {
    const lowTarget = target.trim().toLowerCase();
    const lowType = type.trim().toLowerCase();
    if (lowTarget.startsWith('mailto:')) return true;
    if (lowType.includes('/comments')) return false; // tratado separadamente se stripComments
    if (id && preservedDocenteLattesRIds.has(id) && LATTES_URL_RE.test(lowTarget)) {
      return false;
    }
    if (isPublic && isPersonalDiscenteTargetUrl(lowTarget)) return true;
    return false;
  };

  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const parser = new DOMParser();
    const serializer = new XMLSerializer();
    const doc = parser.parseFromString(relsXml, 'application/xml');
    if (!doc.getElementsByTagName('parsererror')[0]) {
      const rels = Array.from(doc.getElementsByTagName('Relationship'));
      for (const rel of rels) {
        const id = rel.getAttribute('Id') ?? '';
        const target = rel.getAttribute('Target') ?? '';
        const type = rel.getAttribute('Type') ?? '';
        if (shouldRemoveTarget(id, target, type)) {
          if (id) removedIds.add(id);
          rel.parentNode?.removeChild(rel);
        } else if (id) {
          remainingIds.add(id);
        }
      }
      return {
        xml: ensureXmlDeclaration(serializer.serializeToString(doc)),
        removedIds,
        remainingIds,
      };
    }
  }

  const out = relsXml.replace(/<Relationship\b[^>]*\/?>/g, (tag) => {
    const id = tag.match(/\bId="([^"]+)"/)?.[1] ?? '';
    const target = tag.match(/\bTarget="([^"]+)"/)?.[1] ?? '';
    const type = tag.match(/\bType="([^"]+)"/)?.[1] ?? '';
    if (shouldRemoveTarget(id, target, type)) {
      if (id) removedIds.add(id);
      return '';
    }
    if (id) remainingIds.add(id);
    return tag;
  });
  return { xml: ensureXmlDeclaration(out), removedIds, remainingIds };
}

function findZipPathCaseInsensitive(zip: JSZip, targetPath: string): string | null {
  const lower = targetPath.toLowerCase();
  for (const key of Object.keys(zip.files)) {
    if (!zip.files[key].dir && key.toLowerCase() === lower) return key;
  }
  return null;
}

function scrubCoreXml(coreXml: string, modifiedByLabel: string): string {
  let out = coreXml;
  const setOrClear = (defaultTag: string, localName: string, value: string) => {
    const escapedVal = escapeXml(value);
    const pairRe = new RegExp(
      `<((?:[A-Za-z0-9_-]+:)?${localName})\\b[^>]*>[\\s\\S]*?<\\/\\1>`,
      'gi'
    );
    const selfRe = new RegExp(`<((?:[A-Za-z0-9_-]+:)?${localName})\\b[^>]*\\/>`, 'gi');
    if (pairRe.test(out)) {
      out = out.replace(pairRe, (_m, tagName: string) => `<${tagName}>${escapedVal}</${tagName}>`);
    } else if (selfRe.test(out)) {
      out = out.replace(selfRe, (_m, tagName: string) => `<${tagName}>${escapedVal}</${tagName}>`);
    } else if (value) {
      out = out.replace(
        /<\/(?:[A-Za-z0-9_-]+:)?coreProperties>/i,
        (closeTag) => `<${defaultTag}>${escapedVal}</${defaultTag}>${closeTag}`
      );
    }
  };

  setOrClear('dc:creator', 'creator', 'Autoria Ocultada');
  setOrClear('cp:lastModifiedBy', 'lastModifiedBy', modifiedByLabel);
  setOrClear('dc:title', 'title', '');
  setOrClear('dc:subject', 'subject', '');
  setOrClear('dc:description', 'description', '');
  setOrClear('cp:keywords', 'keywords', '');
  setOrClear('cp:category', 'category', '');
  setOrClear('cp:contentStatus', 'contentStatus', '');
  setOrClear('dc:identifier', 'identifier', '');
  return ensureXmlDeclaration(out);
}

function scrubAppXml(appXml: string): string {
  let out = appXml
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?Company)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?Manager)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    )
    .replace(
      /<((?:[A-Za-z0-9_-]+:)?HyperlinkBase)\b[^>]*>[\s\S]*?<\/\1>/gi,
      (_m, tagName: string) => `<${tagName}></${tagName}>`
    );

  // Limpar <TitlesOfParts> preservando a estrutura <vt:vector> válida no OOXML (evita alerta no Word desktop)
  out = out.replace(
    /(<((?:[A-Za-z0-9_-]+:)?TitlesOfParts)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi,
    (_m, openTag: string, _tagName: string, inner: string, closeTag: string) => {
      if (/<(?:[A-Za-z0-9_-]+:)?lpstr\b/i.test(inner)) {
        const cleanedInner = inner.replace(
          /<((?:[A-Za-z0-9_-]+:)?lpstr)\b[^>]*>[\s\S]*?<\/\1>/gi,
          (_lm, lpTag: string) => `<${lpTag}></${lpTag}>`
        );
        return `${openTag}${cleanedInner}${closeTag}`;
      }
      return `${openTag}${closeTag}`;
    }
  );

  return ensureXmlDeclaration(out);
}

// ---------------------------------------------------------------------------
// 6. AUTOAUDITORIA PÓS-GRAVAÇÃO OBRIGATÓRIA (BLOQUEIA DOWNLOAD SE FALHAR)
// ---------------------------------------------------------------------------

export async function auditRedactedDocx(
  redactedBytes: Uint8Array,
  options: {
    profile: RedactionProfile;
    outputFileName?: string;
    discenteNames?: string[];
    preservedDocenteNames?: string[];
    preserveInstitutionalPhones?: boolean;
    scrubMetadata?: boolean;
    modifiedByLabel?: string;
    customTerms?: string[];
    redactedCellsCount: number;
    removedHyperlinksCount: number;
  }
): Promise<RedactionAuditReport> {
  const issues: AuditIssue[] = [];
  const isPublic = options.profile === 'PUBLICO_ANONIMIZADO';
  const preserveInstPhones = options.preserveInstitutionalPhones ?? true;
  const scrubMeta = options.scrubMetadata ?? true;

  const sha256 = await computeSha256Hex(redactedBytes);
  const zip = await JSZip.loadAsync(redactedBytes);

  // 0) Auditoria estrutural OOXML obrigatória (Word desktop: zero r:id órfão, zero xmlns="", zero <w:tc> sem <w:p>, zero diretórios ZIP)
  const ooxmlIssues = await auditDocxOoxmlIntegrity(zip);
  for (const oi of ooxmlIssues) {
    issues.push({
      severity: 'error',
      sheet: oi.sheet,
      cell: oi.cell,
      rule: oi.rule,
      message: oi.message,
    });
  }

  // 1) Nome do arquivo de saída no perfil público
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

  // 2) Preparar padrões de nomes discentes bloqueados (NFD accent-insensitive)
  const blockedPatterns =
    isPublic && options.discenteNames && options.discenteNames.length > 0
      ? buildDiscenteNamePatterns(
          options.discenteNames.map(stripNameAnnotations).filter(Boolean),
          options.preservedDocenteNames ?? []
        )
      : [];

  // 2.5) Portões A7: embeddings, miniaturas, docProps/custom.xml, SmartArt e customXml
  for (const embPath of Object.keys(zip.files)) {
    if (!zip.files[embPath].dir && /^word\/embeddings\//i.test(embPath)) {
      issues.push({
        severity: 'error',
        sheet: embPath,
        rule: 'DOCX_EMBEDDED_OBJECT_LEAK',
        message: `Objeto ou planilha embutida não auditável detectada (${embPath}).`,
      });
    }
  }
  if (scrubMeta) {
    for (const tp of Object.keys(zip.files)) {
      if (!zip.files[tp].dir && /^docProps\/thumbnail\./i.test(tp)) {
        issues.push({
          severity: 'error',
          sheet: tp,
          rule: 'DOCX_THUMBNAIL_LEAK',
          message: `Miniatura residual detectada no pacote DOCX (${tp}).`,
        });
      }
    }
    const customPropsAuditPath = findZipPathCaseInsensitive(zip, 'docProps/custom.xml');
    if (customPropsAuditPath) {
      const cXml = await zip.file(customPropsAuditPath)!.async('string');
      if (/<(?:[A-Za-z0-9_-]+:)?property\b/i.test(cXml)) {
        issues.push({
          severity: 'error',
          sheet: customPropsAuditPath,
          rule: 'DOCX_CUSTOM_PROPS_LEAK',
          message: 'Propriedades personalizadas residuais detectadas em docProps/custom.xml.',
        });
      }
    }
  }
  const extraXmlPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^(?:word\/diagrams\/|customXml\/).*\.xml$/i.test(p)
  );
  for (const xp of extraXmlPaths) {
    const rawExtra = await zip.file(xp)!.async('string');
    const plainExtra = rawExtra.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const hasCpf = /\b\d{3}\.?\d{3}\.?\d{3}-\d{2}\b/.test(plainExtra);
    const hasEmail = /[A-Za-z0-9._%+-]+@(?!.*(?:\.gov\.br|\.ufmg\.br|\.uemg\.br|\.edu\.br))[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i.test(plainExtra);
    if (hasCpf || hasEmail) {
      issues.push({
        severity: 'error',
        sheet: xp,
        rule: 'DOCX_SMARTART_OR_CUSTOMXML_LEAK',
        message: `Dado sensível (CPF/e-mail) detectado em ${xp}.`,
      });
    }
  }

  // 2.6) Portoes A7 restantes: charts, activeX, control e media
  for (const objPath of Object.keys(zip.files)) {
    if (zip.files[objPath].dir) continue;
    if (/^word\/(?:charts|activeX|control)\//i.test(objPath)) {
      issues.push({
        severity: 'error',
        sheet: objPath,
        rule: 'DOCX_CHART_OR_OBJECT_LEAK',
        message: `Grafico ou objeto embutido nao auditavel detectado (${objPath}).`,
      });
    } else if (/^word\/media\//i.test(objPath)) {
      issues.push({
        severity: 'error',
        sheet: objPath,
        rule: 'DOCX_MEDIA_LEAK',
        message: `Imagem/midia embutida detectada (${objPath}); revise manualmente antes de exportar.`,
      });
    }
  }

  // 3) Varrer TODOS os XMLs de texto dentro de word/
  const wordXmlPaths = Object.keys(zip.files).filter(
    (p) =>
      !zip.files[p].dir &&
      /^word\/(?:(?:glossary\/)?(?:document|header\d*|footer\d*|footnotes|endnotes|comments))\.xml$/i.test(p)
  );

  for (const xmlPath of wordXmlPaths) {
    const rawXml = await zip.file(xmlPath)!.async('string');

    // Histórico de exclusões <w:del> ou <w:delText> residual
    if (/<w:del\b|<w:delText\b|<w:moveFrom\b/i.test(rawXml)) {
      issues.push({
        severity: 'error',
        sheet: xmlPath,
        rule: 'TRACK_CHANGES_LEAK',
        message: 'Histórico de exclusões (<w:del>/<w:moveFrom>) detectado no XML final.',
      });
    }

    // Extrair texto reconstruído por parágrafo para varredura real (inclusive palavras que eram divididas)
    const recentAuditParagraphs: string[] = [];
    let auditFormAddressSection: FormAddressSection = 'default';
    let auditPublicRepasseSection = false;
    const pMatches = rawXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? [];
    for (let pIdx = 0; pIdx < pMatches.length; pIdx++) {
      const pXml = pMatches[pIdx];
      let pText = '';
      const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(?:br|cr)\b[^>]*\/?>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRe.exec(pXml)) !== null) {
        if (tm[1] !== undefined) pText += decodeXmlEntities(tm[1]);
        else pText += '\n';
      }
      if (!pText.trim()) continue;
      auditFormAddressSection = updateFormAddressSection(pText, auditFormAddressSection);
      for (const auditLine of pText.split('\n')) {
        auditPublicRepasseSection = updatePublicRepasseSection(auditLine, auditPublicRepasseSection);
      }
      const isAuditPublicRepasse =
        auditPublicRepasseSection || PUBLIC_REPASSE_SECTION_START_RE.test(pText);
      const cellRef = `P${pIdx + 1}`;
      const isFooterXmlPart = /^word\/footer\d*\.xml$/i.test(xmlPath);
      const recentForAuditInst =
        auditFormAddressSection === 'personal_block' && !isFooterXmlPart
          ? []
          : recentAuditParagraphs;
      const inUfmgFooter = isProtectedUfmgFooterContext(
        pText,
        recentForAuditInst,
        isFooterXmlPart
      );

      // E-mails pessoais (completos e incompletos sem TLD)
      const emailMatches = [
        ...(pText.match(new RegExp(EMAIL_RE.source, 'g')) ?? []),
        ...(pText.match(new RegExp(INCOMPLETE_EMAIL_RE.source, 'gi')) ?? []),
      ];
      if (emailMatches.length > 0) {
        issues.push({
          severity: 'error',
          sheet: xmlPath,
          cell: cellRef,
          rule: 'DOCX_EMAIL_LEAK',
          message: `E-mail residual detectado no parágrafo: ${emailMatches[0]}`,
        });
      }

      // mailto:
      if (/mailto:/i.test(pText)) {
        issues.push({
          severity: 'error',
          sheet: xmlPath,
          cell: cellRef,
          rule: 'DOCX_MAILTO_LEAK',
          message: 'Referência mailto: residual encontrada no texto do documento.',
        });
      }

      // CPFs formatados
      const cpfMatches = pText.match(new RegExp(CPF_FORMATTED_RE.source, 'g'));
      if (cpfMatches) {
        issues.push({
          severity: 'error',
          sheet: xmlPath,
          cell: cellRef,
          rule: 'DOCX_CPF_LEAK',
          message: `CPF residual detectado no documento (${cpfMatches[0]}).`,
        });
      }

      // PIS/PASEP no formato canônico
      const pisMatches = pText.match(new RegExp(PIS_PASEP_STANDALONE_RE.source, 'g'));
      if (pisMatches) {
        issues.push({
          severity: 'error',
          sheet: xmlPath,
          cell: cellRef,
          rule: 'DOCX_PIS_PASEP_LEAK',
          message: `PIS/PASEP residual detectado no documento (${pisMatches[0]}).`,
        });
      }

      // RGs estaduais / MG (M.XXXXXXX, MG-XX.XXX.XXX)
      const rgMatches = pText.match(new RegExp(MG_AND_STATE_RG_RE.source, 'g'));
      if (rgMatches) {
        issues.push({
          severity: 'error',
          sheet: xmlPath,
          cell: cellRef,
          rule: 'DOCX_RG_LEAK',
          message: `RG estadual/MG residual detectado no documento (${rgMatches[0]}).`,
        });
      }

      // CEP global (?:\bCEP\s*:?\s*)?\b\d{2}\.?\d{3}-\d{3}\b fora de endereço institucional público conhecido
      const inInstitutionalCepCtx =
        auditFormAddressSection === 'institutional_block' ||
        isInstitutionalCepContext(pText, recentForAuditInst, isFooterXmlPart);
      if (!inInstitutionalCepCtx) {
        const cepRe = new RegExp(CEP_AUDIT_RE.source, CEP_AUDIT_RE.flags);
        let cm: RegExpExecArray | null;
        while ((cm = cepRe.exec(pText)) !== null) {
          if (!isPlausibleStandaloneCep(cm[0], pText, cm.index)) continue;
          issues.push({
            severity: 'error',
            sheet: xmlPath,
            cell: cellRef,
            rule: 'DOCX_CEP_LEAK',
            message: `CEP residencial residual detectado no documento (${cm[0]}).`,
          });
          break;
        }
      }

      // Telefones privados (excluindo rodapé institucional UFMG e instituições públicas conhecidas)
      if (!inUfmgFooter) {
        const auditPhoneRegexes = isAuditPublicRepasse
          ? [PHONE_WITH_DDD_RE, SPACED_PAIR_PHONE_RE]
          : [PHONE_WITH_DDD_RE, PHONE_LOCAL_HYPHEN_RE, SPACED_PAIR_PHONE_RE, PHONE_8_9_BARE_RE];
        for (const phoneRe of auditPhoneRegexes) {
          const pr = new RegExp(phoneRe.source, phoneRe.flags);
          let pm: RegExpExecArray | null;
          while ((pm = pr.exec(pText)) !== null) {
            if (!isPlausiblePhoneMatch(pm[0], pText, pm.index)) continue;
            if (preserveInstPhones && isInstitutionalPhoneAt(pText, pm.index)) continue;
            issues.push({
              severity: 'error',
              sheet: xmlPath,
              cell: cellRef,
              rule: 'DOCX_PHONE_LEAK',
              message: `Telefone privado residual detectado (${pm[0]}).`,
            });
          }
        }
      }

      // Nomes da lista bloqueada de discentes
      if (blockedPatterns.length > 0) {
        for (const pat of blockedPatterns) {
          if (pat.kind !== 'full') continue;
          const nr = new RegExp(pat.regex.source, pat.regex.flags);
          const nm = nr.exec(pText);
          if (nm) {
            issues.push({
              severity: 'error',
              sheet: xmlPath,
              cell: cellRef,
              rule: 'DOCX_DISCENTE_NAME_LEAK',
              message: `Nome da lista de discentes bloqueada ainda visível no XML ("${nm[0]}").`,
            });
          }
        }
      }

      recentAuditParagraphs.push(pText.trim());
      if (recentAuditParagraphs.length > 2) recentAuditParagraphs.shift();
    }

    // 3.5) Varrer atributos de texto alternativo (descr, title, o:title, alt) em imagens/shapes/drawings
    const foldedCustomTerms = (options.customTerms ?? [])
      .map((t) => foldAscii(t.trim()))
      .filter((t) => t.length >= 3);
    for (const { attrName, value: altVal } of extractAltTextAttributesFromXml(rawXml)) {
      const altReasons: string[] = [];
      const altEmails = [
        ...(altVal.match(new RegExp(EMAIL_RE.source, 'g')) ?? []),
        ...(altVal.match(new RegExp(INCOMPLETE_EMAIL_RE.source, 'gi')) ?? []),
      ];
      if (altEmails.length > 0) altReasons.push(`e-mail (${altEmails[0]})`);
      if (/mailto:/i.test(altVal)) altReasons.push('mailto:');
      const altCpfs = altVal.match(new RegExp(CPF_FORMATTED_RE.source, 'g'));
      if (altCpfs) altReasons.push(`CPF (${altCpfs[0]})`);
      const altRgs = altVal.match(new RegExp(MG_AND_STATE_RG_RE.source, 'g'));
      if (altRgs) altReasons.push(`RG (${altRgs[0]})`);
      const altPhoneRe = new RegExp(PHONE_WITH_DDD_RE.source, PHONE_WITH_DDD_RE.flags);
      let apm: RegExpExecArray | null;
      while ((apm = altPhoneRe.exec(altVal)) !== null) {
        if (!isPlausiblePhoneMatch(apm[0], altVal, apm.index)) continue;
        if (preserveInstPhones && isInstitutionalPhoneAt(altVal, apm.index)) continue;
        altReasons.push(`telefone (${apm[0]})`);
        break;
      }
      if (blockedPatterns.length > 0) {
        for (const pat of blockedPatterns) {
          if (pat.kind !== 'full') continue;
          const nr = new RegExp(pat.regex.source, pat.regex.flags);
          const nm = nr.exec(altVal);
          if (nm) {
            altReasons.push(`nome discente ("${nm[0]}")`);
            break;
          }
        }
      }
      if (foldedCustomTerms.length > 0) {
        const foldedAlt = foldAscii(altVal);
        const leakedCustom = foldedCustomTerms.find((ct) => foldedAlt.includes(ct));
        if (leakedCustom) {
          altReasons.push('termo manual protegido');
        }
      }
      if (altReasons.length > 0) {
        issues.push({
          severity: 'error',
          sheet: xmlPath,
          cell: `@${attrName}`,
          rule: 'DOCX_ALT_TEXT_LEAK',
          message: `Dado sensível residual em texto alternativo (${attrName}): ${altReasons.join(', ')}.`,
        });
      }
    }
  }

  // 4) Varrer TODOS os word/_rels/*.rels para confirmar 0 mailto: e 0 links pessoais discentes
  //    (preservando links Lattes explicitamente vinculados a blocos de docentes/coordenadores)
  const auditDocenteSet = new Set(
    (options.preservedDocenteNames ?? []).map(stripNameAnnotations).filter(Boolean).map(foldAscii)
  );
  let auditDocPreview = '';
  const auditMainFile = zip.file('word/document.xml');
  if (auditMainFile) {
    const mainRaw = sanitizeXml10(await auditMainFile.async('string'));
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    while ((m = tRe.exec(mainRaw)) !== null && auditDocPreview.length < 4000) {
      auditDocPreview += decodeXmlEntities(m[1]) + ' ';
    }
  }
  const auditIsDocenteDoc = isDocenteWordDocument(options.outputFileName ?? '', auditDocPreview);

  const relsPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^word\/_rels\/.*\.rels$/i.test(p)
  );
  for (const relsPath of relsPaths) {
    const relsXml = await zip.file(relsPath)!.async('string');
    if (/Target="mailto:/i.test(relsXml)) {
      issues.push({
        severity: 'error',
        sheet: relsPath,
        rule: 'DOCX_RELS_MAILTO_LEAK',
        message: 'Link mailto: ativo ainda presente em relacionamento XML (.rels).',
      });
    }
    if (isPublic) {
      const ownerXmlPath = relsPath
        .replace(/^word\/_rels\//i, 'word/')
        .replace(/\.rels$/i, '');
      const ownerFile = zip.file(ownerXmlPath);
      const preservedLattesRIds = ownerFile
        ? collectPreservedDocenteLattesRIds(
            await ownerFile.async('string'),
            relsXml,
            auditIsDocenteDoc,
            auditDocenteSet
          )
        : new Set<string>();

      const relTagRe = /<Relationship\b[^>]*\/?>/gi;
      let rm: RegExpExecArray | null;
      while ((rm = relTagRe.exec(relsXml)) !== null) {
        const id = rm[0].match(/\bId="([^"]+)"/)?.[1] ?? '';
        const target = rm[0].match(/\bTarget="([^"]+)"/)?.[1] ?? '';
        if (!target) continue;
        if (id && preservedLattesRIds.has(id) && LATTES_URL_RE.test(target)) {
          continue;
        }
        if (isPersonalDiscenteTargetUrl(target)) {
          issues.push({
            severity: 'error',
            sheet: relsPath,
            rule: 'DOCX_RELS_PERSONAL_URL_LEAK',
            message: `URL pessoal/discente ativa ainda presente em ${relsPath}.`,
          });
        }
      }
    }
  }

  // 5) Verificar metadados de autoria em docProps/core.xml e docProps/app.xml
  if (scrubMeta) {
    const allowedModifiedBy = new Set(
      ['', 'Autoria Ocultada', 'Programa Memória Viva', options.modifiedByLabel ?? ''].map((s) =>
        s.trim()
      )
    );
    const corePath = findZipPathCaseInsensitive(zip, 'docProps/core.xml');
    if (corePath) {
      const coreXml = await zip.file(corePath)!.async('string');
      const creator =
        coreXml
          .match(/<((?:[A-Za-z0-9_-]+:)?creator)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2]
          ?.trim() ?? '';
      if (creator && creator !== 'Autoria Ocultada') {
        issues.push({
          severity: 'error',
          sheet: corePath,
          rule: 'DOCX_METADATA_LEAK',
          message: `Autor original ainda visível em ${corePath} ("${creator}").`,
        });
      }
      const lastModBy =
        coreXml
          .match(/<((?:[A-Za-z0-9_-]+:)?lastModifiedBy)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2]
          ?.trim() ?? '';
      if (lastModBy && !allowedModifiedBy.has(lastModBy)) {
        issues.push({
          severity: 'error',
          sheet: corePath,
          rule: 'DOCX_METADATA_LEAK',
          message: `Usuário em cp:lastModifiedBy ainda visível em ${corePath} ("${lastModBy}").`,
        });
      }
      const docTitle =
        coreXml
          .match(/<((?:[A-Za-z0-9_-]+:)?title)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2]
          ?.trim() ?? '';
      if (docTitle) {
        issues.push({
          severity: 'error',
          sheet: corePath,
          rule: 'DOCX_METADATA_LEAK',
          message: `Título original (dc:title) ainda visível em ${corePath} ("${docTitle}").`,
        });
      }
    }

    const appPath = findZipPathCaseInsensitive(zip, 'docProps/app.xml');
    if (appPath) {
      const appXml = await zip.file(appPath)!.async('string');
      const titlesBlock =
        appXml.match(/<((?:[A-Za-z0-9_-]+:)?TitlesOfParts)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? '';
      if (titlesBlock) {
        const lpstrTexts = Array.from(
          titlesBlock.matchAll(/<((?:[A-Za-z0-9_-]+:)?lpstr)\b[^>]*>([\s\S]*?)<\/\1>/gi)
        )
          .map((m) => m[2].trim())
          .filter(Boolean);
        const residualTitle =
          lpstrTexts[0] ?? titlesBlock.replace(/<[^>]+>/g, '').trim();
        if (residualTitle) {
          issues.push({
            severity: 'error',
            sheet: appPath,
            rule: 'DOCX_METADATA_LEAK',
            message: `TitlesOfParts ainda contém texto residual em ${appPath} ("${residualTitle}").`,
          });
        }
      }
      for (const propName of ['Company', 'Manager']) {
        const val =
          appXml
            .match(new RegExp(`<((?:[A-Za-z0-9_-]+:)?${propName})\\b[^>]*>([\\s\\S]*?)<\\/\\1>`, 'i'))?.[2]
            ?.trim() ?? '';
        if (val) {
          issues.push({
            severity: 'error',
            sheet: appPath,
            rule: 'DOCX_METADATA_LEAK',
            message: `Propriedade ${propName} ainda preenchida em ${appPath} ("${val}").`,
          });
        }
      }
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    passed: !hasErrors,
    profile: options.profile,
    sha256,
    outputSizeBytes: redactedBytes.byteLength,
    redactedCellsCount: options.redactedCellsCount,
    emptiedSharedStringsCount: 0,
    removedHyperlinksCount: options.removedHyperlinksCount,
    issues,
  };
}

// ---------------------------------------------------------------------------
// 7. PIPELINE PRINCIPAL ISOLADO PARA `.docx`
// ---------------------------------------------------------------------------

/**
 * Tarja um arquivo Word `.docx` diretamente no pacote OOXML (com reconstrução de runs `<w:t>`
 * por parágrafo, varredura de corpo/cabeçalhos/rodapés/notas/comentários, remoção de `<w:del>`,
 * limpeza de `.rels` e `docProps`, compressão DEFLATE e autoauditoria obrigatória).
 */
export async function redactMemoriaVivaDocx(
  input: File | Blob | ArrayBuffer | Uint8Array,
  originalFileName: string,
  options: DocxRedactionOptions
): Promise<DocxRedactionDetailedResult> {
  const inputBytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(await input.arrayBuffer());

  const originalSha256 = await computeSha256Hex(inputBytes);
  const zip = await JSZip.loadAsync(inputBytes);

  const redactionMode = options.redactionMode ?? 'legal';
  const barMask = options.mask ?? FIXED_BAR_MASK;
  const preserveInstitutionalPhones = options.preserveInstitutionalPhones ?? true;
  const stripComments = options.stripComments ?? true;
  const scrubMetadata = options.scrubMetadata ?? true;
  const modifiedByLabel = options.modifiedByLabel ?? 'Programa Memória Viva';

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

  // 1) Remover comentários internos de revisão se stripComments estiver ativo
  let removedCommentsCount = 0;
  if (stripComments && zip.file('word/comments.xml')) {
    const commentsRaw = await zip.file('word/comments.xml')!.async('string');
    const cMatches = commentsRaw.match(/<w:comment\b/g);
    removedCommentsCount = cMatches ? cMatches.length : 1;
    // Mantém um container <w:comments/> vazio válido (mais seguro para evitar referências quebradas no Word)
    zip.file(
      'word/comments.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'
    );
  }

  // Detectar previamente se o documento Word é ficha/registro docente (para nunca aplicar "Identidade Discente" indevidamente
  // e para preservar Currículo Lattes de docentes/coordenadores nos relacionamentos .rels)
  let docPreviewText = '';
  const mainDocFile = zip.file('word/document.xml');
  if (mainDocFile) {
    const mainRaw = sanitizeXml10(await mainDocFile.async('string'));
    const tRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    while ((m = tRe.exec(mainRaw)) !== null && docPreviewText.length < 4000) {
      docPreviewText += decodeXmlEntities(m[1]) + ' ';
    }
  }
  const isDocenteDocument = isDocenteWordDocument(originalFileName, docPreviewText);
  const isIndividualDiscenteDoc = isIndividualDiscenteFormDocument(
    docPreviewText,
    isDocenteDocument
  );

  // 2) Limpar word/_rels/*.rels e coletar rIds removidos + rIds válidos remanescentes por XML correspondente
  //    Preserva links públicos de Currículo Lattes pertencentes a blocos de docentes/coordenadores
  let removedHyperlinksCount = 0;
  const removedRIdsByXmlPathLower = new Map<string, Set<string>>();
  const validRIdsByXmlPathLower = new Map<string, Set<string>>();
  const relsPaths = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && /^word\/_rels\/.*\.rels$/i.test(p)
  );
  for (const relsPath of relsPaths) {
    const relsRaw = await zip.file(relsPath)!.async('string');
    const ownerXmlPath = relsPath
      .replace(/^word\/_rels\//i, 'word/')
      .replace(/\.rels$/i, '');
    const ownerXmlLower = ownerXmlPath.toLowerCase();
    const ownerEntry = zip.file(ownerXmlPath);
    const preservedLattesRIds = ownerEntry
      ? collectPreservedDocenteLattesRIds(
          await ownerEntry.async('string'),
          relsRaw,
          isDocenteDocument,
          preservedDocenteSet
        )
      : new Set<string>();

    const { xml: cleanedRels, removedIds, remainingIds } = scrubWordRelsXml(
      relsRaw,
      options.profile,
      preservedLattesRIds
    );
    validRIdsByXmlPathLower.set(ownerXmlLower, remainingIds);
    if (removedIds.size > 0) {
      removedHyperlinksCount += removedIds.size;
      zip.file(relsPath, cleanedRels);
      removedRIdsByXmlPathLower.set(ownerXmlLower, removedIds);
    }
  }

  // 3) Varrer e tarjar TODOS os XMLs de texto (document, header*, footer*, footnotes, endnotes, comments, ou qualquer owner de .rels)
  const targetXmlPaths = Object.keys(zip.files).filter((p) => {
    if (zip.files[p].dir) return false;
    if (/^word\/(?:(?:glossary\/)?(?:document|header\d*|footer\d*|footnotes|endnotes|comments))\.xml$/i.test(p)) {
      return true;
    }
    return removedRIdsByXmlPathLower.has(p.toLowerCase());
  });

  // Passada 1 automática em tabelas horizontais, cabeçalhos individuais e correspondências de e-mail (.docx):
  // coleta nomes de cursistas/bolsistas para Passada 2 na prosa e higienização do nome de arquivo
  const mergedDiscenteNames = [...discenteList];
  const headerDiscenteNames: string[] = [];
  let isEmailCorrespondenceDoc = false;
  let emailDiscenteFirstNames = new Set<string>();
  if (options.profile === 'PUBLICO_ANONIMIZADO') {
    const seenFold = new Set(mergedDiscenteNames.map(foldAscii));
    let mainDocRawXml: string | null = null;
    for (const xmlPath of targetXmlPaths) {
      if (stripComments && xmlPath.toLowerCase() === 'word/comments.xml') continue;
      const rawXml = await zip.file(xmlPath)!.async('string');
      if (xmlPath.toLowerCase() === 'word/document.xml') {
        mainDocRawXml = rawXml;
      }
      const tableNames = extractHorizontalTableDiscenteNamesFromXml(
        rawXml,
        isDocenteDocument,
        preservedDocenteSet
      );
      const individualHeaderNames =
        xmlPath.toLowerCase() === 'word/document.xml'
          ? extractIndividualDiscenteHeaderNamesFromXml(
              rawXml,
              isDocenteDocument,
              isIndividualDiscenteDoc,
              preservedDocenteSet
            )
          : [];
      for (const nm of individualHeaderNames) {
        headerDiscenteNames.push(nm);
      }
      for (const nm of [...tableNames, ...individualHeaderNames]) {
        const key = foldAscii(nm);
        if (!seenFold.has(key)) {
          seenFold.add(key);
          mergedDiscenteNames.push(nm);
        }
      }
    }

    if (mainDocRawXml) {
      const emailCtx = extractEmailCorrespondenceContextFromXml(
        mainDocRawXml,
        isDocenteDocument,
        preservedDocenteSet,
        mergedDiscenteNames
      );
      isEmailCorrespondenceDoc = emailCtx.isEmailCorrespondenceDoc;
      emailDiscenteFirstNames = emailCtx.discenteFirstNames;
      for (const nm of emailCtx.senderDiscenteNames) {
        const key = foldAscii(nm);
        if (!seenFold.has(key)) {
          seenFold.add(key);
          mergedDiscenteNames.push(nm);
        }
      }
    }
  }

  const effectiveDiscentePatterns =
    options.profile === 'PUBLICO_ANONIMIZADO' && mergedDiscenteNames.length > 0
      ? buildDiscenteNamePatterns(mergedDiscenteNames, docenteList)
      : discentePatterns;

  let redactedParagraphsTotal = 0;
  let removedRevisionsTotal = 0;

  for (const xmlPath of targetXmlPaths) {
    if (stripComments && xmlPath.toLowerCase() === 'word/comments.xml') continue;
    const rawXml = await zip.file(xmlPath)!.async('string');
    const xmlLower = xmlPath.toLowerCase();
    const removedIds = removedRIdsByXmlPathLower.get(xmlLower) ?? new Set<string>();
    const validRelIds = validRIdsByXmlPathLower.get(xmlLower) ?? new Set<string>();
    const processed = processWordXmlPart(rawXml, removedIds, validRelIds, {
      profile: options.profile,
      redactionMode,
      barMask,
      preserveInstitutionalPhones,
      stripComments,
      discentePatterns: effectiveDiscentePatterns,
      preservedDocenteSet,
      customTerms: options.customTerms ?? [],
      isDocenteDocument,
      isIndividualDiscenteDoc,
      isEmailCorrespondenceDoc,
      emailDiscenteFirstNames,
      isFooterPart: /^word\/footer\d*\.xml$/i.test(xmlPath),
    });
    redactedParagraphsTotal += processed.redactedParagraphs;
    removedRevisionsTotal += processed.removedRevisions;
    const missingDecl = !rawXml.replace(/^\uFEFF/, '').trimStart().startsWith('<?xml');
    if (
      processed.redactedParagraphs > 0 ||
      processed.removedRevisions > 0 ||
      processed.removedCommentRefs > 0 ||
      processed.unwrappedHyperlinks > 0 ||
      processed.repairedTableCells > 0 ||
      processed.sanitizedControlChars ||
      removedIds.size > 0 ||
      missingDecl
    ) {
      zip.file(xmlPath, processed.xml);
    }
  }

  // 4) Higienizar docProps/core.xml e docProps/app.xml (busca case-insensitive no pacote ZIP)
  if (scrubMetadata) {
    const corePath = findZipPathCaseInsensitive(zip, 'docProps/core.xml');
    if (corePath) {
      const coreXml = await zip.file(corePath)!.async('string');
      zip.file(corePath, scrubCoreXml(sanitizeXml10(coreXml), modifiedByLabel));
    }
    const appPath = findZipPathCaseInsensitive(zip, 'docProps/app.xml');
    if (appPath) {
      const appXml = await zip.file(appPath)!.async('string');
      zip.file(appPath, scrubAppXml(sanitizeXml10(appXml)));
    }
    const customPropsPath = findZipPathCaseInsensitive(zip, 'docProps/custom.xml');
    if (customPropsPath) {
      zip.file(
        customPropsPath,
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>'
      );
    }
    const thumbPaths = Object.keys(zip.files).filter(
      (k) => !zip.files[k].dir && /^docProps\/thumbnail\./i.test(k)
    );
    if (thumbPaths.length > 0) {
      for (const tp of thumbPaths) zip.remove(tp);
      const rootRelsPath = findZipPathCaseInsensitive(zip, '_rels/.rels');
      if (rootRelsPath) {
        const rootRels = await zip.file(rootRelsPath)!.async('string');
        zip.file(
          rootRelsPath,
          rootRels.replace(/<Relationship\b[^>]*Target="[^"]*thumbnail\.[^"]*"[^>]*\/>/gi, '')
        );
      }
      const ctPath = findZipPathCaseInsensitive(zip, '[Content_Types].xml');
      if (ctPath) {
        const ctXml = await zip.file(ctPath)!.async('string');
        zip.file(
          ctPath,
          ctXml.replace(/<Override\b[^>]*PartName="\/docProps\/thumbnail\.[^"]*"[^>]*\/>/gi, '')
        );
      }
    }
  }

  // 4.5) Varredura defensiva de caracteres proibidos em XML 1.0 em todos os demais XMLs/.rels do pacote
  for (const partPath of Object.keys(zip.files)) {
    const entry = zip.files[partPath];
    if (entry.dir || !/\.(?:xml|rels)$/i.test(partPath)) continue;
    const raw = await entry.async('string');
    if (hasInvalidXml10Chars(raw)) {
      zip.file(partPath, sanitizeXml10(raw));
    }
  }

  // 5) Reempacotar em ZIP limpo (sem entradas de diretório vazias e sempre com DEFLATE)
  const outputBytes = await repackZipCleanUint8Array(zip);

  const suggestedFileName = normalizeAsciiFilename(originalFileName, options.profile, 'docx', {
    discenteNames: mergedDiscenteNames,
    preservedDocenteNames: docenteList,
    stripSingleNameTokens: isIndividualDiscenteDoc || headerDiscenteNames.length > 0,
  });

  // 6) Autoauditoria pós-gravação obrigatória
  const audit = await auditRedactedDocx(outputBytes, {
    profile: options.profile,
    outputFileName: suggestedFileName,
    discenteNames: mergedDiscenteNames,
    preservedDocenteNames: docenteList,
    preserveInstitutionalPhones,
    scrubMetadata,
    modifiedByLabel,
    customTerms: options.customTerms,
    redactedCellsCount: redactedParagraphsTotal,
    removedHyperlinksCount,
  });

  const blobBytes = new Uint8Array(outputBytes.byteLength);
  blobBytes.set(outputBytes);
  const blob = new Blob([blobBytes.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });

  return {
    blob,
    bytes: outputBytes,
    originalSha256,
    suggestedFileName,
    audit,
    removedRevisionsCount: removedRevisionsTotal,
    removedCommentsCount,
    xmlPartsProcessed: targetXmlPaths.length,
    detectedDiscenteNames: mergedDiscenteNames,
  };
}
