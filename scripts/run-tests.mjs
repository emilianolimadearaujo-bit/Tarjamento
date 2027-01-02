import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function collectTestFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      out.push(...collectTestFiles(full));
    } else if (/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const explicitArgs = process.argv.slice(2);
const testFiles =
  explicitArgs.length > 0 ? explicitArgs : collectTestFiles('src').sort();

if (testFiles.length === 0) {
  console.error('Erro: nenhum ficheiro de teste encontrado em src/.');
  process.exit(1);
}

const missing = testFiles.filter((f) => !fs.existsSync(f));
if (missing.length > 0) {
  console.error('Erro: ficheiros de teste inexistentes:\n' + missing.join('\n'));
  process.exit(1);
}

console.log(`A executar ${testFiles.length} ficheiros de teste...`);
const result = spawnSync('npx', ['--no-install', 'tsx', '--test', ...testFiles], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
