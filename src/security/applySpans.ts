/** Fonte única (A2): os redatores só aplicam o que a tela aprovou, sem detectar de novo. */
export interface ApprovedSpan { unitId: string; start: number; end: number; tag: string }

export function applySpans(unitId: string, text: string, spans: ApprovedSpan[]): string {
  const own = spans.filter((s) => s.unitId === unitId).sort((a, b) => a.start - b.start || a.end - b.end);
  let out = '';
  let cursor = 0;
  for (const s of own) {
    if (s.start < 0 || s.end > text.length || s.end <= s.start) {
      throw new Error(`Trecho fora da unidade ${unitId}: exportação bloqueada.`);
    }
    if (s.end <= cursor) continue;
    if (s.start < cursor) {
      throw new Error(`Trechos sobrepostos na unidade ${unitId}: exportação bloqueada.`);
    }
    out += text.slice(cursor, s.start) + s.tag;
    cursor = s.end;
  }
  return out + text.slice(cursor);
}
