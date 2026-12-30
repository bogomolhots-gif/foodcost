import { readFileSync } from 'node:fs'

const installed = path => readFileSync(new URL('../node_modules/' + path, import.meta.url), 'utf8').trim()

// Keep upstream license texts beside the public worker, models and QR code.
// Build against the installed package versions rather than the version ranges.
export function stockNotices() {
  const versions = ['qrcode.react', 'jsqr', 'tesseract.js', 'tesseract.js-core',
    '@tesseract.js-data/rus', '@tesseract.js-data/eng'].map(name => {
    const pkg = JSON.parse(installed(name + '/package.json'))
    return [pkg.name, pkg.version, pkg.license].join(' · ')
  })
  return [
    'Food Cost · QR and OCR notices',
    versions.join('\n'),
    'qrcode.react\n' + installed('qrcode.react/LICENSE'),
    'QR Code generator library (TypeScript)\nCopyright (c) Project Nayuki.\nSPDX-License-Identifier: MIT',
    'Tesseract.js model packages @tesseract.js-data/rus and @tesseract.js-data/eng\n' +
      'Author: Balearica. Contributors: Balearica, jeromewu. MIT.',
    'Tesseract.js browser and worker notices',
    installed('tesseract.js/dist/tesseract.min.js.LICENSE.txt'),
    installed('tesseract.js/dist/worker.min.js.LICENSE.txt'),
    // Bundled by the worker. They may not be installed as top-level
    // packages when npm omits optional native canvas dependencies.
    readFileSync(new URL('./worker-notices.txt', import.meta.url), 'utf8').trim(),
    'jsQR\n' + installed('jsqr/LICENSE'),
    'Tesseract.js\n' + installed('tesseract.js/LICENSE.md'),
    'Tesseract.js Core\n' + installed('tesseract.js-core/LICENSE'),
  ].join('\n\n') + '\n'
}
