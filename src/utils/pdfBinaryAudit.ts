import { computeSha256Hex } from '../core/hash';

type PdfJsModule = typeof import('pdfjs-dist');

let pdfjsAuditPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJsForAudit(): Promise<PdfJsModule> {
  if (!pdfjsAuditPromise) {
    pdfjsAuditPromise = (async () => {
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
  return pdfjsAuditPromise;
}

function foldAscii(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function samplePreview(s: string): string {
  const clean = s.replace(/\s+/g, ' ').trim();
  return clean.length <= 80 ? clean : `${clean.slice(0, 60)}…${clean.slice(-12)}`;
}

export interface PdfBinaryAuditLeak {
  kind: string;
  page: number | null;
  sample: string;
}

export interface PdfBinaryAuditReport {
  passed: boolean;
  checkedAt: string;
  pageCount: number;
  extractedChars: number;
  sha256: string;
  metadata: {
    author: string;
    title: string;
    subject: string;
    keywords: string;
    creator: string;
    producer: string;
    metadataClean: boolean;
  };
  pdfaCompliant: boolean | null;
  leaks: PdfBinaryAuditLeak[];
}

export async function auditPdfBinaryArtifact(
  pdfBytes: Uint8Array | ArrayBuffer,
  options: {
    forbiddenTerms?: string[];
    discenteNames?: string[];
    requireCleanMetadata?: boolean;
    allowZeroText?: boolean;
  } = {}
): Promise<PdfBinaryAuditReport> {
  const bytes = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const sha256 = await computeSha256Hex(bytes);
  const pdfjs = await loadPdfJsForAudit();

  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
  });
  const doc = await loadingTask.promise;

  const leaks: PdfBinaryAuditLeak[] = [];
  let pageCount = 0;
  let extractedChars = 0;
  let pdfaCompliant: boolean | null = null;
  let metadata = {
    author: '',
    title: '',
    subject: '',
    keywords: '',
    creator: '',
    producer: '',
    metadataClean: true,
  };

  try {
    pageCount = doc.numPages;

    const meta = await doc.getMetadata().catch(() => null);
    if (meta) {
      const info = (meta.info ?? {}) as Record<string, unknown>;
      const str = (k: string) => {
        const v = info[k];
        return typeof v === 'string' ? v : '';
      };

      metadata = {
        author: str('Author'),
        title: str('Title'),
        subject: str('Subject'),
        keywords: str('Keywords'),
        creator: str('Creator'),
        producer: str('Producer'),
        metadataClean: true,
      };

      const xmp = meta.metadata as unknown as { get?: (key: string) => string | null } | null;
      const xmpPart = xmp?.get?.('pdfaid:part') ?? null;
      const xmpConf = xmp?.get?.('pdfaid:conformance') ?? null;
      pdfaCompliant = Boolean(xmpPart && xmpConf);
    }

    const pageTexts: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const text = content.items
        .map((it) => ('str' in it ? String((it as { str?: string }).str ?? '') : ''))
        .join(' ');
      pageTexts.push(text);
      extractedChars += text.length;

      const annotations = await page.getAnnotations().catch(() => []);
      for (const a of annotations) {
        const anyA = a as Record<string, unknown>;
        const fieldVal = typeof anyA.fieldValue === 'string' ? anyA.fieldValue.trim() : '';
        const contentsObj = anyA.contentsObj as { str?: unknown } | undefined;
        const contents = typeof contentsObj?.str === 'string' ? contentsObj.str.trim() : '';
        const titleObj = anyA.titleObj as { str?: unknown } | undefined;
        const title = typeof titleObj?.str === 'string' ? titleObj.str.trim() : '';
        if (fieldVal || contents || title) {
          leaks.push({
            kind: 'annotation',
            page: p,
            sample: samplePreview(fieldVal || contents || title),
          });
        }
      }
    }

    if (pageCount > 0 && extractedChars === 0 && !options.allowZeroText) {
      leaks.push({ kind: 'no-text-layer', page: null, sample: 'PDF sem camada de texto (possivel digitalizacao) - auditoria textual impossivel' });
    }

    const foldedPages = pageTexts.map(foldAscii);

    const terms = Array.from(
      new Set(
        [...(options.forbiddenTerms ?? []), ...(options.discenteNames ?? [])]
          .map((t) => t.trim())
          .filter((t) => t.length >= 3)
      )
    );

    const findTermPage = (term: string): number | null => {
      const foldedTerm = foldAscii(term);
      if (!foldedTerm) return null;
      const digitsOnly = foldedTerm.replace(/\D/g, '');
      const isNumeric = /^[\d\s.\-()\/]+$/.test(foldedTerm);

      for (let i = 0; i < foldedPages.length; i++) {
        const pageText = foldedPages[i];
        if (isNumeric) {
          const pageDigits = pageText.replace(/\D/g, '');
          if (digitsOnly.length >= 4 && pageDigits.includes(digitsOnly)) return i + 1;
          const re = new RegExp(`(?<!\\d)${escapeRegex(foldedTerm)}(?!\\d)`, 'i');
          if (re.test(pageText)) return i + 1;
        } else if (pageText.includes(foldedTerm)) {
          return i + 1;
        }
      }
      return null;
    };

    for (const term of terms) {
      const page = findTermPage(term);
      if (page !== null) {
        leaks.push({ kind: 'forbidden_term', page, sample: samplePreview(term) });
      }
    }

    const cpfRe = /\b\d{3}\.?\d{3}\.?\d{3}-\d{2}\b/g;
    for (let i = 0; i < pageTexts.length; i++) {
      let m: RegExpExecArray | null;
      while ((m = cpfRe.exec(pageTexts[i])) !== null) {
        leaks.push({ kind: 'cpf', page: i + 1, sample: samplePreview(m[0]) });
      }
    }

    const rgRe = /\bM[G]?[-\s]?\d{1,2}\.?\d{3}\.?\d{3}(?:-[0-9Xx])?\b/g;
    for (let i = 0; i < pageTexts.length; i++) {
      let m: RegExpExecArray | null;
      while ((m = rgRe.exec(pageTexts[i])) !== null) {
        leaks.push({ kind: 'rg', page: i + 1, sample: samplePreview(m[0]) });
      }
    }

    const academicUrlRe =
      /(?:https?:\/\/)?(?:www\.)?(?:lattes\.cnpq\.br|buscatextual\.cnpq\.br|orcid\.org|escavador\.com)\/[^\s<>"')\]]+/gi;
    for (let i = 0; i < pageTexts.length; i++) {
      let m: RegExpExecArray | null;
      while ((m = academicUrlRe.exec(pageTexts[i])) !== null) {
        leaks.push({ kind: 'lattes_or_orcid', page: i + 1, sample: samplePreview(m[0]) });
      }
    }

    const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
    const institutionalEmailRe =
      /@(?:[A-Za-z0-9-]+\.)*(?:ufmg\.br|uemg\.br|fnde\.gov\.br|mec\.gov\.br|gov\.br|edu\.br)$/i;
    for (let i = 0; i < pageTexts.length; i++) {
      let m: RegExpExecArray | null;
      while ((m = emailRe.exec(pageTexts[i])) !== null) {
        if (!institutionalEmailRe.test(m[0])) {
          leaks.push({ kind: 'email', page: i + 1, sample: samplePreview(m[0]) });
        }
      }
    }

    const bankRe = /\b(?:Ag[\êe]ncia|Conta(?:\s+Corrente)?)\s*:\s*\d{2,6}(?:[-\s]?\d)?/gi;
    for (let i = 0; i < pageTexts.length; i++) {
      let m: RegExpExecArray | null;
      while ((m = bankRe.exec(pageTexts[i])) !== null) {
        leaks.push({ kind: 'bank', page: i + 1, sample: samplePreview(m[0]) });
      }
    }

    const metaAuthor = metadata.author.trim();
    const metaCreator = metadata.creator.trim();
    const metaProducer = metadata.producer.trim();
    const metaTitle = metadata.title.trim();
    const metaSubject = metadata.subject.trim();
    const metaKeywords = metadata.keywords.trim();

    const authorOk = !metaAuthor || /autoria ocultada/i.test(metaAuthor);
    const creatorOk = !metaCreator || /programa mem[\óo]ria viva/i.test(metaCreator);
    const producerOk = !metaProducer || /programa mem[\óo]ria viva/i.test(metaProducer);
    const titleOk = !metaTitle;
    const subjectOk = !metaSubject;
    const keywordsOk = !metaKeywords;

    metadata.metadataClean =
      authorOk && creatorOk && producerOk && titleOk && subjectOk && keywordsOk;

    if (!metadata.metadataClean) {
      leaks.push({
        kind: 'metadata',
        page: null,
        sample: samplePreview(
          `Author="${metaAuthor}" Creator="${metaCreator}" Producer="${metaProducer}" Title="${metaTitle}" Subject="${metaSubject}" Keywords="${metaKeywords}"`
        ),
      });
    }
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // ignore
    }
  }

  const requireMeta = options.requireCleanMetadata !== false;
  const passed = leaks.length === 0 && (!requireMeta || metadata.metadataClean);

  return {
    passed,
    checkedAt: new Date().toISOString(),
    pageCount,
    extractedChars,
    sha256,
    metadata,
    pdfaCompliant,
    leaks,
  };
}
