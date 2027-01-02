/** Normaliza o texto antes de detectar (B6), guardando o índice de cada caractere no original. */
export function normalizeForDetection(original: string): { clean: string; indexMap: number[] } {
  let clean = '';
  const indexMap: number[] = [];
  for (let i = 0; i < original.length; i++) {
    let c = original[i];
    if (/[\u200B-\u200D\uFEFF\u00AD]/.test(c)) continue;
    if (/\s/.test(c)) c = ' ';
    else if (/[\u2010-\u2015\u2212]/.test(c)) c = '-';
    clean += c;
    indexMap.push(i);
  }
  return { clean, indexMap };
}

export const RE_CPF_LOOSE =
  /(?<!\d)\d{3}[ ]?[.\/-]?[ ]?\d{3}[ ]?[.\/-]?[ ]?\d{3}[ ]?[.\/-]?[ ]?\d{2}(?!\d)/g;
export const RE_EMAIL_LOOSE = /[A-Za-z0-9._%+-]+ ?@ ?(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
