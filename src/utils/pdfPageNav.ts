/**
 * Converte o valor digitado pelo pesquisador no campo de salto direto do visualizador de PDF
 * (base 1) para índice de página seguro (base 0) com clamp automático em [0, totalPages - 1].
 * Valores vazios ou inválidos restauram automaticamente a página atual.
 */
export function parseAndClampPdfPageInput(
  rawInput: string,
  totalPages: number,
  currentPageZeroBased: number
): number {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const safeCurrent = Math.max(0, Math.min(safeTotal - 1, Math.floor(currentPageZeroBased)));
  const trimmed = rawInput.trim();
  if (!trimmed) return safeCurrent;
  if (!/^[+-]?\d+$/.test(trimmed)) return safeCurrent;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) return safeCurrent;
  const clampedOneBased = Math.max(1, Math.min(safeTotal, parsed));
  return clampedOneBased - 1;
}
