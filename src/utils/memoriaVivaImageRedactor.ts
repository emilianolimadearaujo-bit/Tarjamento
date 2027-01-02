import {
  normalizeAsciiFilename,
  sanitizeOriginalFilenameForCertificate,
} from './legalRedactionCatalog';
import { computeSha256Hex as computeImageSha256Hex } from '../core/hash';
import type { RedactionProfile } from '../core/redactionTypes';

export { computeImageSha256Hex };

export type SupportedImageFormat = 'jpg' | 'jpeg' | 'png' | 'webp' | 'bmp';
export type OutputImageFormat = 'jpg' | 'png';

export type ImageRedactionCategory =
  | 'MINOR_IMAGE'
  | 'DISCENTE_IDENTITY'
  | 'PRIVATE_CONTACT'
  | 'SENSITIVE_DOCUMENT_ID'
  | 'OPAQUE_PLAIN';

export type ImageRedactionVisualMode = 'opaque' | 'pixelate';
export type ImageBoxSource = 'manual' | 'ocr';
export type ImageRotationDirection = 'cw' | 'ccw';

export interface ImageRedactionCategorySpec {
  id: ImageRedactionCategory;
  label: string;
  shortLabel: string;
  canvasLegend: string;
  legalBasis: string;
  supportsLegend: boolean;
}

export const IMAGE_REDACTION_CATEGORIES: Record<
  ImageRedactionCategory,
  ImageRedactionCategorySpec
> = {
  MINOR_IMAGE: {
    id: 'MINOR_IMAGE',
    label: 'ECA Art. 17 / LGPD Art. 14 — Imagem/Identidade de Menor',
    shortLabel: 'Imagem/Identidade de Menor',
    canvasLegend: 'OCULTADO · ECA Art. 17 / LGPD Art. 14 (Menor)',
    legalBasis: 'ECA (Lei nº 8.069/1990) Art. 17; LGPD (Lei nº 13.709/2018) Art. 14',
    supportsLegend: true,
  },
  DISCENTE_IDENTITY: {
    id: 'DISCENTE_IDENTITY',
    label: 'LGPD Art. 5º II e Art. 11 II "c" — Identidade Discente',
    shortLabel: 'Identidade Discente',
    canvasLegend: 'OCULTADO · LGPD Art. 5º II / 11 II "c" (Discente)',
    legalBasis: 'LGPD (Lei nº 13.709/2018) Art. 5º II e Art. 11 II "c"; LAI Art. 31 §1º I',
    supportsLegend: true,
  },
  PRIVATE_CONTACT: {
    id: 'PRIVATE_CONTACT',
    label: 'LGPD Art. 6º III e LAI Art. 31 §1º I — Contato Privado',
    shortLabel: 'Contato Privado',
    canvasLegend: 'OCULTADO · LGPD Art. 6º III / LAI Art. 31 (Contato)',
    legalBasis: 'LGPD (Lei nº 13.709/2018) Art. 6º III; LAI (Lei nº 12.527/2011) Art. 31 §1º I',
    supportsLegend: true,
  },
  SENSITIVE_DOCUMENT_ID: {
    id: 'SENSITIVE_DOCUMENT_ID',
    label: 'LAI Art. 31 §1º I e LGPD Art. 6º III — Dado Cadastral',
    shortLabel: 'Dado Cadastral',
    canvasLegend: 'OCULTADO · LAI Art. 31 / LGPD Art. 6º III (Dado)',
    legalBasis: 'LAI (Lei nº 12.527/2011) Art. 31 §1º I; LGPD (Lei nº 13.709/2018) Art. 6º III',
    supportsLegend: true,
  },
  OPAQUE_PLAIN: {
    id: 'OPAQUE_PLAIN',
    label:
      'Tarja opaca lisa (sem texto interno, para áreas pequenas como rostos, assinaturas ou selos)',
    shortLabel: 'Tarja opaca lisa',
    canvasLegend: '',
    legalBasis: 'LGPD (Lei nº 13.709/2018) Arts. 5º II, 6º III e 11 II "c"; LAI Art. 31 §1º I',
    supportsLegend: false,
  },
};

export const IMAGE_REDACTION_CATEGORY_LIST: ImageRedactionCategorySpec[] = [
  IMAGE_REDACTION_CATEGORIES.MINOR_IMAGE,
  IMAGE_REDACTION_CATEGORIES.DISCENTE_IDENTITY,
  IMAGE_REDACTION_CATEGORIES.PRIVATE_CONTACT,
  IMAGE_REDACTION_CATEGORIES.SENSITIVE_DOCUMENT_ID,
  IMAGE_REDACTION_CATEGORIES.OPAQUE_PLAIN,
];

export const SUPPORTED_IMAGE_EXTENSIONS: readonly SupportedImageFormat[] = [
  'jpg',
  'jpeg',
  'png',
  'webp',
  'bmp',
] as const;

const UNSUPPORTED_IMAGE_EXTENSIONS = new Set([
  'tif',
  'tiff',
  'heic',
  'heif',
  'avif',
  'raw',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'dng',
  'psd',
  'xcf',
  'svg',
  'gif',
  'ico',
  'jp2',
  'jxl',
]);

export const IMAGE_EXIF_REMOVAL_ATTESTATION =
  'Metadados EXIF/IPTC/XMP/GPS removidos por re-renderização local';

export interface NormalizedImageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageRedactionBox {
  id: string;
  rect: NormalizedImageRect;
  category: ImageRedactionCategory;
  visualMode: ImageRedactionVisualMode;
  showLegend: boolean;
  source?: ImageBoxSource;
  ocrReason?: string;
}

export interface ImageSessionInfo {
  fileName: string;
  sourceFormat: SupportedImageFormat;
  outputFormat: OutputImageFormat;
  outputMime: 'image/jpeg' | 'image/png';
  sizeBytes: number;
  widthPx: number;
  heightPx: number;
  rotationDegrees: number;
  originalSha256: string;
  originalBytes: Uint8Array;
  previewObjectUrl: string;
}

export interface ImageRedactionAuditBoxRecord {
  id: string;
  source: ImageBoxSource;
  reason: string;
  category: ImageRedactionCategory;
  categoryLabel: string;
  legalBasis: string;
  visualMode: ImageRedactionVisualMode;
  showLegend: boolean;
  normalizedRect: NormalizedImageRect;
  pixelRect: { x: number; y: number; width: number; height: number };
}

export interface ImageRedactionAuditJson {
  protocol: string;
  originalFileName: string;
  redactedFileName: string;
  sourceFormat: SupportedImageFormat;
  outputFormat: OutputImageFormat;
  outputMime: 'image/jpeg' | 'image/png';
  dimensions: { widthPx: number; heightPx: number };
  rotationDegreesApplied: number;
  originalSizeBytes: number;
  redactedSizeBytes: number;
  originalSha256: string;
  redactedSha256: string;
  metadataSanitization: string;
  profile: RedactionProfile;
  generatedAtUtc: string;
  redactedAreasCount: number;
  ocrDetectedAreasCount: number;
  manualAreasCount: number;
  includesMinorProtection: boolean;
  legalBasesApplied: string[];
  zeroBoxesConfirmed: boolean;
  boxes: ImageRedactionAuditBoxRecord[];
}

export interface ImageRedactionExportResult {
  blob: Blob;
  bytes: Uint8Array;
  suggestedFileName: string;
  outputFormat: OutputImageFormat;
  outputMime: 'image/jpeg' | 'image/png';
  sha256: string;
  originalSha256: string;
  widthPx: number;
  heightPx: number;
  rotationDegrees: number;
  sizeBytes: number;
  redactedAreasCount: number;
  ocrDetectedAreasCount: number;
  manualAreasCount: number;
  includesMinorProtection: boolean;
  metadataSanitization: string;
  auditJson: ImageRedactionAuditJson;
}

export interface OcrPixelBbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrWordItem {
  text: string;
  confidence: number;
  bbox: OcrPixelBbox;
}

export interface OcrLineItem {
  text: string;
  confidence: number;
  bbox: OcrPixelBbox;
  words: OcrWordItem[];
}

export interface ImageOcrProgress {
  status: string;
  label: string;
  progress: number; // 0..1
}

export interface ImageOcrDetectionResult {
  boxes: ImageRedactionBox[];
  linesScanned: number;
  wordsScanned: number;
  detectedColumns: string[];
}

export interface VerticalDividerImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function normalizeImageRect(rect: NormalizedImageRect): NormalizedImageRect {
  const x = clamp01(rect.x);
  const y = clamp01(rect.y);
  const right = clamp01(rect.x + rect.width);
  const bottom = clamp01(rect.y + rect.height);
  return {
    x: Number(x.toFixed(6)),
    y: Number(y.toFixed(6)),
    width: Number(Math.max(0, right - x).toFixed(6)),
    height: Number(Math.max(0, bottom - y).toFixed(6)),
  };
}

/**
 * Rotaciona proporcionalmente um retângulo normalizado [0..1] em 90° horário ('cw')
 * ou anti-horário ('ccw') para manter alinhamento exato com o canvas rotacionado.
 */
export function rotateNormalizedRect90(
  rect: NormalizedImageRect,
  direction: ImageRotationDirection
): NormalizedImageRect {
  const norm = normalizeImageRect(rect);
  if (direction === 'cw') {
    return normalizeImageRect({
      x: 1 - (norm.y + norm.height),
      y: norm.x,
      width: norm.height,
      height: norm.width,
    });
  }
  return normalizeImageRect({
    x: norm.y,
    y: 1 - (norm.x + norm.width),
    width: norm.height,
    height: norm.width,
  });
}

export function rotateImageBoxes90(
  boxes: ImageRedactionBox[],
  direction: ImageRotationDirection
): ImageRedactionBox[] {
  return boxes.map((box) => ({
    ...box,
    rect: rotateNormalizedRect90(box.rect, direction),
  }));
}

export function countImageBoxesBySource(boxes: ImageRedactionBox[]): {
  total: number;
  ocrCount: number;
  manualCount: number;
} {
  let ocrCount = 0;
  for (const box of boxes) {
    if (box.source === 'ocr') ocrCount++;
  }
  return {
    total: boxes.length,
    ocrCount,
    manualCount: boxes.length - ocrCount,
  };
}

export function detectSupportedImageFormat(
  fileName: string,
  mimeType?: string
): SupportedImageFormat | null {
  const ext = fileName.trim().toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1] ?? '';
  if (
    ext === 'jpg' ||
    ext === 'jpeg' ||
    ext === 'png' ||
    ext === 'webp' ||
    ext === 'bmp'
  ) {
    return ext;
  }
  const mime = (mimeType ?? '').trim().toLowerCase();
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/bmp' || mime === 'image/x-ms-bmp') return 'bmp';
  return null;
}

export function isUnsupportedImageExtension(fileName: string, mimeType?: string): boolean {
  if (detectSupportedImageFormat(fileName, mimeType) !== null) return false;
  const ext = fileName.trim().toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1] ?? '';
  if (UNSUPPORTED_IMAGE_EXTENSIONS.has(ext)) return true;
  const mime = (mimeType ?? '').trim().toLowerCase();
  if (mime.startsWith('image/')) return true;
  return false;
}

export function getUnsupportedImageMessage(fileName: string): string {
  const ext = fileName.trim().toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1];
  const extLabel = ext ? `.${ext}` : 'informado';
  return `O formato de imagem ${extLabel} não é suportado nativamente para tarjamento irreversível no navegador. Converta previamente para .jpg, .jpeg, .png, .webp ou .bmp e tente novamente.`;
}

export function resolveOutputImageFormat(sourceFormat: SupportedImageFormat): {
  outputFormat: OutputImageFormat;
  outputMime: 'image/jpeg' | 'image/png';
  jpegQuality?: number;
} {
  if (sourceFormat === 'jpg' || sourceFormat === 'jpeg') {
    return {
      outputFormat: 'jpg',
      outputMime: 'image/jpeg',
      jpegQuality: 0.92,
    };
  }
  return {
    outputFormat: 'png',
    outputMime: 'image/png',
  };
}

export function buildSanitizedImageFileName(
  originalName: string,
  profile: RedactionProfile,
  outputFormat: OutputImageFormat,
  options?: {
    discenteNames?: string[];
    preservedDocenteNames?: string[];
  }
): string {
  const discentes = options?.discenteNames?.filter((n) => n.trim().length >= 3) ?? [];
  return normalizeAsciiFilename(originalName, profile, outputFormat, {
    discenteNames: discentes,
    preservedDocenteNames: options?.preservedDocenteNames,
    stripSingleNameTokens: discentes.length > 0,
  });
}

export function collectImageLegalBases(boxes: ImageRedactionBox[]): {
  includesMinorProtection: boolean;
  legalBases: string[];
} {
  const includesMinorProtection = boxes.some((b) => b.category === 'MINOR_IMAGE');
  const bases = new Set<string>();
  for (const box of boxes) {
    bases.add(IMAGE_REDACTION_CATEGORIES[box.category].legalBasis);
  }
  if (bases.size === 0) {
    bases.add('LGPD (Lei nº 13.709/2018) Art. 6º III e Art. 46 (Higienização de Metadados EXIF/GPS)');
    bases.add('LAI (Lei nº 12.527/2011) Art. 31 §1º I');
  }
  return {
    includesMinorProtection,
    legalBases: Array.from(bases),
  };
}


/**
 * Pixelização irreversível em buffer RGBA (mosaico grosso por média de blocos).
 * Substitui integralmente todos os pixels de cada bloco pela cor média sólida do bloco,
 * eliminando detalhes faciais, assinaturas ou caracteres de forma não reversível.
 */
export function pixelateRgbaBuffer(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  blockSize?: number
): Uint8ClampedArray {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return data;
  const computedBlock =
    blockSize ?? Math.max(12, Math.min(48, Math.round(Math.min(width, height) / 6)));
  const step = Math.max(6, Math.floor(computedBlock));

  for (let by = 0; by < height; by += step) {
    const yEnd = Math.min(height, by + step);
    for (let bx = 0; bx < width; bx += step) {
      const xEnd = Math.min(width, bx + step);
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let count = 0;

      for (let y = by; y < yEnd; y++) {
        const rowOffset = y * width * 4;
        for (let x = bx; x < xEnd; x++) {
          const idx = rowOffset + x * 4;
          rSum += data[idx];
          gSum += data[idx + 1];
          bSum += data[idx + 2];
          aSum += data[idx + 3];
          count++;
        }
      }

      if (count === 0) continue;
      const rAvg = Math.round(rSum / count);
      const gAvg = Math.round(gSum / count);
      const bAvg = Math.round(bSum / count);
      const aAvg = Math.round(aSum / count);

      for (let y = by; y < yEnd; y++) {
        const rowOffset = y * width * 4;
        for (let x = bx; x < xEnd; x++) {
          const idx = rowOffset + x * 4;
          data[idx] = rAvg;
          data[idx + 1] = gAvg;
          data[idx + 2] = bAvg;
          data[idx + 3] = aAvg;
        }
      }
    }
  }
  return data;
}

