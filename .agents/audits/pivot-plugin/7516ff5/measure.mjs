import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

// Run from the repository root with its locked dependencies installed.
const pkg = 'packages/excel-builder-vanilla';
const require = createRequire(resolve(pkg, 'package.json'));
const { build } = await import(pathToFileURL(require.resolve('vite')));
const { unzipSync, strFromU8 } = require('fflate');
const scratch = mkdtempSync(join(resolve(pkg), '.audit-'));
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
const bytes = code => [Buffer.byteLength(code), gzipSync(code, { level: 9 }).length];

try {
  for (const rev of ['3bfada4', '7516ff5']) {
    const root = join(scratch, rev, pkg);
    const files = unzipSync(execFileSync('git', ['archive', '--format=zip', rev, pkg], { maxBuffer: 32 << 20 }));
    for (const [path, content] of Object.entries(files)) {
      if (!path.endsWith('/')) {
        const target = join(scratch, rev, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
      }
    }
    const config = { root, logLevel: 'error' };
    const [library] = await build({ ...config, configFile: join(root, 'vite.config.mts') });
    for (const chunk of library.output.filter(entry => entry.type === 'chunk')) {
      const pivot = Object.keys(chunk.modules).some(id => id.endsWith('/pivot.ts'));
      console.log(rev, chunk.fileName, bytes(chunk.code), { pivot });
      assert.equal(pivot, chunk.name === 'pivot');
    }
    for (const [label, extra] of [
      ['core', ''],
      ['static', "import { createPivotWorkbook } from 'excel-builder-vanilla/pivot'; globalThis.pivot = createPivotWorkbook;"],
      ['lazy', "globalThis.loadPivot = () => import('excel-builder-vanilla/pivot');"],
    ]) {
      const input = join(root, 'app.js');
      writeFileSync(input, `import { createExcelFile, createWorkbook } from 'excel-builder-vanilla';
globalThis.save = () => createExcelFile(createWorkbook());\n${extra}`);
      const output = await build({
        ...config,
        configFile: false,
        build: { write: false, rollupOptions: { input } },
      });
      for (const chunk of output.output.filter(entry => entry.type === 'chunk')) {
        const pivot = Object.keys(chunk.modules).some(id => id.endsWith('/dist/pivot.js'));
        console.log(rev, label, chunk.name, bytes(chunk.code), { pivot });
        assert.equal(pivot, label === 'static' || (label === 'lazy' && chunk.isDynamicEntry));
      }
    }

    const { createExcelFile, Worksheet } = await import(pathToFileURL(join(root, 'dist', 'index.js')));
    const { createPivotWorkbook } = await import(pathToFileURL(join(root, 'dist', 'pivot.js')));
    const rows = Array.from({ length: 50_000 }, (_, i) => [`Group ${i % 100}`, (i % 17) + 1]);
    const totals = rows.reduce((total, [, n]) => total + n, 0);
    const times = [];
    for (let i = 0; i < 6; i++) {
      const start = performance.now();
      const wb = createPivotWorkbook(rev === '3bfada4' ? { rowField: 'Group', valueField: 'Amount', rows } : {
        source: { columns: ['Group', 'Amount'], rows }, rowFields: ['Group'], values: [{ field: 'Amount' }],
      });
      const created = performance.now();
      const xlsx = await createExcelFile(wb, 'Uint8Array', { zipOptions: { level: 6 } });
      const finished = performance.now();
      assert.equal(wb.worksheets[0].data.at(-1)[1], totals);
      const zip = unzipSync(xlsx);
      assert.match(strFromU8(zip['xl/pivotCache/pivotCacheRecords1.xml']), /count="50000"/);
      assert.match(strFromU8(zip['xl/worksheets/sheet1.xml']), new RegExp(`<v>${totals}</v>`));
      if (i > 0) {
        times.push([created - start, finished - created, finished - start, xlsx.length]);
      }
    }
    console.log(rev, 'create/export/total ms, XLSX bytes', times[0].map((_, j) => Math.round(median(times.map(t => t[j])))));
    if (rev === '7516ff5') {
      const worksheet = new Worksheet({ name: 'Data' });
      worksheet.setData([['Label', 'Amount'], [{ value: null }, 1]]);
      const wb = createPivotWorkbook({ source: { worksheet }, rowFields: ['Label'], values: [{ field: 'Amount' }] });
      const parts = unzipSync(await createExcelFile(wb, 'Uint8Array'));
      const part = name => strFromU8(parts[`xl/${name}.xml`]);
      const sourceIndex = /<c[^>]*r="A2"[^>]*><v>(\d+)<\/v>/.exec(part('worksheets/sheet2'))?.[1];
      assert.notEqual(sourceIndex, undefined);
      const strings = [...part('sharedStrings').matchAll(/<si><t[^>]*>(.*?)<\/t><\/si>/gs)];
      assert.equal(strings[Number(sourceIndex)][1], 'null');
      assert.match(part('pivotCache/pivotCacheDefinition1'), /<m\/>/);
      console.log('Wrapped null: worksheet A2 is shared string "null"; Pivot cache item is missing.');
      for (const n of [100, 500, 1000]) {
        const source = { columns: ['R', 'C', 'V'], rows: Array.from({ length: n }, (_, i) => [i, i, 1]) };
        const samples = [];
        for (let i = 0; i < 4; i++) {
          const start = performance.now();
          const wb = createPivotWorkbook({ source, rowFields: ['R'], columnFields: ['C'], values: [{ field: 'V' }] });
          const duration = performance.now() - start;
          const grid = wb.worksheets[0].data;
          assert.equal(grid.at(-1).at(-1), n);
          if (i > 0) {
            samples.push(duration);
          }
          if (i === 3) {
            console.log(rev, 'diagonal records/summary slots/create ms', n, grid.length * grid[0].length, Math.round(median(samples)));
          }
        }
      }
    }
  }
} finally {
  rmSync(scratch, { recursive: true });
}
