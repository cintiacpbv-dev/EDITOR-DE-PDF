// Copies the Tesseract OCR engine and language models into public/ocr so they
// are served from our own domain (no third-party CDN, works behind strict
// networks, cached by the browser after the first use).
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const out = join(root, 'public', 'ocr');
mkdirSync(join(out, 'lang'), { recursive: true });

const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));

cpSync(join(pkgDir('tesseract.js'), 'dist', 'worker.min.js'), join(out, 'worker.min.js'));

const core = pkgDir('tesseract.js-core');
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  cpSync(join(core, f), join(out, f));
}

for (const lang of ['spa', 'eng', 'por', 'fra', 'deu', 'ita', 'cat']) {
  const src = join(pkgDir(`@tesseract.js-data/${lang}`), '4.0.0_best_int', `${lang}.traineddata.gz`);
  if (existsSync(src)) cpSync(src, join(out, 'lang', `${lang}.traineddata.gz`));
  else console.warn(`[ocr] falta el modelo ${lang}`);
}
console.log('[ocr] motor y modelos copiados a public/ocr');