export function rectToPixelBounds(
  rect: NormalizedImageRect,
  widthPx: number,
  heightPx: number
): { x: number; y: number; width: number; height: number } {
  const norm = normalizeImageRect(rect);
  const x = Math.max(0, Math.min(widthPx - 1, Math.floor(norm.x * widthPx)));
  const y = Math.max(0, Math.min(heightPx - 1, Math.floor(norm.y * heightPx)));
  const right = Math.max(x + 1, Math.min(widthPx, Math.ceil((norm.x + norm.width) * widthPx)));
  const bottom = Math.max(y + 1, Math.min(heightPx, Math.ceil((norm.y + norm.height) * heightPx)));
  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

/**
 * Queima fisicamente todas as caixas de tarjamento sobre um contexto Canvas 2D
 * (tarja opaca preta/ardósia com legenda normativa opcional ou pixelização irreversível).
 */
export function burnImageRedactionsToCanvas(
  ctx: CanvasRenderingContext2D,
  widthPx: number,
  heightPx: number,
  boxes: ImageRedactionBox[]
): void {
  if (boxes.length === 0 || widthPx <= 0 || heightPx <= 0) return;

  for (const box of boxes) {
    const px = rectToPixelBounds(box.rect, widthPx, heightPx);
    if (px.width < 2 || px.height < 2) continue;

    if (box.visualMode === 'pixelate') {
      const imgData = ctx.getImageData(px.x, px.y, px.width, px.height);
      const adaptiveBlock = Math.max(
        10,
        Math.min(
          44,
          Math.round(Math.max(px.width, px.height) / 10),
          Math.round(Math.min(px.width, px.height) / 4)
        )
      );
      pixelateRgbaBuffer(imgData.data, px.width, px.height, Math.max(8, adaptiveBlock));
      ctx.putImageData(imgData, px.x, px.y);
      ctx.save();
      ctx.strokeStyle = 'rgba(20, 24, 22, 0.45)';
      ctx.lineWidth = Math.max(1, Math.round(Math.min(widthPx, heightPx) / 900));
      ctx.strokeRect(
        px.x + 0.5,
        px.y + 0.5,
        Math.max(1, px.width - 1),
        Math.max(1, px.height - 1)
      );
      ctx.restore();
      continue;
    }

    // Padrão arquivístico recomendado: Tarja Opaca Preta/Ardósia
    ctx.save();
    ctx.fillStyle = '#151917';
    ctx.fillRect(px.x, px.y, px.width, px.height);
    ctx.strokeStyle = '#2B332F';
    ctx.lineWidth = Math.max(1, Math.round(Math.min(widthPx, heightPx) / 800));
    ctx.strokeRect(
      px.x + 0.5,
      px.y + 0.5,
      Math.max(1, px.width - 1),
      Math.max(1, px.height - 1)
    );

    const spec = IMAGE_REDACTION_CATEGORIES[box.category];
    const shouldRenderLegend =
      box.showLegend &&
      spec.supportsLegend &&
      spec.canvasLegend.length > 0 &&
      px.width >= 84 &&
      px.height >= 22;

    if (shouldRenderLegend) {
      const padX = Math.max(6, Math.round(px.width * 0.05));
      const maxTextW = Math.max(20, px.width - padX * 2);
      let fontSize = Math.max(10, Math.min(20, Math.floor(px.height * 0.34)));

      ctx.fillStyle = '#F5F2EB';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      let label = spec.canvasLegend;
      while (fontSize > 9) {
        ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        if (ctx.measureText(label).width <= maxTextW) break;
        fontSize -= 1;
      }

      ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      if (ctx.measureText(label).width > maxTextW) {
        label = `OCULTADO · ${spec.shortLabel}`;
        if (ctx.measureText(label).width > maxTextW) {
          let trimmed = label;
          while (trimmed.length > 8 && ctx.measureText(`${trimmed}…`).width > maxTextW) {
            trimmed = trimmed.slice(0, -1);
          }
          label = `${trimmed}…`;
        }
      }

      if (px.height >= fontSize + 8) {
        ctx.beginPath();
        ctx.rect(px.x + 2, px.y + 2, Math.max(1, px.width - 4), Math.max(1, px.height - 4));
        ctx.clip();
        ctx.fillText(label, px.x + px.width / 2, px.y + px.height / 2);
      }
    }

    ctx.restore();
  }
}

export function buildImageAuditJson(params: {
  originalFileName: string;
  redactedFileName: string;
  sourceFormat: SupportedImageFormat;
  outputFormat: OutputImageFormat;
  outputMime: 'image/jpeg' | 'image/png';
  widthPx: number;
  heightPx: number;
  rotationDegreesApplied?: number;
  originalSizeBytes: number;
  redactedSizeBytes: number;
  originalSha256: string;
  redactedSha256: string;
  profile: RedactionProfile;
  boxes: ImageRedactionBox[];
  zeroBoxesConfirmed: boolean;
  discenteNames?: string[];
  preservedDocenteNames?: string[];
}): ImageRedactionAuditJson {
  const safeOriginalFileName = sanitizeOriginalFilenameForCertificate(
    params.originalFileName,
    params.redactedFileName,
    params.profile,
    params.discenteNames,
    params.preservedDocenteNames
  );
  const { includesMinorProtection, legalBases } = collectImageLegalBases(params.boxes);
  const counts = countImageBoxesBySource(params.boxes);

  return {
    protocol:
      'Projeto Memória Viva (UEMG/UFMG) — Tarjamento Irreversível de Imagem (LGPD / LAI / ECA)',
    originalFileName: safeOriginalFileName,
    redactedFileName: params.redactedFileName,
    sourceFormat: params.sourceFormat,
    outputFormat: params.outputFormat,
    outputMime: params.outputMime,
    dimensions: {
      widthPx: params.widthPx,
      heightPx: params.heightPx,
    },
    rotationDegreesApplied: ((params.rotationDegreesApplied ?? 0) % 360 + 360) % 360,
    originalSizeBytes: params.originalSizeBytes,
    redactedSizeBytes: params.redactedSizeBytes,
    originalSha256: params.originalSha256,
    redactedSha256: params.redactedSha256,
    metadataSanitization: IMAGE_EXIF_REMOVAL_ATTESTATION,
    profile: params.profile,
    generatedAtUtc: new Date().toISOString(),
    redactedAreasCount: counts.total,
    ocrDetectedAreasCount: counts.ocrCount,
    manualAreasCount: counts.manualCount,
    includesMinorProtection,
    legalBasesApplied: legalBases,
    zeroBoxesConfirmed: params.zeroBoxesConfirmed,
    boxes: params.boxes.map((b) => {
      const spec = IMAGE_REDACTION_CATEGORIES[b.category];
      const norm = normalizeImageRect(b.rect);
      const src: ImageBoxSource = b.source === 'ocr' ? 'ocr' : 'manual';
      return {
        id: b.id,
        source: src,
        reason:
          src === 'ocr'
            ? b.ocrReason ?? 'OCR Local: dado sensível detectado'
            : 'Tarja desenhada manualmente pelo curador',
        category: b.category,
        categoryLabel: spec.label,
        legalBasis: spec.legalBasis,
        visualMode: b.visualMode,
        showLegend: b.visualMode === 'opaque' && spec.supportsLegend ? b.showLegend : false,
        normalizedRect: norm,
        pixelRect: rectToPixelBounds(norm, params.widthPx, params.heightPx),
      };
    }),
  };
}

function loadHtmlImageFromUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(
        new Error(
          'Não foi possível decodificar a imagem no navegador. Verifique se o arquivo não está corrompido ou converta para .jpg ou .png.'
        )
      );
    img.src = url;
  });
}

/**
 * Carrega uma imagem local (.jpg, .jpeg, .png, .webp, .bmp), valida sua decodificação
 * nativa no navegador e extrai dimensões reais e SHA-256 original sem envio a servidores.
 */
export async function analyzeImageFile(
  bytes: Uint8Array,
  fileName: string,
  mimeType?: string
): Promise<ImageSessionInfo> {
  const sourceFormat = detectSupportedImageFormat(fileName, mimeType);
  if (!sourceFormat) {
    throw new Error(getUnsupportedImageMessage(fileName));
  }

  const resolvedOut = resolveOutputImageFormat(sourceFormat);
  const inputMime =
    sourceFormat === 'jpg' || sourceFormat === 'jpeg'
      ? 'image/jpeg'
      : sourceFormat === 'png'
        ? 'image/png'
        : sourceFormat === 'webp'
          ? 'image/webp'
          : 'image/bmp';

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const previewBlob = new Blob([copy.buffer], { type: inputMime });
  const previewObjectUrl = URL.createObjectURL(previewBlob);

  try {
    const img = await loadHtmlImageFromUrl(previewObjectUrl);
    const widthPx = img.naturalWidth || img.width;
    const heightPx = img.naturalHeight || img.height;
    if (widthPx <= 0 || heightPx <= 0) {
      throw new Error('A imagem selecionada possui dimensões inválidas ou não pôde ser lida.');
    }
    const originalSha256 = await computeImageSha256Hex(bytes);

    return {
      fileName,
      sourceFormat,
      outputFormat: resolvedOut.outputFormat,
      outputMime: resolvedOut.outputMime,
      sizeBytes: bytes.byteLength,
      widthPx,
      heightPx,
      rotationDegrees: 0,
      originalSha256,
      originalBytes: bytes,
      previewObjectUrl,
    };
  } catch (err) {
    URL.revokeObjectURL(previewObjectUrl);
    throw err;
  }
}

/**
 * Aplica rotação física de 90° ('cw' ou 'ccw') diretamente sobre um canvas-base
 * em resolução nativa (sem perda de qualidade durante rotações sucessivas), retornando
 * a nova sessão com dimensões invertidas e `previewObjectUrl` atualizado.
 */
export async function rotateImageSession90(
  session: ImageSessionInfo,
  direction: ImageRotationDirection
): Promise<ImageSessionInfo> {
  const img = await loadHtmlImageFromUrl(session.previewObjectUrl);
  const srcW = img.naturalWidth || session.widthPx;
  const srcH = img.naturalHeight || session.heightPx;

  const nextW = srcH;
  const nextH = srcW;

  const canvas = document.createElement('canvas');
  canvas.width = nextW;
  canvas.height = nextH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Não foi possível inicializar o contexto Canvas 2D para rotacionar a imagem.');
  }

  ctx.save();
  ctx.translate(nextW / 2, nextH / 2);
  ctx.rotate(direction === 'cw' ? Math.PI / 2 : -Math.PI / 2);
  ctx.drawImage(img, -srcW / 2, -srcH / 2, srcW, srcH);
  ctx.restore();

  // Usar PNG sem perdas no buffer de trabalho para que rotações sucessivas nunca degradem a imagem
  const rotatedBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Falha ao gerar o canvas rotacionado da imagem.'));
    }, 'image/png');
  });

  canvas.width = 0;
  canvas.height = 0;

  const nextUrl = URL.createObjectURL(rotatedBlob);
  const delta = direction === 'cw' ? 90 : 270;

  return {
    ...session,
    widthPx: nextW,
    heightPx: nextH,
    rotationDegrees: ((session.rotationDegrees ?? 0) + delta) % 360,
    previewObjectUrl: nextUrl,
  };
}

/**
 * Re-renderiza a imagem (já na orientação corrigida) + todas as tarjas em um <canvas> limpo
 * em resolução nativa e gera um novo Blob (.jpg qualidade 0.92 ou .png), destruindo pixels
 * sob as tarjas e eliminando integralmente metadados EXIF, IPTC, XMP, GPS e miniaturas embutidas.
 */
export async function redactMemoriaVivaImage(
  session: ImageSessionInfo,
  boxes: ImageRedactionBox[],
  options: {
    profile: RedactionProfile;
    discenteNames?: string[];
    preservedDocenteNames?: string[];
    zeroBoxesConfirmed?: boolean;
  }
): Promise<ImageRedactionExportResult> {
  if (boxes.length === 0 && !options.zeroBoxesConfirmed) {
    throw new Error(
      'Nenhuma tarja visual aplicada — confirme explicitamente se deseja exportar apenas com higienização de metadados EXIF/GPS.'
    );
  }

  const img = await loadHtmlImageFromUrl(session.previewObjectUrl);
  const widthPx = img.naturalWidth || session.widthPx;
  const heightPx = img.naturalHeight || session.heightPx;

  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Não foi possível inicializar o contexto gráfico Canvas 2D no navegador.');
  }

  if (session.outputFormat === 'jpg') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, widthPx, heightPx);
  }

  // Desenhar imagem em resolução nativa (já rotacionada, 1:1 sem redimensionamento destrutivo)
  ctx.drawImage(img, 0, 0, widthPx, heightPx);

  // Destruição irreversível de pixels sob cada caixa marcada
  burnImageRedactionsToCanvas(ctx, widthPx, heightPx, boxes);

  const resolved = resolveOutputImageFormat(session.sourceFormat);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Falha ao codificar a imagem tarjada via canvas.toBlob().'));
      },
      resolved.outputMime,
      resolved.jpegQuality
    );
  });

  canvas.width = 0;
  canvas.height = 0;

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const sha256 = await computeImageSha256Hex(bytes);

  const suggestedFileName = buildSanitizedImageFileName(
    session.fileName,
    options.profile,
    resolved.outputFormat,
    {
      discenteNames: options.discenteNames,
      preservedDocenteNames: options.preservedDocenteNames,
    }
  );

  const auditJson = buildImageAuditJson({
    originalFileName: session.fileName,
    redactedFileName: suggestedFileName,
    sourceFormat: session.sourceFormat,
    outputFormat: resolved.outputFormat,
    outputMime: resolved.outputMime,
    widthPx,
    heightPx,
    rotationDegreesApplied: session.rotationDegrees ?? 0,
    originalSizeBytes: session.sizeBytes,
    redactedSizeBytes: bytes.byteLength,
    originalSha256: session.originalSha256,
    redactedSha256: sha256,
    profile: options.profile,
    boxes,
    zeroBoxesConfirmed: Boolean(options.zeroBoxesConfirmed),
    discenteNames: options.discenteNames,
    preservedDocenteNames: options.preservedDocenteNames,
  });

  return {
    blob,
    bytes,
    suggestedFileName,
    outputFormat: resolved.outputFormat,
    outputMime: resolved.outputMime,
    sha256,
    originalSha256: session.originalSha256,
    widthPx,
    heightPx,
    rotationDegrees: session.rotationDegrees ?? 0,
    sizeBytes: bytes.byteLength,
    redactedAreasCount: auditJson.redactedAreasCount,
    ocrDetectedAreasCount: auditJson.ocrDetectedAreasCount,
    manualAreasCount: auditJson.manualAreasCount,
    includesMinorProtection: auditJson.includesMinorProtection,
    metadataSanitization: IMAGE_EXIF_REMOVAL_ATTESTATION,
    auditJson,
  };
}

