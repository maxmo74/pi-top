// Emit only the standalone CLI dependency graph. Pi loads its extension source directly.
import { stripTypeScriptTypes } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { dirname, resolve, relative, join } from 'node:path';
const seen = new Set();
function emit(file) {
  if (seen.has(file)) return;
  seen.add(file);
  const js = stripTypeScriptTypes(readFileSync(file, 'utf8')).replace(/(from\s+["'])(\.[^"']+)\.ts(["'])/g, (_, prefix, spec, quote) => {
    emit(resolve(dirname(file), spec + '.ts'));
    return prefix + spec + '.js' + quote;
  });
  const output = join('dist', relative('.', file).replace(/\.ts$/, '.js'));
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, js);
}
rmSync('dist', { recursive: true, force: true });
emit(resolve('bin/pi-top.ts'));
chmodSync('dist/bin/pi-top.js', 0o755);
