import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTarjaSvg,
  DEFAULT_TARJA_CONFIG,
  escapeXml,
  slugifyFilename,
  TARJA_FORMATS,
  TARJA_PRESETS,
  truncateText,
} from './tarja';

test('escapeXml encodes special XML characters safely', () => {
  assert.equal(
    escapeXml('Estudo & Análise <2026> "Amostra \'A\'"'),
    'Estudo &amp; Análise &lt;2026&gt; &quot;Amostra &apos;A&apos;&quot;'
  );
});

test('slugifyFilename strips accents and produces safe filenames', () => {
  assert.equal(
    slugifyFilename('Revisão por Pares — Versão Acadêmica!'),
    'tarja-revisao-por-pares-versao-academica'
  );
  assert.equal(slugifyFilename('   '), 'tarja-academica-br');
});

test('truncateText enforces maximum character count with ellipsis', () => {
  assert.equal(truncateText('Curto', 20), 'Curto');
  assert.equal(truncateText('Texto acadêmico muito longo', 12), 'Texto acadê…');
});

test('buildTarjaSvg produces valid dimensions and escapes injected markup', () => {
  const svg = buildTarjaSvg({
    ...DEFAULT_TARJA_CONFIG,
    format: 'compact',
    title: 'Análise <script> & Dados',
    outlined: true,
  });

  const spec = TARJA_FORMATS.compact;
  assert.match(svg, new RegExp(`width="${spec.width}" height="${spec.height}"`));
  assert.ok(svg.includes('Análise &lt;script&gt; &amp; Dados'));
  assert.ok(!svg.includes('<script>'));
});

test('presets define valid tones and non-empty labels', () => {
  assert.ok(TARJA_PRESETS.length >= 4);
  for (const preset of TARJA_PRESETS) {
    assert.ok(preset.label.length > 0);
    assert.ok(preset.config.title.length > 0);
  }
});