// ============================================================================
// DETECÇÃO LOCAL VIA OCR (tesseract.js — idioma 'por', 100% no navegador)
// Cenário (a): Padrões diretos LGPD/LAI (CPF, RG, e-mail, telefone, CEP, banco, rótulos)
// Cenário (b): Detecção estrutural de colunas sensíveis em tabelas/listas escaneadas
//              + colunas verticais de matrículas universitárias (19xx/20xx)
// ============================================================================

function foldAsciiLower(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function bboxToNormalizedRect(
  bbox: OcrPixelBbox,
  widthPx: number,
  heightPx: number,
  marginPx = 5,
  clampMaxX?: number
): NormalizedImageRect {
  const x0 = Math.max(0, bbox.x0 - marginPx);
  const y0 = Math.max(0, bbox.y0 - marginPx);
  const rawX1 = Math.min(widthPx, bbox.x1 + marginPx);
  const x1 = clampMaxX !== undefined ? Math.min(rawX1, clampMaxX) : rawX1;
  const y1 = Math.min(heightPx, bbox.y1 + marginPx);
  return normalizeImageRect({
    x: x0 / Math.max(1, widthPx),
    y: y0 / Math.max(1, heightPx),
    width: Math.max(2, x1 - x0) / Math.max(1, widthPx),
    height: Math.max(2, y1 - y0) / Math.max(1, heightPx),
  });
}

function unionBboxes(bboxes: OcrPixelBbox[]): OcrPixelBbox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of bboxes) {
    if (b.x0 < x0) x0 = b.x0;
    if (b.y0 < y0) y0 = b.y0;
    if (b.x1 > x1) x1 = b.x1;
    if (b.y1 > y1) y1 = b.y1;
  }
  return { x0, y0, x1, y1 };
}

interface CandidateDetection {
  bbox: OcrPixelBbox;
  category: ImageRedactionCategory;
  reason: string;
  priority: number; // higher wins when overlapping
  clampMaxX?: number;
  exactBounds?: boolean;
}

const GENERIC_PUBLIC_EMAIL_PREFIX_RE =
  /^(?:secretaria|protocolo|ouvidoria|reitoria|diretoria|cenex|faleconosco|contato|atendimento|comunicacao|imprensa|suporte|biblioteca|colegiado|coordenacao)@/i;
const PUBLIC_INSTITUTION_DOMAIN_RE =
  /@(?:[a-z0-9-]+\.)*(?:gov\.br|edu\.br|ufmg\.br|uemg\.br|fundep\.ufmg\.br)$/i;

function isPublicInstitutionalEmail(email: string): boolean {
  return (
    GENERIC_PUBLIC_EMAIL_PREFIX_RE.test(email) &&
    PUBLIC_INSTITUTION_DOMAIN_RE.test(email)
  );
}

interface IndexedLineToken {
  word: OcrWordItem;
  start: number;
  end: number;
}

function buildIndexedLine(line: OcrLineItem): {
  text: string;
  tokens: IndexedLineToken[];
} {
  const validWords = line.words.filter((w) => w.text.trim().length > 0);
  if (validWords.length === 0) {
    return { text: line.text.trim(), tokens: [] };
  }
  const tokens: IndexedLineToken[] = [];
  let cursor = 0;
  const parts: string[] = [];
  for (const w of validWords) {
    const clean = w.text.trim();
    if (parts.length > 0) cursor += 1; // single space separator
    const start = cursor;
    const end = start + clean.length;
    tokens.push({ word: w, start, end });
    parts.push(clean);
    cursor = end;
  }
  return { text: parts.join(' '), tokens };
}

function spanToBbox(
  line: OcrLineItem,
  tokens: IndexedLineToken[],
  start: number,
  end: number
): OcrPixelBbox | null {
  if (tokens.length === 0) {
    return line.bbox;
  }
  const hitWords = tokens
    .filter((t) => t.end > start && t.start < end)
    .map((t) => t.word.bbox);
  if (hitWords.length === 0) return null;
  return unionBboxes(hitWords);
}

const KNOWN_NEXT_LABEL_STOP =
  '(?=\\s+(?:CPF|RG|Identidade|Matr[íi]cula|Endere[çc]o|Bairro|Cidade|CEP|UF|Telefone|Tel\\.?|Celular|Cel\\.?|Fone|Fax|E-?mail|Banco|Ag[êe]ncia|Conta|Curso|Per[íi]odo|Turma|Data|Orientador(?:a)?|Professor(?:a)?|Docente|Assinatura)\\s*[:\\-]|$)';

interface LabeledRule {
  regex: RegExp;
  category: ImageRedactionCategory;
  reason: string;
  groupIndex: number;
  guardBefore?: (prefix: string) => boolean;
}

const LABELED_OCR_RULES: LabeledRule[] = [
  {
    regex: new RegExp(
      `\\b(?:Nome(?:\\s+completo|\\s+do\\s+(?:aluno|aluna|discente|estudante|bolsista|cursista|candidato))?|Alun[oa]|Discente|Estudante|Bolsista|Cursista|Candidat[oa])\\s*[:\\-]\\s*([A-ZÀ-Ýa-zà-ÿ][A-ZÀ-Ýa-zà-ÿ'´\`.-]{2,}(?:\\s+[A-ZÀ-Ýa-zà-ÿ'´\`.-]{1,}){0,7})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'DISCENTE_IDENTITY',
    reason: 'OCR Local: Identidade Discente (rótulo)',
    groupIndex: 1,
    guardBefore: (prefix) =>
      !/(?:orientador|professor|docente|coordenador|institui[çc][ãa]o|projeto|curso|disciplina|evento|org[ãa]o|setor)\s*(?:do|da|de)?\s*$/i.test(
        prefix
      ),
  },
  {
    regex: new RegExp(
      `\\b(?:Matr[íi]cula(?:\\s+SIAPE)?|N[º°o.]?\\s*(?:de\\s+)?Matr[íi]cula|Registro\\s+Acad[êe]mico)\\s*[:\\-]\\s*([A-Z0-9.\\-/]{4,22})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'SENSITIVE_DOCUMENT_ID',
    reason: 'OCR Local: Matrícula (rótulo)',
    groupIndex: 1,
  },
  {
    regex: new RegExp(
      `\\bCPF\\s*[:\\-]\\s*([0-9.\\-\\s]{11,16})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'SENSITIVE_DOCUMENT_ID',
    reason: 'OCR Local: CPF (rótulo)',
    groupIndex: 1,
  },
  {
    regex: new RegExp(
      `\\b(?:RG|Identidade|C[ée]dula\\s+de\\s+Identidade)\\s*[:\\-]\\s*([A-Z0-9.\\-/\\s]{5,20})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'SENSITIVE_DOCUMENT_ID',
    reason: 'OCR Local: RG/Identidade (rótulo)',
    groupIndex: 1,
  },
  {
    regex: new RegExp(
      `\\b(?:Endere[çc]o(?:\\s+residencial)?|Logradouro|Residente\\s+(?:em|[àa]))\\s*[:\\-]\\s*([^\\n]{5,90})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'SENSITIVE_DOCUMENT_ID',
    reason: 'OCR Local: Endereço residencial',
    groupIndex: 1,
  },
  {
    regex: new RegExp(
      `\\bCEP\\s*[:\\-]\\s*([0-9.\\-\\s]{8,12})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'SENSITIVE_DOCUMENT_ID',
    reason: 'OCR Local: CEP',
    groupIndex: 1,
  },
  {
    regex: new RegExp(
      `\\b(?:Tel(?:efone)?|Cel(?:ular)?|Fone|Fax|WhatsApp)\\s*[:\\-]\\s*([0-9()\\s.\\-/+]{7,22})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'PRIVATE_CONTACT',
    reason: 'OCR Local: Telefone/Fax (rótulo)',
    groupIndex: 1,
  },
  {
    regex: new RegExp(
      `\\bE-?mail\\s*[:\\-]\\s*([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})`,
      'gi'
    ),
    category: 'PRIVATE_CONTACT',
    reason: 'OCR Local: E-mail (rótulo)',
    groupIndex: 1,
  },
  {
    regex: new RegExp(
      `\\b(?:Banco|Ag[êe]ncia|Ag\\.|Conta(?:\\s+Corrente|\\s+Poupan[çc]a)?|C\\/C|C\\/P|Chave\\s+PIX|PIX)\\s*[:\\-]\\s*([A-Za-z0-9.\\-/\\s]{2,36})${KNOWN_NEXT_LABEL_STOP}`,
      'gi'
    ),
    category: 'SENSITIVE_DOCUMENT_ID',
    reason: 'OCR Local: Dado bancário',
    groupIndex: 1,
  },
];

function detectDirectOcrPatterns(lines: OcrLineItem[]): CandidateDetection[] {
  const candidates: CandidateDetection[] = [];

  const pushSpan = (
    line: OcrLineItem,
    tokens: IndexedLineToken[],
    start: number,
    end: number,
    category: ImageRedactionCategory,
    reason: string,
    priority: number
  ) => {
    const bbox = spanToBbox(line, tokens, start, end);
    if (!bbox) return;
    candidates.push({ bbox, category, reason, priority });
  };

  for (const line of lines) {
    const { text, tokens } = buildIndexedLine(line);
    if (text.length < 4) continue;

    // 1. CPF formatado (000.000.000-00)
    const cpfRe = /(?<![A-Za-z0-9])\d{3}\.\d{3}\.\d{3}[-–]\d{2}(?![A-Za-z0-9])/g;
    let m: RegExpExecArray | null;
    while ((m = cpfRe.exec(text)) !== null) {
      pushSpan(
        line,
        tokens,
        m.index,
        m.index + m[0].length,
        'SENSITIVE_DOCUMENT_ID',
        'OCR Local: CPF',
        90
      );
    }

    // 2. RG estadual (ex.: MG-12.345.678, MG 12345678, SP-12.345.678-9)
    const rgRe =
      /\b(?:MG|SP|RJ|BA|RS|PR|SC|PE|CE|GO|DF|ES|PA|MA|PB|RN|AL|SE|PI|MT|MS|AM|RO|AC|AP|RR|TO)[-\s]\d{1,2}\.?\d{3}\.?\d{3}(?:-[0-9Xx])?\b/g;
    while ((m = rgRe.exec(text)) !== null) {
      pushSpan(
        line,
        tokens,
        m.index,
        m.index + m[0].length,
        'SENSITIVE_DOCUMENT_ID',
        'OCR Local: RG/Identidade',
        85
      );
    }

    // 3. E-mails pessoais
    const emailRe = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
    while ((m = emailRe.exec(text)) !== null) {
      if (isPublicInstitutionalEmail(m[0])) continue;
      pushSpan(
        line,
        tokens,
        m.index,
        m.index + m[0].length,
        'PRIVATE_CONTACT',
        'OCR Local: E-mail pessoal',
        92
      );
    }

    // 4. Telefones / celulares / faxes (com DDD ou formato 9XXXX-XXXX / XXXX-XXXX)
    const phoneRe =
      /(?<![A-Za-z0-9])(?:\(\s*0?\d{2}\s*\)\s*|\b0?\d{2}\s*[-–]\s*)?(?:9\s*)?\d{4,5}\s*[-–]\s*\d{4}(?![A-Za-z0-9])/g;
    while ((m = phoneRe.exec(text)) !== null) {
      const digitsOnly = m[0].replace(/\D/g, '');
      // Evitar confundir CEP 30123-456 (8 dígitos com hífen 5-3) — phone exige 4 dígitos finais
      if (digitsOnly.length < 8 || digitsOnly.length > 12) continue;
      pushSpan(
        line,
        tokens,
        m.index,
        m.index + m[0].length,
        'PRIVATE_CONTACT',
        'OCR Local: Telefone/Celular',
        86
      );
    }

    // 5. CEP (00000-000 ou 00.000-000)
    const cepRe = /(?<![A-Za-z0-9])\d{2}\.?\d{3}[-–]\d{3}(?![A-Za-z0-9])/g;
    while ((m = cepRe.exec(text)) !== null) {
      pushSpan(
        line,
        tokens,
        m.index,
        m.index + m[0].length,
        'SENSITIVE_DOCUMENT_ID',
        'OCR Local: CEP',
        80
      );
    }

    // 6. Rótulos seguidos de dados (Nome:, Aluno:, Matrícula:, CPF:, RG:, Endereço:, Telefone:, E-mail:, Banco/Agência/Conta)
    for (const rule of LABELED_OCR_RULES) {
      rule.regex.lastIndex = 0;
      while ((m = rule.regex.exec(text)) !== null) {
        const value = m[rule.groupIndex];
        if (!value || value.trim().length < 2) continue;
        if (rule.guardBefore) {
          const prefix = text.slice(Math.max(0, m.index - 40), m.index);
          if (!rule.guardBefore(prefix)) continue;
        }
        // Para e-mail rotulado, respeitar exceção de e-mail institucional genérico
        if (rule.category === 'PRIVATE_CONTACT' && value.includes('@') && isPublicInstitutionalEmail(value.trim())) {
          continue;
        }
        const valOffset = m[0].indexOf(value);
        if (valOffset < 0) continue;
        const start = m.index + valOffset;
        const end = start + value.length;
        pushSpan(line, tokens, start, end, rule.category, rule.reason, 88);
      }
    }
  }

  return candidates;
}

// ============================================================================
// Cenário (b): Detecção estrutural de colunas em tabelas/listas escaneadas
// ============================================================================

interface VisualRow {
  y0: number;
  y1: number;
  cy: number;
  height: number;
  words: OcrWordItem[];
}

interface VisualPhrase {
  text: string;
  normalized: string;
  bbox: OcrPixelBbox;
  words: OcrWordItem[];
}

interface ClassifiedColumnHeader {
  kind: 'sensitive' | 'public';
  category?: ImageRedactionCategory;
  label: string;
  isSignatureColumn?: boolean;
  bbox: OcrPixelBbox;
  words: OcrWordItem[];
}

function groupWordsIntoVisualRows(words: OcrWordItem[]): VisualRow[] {
  const valid = words.filter((w) => w.text.trim().length > 0 && w.bbox.x1 > w.bbox.x0 && w.bbox.y1 > w.bbox.y0);
  if (valid.length === 0) return [];

  const sorted = [...valid].sort((a, b) => {
    const cyA = (a.bbox.y0 + a.bbox.y1) / 2;
    const cyB = (b.bbox.y0 + b.bbox.y1) / 2;
    return cyA - cyB || a.bbox.x0 - b.bbox.x0;
  });

  const rows: VisualRow[] = [];
  for (const w of sorted) {
    const h = Math.max(4, w.bbox.y1 - w.bbox.y0);
    const cy = (w.bbox.y0 + w.bbox.y1) / 2;

    let bestRow: VisualRow | null = null;
    let bestDist = Infinity;
    for (const row of rows) {
      const tol = Math.max(6, Math.min(row.height, h) * 0.65);
      const dist = Math.abs(cy - row.cy);
      const vertOverlap = Math.min(row.y1, w.bbox.y1) - Math.max(row.y0, w.bbox.y0);
      if ((dist <= tol || vertOverlap >= Math.min(row.height, h) * 0.45) && dist < bestDist) {
        bestRow = row;
        bestDist = dist;
      }
    }

    if (bestRow) {
      bestRow.words.push(w);
      bestRow.y0 = Math.min(bestRow.y0, w.bbox.y0);
      bestRow.y1 = Math.max(bestRow.y1, w.bbox.y1);
      bestRow.height = bestRow.y1 - bestRow.y0;
      bestRow.cy = (bestRow.y0 + bestRow.y1) / 2;
    } else {
      rows.push({
        y0: w.bbox.y0,
        y1: w.bbox.y1,
        cy,
        height: h,
        words: [w],
      });
    }
  }

  for (const row of rows) {
    row.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
  }
  rows.sort((a, b) => a.cy - b.cy);
  return rows;
}

function splitRowIntoPhrases(row: VisualRow, imageWidthPx: number): VisualPhrase[] {
  if (row.words.length === 0) return [];
  // Espaço intra-frase normal fica em torno de 0.25–0.9x a altura da fonte; colunas de tabela têm folga maior
  const gapThreshold = Math.max(12, Math.min(row.height * 1.15, imageWidthPx * 0.022));
  const groups: OcrWordItem[][] = [[row.words[0]]];

  for (let i = 1; i < row.words.length; i++) {
    const prev = row.words[i - 1];
    const curr = row.words[i];
    const gap = curr.bbox.x0 - prev.bbox.x1;
    if (gap <= gapThreshold) {
      groups[groups.length - 1].push(curr);
    } else {
      groups.push([curr]);
    }
  }

  return groups.map((ws) => {
    const text = ws.map((w) => w.text.trim()).join(' ');
    return {
      text,
      normalized: foldAsciiLower(text).replace(/[^a-z0-9\s/.-]/g, ' ').replace(/\s+/g, ' ').trim(),
      bbox: unionBboxes(ws.map((w) => w.bbox)),
      words: ws,
    };
  });
}

function isKeyValueFormRow(row: VisualRow): boolean {
  const fullText = row.words.map((w) => w.text.trim()).join(' ');
  // Linhas de formulário com "Rótulo: valor" (CPF: 123..., E-mail: a@b, RG: MG-12...) nunca são cabeçalho de tabela
  if (/:\s*\S+/.test(fullText)) return true;
  if (/@/.test(fullText)) return true;
  if (/\d{4,}/.test(fullText)) return true;
  return false;
}

function classifyTableHeaderPhrase(phrase: VisualPhrase): ClassifiedColumnHeader | null {
  const raw = phrase.text.trim();
  const norm = phrase.normalized;
  if (!norm || norm.length > 48) return null;
  // Cabeçalho de coluna de tabela não termina em ":" nem contém valores numéricos/e-mail
  if (/:/.test(raw) || /@/.test(raw) || /\d{4,}/.test(raw)) return null;

  // 1. Cabeçalhos institucionais públicos que DEVEM ser preservados (e delimitam a fronteira direita)
  // Verificar PRIMEIRO para nunca classificar "Nome do Orientador" / "Professor Orientador" como discente!
  if (
    /\b(?:orientador(?:a|es)?|coorientador(?:a)?|professor(?:a|es)?|docente(?:s)?|titulo|trabalho|monografia|dissertacao|tese|tema|aprovacao|defesa|data(?:\s+da)?|curso|disciplina|turma|semestre|ano|nota|conceito|situacao|status|modalidade|departamento|instituicao|area|banca)\b/.test(
      norm
    )
  ) {
    return {
      kind: 'public',
      label: phrase.text,
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  // 2. Cabeçalhos de colunas sensíveis
  if (/\b(?:matricul\w*|n[o°º.]?\s*(?:de\s+)?matricul\w*|matr\.?|registro\s+academico|ra)\b/.test(norm)) {
    return {
      kind: 'sensitive',
      category: 'SENSITIVE_DOCUMENT_ID',
      label: 'Matrícula',
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  if (/\b(?:cpf|c\.p\.f\.?)\b/.test(norm)) {
    return {
      kind: 'sensitive',
      category: 'SENSITIVE_DOCUMENT_ID',
      label: 'CPF',
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  if (/\b(?:rg|r\.g\.?|identidade)\b/.test(norm)) {
    return {
      kind: 'sensitive',
      category: 'SENSITIVE_DOCUMENT_ID',
      label: 'RG',
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  if (/\b(?:alun[oa]s?|discentes?|estudantes?|cursistas?|bolsistas?|candidat[oa]s?|nome\s+do\s+alun[oa]|nome\s+completo|nome)\b/.test(norm)) {
    return {
      kind: 'sensitive',
      category: 'DISCENTE_IDENTITY',
      label: phrase.text.length <= 24 ? phrase.text : 'Aluno/Discente',
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  if (/\b(?:telefone|tel\.?|celular|cel\.?|fone|fax)\b/.test(norm)) {
    return {
      kind: 'sensitive',
      category: 'PRIVATE_CONTACT',
      label: 'Telefone',
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  if (/\b(?:e-?mail|correio\s+eletronico)\b/.test(norm)) {
    return {
      kind: 'sensitive',
      category: 'PRIVATE_CONTACT',
      label: 'E-mail',
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  if (/\b(?:assinatura|rubrica)\b/.test(norm)) {
    return {
      kind: 'sensitive',
      category: 'OPAQUE_PLAIN',
      label: 'Assinatura',
      isSignatureColumn: true,
      bbox: phrase.bbox,
      words: phrase.words,
    };
  }

  return null;
}

function computeConsistentPercentile15(values: number[], widthPx: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  // Descartar eventual ruído isolado muito deslocado à esquerda quando há >= 3 linhas consistentes
  let startOffset = 0;
  if (
    sorted.length >= 3 &&
    sorted[1] - sorted[0] > Math.max(25, widthPx * 0.03) &&
    sorted[2] - sorted[1] <= Math.max(14, widthPx * 0.015)
  ) {
    startOffset = 1;
  }
  const clean = startOffset > 0 ? sorted.slice(startOffset) : sorted;
  const idx = Math.min(clean.length - 1, Math.floor(clean.length * 0.15));
  return clean[idx];
}

function computeConsistentPercentile85(values: number[], widthPx: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  let endOffset = sorted.length;
  if (
    sorted.length >= 3 &&
    sorted[sorted.length - 1] - sorted[sorted.length - 2] > Math.max(25, widthPx * 0.03) &&
    sorted[sorted.length - 2] - sorted[sorted.length - 3] <= Math.max(14, widthPx * 0.015)
  ) {
    endOffset = sorted.length - 1;
  }
  const clean = endOffset < sorted.length ? sorted.slice(0, endOffset) : sorted;
  const idx = Math.max(0, Math.min(clean.length - 1, Math.floor((clean.length - 1) * 0.85)));
  return clean[idx];
}

/**
 * Projeta verticalmente a luminância de `ImageData` entre duas colunas adjacentes para localizar
 * uma linha divisória vertical escura da grade da tabela, quando presente na digitalização.
 */
function findVerticalDividerX(
  imageData: VerticalDividerImageData | undefined,
  searchX0: number,
  searchX1: number,
  yTop: number,
  yBottom: number,
  preferredMaxX?: number
): number | null {
  if (!imageData || imageData.width <= 0 || imageData.height <= 0) return null;
  const xStart = Math.max(0, Math.floor(searchX0));
  const xEnd = Math.min(imageData.width - 1, Math.ceil(searchX1));
  const yStart = Math.max(0, Math.floor(yTop));
  const yEnd = Math.min(imageData.height - 1, Math.ceil(yBottom));
  const bandH = yEnd - yStart + 1;
  if (xEnd - xStart < 4 || bandH < 30) return null;

  const stepY = Math.max(1, Math.floor(bandH / 220));
  let sampledRows = 0;
  for (let y = yStart; y <= yEnd; y += stepY) sampledRows++;
  if (sampledRows < 10) return null;

  const len = xEnd - xStart + 1;
  const ratios = new Float32Array(len);
  const { data, width } = imageData;

  for (let i = 0; i < len; i++) {
    const x = xStart + i;
    let darkCount = 0;
    for (let y = yStart; y <= yEnd; y += stepY) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum < 175) darkCount++;
    }
    ratios[i] = darkCount / sampledRows;
  }

  const sortedRatios = Array.from(ratios).sort((a, b) => a - b);
  const bgMedian = sortedRatios[Math.floor(sortedRatios.length / 2)] ?? 0;
  const threshold = Math.max(0.52, bgMedian + 0.35);
  const maxRuleWidth = Math.max(10, Math.round(width * 0.01));

  const runs: Array<{ xStart: number; xEnd: number; peak: number }> = [];
  let inRun = false;
  let runStart = 0;
  let runPeak = 0;

  for (let i = 0; i < len; i++) {
    if (ratios[i] >= threshold) {
      if (!inRun) {
        inRun = true;
        runStart = xStart + i;
        runPeak = ratios[i];
      } else if (ratios[i] > runPeak) {
        runPeak = ratios[i];
      }
    } else if (inRun) {
      const runEnd = xStart + i - 1;
      if (runEnd - runStart + 1 <= maxRuleWidth) {
        runs.push({ xStart: runStart, xEnd: runEnd, peak: runPeak });
      }
      inRun = false;
    }
  }
  if (inRun) {
    const runEnd = xEnd;
    if (runEnd - runStart + 1 <= maxRuleWidth) {
      runs.push({ xStart: runStart, xEnd: runEnd, peak: runPeak });
    }
  }

  if (runs.length === 0) return null;

  if (preferredMaxX !== undefined) {
    const validLeftOfData = runs.filter((r) => r.xStart <= preferredMaxX + 2);
    if (validLeftOfData.length > 0) {
      // Escolher a divisória mais próxima da margem esquerda dos dados da coluna seguinte
      validLeftOfData.sort((a, b) => b.xStart - a.xStart || b.peak - a.peak);
      return validLeftOfData[0].xStart;
    }
  }

  runs.sort((a, b) => b.peak - a.peak);
  return runs[0].xStart;
}

export interface TableCanvasBorderExtensionInput {
  headerBottomY: number;
  ocrYBottom: number;
  tableLeftX: number;
  tableRightX: number;
  medianRowHeightPx: number;
}

function computeAdaptiveDarkThreshold(
  imageData: VerticalDividerImageData,
  x0: number,
  x1: number,
  y0: number,
  y1: number
): number {
  const { data, width, height } = imageData;
  const xs = Math.max(0, Math.floor(x0));
  const xe = Math.min(width - 1, Math.ceil(x1));
  const ys = Math.max(0, Math.floor(y0));
  const ye = Math.min(height - 1, Math.ceil(y1));
  if (xe <= xs || ye <= ys) return 175;

  const stepX = Math.max(1, Math.floor((xe - xs) / 40));
  const stepY = Math.max(1, Math.floor((ye - ys) / 40));
  const samples: number[] = [];
  for (let y = ys; y <= ye; y += stepY) {
    for (let x = xs; x <= xe; x += stepX) {
      const idx = (y * width + x) * 4;
      samples.push(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
    }
  }
  if (samples.length === 0) return 175;
  samples.sort((a, b) => a - b);
  const paperLum = samples[Math.floor(samples.length * 0.75)] ?? 255;
  return Math.max(95, Math.min(185, Math.round(paperLum - 42)));
}

/**
 * Localiza a linha horizontal escura imediatamente abaixo do cabeçalho de uma coluna
 * (tolerando inclinação leve de digitalização), retornando a coordenada `y` da face inferior dessa linha.
 */
function findHorizontalRuleBelowHeader(
  imageData: VerticalDividerImageData | undefined,
  colLeftX: number,
  colRightX: number,
  colCx: number,
  headerY1: number,
  searchMaxY: number,
  darkThresh: number
): number | null {
  if (!imageData || imageData.width <= 0 || imageData.height <= 0) return null;
  const { data, width, height } = imageData;

  // Janela local centrada na coluna (evita perder a linha por inclinação ~1,5° em colunas largas)
  const halfWin = Math.min(90, Math.max(36, Math.floor((colRightX - colLeftX) * 0.45)));
  const xs = Math.max(0, Math.floor(Math.max(colLeftX + 4, colCx - halfWin)));
  const xe = Math.min(width - 1, Math.ceil(Math.min(colRightX - 4, colCx + halfWin)));
  const ys = Math.max(0, Math.floor(headerY1 + 1));
  const ye = Math.min(height - 2, Math.ceil(searchMaxY));
  const spanW = xe - xs + 1;
  if (spanW < 24 || ye - ys < 1) return null;

  const stepX = Math.max(1, Math.floor(spanW / 80));
  let sampledCols = 0;
  for (let x = xs; x <= xe; x += stepX) sampledCols++;
  if (sampledCols < 10) return null;

  const maxRuleThickness = Math.max(7, Math.round(height * 0.009));

  let ruleStart: number | null = null;
  let ruleEnd: number | null = null;

  for (let y = ys; y <= ye; y++) {
    let dark = 0;
    for (let x = xs; x <= xe; x += stepX) {
      const idx0 = (y * width + x) * 4;
      const lum0 = 0.299 * data[idx0] + 0.587 * data[idx0 + 1] + 0.114 * data[idx0 + 2];
      let isDark = lum0 < darkThresh;
      if (!isDark && y + 1 < height) {
        const idx1 = ((y + 1) * width + x) * 4;
        const lum1 = 0.299 * data[idx1] + 0.587 * data[idx1 + 1] + 0.114 * data[idx1 + 2];
        isDark = lum1 < darkThresh;
      }
      if (isDark) dark++;
    }
    const ratio = dark / sampledCols;
    if (ratio >= 0.62) {
      if (ruleStart === null) ruleStart = y;
      ruleEnd = y;
    } else if (ruleStart !== null && ruleEnd !== null) {
      const thickness = ruleEnd - ruleStart + 1;
      if (thickness <= maxRuleThickness) {
        return ruleEnd;
      }
      ruleStart = null;
      ruleEnd = null;
    }
  }

  if (ruleStart !== null && ruleEnd !== null) {
    const thickness = ruleEnd - ruleStart + 1;
    if (thickness <= maxRuleThickness) {
      return ruleEnd;
    }
  }

  return null;
}

function findVerticalGridLinesInBand(
  imageData: VerticalDividerImageData,
  searchX0: number,
  searchX1: number,
  y0: number,
  y1: number,
  darkThresh: number
): number[] {
  const { data, width, height } = imageData;
  const xs = Math.max(1, Math.floor(searchX0));
  const xe = Math.min(width - 2, Math.ceil(searchX1));
  const ys = Math.max(0, Math.floor(y0));
  const ye = Math.min(height - 1, Math.ceil(y1));
  if (xe - xs < 20 || ye - ys < 20) return [];

  const stepY = Math.max(1, Math.floor((ye - ys) / 140));
  let sampledRows = 0;
  for (let y = ys; y <= ye; y += stepY) sampledRows++;
  if (sampledRows < 10) return [];

  const isPixelDark = (x: number, y: number): boolean => {
    const idx = (y * width + x) * 4;
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2] < darkThresh;
  };

  const len = xe - xs + 1;
  const ratios = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const x = xs + i;
    let darkCount = 0;
    for (let y = ys; y <= ye; y += stepY) {
      if (isPixelDark(x, y) || isPixelDark(x - 1, y) || isPixelDark(x + 1, y)) {
        darkCount++;
      }
    }
    ratios[i] = darkCount / sampledRows;
  }

  const sortedRatios = Array.from(ratios).sort((a, b) => a - b);
  const bgMedian = sortedRatios[Math.floor(sortedRatios.length / 2)] ?? 0;
  const vThreshold = Math.max(0.55, bgMedian + 0.35);
  const maxVRuleWidth = Math.max(14, Math.round(width * 0.015));

  const verticalLines: number[] = [];
  let inRun = false;
  let runStart = 0;
  let runBestX = 0;
  let runPeak = 0;

  const flushRun = (runEnd: number) => {
    if (runEnd - runStart + 1 <= maxVRuleWidth) {
      if (verticalLines.length === 0 || runBestX - verticalLines[verticalLines.length - 1] >= 14) {
        verticalLines.push(runBestX);
      }
    }
  };

  for (let i = 0; i < len; i++) {
    if (ratios[i] >= vThreshold) {
      const x = xs + i;
      if (!inRun) {
        inRun = true;
        runStart = x;
        runBestX = x;
        runPeak = ratios[i];
      } else if (ratios[i] > runPeak) {
        runPeak = ratios[i];
        runBestX = x;
      }
    } else if (inRun) {
      flushRun(xs + i - 1);
      inRun = false;
    }
  }
  if (inRun) {
    flushRun(xe);
  }

  return verticalLines;
}

/**
 * Estende a coordenada inferior (`yBottom`) de tabelas escaneadas com moldura/grade
 * quando o OCR falha nas últimas linhas próximas à borda inferior da folha.
 *
 * Inspeciona as bordas/divisórias verticais já presentes no corpo confirmado da tabela
 * (`[headerBottomY, ocrYBottom]`) e acompanha sua continuidade abaixo de `ocrYBottom`
 * até a borda horizontal inferior real da tabela, descartando margens pretas extremas
 * da folha fora da tabela.
 */
export function extendTableBottomUsingCanvasBorders(
  imageData: VerticalDividerImageData | undefined,
  params: TableCanvasBorderExtensionInput
): number {
  if (!imageData || imageData.width <= 0 || imageData.height <= 0) {
    return params.ocrYBottom;
  }

  const { data, width, height } = imageData;
  const ocrYBottom = Math.min(height - 1, Math.max(0, Math.round(params.ocrYBottom)));
  if (ocrYBottom >= height - 3) return params.ocrYBottom;

  const bandTop = Math.max(0, Math.min(ocrYBottom - 20, Math.round(params.headerBottomY)));
  if (ocrYBottom - bandTop < 30) return params.ocrYBottom;

  const darkThresh = computeAdaptiveDarkThreshold(
    imageData,
    params.tableLeftX,
    params.tableRightX,
    bandTop,
    ocrYBottom
  );

  const isPixelDark = (x: number, y: number): boolean => {
    const idx = (y * width + x) * 4;
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2] < darkThresh;
  };

  // 1) Localizar divisórias/bordas verticais já estabelecidas na porção inferior da zona confirmada
  // (usar a metade/faixa inferior garante alinhamento exato de `x` mesmo em digitalizações inclinadas ~1,5°)
  const searchX0 = Math.max(2, Math.floor(params.tableLeftX - width * 0.08));
  const searchX1 = Math.min(width - 3, Math.ceil(params.tableRightX + width * 0.08));
  if (searchX1 - searchX0 < 40) return params.ocrYBottom;

  const refBandH = Math.max(60, Math.min(220, Math.round((ocrYBottom - bandTop) * 0.5)));
  const refY0 = Math.max(bandTop, ocrYBottom - refBandH);
  const refY1 = ocrYBottom;

  const verticalLines = findVerticalGridLinesInBand(
    imageData,
    searchX0,
    searchX1,
    refY0,
    refY1,
    darkThresh
  );

  // Exigir pelo menos 2 bordas/divisórias verticais reais abrangendo a largura da tabela
  if (verticalLines.length < 2) return params.ocrYBottom;
  const spanX0 = verticalLines[0];
  const spanX1 = verticalLines[verticalLines.length - 1];
  if (spanX1 - spanX0 < Math.max(60, width * 0.12)) return params.ocrYBottom;

  const getRowDarkRatio = (y: number, x0: number, x1: number): number => {
    const xs = Math.max(0, Math.floor(x0));
    const xe = Math.min(width - 1, Math.ceil(x1));
    if (xe <= xs) return 0;
    const stepX = Math.max(1, Math.floor((xe - xs) / 160));
    let total = 0;
    let dark = 0;
    for (let x = xs; x <= xe; x += stepX) {
      total++;
      if (isPixelDark(x, y)) dark++;
    }
    return total > 0 ? dark / total : 0;
  };

  // 2) Detectar e descartar margem preta extrema na borda inferior da folha digitalizada
  const maxRuleThickness = Math.max(7, Math.round(height * 0.009));
  const minBlackMarginThickness = Math.max(8, maxRuleThickness + 1);
  let effectiveBottomLimit = height - 1;

  const bottomScanMinY = Math.max(ocrYBottom + 1, height - Math.max(24, Math.round(height * 0.14)));
  let bottomDarkRun = 0;
  let bottomNoiseSkip = 0;
  let foundBottomBlackMargin = false;
  for (let y = height - 1; y >= bottomScanMinY; y--) {
    const fullDark = getRowDarkRatio(y, 0, width - 1);
    const spanDark = getRowDarkRatio(y, spanX0, spanX1);
    const isSolidDarkRow = fullDark >= 0.62 || spanDark >= 0.78;
    if (isSolidDarkRow) {
      bottomDarkRun++;
      if (bottomDarkRun >= minBlackMarginThickness) {
        foundBottomBlackMargin = true;
        effectiveBottomLimit = y - 1;
      }
    } else if (foundBottomBlackMargin) {
      // Terminamos de subir por toda a margem preta extrema da folha
      break;
    } else if (bottomDarkRun === 0 && bottomNoiseSkip < 4) {
      // Tolerar até 4 px de borda clara extrema antes da faixa preta do scanner
      bottomNoiseSkip++;
    } else {
      break;
    }
  }

  if (effectiveBottomLimit <= ocrYBottom + 2) {
    return params.ocrYBottom;
  }

  // 3) Acompanhar a continuidade das linhas verticais abaixo de `ocrYBottom`
  const trackedX = [...verticalLines];
  const minRequiredActive = Math.max(2, Math.ceil(trackedX.length * 0.5));
  const maxExtensionPx = Math.max(
    Math.round(params.medianRowHeightPx * 9),
    Math.round(height * 0.35)
  );
  const scanLimitY = Math.min(effectiveBottomLimit, ocrYBottom + maxExtensionPx);
  const maxVerticalGapPx = Math.max(6, Math.min(18, Math.round(params.medianRowHeightPx * 0.45)));

  let consecutiveMissing = 0;
  let lastActiveGridY = ocrYBottom;
  let lastHorizontalRuleY: number | null = null;
  let hRuleRunStart: number | null = null;
  let consecutiveSolidBand = 0;

  for (let y = ocrYBottom; y <= scanLimitY; y++) {
    const spanDark = getRowDarkRatio(y, spanX0, spanX1);

    // Proteção adicional contra entrada numa tarja/margem preta grossa fora da tabela
    if (spanDark >= 0.75) {
      consecutiveSolidBand++;
      if (hRuleRunStart === null) hRuleRunStart = y;
      if (consecutiveSolidBand >= minBlackMarginThickness) {
        const beforeBlackBand = Math.max(ocrYBottom, hRuleRunStart - 1);
        lastActiveGridY = Math.min(lastActiveGridY, beforeBlackBand);
        hRuleRunStart = null;
        break;
      }
    } else {
      if (spanDark >= 0.52) {
        if (hRuleRunStart === null) hRuleRunStart = y;
      } else if (hRuleRunStart !== null) {
        const thickness = y - 1 - hRuleRunStart + 1;
        if (thickness <= maxRuleThickness) {
          lastHorizontalRuleY = y - 1;
        }
        hRuleRunStart = null;
      }
      consecutiveSolidBand = 0;
    }

    let activeCount = 0;
    for (let k = 0; k < trackedX.length; k++) {
      const vx = trackedX[k];
      let darkSumDx = 0;
      let darkHits = 0;
      for (let dx = -2; dx <= 2; dx++) {
        const cx = vx + dx;
        if (cx >= 0 && cx < width && isPixelDark(cx, y)) {
          darkSumDx += dx;
          darkHits++;
        }
      }
      if (darkHits > 0) {
        activeCount++;
        // Acompanhar leve inclinação da borda vertical apenas fora de linhas horizontais
        if (spanDark < 0.52) {
          const avgDx = darkSumDx / darkHits;
          if (avgDx >= 0.6 && vx + 1 < width - 1) trackedX[k] = vx + 1;
          else if (avgDx <= -0.6 && vx - 1 > 0) trackedX[k] = vx - 1;
        }
      }
    }

    if (activeCount >= minRequiredActive) {
      lastActiveGridY = y;
      consecutiveMissing = 0;
    } else {
      consecutiveMissing++;
      if (consecutiveMissing > maxVerticalGapPx) {
        break;
      }
    }
  }

  if (hRuleRunStart !== null) {
    const thickness = lastActiveGridY - hRuleRunStart + 1;
    if (thickness >= 1 && thickness <= maxRuleThickness) {
      lastHorizontalRuleY = Math.max(lastHorizontalRuleY ?? 0, lastActiveGridY);
    }
  }

  if (lastActiveGridY <= ocrYBottom + 3) {
    return params.ocrYBottom;
  }

  if (
    lastHorizontalRuleY !== null &&
    lastHorizontalRuleY >= ocrYBottom &&
    lastActiveGridY - lastHorizontalRuleY <= maxVerticalGapPx
  ) {
    return Math.min(scanLimitY, lastHorizontalRuleY);
  }

  return Math.min(scanLimitY, lastActiveGridY);
}

function estimateColumnDataBounds(
  colIdx: number,
  columns: ClassifiedColumnHeader[],
  dataRowPhrases: VisualPhrase[][],
  dataRows: VisualRow[],
  widthPx: number
): { leftX: number | null; rightX: number | null } {
  const col = columns[colIdx];
  const prev = colIdx > 0 ? columns[colIdx - 1] : null;
  const next = colIdx < columns.length - 1 ? columns[colIdx + 1] : null;

  const colCx = (col.bbox.x0 + col.bbox.x1) / 2;
  const prevCx = prev ? (prev.bbox.x0 + prev.bbox.x1) / 2 : 0;
  const nextCx = next ? (next.bbox.x0 + next.bbox.x1) / 2 : widthPx;

  const minAllowedX0 = prev
    ? Math.max(prevCx + 6, Math.min(prev.bbox.x1 + 2, (prevCx + colCx) / 2))
    : 0;
  const maxAllowedX0 = next ? next.bbox.x0 - 4 : widthPx;

  const overlapLefts: number[] = [];
  const proximityLefts: number[] = [];
  const overlapRights: number[] = [];
  const proximityRights: number[] = [];

  for (const phrases of dataRowPhrases) {
    for (const phrase of phrases) {
      if (phrase.bbox.x0 < minAllowedX0) continue;
      if (next && phrase.bbox.x0 >= maxAllowedX0) continue;

      const overlapsColHeader =
        phrase.bbox.x0 <= col.bbox.x1 + 10 && phrase.bbox.x1 >= col.bbox.x0 - 10;
      const phraseCx = (phrase.bbox.x0 + phrase.bbox.x1) / 2;
      const distCol = Math.abs(phraseCx - colCx);
      const closerThanPrev = !prev || distCol < Math.abs(phraseCx - prevCx);
      const closerThanNext = !next || distCol < Math.abs(phraseCx - nextCx);

      if (overlapsColHeader) {
        overlapLefts.push(phrase.bbox.x0);
        if (!next || phrase.bbox.x1 < next.bbox.x0 + 8) {
          overlapRights.push(phrase.bbox.x1);
        }
      } else if (closerThanPrev && closerThanNext && (!next || phrase.bbox.x1 < next.bbox.x0)) {
        proximityLefts.push(phrase.bbox.x0);
        proximityRights.push(phrase.bbox.x1);
      }
    }
  }

  let candidateLefts =
    overlapLefts.length >= 2
      ? overlapLefts
      : overlapLefts.length > 0 && proximityLefts.length === 0
        ? overlapLefts
        : [...overlapLefts, ...proximityLefts];

  // Fallback por palavras individuais se frases mesclaram colunas em linhas muito apertadas
  if (candidateLefts.length === 0) {
    const wordStarts: number[] = [];
    for (const row of dataRows) {
      const minGap = Math.max(8, row.height * 0.45);
      for (let wi = 0; wi < row.words.length; wi++) {
        const w = row.words[wi];
        if (w.bbox.x0 < minAllowedX0) continue;
        if (next && w.bbox.x0 >= maxAllowedX0) continue;
        const prevW = wi > 0 ? row.words[wi - 1] : null;
        const hasClearGap = !prevW || w.bbox.x0 - prevW.bbox.x1 >= minGap;
        if (!hasClearGap) continue;
        const wCx = (w.bbox.x0 + w.bbox.x1) / 2;
        const distCol = Math.abs(wCx - colCx);
        const closerThanPrev = !prev || distCol < Math.abs(wCx - prevCx);
        const closerThanNext = !next || distCol < Math.abs(wCx - nextCx);
        if (closerThanPrev && closerThanNext) {
          wordStarts.push(w.bbox.x0);
          break;
        }
      }
    }
    candidateLefts = wordStarts;
  }

  const candidateRights =
    overlapRights.length >= 2
      ? overlapRights
      : [...overlapRights, ...proximityRights];

  return {
    leftX: computeConsistentPercentile15(candidateLefts, widthPx),
    rightX: computeConsistentPercentile85(candidateRights, widthPx),
  };
}

function detectScannedTableColumns(
  allWords: OcrWordItem[],
  widthPx: number,
  heightPx: number,
  imageData?: VerticalDividerImageData
): { candidates: CandidateDetection[]; detectedColumns: string[] } {
  const rows = groupWordsIntoVisualRows(allWords);
  if (rows.length < 2) return { candidates: [], detectedColumns: [] };

  // Procurar a melhor linha (ou par de linhas adjacentes para cabeçalhos em 2 linhas) na faixa superior/intermediária
  let bestHeaderIdx = -1;
  let bestHeaderRowSpan = 1;
  let bestHeaders: ClassifiedColumnHeader[] = [];
  let bestScore = 0;

  const maxHeaderRowIdx = Math.min(rows.length - 1, Math.max(8, Math.floor(rows.length * 0.55)));

  for (let i = 0; i < maxHeaderRowIdx; i++) {
    if (isKeyValueFormRow(rows[i])) continue;

    const singlePhrases = splitRowIntoPhrases(rows[i], widthPx);
    const singleClassified = singlePhrases
      .map(classifyTableHeaderPhrase)
      .filter((c): c is ClassifiedColumnHeader => c !== null);

    const sensCount = singleClassified.filter((c) => c.kind === 'sensitive').length;
    const totalCount = singleClassified.length;

    if (sensCount >= 1 && totalCount >= 2) {
      const score = sensCount * 3 + totalCount * 2;
      if (score > bestScore) {
        bestScore = score;
        bestHeaderIdx = i;
        bestHeaderRowSpan = 1;
        bestHeaders = singleClassified;
      }
    }

    // Verificar cabeçalho de tabela quebrado em 2 linhas (ex.: "Nº de" / "Matrícula" e "Data da" / "Aprovação")
    // Não bloquear a 2ª linha inteira por isKeyValueFormRow (em scans inclinados, uma matrícula da 1ª linha
    // à esquerda pode cair na mesma faixa Y de "Aprovação" à direita — classifyTableHeaderPhrase filtra frase a frase).
    if (i + 1 < rows.length) {
      const gapY = rows[i + 1].y0 - rows[i].y1;
      const maxOverlapY = Math.max(10, Math.min(rows[i].height, rows[i + 1].height));
      if (gapY >= -maxOverlapY && gapY <= Math.max(rows[i].height, rows[i + 1].height) * 1.55) {
        const mergedWords = [...rows[i].words, ...rows[i + 1].words].sort(
          (a, b) => a.bbox.x0 - b.bbox.x0
        );
        const mergedRow: VisualRow = {
          y0: Math.min(rows[i].y0, rows[i + 1].y0),
          y1: Math.max(rows[i].y1, rows[i + 1].y1),
          cy: (Math.min(rows[i].y0, rows[i + 1].y0) + Math.max(rows[i].y1, rows[i + 1].y1)) / 2,
          height: Math.max(rows[i].height, rows[i + 1].height),
          words: mergedWords,
        };
        const mergedPhrases = splitRowIntoPhrases(mergedRow, widthPx);
        const mergedClassified = mergedPhrases
          .map(classifyTableHeaderPhrase)
          .filter((c): c is ClassifiedColumnHeader => c !== null);
        const mSens = mergedClassified.filter((c) => c.kind === 'sensitive').length;
        const mTotal = mergedClassified.length;
        // Só preferir 2 linhas se descobrir mais colunas (ou mais colunas sensíveis) do que a linha única
        if (mSens >= 1 && (mTotal > totalCount || mSens > sensCount)) {
          const score = mSens * 3 + mTotal * 2;
          if (score > bestScore) {
            bestScore = score;
            bestHeaderIdx = i;
            bestHeaderRowSpan = 2;
            bestHeaders = mergedClassified;
          }
        }
      }
    }
  }

  if (bestHeaderIdx < 0 || bestHeaders.length < 2) {
    return { candidates: [], detectedColumns: [] };
  }

  // Ordenar todos os cabeçalhos (sensíveis e públicos) da esquerda para a direita
  const sortedHeaders = [...bestHeaders].sort((a, b) => a.bbox.x0 - b.bbox.x0);
  // Mesclar cabeçalhos com sobreposição horizontal acidental
  const columns: ClassifiedColumnHeader[] = [];
  for (const h of sortedHeaders) {
    const prev = columns[columns.length - 1];
    if (prev && h.bbox.x0 < prev.bbox.x1 - 4) {
      const mergedBbox = unionBboxes([prev.bbox, h.bbox]);
      const mergedWords = [...prev.words, ...h.words];
      if (h.kind === 'public' && prev.kind === 'sensitive') {
        columns[columns.length - 1] = {
          ...h,
          bbox: mergedBbox,
          words: mergedWords,
        };
      } else {
        columns[columns.length - 1] = {
          ...prev,
          bbox: mergedBbox,
          words: mergedWords,
        };
      }
    } else {
      columns.push(h);
    }
  }

  const sensColsCount = columns.filter((c) => c.kind === 'sensitive').length;
  if (sensColsCount < 1 || columns.length < 2) {
    return { candidates: [], detectedColumns: [] };
  }

  // Identificar exatamente quais palavras pertencem ao cabeçalho para tolerar inclinação (~1,5°)
  // sem perder a 1ª linha de dados quando sua borda esquerda fica acima do y1 do cabeçalho à direita
  const headerWordSet = new Set<OcrWordItem>();
  for (const col of columns) {
    for (const w of col.words) headerWordSet.add(w);
  }
  for (const w of rows[bestHeaderIdx].words) {
    headerWordSet.add(w);
  }

  const headerRows = rows.slice(bestHeaderIdx, bestHeaderIdx + bestHeaderRowSpan);
  const headerAvgHeight = Math.max(
    10,
    headerRows.reduce((sum, r) => sum + r.height, 0) / headerRows.length
  );

  // Coletar todas as palavras de dados abaixo do cabeçalho correspondente à sua faixa horizontal
  const nearestColumnForX = (x: number): ClassifiedColumnHeader => {
    let bestCol = columns[0];
    let bestDist = Infinity;
    for (const c of columns) {
      const cx = (c.bbox.x0 + c.bbox.x1) / 2;
      const dist = Math.abs(x - cx);
      if (dist < bestDist) {
        bestDist = dist;
        bestCol = c;
      }
    }
    return bestCol;
  };

  const dataWords: OcrWordItem[] = [];
  for (const w of allWords) {
    if (headerWordSet.has(w)) continue;
    if (w.text.trim().length === 0 || w.bbox.x1 <= w.bbox.x0 || w.bbox.y1 <= w.bbox.y0) continue;
    const wCx = (w.bbox.x0 + w.bbox.x1) / 2;
    const nearCol = nearestColumnForX(wCx);
    // Exigir que a palavra comece abaixo da base do cabeçalho local (com tolerância de 2 px)
    if (w.bbox.y0 >= nearCol.bbox.y1 - 2) {
      dataWords.push(w);
    }
  }

  const rawDataRows = groupWordsIntoVisualRows(dataWords);
  if (rawDataRows.length === 0) return { candidates: [], detectedColumns: [] };

  // Filtrar eventual rodapé institucional isolado muito distante abaixo do fim da tabela
  const rowHeights = rawDataRows.map((r) => r.height).sort((a, b) => a - b);
  const medianRowH = Math.max(12, rowHeights[Math.floor(rowHeights.length / 2)] ?? headerAvgHeight);
  const footerGapLimit = Math.max(medianRowH * 6.5, heightPx * 0.16);
  const FOOTER_LINE_RE =
    /^\s*(?:p[aá]g(?:ina)?\.?\s*\d+|universidade|faculdade|belo\s+horizonte|divin[oó]polis|avenida|av\.|rua\s|campus|ufmg|uemg)/i;

  const dataRows: VisualRow[] = [rawDataRows[0]];
  for (let rIdx = 1; rIdx < rawDataRows.length; rIdx++) {
    const prevRow = dataRows[dataRows.length - 1];
    const currRow = rawDataRows[rIdx];
    const gap = currRow.y0 - prevRow.y1;
    const currText = currRow.words.map((w) => w.text).join(' ');
    if (gap > footerGapLimit && FOOTER_LINE_RE.test(currText)) {
      break;
    }
    dataRows.push(currRow);
  }

  const dataRowPhrases = dataRows.map((r) => splitRowIntoPhrases(r, widthPx));

  // Base global da tabela: maior y1 observado em QUALQUER coluna de dados (incluindo Orientador, Título, Data)
  const tableDataMaxY1 = Math.max(...dataRows.map((r) => r.y1));
  const bottomPad = Math.max(5, Math.min(12, Math.round(medianRowH * 0.3)));
  const ocrTableYBottom = Math.min(heightPx, tableDataMaxY1 + bottomPad);

  // 1) Estimar margens reais (esquerda/direita) de cada coluna a partir dos dados e divisória opcional
  const estimatedDataBounds = columns.map((_, idx) =>
    estimateColumnDataBounds(idx, columns, dataRowPhrases, dataRows, widthPx)
  );

  const colRealLeftX: number[] = columns.map((col, idx) => {
    const dataLeft = estimatedDataBounds[idx].leftX;
    let bestLeft = dataLeft !== null ? Math.min(dataLeft, col.bbox.x0) : col.bbox.x0;

    if (idx > 0 && imageData) {
      const prevCol = columns[idx - 1];
      const prevCx = (prevCol.bbox.x0 + prevCol.bbox.x1) / 2;
      const colCx = (col.bbox.x0 + col.bbox.x1) / 2;
      const dividerBandTop = Math.max(prevCol.bbox.y1, col.bbox.y1) + 4;
      const dividerX = findVerticalDividerX(
        imageData,
        prevCx + 8,
        colCx - 4,
        dividerBandTop,
        ocrTableYBottom,
        dataLeft ?? col.bbox.x0
      );
      if (dividerX !== null && dividerX > prevCol.bbox.x0 + 12) {
        bestLeft = Math.min(bestLeft, dividerX);
      }
    }

    return Math.max(0, bestLeft);
  });

  // Garantir monotonicidade crescente das margens esquerdas entre colunas consecutivas
  for (let idx = 1; idx < columns.length; idx++) {
    if (colRealLeftX[idx] <= colRealLeftX[idx - 1] + 14) {
      colRealLeftX[idx] = Math.max(colRealLeftX[idx - 1] + 16, columns[idx].bbox.x0);
    }
  }

  // Estender yBottom pela moldura/divisórias verticais reais da tabela no canvas quando o OCR falhou
  // nas últimas linhas próximas à borda inferior (descartando margem preta extrema da folha)
  const maxHeaderBottomY = Math.max(...columns.map((c) => c.bbox.y1));
  const lastColIdx = columns.length - 1;
  const tableSpanLeftX = colRealLeftX[0];
  const tableSpanRightX = Math.min(
    widthPx,
    Math.max(
      columns[lastColIdx].bbox.x1,
      estimatedDataBounds[lastColIdx].rightX ?? columns[lastColIdx].bbox.x1
    )
  );
  const tableYBottom = extendTableBottomUsingCanvasBorders(imageData, {
    headerBottomY: maxHeaderBottomY,
    ocrYBottom: ocrTableYBottom,
    tableLeftX: tableSpanLeftX,
    tableRightX: tableSpanRightX,
    medianRowHeightPx: medianRowH,
  });

  const headerDarkThresh = imageData
    ? computeAdaptiveDarkThreshold(
        imageData,
        tableSpanLeftX,
        tableSpanRightX,
        maxHeaderBottomY,
        tableYBottom
      )
    : 175;

  // 2) Modo de Faixa Vertical Contínua: 1 faixa retangular limpa por coluna sensível
  const candidates: CandidateDetection[] = [];
  const detectedColumns: string[] = [];
  let prevSensitiveRightX: number | null = null;
  let prevSensitiveColIdx = -2;

  for (let colIdx = 0; colIdx < columns.length; colIdx++) {
    const col = columns[colIdx];
    if (col.kind !== 'sensitive' || !col.category) continue;

    detectedColumns.push(col.label);

    const prevCol = colIdx > 0 ? columns[colIdx - 1] : null;
    const nextCol = colIdx < columns.length - 1 ? columns[colIdx + 1] : null;

    // Borda esquerda da faixa sensível: alinhada aos dados reais da coluna, sem invadir coluna pública à esquerda
    // e sem sobrepor uma coluna sensível imediatamente adjacente à esquerda
    let colLeftX = Math.max(0, colRealLeftX[colIdx] - (colIdx === 0 ? 4 : 2));
    if (prevCol && prevCol.kind === 'public') {
      const prevDataRight = estimatedDataBounds[colIdx - 1].rightX;
      const prevPublicRight =
        prevDataRight !== null
          ? Math.max(prevCol.bbox.x1, prevDataRight)
          : prevCol.bbox.x1;
      colLeftX = Math.max(colLeftX, prevPublicRight + 3);
    } else if (prevSensitiveRightX !== null && prevSensitiveColIdx === colIdx - 1) {
      colLeftX = Math.max(colLeftX, prevSensitiveRightX + 2);
    }

    // Borda direita da faixa sensível: estritamente limitada a (nextColRealLeftX - 3)
    let colRightX: number;
    if (nextCol) {
      const nextRealLeftX = colRealLeftX[colIdx + 1];
      colRightX = Math.max(colLeftX + 12, nextRealLeftX - 3);
    } else {
      const colDataRight = estimatedDataBounds[colIdx].rightX;
      colRightX = col.isSignatureColumn
        ? Math.min(
            widthPx,
            Math.max(col.bbox.x1 + 40, (colDataRight ?? col.bbox.x1) + 16, colLeftX + Math.round(widthPx * 0.16))
          )
        : Math.min(widthPx, Math.max(col.bbox.x1 + 8, (colDataRight ?? col.bbox.x1) + 6));
    }

    if (colRightX <= colLeftX + 6) continue;

    // Topo (yTop) da faixa: logo abaixo do cabeçalho específico daquela coluna (e da linha horizontal
    // abaixo do cabeçalho quando visível no canvas), com folga mínima de +2 px para jamais encostar
    // na base das letras de cabeçalhos de 1 linha (como "Aluno") e sem pular a 1ª linha de dados
    const localHeaderBottomY = col.bbox.y1;
    const safeBelowHeaderY = localHeaderBottomY + 4;

    // Verificar o menor y0 das palavras de dados nesta coluna ou na coluna imediatamente adjacente
    let firstLocalDataY0: number | null = null;
    const adjMinX = prevCol ? colRealLeftX[colIdx - 1] : colLeftX;
    const adjMaxX = nextCol
      ? colIdx + 2 < columns.length
        ? colRealLeftX[colIdx + 2]
        : widthPx
      : colRightX;

    for (const w of dataWords) {
      const wCx = (w.bbox.x0 + w.bbox.x1) / 2;
      if (wCx < adjMinX || wCx > adjMaxX) continue;
      if (w.bbox.y0 < localHeaderBottomY - 2) continue;
      if (firstLocalDataY0 === null || w.bbox.y0 < firstLocalDataY0) {
        firstLocalDataY0 = w.bbox.y0;
      }
    }

    const headerRuleSearchMaxY =
      firstLocalDataY0 !== null
        ? Math.min(firstLocalDataY0 - 1, localHeaderBottomY + Math.max(28, Math.round(headerAvgHeight * 1.8)))
        : localHeaderBottomY + Math.max(28, Math.round(headerAvgHeight * 1.8));
    const colCx = (col.bbox.x0 + col.bbox.x1) / 2;
    const headerRuleBottomY = findHorizontalRuleBelowHeader(
      imageData,
      colLeftX,
      colRightX,
      colCx,
      localHeaderBottomY,
      headerRuleSearchMaxY,
      headerDarkThresh
    );

    const minClearBelowHeaderY =
      headerRuleBottomY !== null
        ? Math.max(localHeaderBottomY + 2, headerRuleBottomY + 2)
        : localHeaderBottomY + 2;

    const maxHeaderToStripOffset = Math.min(8, Math.round(headerAvgHeight * 0.35));
    let yTop: number;
    if (headerRuleBottomY !== null) {
      yTop =
        firstLocalDataY0 !== null
          ? Math.max(minClearBelowHeaderY, Math.min(minClearBelowHeaderY + 4, firstLocalDataY0 - 2))
          : minClearBelowHeaderY;
    } else if (firstLocalDataY0 !== null) {
      yTop = Math.max(
        minClearBelowHeaderY,
        Math.min(safeBelowHeaderY + maxHeaderToStripOffset, firstLocalDataY0 - 4)
      );
    } else {
      yTop = Math.max(minClearBelowHeaderY, safeBelowHeaderY);
    }

    if (tableYBottom <= yTop + 6) continue;

    candidates.push({
      bbox: {
        x0: colLeftX,
        y0: yTop,
        x1: colRightX,
        y1: tableYBottom,
      },
      category: col.category,
      reason: `OCR Local: Coluna ${col.label} (faixa contínua)`,
      priority: 95,
      clampMaxX: nextCol ? colRightX : widthPx,
      exactBounds: true,
    });

    prevSensitiveRightX = colRightX;
    prevSensitiveColIdx = colIdx;
  }

  return { candidates, detectedColumns };
}

const NON_PERSON_NAME_CELL_RE =
  /\b(?:projeto|oficina|seminario|curso|disciplina|extensao|pedagogic[ao]|monografia|trabalho|relatorio|educacao|curriculo|memoria|historia|escola|escolar|ensino|pesquisa|universidade|faculdade|departamento|colegiado|conselho|instituto|programa|nucleo|grupo|centro|comissao|reitoria|pro-reitoria|secretaria|coordenacao|atividade|palestra|encontro|congresso|simposio|forum|jornada|modulo|etapa|turma|periodo|semestre|total|subtotal|soma|media|observacao|situacao|aprovad[ao]|reprovad[ao]|matriculad[ao]|concluid[ao]|ativo|inativo|bolsista|voluntari[ao]|efetiv[ao]|ufmg|uemg|fae|fnde|mec|capes|cnpq|fundep|belo\s+horizonte|divinopolis|minas\s+gerais)\b/i;

const NAME_CONNECTOR_SET = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'd']);

function isLikelyPersonNameCell(rawText: string): boolean {
  const trimmed = rawText.trim().replace(/^[,.;:\-–—]+|[,.;:\-–—]+$/g, '').trim();
  if (trimmed.length < 5 || trimmed.length > 90) return false;
  if (/[\d@:/%$]/.test(trimmed)) return false;

  const folded = foldAsciiLower(trimmed);
  if (NON_PERSON_NAME_CELL_RE.test(folded)) return false;

  const tokens = trimmed
    .split(/\s+/)
    .map((t) => t.replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ]+|[^A-Za-zÀ-ÖØ-öø-ÿ]+$/g, ''))
    .filter((t) => t.length > 0);

  if (tokens.length < 2 || tokens.length > 8) return false;

  let capitalizedNameParts = 0;
  let significantParts = 0;
  for (const tok of tokens) {
    const low = foldAsciiLower(tok);
    if (NAME_CONNECTOR_SET.has(low)) continue;
    if (tok.length < 2) continue;
    significantParts++;
    if (/^[A-ZÀ-ÖØ-Þ][A-Za-zÀ-ÖØ-öø-ÿ'-]+$/.test(tok)) {
      capitalizedNameParts++;
    }
  }

  return significantParts >= 2 && capitalizedNameParts >= 2;
}

/**
 * Detecta colunas verticais de matrículas universitárias (sequências de 8 a 10 dígitos
 * iniciadas por 19xx ou 20xx alinhadas verticalmente), mesmo sem cabeçalho legível.
 *
 * Em folhas de continuação sem cabeçalho (`!hasHeadedTable` com ≥ 3 matrículas alinhadas),
 * consolida a coluna em 1 faixa vertical contínua estendida pela moldura do canvas e infere
 * automaticamente a coluna adjacente de nomes discentes (parando estritamente antes da
 * divisória/margem esquerda da coluna seguinte, como `Orientador`).
 */
function detectVerticalEnrollmentColumns(
  allWords: OcrWordItem[],
  widthPx: number,
  heightPx: number,
  imageData?: VerticalDividerImageData,
  hasHeadedTable = false
): { candidates: CandidateDetection[]; detectedColumns: string[] } {
  const enrollmentWords: OcrWordItem[] = [];
  for (const w of allWords) {
    const raw = w.text.trim();
    // Nunca confundir datas civis (ex.: 19/11/2008 ou 20/11/2008 -> 19112008/20112008) com matrícula universitária
    if (/^\d{1,2}[/.\-]\d{1,2}[/.\-](?:19|20)\d{2}$/.test(raw)) continue;
    const cleaned = raw.replace(/[.\-/\s]/g, '');
    if (/^(?:19\d{2}|20\d{2})\d{4,6}$/.test(cleaned)) {
      enrollmentWords.push(w);
    }
  }

  if (enrollmentWords.length < 2) return { candidates: [], detectedColumns: [] };

  const xTol = Math.max(24, Math.round(widthPx * 0.035));
  const clusters: OcrWordItem[][] = [];

  for (const w of enrollmentWords) {
    const cx = (w.bbox.x0 + w.bbox.x1) / 2;
    let placed = false;
    for (const cluster of clusters) {
      const refCx = (cluster[0].bbox.x0 + cluster[0].bbox.x1) / 2;
      if (Math.abs(cx - refCx) <= xTol || Math.abs(w.bbox.x0 - cluster[0].bbox.x0) <= xTol) {
        cluster.push(w);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push([w]);
  }

  const allVisualRows = !hasHeadedTable ? groupWordsIntoVisualRows(allWords) : [];
  const candidates: CandidateDetection[] = [];
  const detectedColumns: string[] = [];

  const FOOTER_OR_HEADER_LINE_RE =
    /^\s*(?:p[aá]g(?:ina)?\.?\s*\d+|universidade|faculdade|belo\s+horizonte|divin[oó]polis|avenida|av\.|rua\s|campus|ufmg|uemg)/i;

  for (const cluster of clusters) {
    // Exigir pelo menos 2 matrículas em linhas verticais distintas
    const distinctRows: number[] = [];
    for (const item of cluster) {
      const cy = (item.bbox.y0 + item.bbox.y1) / 2;
      if (!distinctRows.some((ry) => Math.abs(ry - cy) <= 10)) {
        distinctRows.push(cy);
      }
    }
    if (distinctRows.length < 2) continue;

    // Fallback legado por célula quando já há tabela com cabeçalho OU apenas 2 matrículas
    if (hasHeadedTable || distinctRows.length < 3) {
      for (const item of cluster) {
        candidates.push({
          bbox: item.bbox,
          category: 'SENSITIVE_DOCUMENT_ID',
          reason: 'OCR Local: Matrícula universitária (coluna vertical)',
          priority: 93,
        });
      }
      continue;
    }

    // Folha de continuação sem cabeçalho (≥ 3 matrículas alinhadas — padrão MV-DOC-146)
    const matDataLeftX =
      computeConsistentPercentile15(
        cluster.map((w) => w.bbox.x0),
        widthPx
      ) ?? Math.min(...cluster.map((w) => w.bbox.x0));
    const matDataRightX =
      computeConsistentPercentile85(
        cluster.map((w) => w.bbox.x1),
        widthPx
      ) ?? Math.max(...cluster.map((w) => w.bbox.x1));

    const minEnrollY0 = Math.min(...cluster.map((w) => w.bbox.y0));
    const maxEnrollY1 = Math.max(...cluster.map((w) => w.bbox.y1));

    const rowHeights = allVisualRows.map((r) => r.height).sort((a, b) => a - b);
    const medianRowH = Math.max(12, rowHeights[Math.floor(rowHeights.length / 2)] ?? 20);

    // Calcular passo vertical típico entre linhas consecutivas da tabela
    const sortedDistinctY = [...distinctRows].sort((a, b) => a - b);
    const gaps: number[] = [];
    for (let i = 1; i < sortedDistinctY.length; i++) {
      gaps.push(sortedDistinctY[i] - sortedDistinctY[i - 1]);
    }
    gaps.sort((a, b) => a - b);
    const medianPitch = Math.max(medianRowH * 1.1, gaps[Math.floor(gaps.length / 2)] ?? medianRowH * 1.8);

    // Selecionar todas as linhas tabulares pertencentes à mesma folha de continuação
    // (inclusive linhas no topo ou rodapé onde o OCR perdeu a matrícula, mas leu colunas vizinhas)
    const coreStartIdx = allVisualRows.findIndex((r) => r.y1 >= minEnrollY0 - 2);
    let coreEndIdx = allVisualRows.length - 1;
    for (let i = allVisualRows.length - 1; i >= 0; i--) {
      if (allVisualRows[i].y0 <= maxEnrollY1 + 2) {
        coreEndIdx = i;
        break;
      }
    }

    let tableStartIdx = coreStartIdx >= 0 ? coreStartIdx : 0;
    let tableEndIdx = Math.max(tableStartIdx, coreEndIdx);

    // Incluir eventual 1ª linha logo acima quando OCR perdeu apenas a matrícula inicial
    const maxAboveGap = Math.max(medianRowH * 2.2, medianPitch * 1.45);
    const splitRightWordsIntoPhrases = (row: VisualRow): VisualPhrase[] => {
      const rightWords = row.words.filter((w) => w.bbox.x0 >= matDataRightX + 4);
      if (rightWords.length === 0) return [];
      return splitRowIntoPhrases(
        {
          y0: row.y0,
          y1: row.y1,
          cy: row.cy,
          height: row.height,
          words: rightWords,
        },
        widthPx
      );
    };

    while (tableStartIdx > 0) {
      const prevRow = allVisualRows[tableStartIdx - 1];
      const nextRow = allVisualRows[tableStartIdx];
      const gap = nextRow.y0 - prevRow.y1;
      const prevText = prevRow.words.map((w) => w.text).join(' ');
      if (gap > maxAboveGap || FOOTER_OR_HEADER_LINE_RE.test(prevText)) break;
      const prevPhrasesRight = splitRightWordsIntoPhrases(prevRow);
      if (prevPhrasesRight.length >= 2) {
        tableStartIdx--;
      } else {
        break;
      }
    }

    // Incluir linhas finais abaixo da última matrícula lida (ex.: OCR falhou na matrícula mas leu Orientador/Título)
    const footerGapLimit = Math.max(medianRowH * 6.5, heightPx * 0.16);
    while (tableEndIdx + 1 < allVisualRows.length) {
      const prevRow = allVisualRows[tableEndIdx];
      const nextRow = allVisualRows[tableEndIdx + 1];
      const gap = nextRow.y0 - prevRow.y1;
      const nextText = nextRow.words.map((w) => w.text).join(' ');
      if (gap > footerGapLimit && FOOTER_OR_HEADER_LINE_RE.test(nextText)) break;
      if (gap > Math.max(medianPitch * 3.5, medianRowH * 5)) break;
      const hasRightCols = nextRow.words.some((w) => w.bbox.x0 > matDataRightX + 4);
      if (!hasRightCols) break;
      tableEndIdx++;
    }

    const tableRows = allVisualRows.slice(tableStartIdx, tableEndIdx + 1);
    const firstDataY0 = tableRows.length > 0 ? Math.min(minEnrollY0, tableRows[0].y0) : minEnrollY0;
    const ocrTableMaxY1 =
      tableRows.length > 0
        ? Math.max(maxEnrollY1, ...tableRows.map((r) => r.y1))
        : maxEnrollY1;

    const stripYTop = Math.max(0, firstDataY0 - 4);
    const bottomPad = Math.max(5, Math.min(12, Math.round(medianRowH * 0.3)));
    const ocrTableYBottom = Math.min(heightPx, ocrTableMaxY1 + bottomPad);

    const tableSpanRightX = Math.min(
      widthPx,
      Math.max(
        matDataRightX + 40,
        ...tableRows.flatMap((r) => r.words.map((w) => w.bbox.x1))
      )
    );

    const tableYBottom = extendTableBottomUsingCanvasBorders(imageData, {
      headerBottomY: stripYTop,
      ocrYBottom: ocrTableYBottom,
      tableLeftX: matDataLeftX,
      tableRightX: tableSpanRightX,
      medianRowHeightPx: medianRowH,
    });

    // Detectar todas as divisórias verticais da grade no canvas (se presente)
    let canvasVerticalDividers: number[] = [];
    if (imageData && tableYBottom - stripYTop >= 30) {
      const darkThresh = computeAdaptiveDarkThreshold(
        imageData,
        matDataLeftX,
        tableSpanRightX,
        stripYTop,
        ocrTableYBottom
      );
      const sampleH = Math.min(240, Math.max(40, ocrTableYBottom - stripYTop));
      const sampleY0 = Math.max(stripYTop, ocrTableYBottom - sampleH);
      canvasVerticalDividers = findVerticalGridLinesInBand(
        imageData,
        Math.max(2, matDataLeftX - widthPx * 0.08),
        Math.min(widthPx - 3, tableSpanRightX + widthPx * 0.08),
        sampleY0,
        ocrTableYBottom,
        darkThresh
      );
    }

    // Frases estritamente à direita da coluna de matrículas em cada linha tabular
    // (filtrar as palavras ANTES de agrupar frases impede que folgas estreitas fundam Matrícula + Aluno)
    const rowPhrasesRight = tableRows.map(splitRightWordsIntoPhrases);
    const firstRightPhraseStarts = rowPhrasesRight
      .map((ps) => ps[0]?.bbox.x0)
      .filter((x): x is number => x !== undefined);
    const adjColDataLeftX = computeConsistentPercentile15(firstRightPhraseStarts, widthPx);

    // Divisória vertical entre Matrícula e a coluna imediatamente à direita
    const dividerMatRight =
      canvasVerticalDividers.find(
        (vx) =>
          vx >= matDataRightX - 2 &&
          vx <= (adjColDataLeftX !== null ? adjColDataLeftX + 2 : matDataRightX + widthPx * 0.1)
      ) ?? null;

    const matLeftX = Math.max(0, matDataLeftX - 4);
    let matRightX: number;
    let adjLeftX: number | null = null;

    if (dividerMatRight !== null) {
      matRightX = Math.max(matLeftX + 12, dividerMatRight - 2);
      adjLeftX = dividerMatRight + 2;
    } else if (adjColDataLeftX !== null) {
      matRightX = Math.max(
        matDataRightX + 4,
        Math.min(adjColDataLeftX - 3, matDataRightX + Math.round((adjColDataLeftX - matDataRightX) * 0.7))
      );
      adjLeftX = Math.max(matRightX + 2, adjColDataLeftX - 2);
    } else {
      matRightX = Math.min(widthPx, matDataRightX + 6);
    }

    candidates.push({
      bbox: {
        x0: matLeftX,
        y0: stripYTop,
        x1: matRightX,
        y1: tableYBottom,
      },
      category: 'SENSITIVE_DOCUMENT_ID',
      reason: 'OCR Local: Continuação de tabela sem cabeçalho (âncora de matrículas) — Matrícula',
      priority: 94,
      clampMaxX: matRightX,
      exactBounds: true,
    });
    detectedColumns.push('Matrícula (continuação)');

    // Verificar se a coluna imediatamente à direita contém nomes próprios de discentes alinhados
    if (adjLeftX !== null && adjColDataLeftX !== null) {
      const minAdjColWidth = Math.max(55, Math.round(widthPx * 0.07));

      // 1) Localizar possível divisória vertical da grade separando Discente da coluna seguinte (ex.: Orientador)
      const dividerAdjRight =
        canvasVerticalDividers.find((vx) => vx >= adjLeftX! + minAdjColWidth) ?? null;

      // 2) Localizar margem esquerda consistente da 3ª coluna (Orientador / Título) pelo alinhamento das frases
      const col3CandidatesX0: number[] = [];
      for (const ps of rowPhrasesRight) {
        for (let pi = 1; pi < ps.length; pi++) {
          if (ps[pi].bbox.x0 >= adjColDataLeftX + minAdjColWidth) {
            col3CandidatesX0.push(ps[pi].bbox.x0);
          }
        }
      }

      let col3DataLeftX: number | null = null;
      if (col3CandidatesX0.length >= 2) {
        const col3Tol = Math.max(22, Math.round(widthPx * 0.025));
        const sortedX = [...col3CandidatesX0].sort((a, b) => a - b);
        const xClusters: number[][] = [];
        for (const x of sortedX) {
          const lastCluster = xClusters[xClusters.length - 1];
          if (lastCluster && x - lastCluster[0] <= col3Tol) {
            lastCluster.push(x);
          } else {
            xClusters.push([x]);
          }
        }
        const minSupport = Math.max(2, Math.floor(tableRows.length * 0.35));
        const validCol3Cluster = xClusters.find((c) => c.length >= minSupport);
        if (validCol3Cluster) {
          col3DataLeftX = computeConsistentPercentile15(validCol3Cluster, widthPx);
        }
      }

      let nextColRealLeftX: number | null = null;
      if (dividerAdjRight !== null && col3DataLeftX !== null) {
        nextColRealLeftX =
          dividerAdjRight <= col3DataLeftX + 4
            ? dividerAdjRight
            : Math.min(dividerAdjRight, col3DataLeftX);
      } else if (dividerAdjRight !== null) {
        nextColRealLeftX = dividerAdjRight;
      } else if (col3DataLeftX !== null) {
        nextColRealLeftX = col3DataLeftX;
      }

      // Determinar largura provisória da coluna adjacente para inspecionar os nomes dentro dela
      const inspectRightX =
        nextColRealLeftX !== null
          ? nextColRealLeftX - 3
          : Math.min(
              widthPx,
              Math.max(
                adjLeftX + minAdjColWidth,
                ...rowPhrasesRight
                  .map((ps) => ps[0]?.bbox.x1)
                  .filter((x): x is number => x !== undefined)
              ) + 6
            );

      // Extrair o texto de cada linha dentro de [adjLeftX, inspectRightX] e validar padrão nominal de discentes
      let nonEmptyAdjCells = 0;
      let likelyPersonNameCells = 0;
      const adjCellRightEdges: number[] = [];

      for (const row of tableRows) {
        const cellWords = row.words.filter((w) => {
          const wCx = (w.bbox.x0 + w.bbox.x1) / 2;
          return wCx >= adjLeftX! - 4 && wCx <= inspectRightX + 2;
        });
        if (cellWords.length === 0) continue;
        nonEmptyAdjCells++;
        const cellText = cellWords.map((w) => w.text.trim()).join(' ');
        if (isLikelyPersonNameCell(cellText)) {
          likelyPersonNameCells++;
          adjCellRightEdges.push(Math.max(...cellWords.map((w) => w.bbox.x1)));
        }
      }

      const minNameMatches = nonEmptyAdjCells <= 3 ? 2 : 3;
      if (
        likelyPersonNameCells >= minNameMatches &&
        likelyPersonNameCells / Math.max(1, nonEmptyAdjCells) >= 0.5
      ) {
        const adjRightX =
          nextColRealLeftX !== null
            ? Math.max(adjLeftX + 12, nextColRealLeftX - 3)
            : Math.min(
                widthPx,
                (computeConsistentPercentile85(adjCellRightEdges, widthPx) ?? inspectRightX) + 6
              );

        if (adjRightX > adjLeftX + 6) {
          candidates.push({
            bbox: {
              x0: Math.max(matRightX + 2, adjLeftX),
              y0: stripYTop,
              x1: adjRightX,
              y1: tableYBottom,
            },
            category: 'DISCENTE_IDENTITY',
            reason:
              'OCR Local: Continuação de tabela sem cabeçalho (âncora de matrículas) — Discente',
            priority: 94,
            clampMaxX: adjRightX,
            exactBounds: true,
          });
          detectedColumns.push('Aluno (continuação)');
        }
      }
    }
  }

  return { candidates, detectedColumns };
}

function rectOverlapMetrics(
  a: NormalizedImageRect,
  b: NormalizedImageRect
): { iou: number; containment: number } {
  const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = xOverlap * yOverlap;
  if (inter <= 0) return { iou: 0, containment: 0 };
  const areaA = Math.max(1e-9, a.width * a.height);
  const areaB = Math.max(1e-9, b.width * b.height);
  const union = areaA + areaB - inter;
  return {
    iou: inter / Math.max(1e-9, union),
    containment: inter / Math.min(areaA, areaB),
  };
}

/**
 * Mescla um novo lote de caixas OCR sobre a lista atual de caixas da imagem:
 * substitui integralmente caixas anteriores com `source === 'ocr'`, preserva todas
 * as caixas desenhadas manualmente (`source !== 'ocr'`) e deduplica sobreposições (`IoU >= 0.5`).
 */
export function mergeOcrImageBoxes(
  existingBoxes: ImageRedactionBox[],
  newOcrBoxes: ImageRedactionBox[]
): ImageRedactionBox[] {
  const preservedManualBoxes = existingBoxes.filter((b) => b.source !== 'ocr');
  const merged: ImageRedactionBox[] = [...preservedManualBoxes];

  for (const cand of newOcrBoxes) {
    const isDuplicate = merged.some((existing) => {
      const { iou } = rectOverlapMetrics(existing.rect, cand.rect);
      return iou >= 0.5;
    });
    if (!isDuplicate) {
      merged.push(cand);
    }
  }

  return merged;
}

/**
 * Converte linhas/palavras retornadas pelo OCR local (`tesseract.js`) em caixas
 * editáveis de tarjamento LGPD/LAI com margem de segurança de 4–6 px (padrão 5 px).
 * Função pura e determinística para testes unitários completos.
 */
export function detectSensitiveBoxesFromOcrLines(
  lines: OcrLineItem[],
  widthPx: number,
  heightPx: number,
  options?: {
    marginPx?: number;
    defaultVisualMode?: ImageRedactionVisualMode;
    defaultShowLegend?: boolean;
    imageData?: VerticalDividerImageData;
  }
): ImageOcrDetectionResult {
  if (lines.length === 0 || widthPx <= 0 || heightPx <= 0) {
    return { boxes: [], linesScanned: lines.length, wordsScanned: 0, detectedColumns: [] };
  }

  const marginPx = Math.max(4, Math.min(6, Math.round(options?.marginPx ?? 5)));
  const visualMode: ImageRedactionVisualMode = options?.defaultVisualMode ?? 'opaque';
  const defaultShowLegend = options?.defaultShowLegend ?? true;

  const allWords: OcrWordItem[] = [];
  for (const line of lines) {
    if (line.words.length > 0) {
      allWords.push(...line.words);
    } else if (line.text.trim().length > 0) {
      allWords.push({ text: line.text.trim(), confidence: line.confidence, bbox: line.bbox });
    }
  }

  const directCandidates = detectDirectOcrPatterns(lines);
  const { candidates: tableCandidates, detectedColumns: headedColumns } = detectScannedTableColumns(
    allWords,
    widthPx,
    heightPx,
    options?.imageData
  );
  const hasHeadedTable = tableCandidates.length > 0;
  const {
    candidates: verticalEnrollmentCandidates,
    detectedColumns: continuationColumns,
  } = detectVerticalEnrollmentColumns(
    allWords,
    widthPx,
    heightPx,
    options?.imageData,
    hasHeadedTable
  );
  const detectedColumns = [...headedColumns, ...continuationColumns];

  const allCandidates: CandidateDetection[] = [
    ...tableCandidates,
    ...verticalEnrollmentCandidates,
    ...directCandidates,
  ].sort((a, b) => b.priority - a.priority || a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);

  const accepted: Array<{
    rect: NormalizedImageRect;
    category: ImageRedactionCategory;
    reason: string;
  }> = [];

  for (const cand of allCandidates) {
    const rect = bboxToNormalizedRect(
      cand.bbox,
      widthPx,
      heightPx,
      cand.exactBounds ? 0 : marginPx,
      cand.clampMaxX
    );
    if (rect.width < 0.004 || rect.height < 0.004) continue;

    const duplicate = accepted.some((existing) => {
      const { iou, containment } = rectOverlapMetrics(existing.rect, rect);
      return iou >= 0.5 || containment >= 0.78;
    });
    if (duplicate) continue;

    accepted.push({
      rect,
      category: cand.category,
      reason: cand.reason,
    });
  }

  // Ordenar na ordem natural de leitura (topo -> base, esquerda -> direita)
  accepted.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

  const stamp = Date.now();
  const boxes: ImageRedactionBox[] = accepted.map((item, idx) => {
    const spec = IMAGE_REDACTION_CATEGORIES[item.category];
    return {
      id: `img-ocr-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      rect: item.rect,
      category: item.category,
      visualMode,
      showLegend: visualMode === 'opaque' && spec.supportsLegend ? defaultShowLegend : false,
      source: 'ocr',
      ocrReason: item.reason,
    };
  });

  return {
    boxes,
    linesScanned: lines.length,
    wordsScanned: allWords.length,
    detectedColumns,
  };
}

/**
 * Extrai linhas e palavras com `bbox` a partir do objeto `Page` retornado pelo `tesseract.js` v7
 * (`blocks -> paragraphs -> lines -> words`).
 */
export function extractOcrLinesFromTesseractPage(page: {
  blocks?: Array<{
    paragraphs?: Array<{
      lines?: Array<{
        text: string;
        confidence: number;
        bbox: OcrPixelBbox;
        words?: Array<{
          text: string;
          confidence: number;
          bbox: OcrPixelBbox;
        }>;
      }>;
    }>;
  }> | null;
}): OcrLineItem[] {
  const result: OcrLineItem[] = [];
  const blocks = page.blocks ?? [];
  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const words: OcrWordItem[] = (line.words ?? [])
          .filter((w) => w && typeof w.text === 'string' && w.text.trim().length > 0 && w.bbox)
          .map((w) => ({
            text: w.text,
            confidence: w.confidence ?? 0,
            bbox: {
              x0: w.bbox.x0,
              y0: w.bbox.y0,
              x1: w.bbox.x1,
              y1: w.bbox.y1,
            },
          }));
        if (words.length === 0 && (!line.text || line.text.trim().length === 0)) continue;
        result.push({
          text: line.text ?? words.map((w) => w.text).join(' '),
          confidence: line.confidence ?? 0,
          bbox: line.bbox
            ? {
                x0: line.bbox.x0,
                y0: line.bbox.y0,
                x1: line.bbox.x1,
                y1: line.bbox.y1,
              }
            : unionBboxes(words.map((w) => w.bbox)),
          words,
        });
      }
    }
  }
  return result;
}

function formatOcrProgressLabel(status: string): string {
  const s = status.toLowerCase();
  if (s.includes('loading tesseract core')) return 'Carregando motor WASM local...';
  if (s.includes('initializing tesseract')) return 'Inicializando OCR local (português)...';
  if (s.includes('loading language')) return 'Carregando modelo linguístico "por" localmente...';
  if (s.includes('initializing api')) return 'Preparando analisador de texto local...';
  if (s.includes('recognizing text')) return 'Reconhecendo texto e tabelas localmente...';
  return 'Executando OCR 100% local no navegador...';
}

/**
 * Executa OCR 100% local no navegador via `tesseract.js` (WASM, idioma `por`) sobre
 * o canvas-base da imagem (já rotacionada) e retorna as caixas editáveis detectadas.
 */
export async function runLocalOcrOnImageSession(
  session: ImageSessionInfo,
  options?: {
    defaultVisualMode?: ImageRedactionVisualMode;
    defaultShowLegend?: boolean;
    onProgress?: (info: ImageOcrProgress) => void;
  }
): Promise<ImageOcrDetectionResult> {
  options?.onProgress?.({
    status: 'initializing',
    label: 'Iniciando motor OCR 100% local (português)...',
    progress: 0.05,
  });

  const { createWorker } = await import('tesseract.js');
  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  let workerError: unknown = null;

  try {
    worker = await createWorker('por', undefined, {
      logger: (msg) => {
        options?.onProgress?.({
          status: msg.status || 'working',
          label: formatOcrProgressLabel(msg.status || ''),
          progress: typeof msg.progress === 'number' ? Math.max(0, Math.min(1, msg.progress)) : 0,
        });
      },
      errorHandler: (err) => {
        workerError = err;
      },
    });

    if (workerError) {
      throw workerError instanceof Error
        ? workerError
        : new Error('Falha ao inicializar o motor OCR local.');
    }

    const recognized = await worker.recognize(
      session.previewObjectUrl,
      {},
      { text: true, blocks: true }
    );

    let imageData: VerticalDividerImageData | undefined;
    try {
      if (typeof document !== 'undefined') {
        const img = await loadHtmlImageFromUrl(session.previewObjectUrl);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || session.widthPx;
        canvas.height = img.naturalHeight || session.heightPx;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const raw = ctx.getImageData(0, 0, canvas.width, canvas.height);
          imageData = { data: raw.data, width: raw.width, height: raw.height };
        }
        canvas.width = 0;
        canvas.height = 0;
      }
    } catch {
      // Fallback silencioso para heurística puramente baseada nas palavras do OCR
    }

    const lines = extractOcrLinesFromTesseractPage(recognized.data);
    return detectSensitiveBoxesFromOcrLines(lines, session.widthPx, session.heightPx, {
      marginPx: 5,
      defaultVisualMode: options?.defaultVisualMode ?? 'opaque',
      defaultShowLegend: options?.defaultShowLegend ?? true,
      imageData,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Não foi possível carregar o modelo OCR local (verifique a conexão inicial para baixar o idioma "por" em cache ou use o tarjamento manual).';
    throw new Error(message);
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
  }
}
