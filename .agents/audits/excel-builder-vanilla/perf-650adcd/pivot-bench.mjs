import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const script = new URL(import.meta.url).pathname;
const library = new URL('../../../../packages/excel-builder-vanilla/dist/pivot.js', import.meta.url).href;
const modes = ['tall', 'wide'];
const samples = [];

if (process.argv[2] !== 'worker') {
  for (const mode of modes) {
    const times = [];
    const peaks = [];
    const baselines = [];
    for (let rep = 0; rep < 4; rep++) {
      const child = spawn(process.execPath, [script, 'worker', library, mode], { stdio: ['ignore', 'pipe', 'inherit'] });
      let output = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        output += chunk;
      });
      let peak = 0;
      const sample = setInterval(() => {
        try {
          const status = readFileSync(`/proc/${child.pid}/status`, 'utf8');
          const match = status.match(/^VmRSS:\s+(\d+) kB/m);
          if (match) {
            peak = Math.max(peak, Number(match[1]));
          }
        } catch {}
      }, 1);
      const exitCode = await new Promise(resolve => child.on('close', resolve));
      clearInterval(sample);
      if (exitCode !== 0) {
        throw new Error(`${mode} worker exited ${exitCode}: ${output}`);
      }
      const result = JSON.parse(output.trim());
      if (rep > 0) {
        times.push(result.elapsedMs);
        peaks.push(peak);
        baselines.push(result.baselineRssKB);
      }
      if (rep === 0) {
        samples.push({ mode, warmup: result });
      } else {
        samples.push({ mode, rep, result });
      }
    }
    console.log(
      JSON.stringify({
        mode,
        measuredMs: times,
        medianMs: median(times),
        sampledPeakRssKB: peaks,
        medianPeakRssKB: median(peaks),
        medianBaselineRssKB: median(baselines),
      }),
    );
  }
  console.error(JSON.stringify(samples));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

if (process.argv[2] === 'worker') {
  const { createPivotWorkbook } = await import(process.argv[3]);
  const mode = process.argv[4];
  const source = makeSource(mode);
  global.gc?.();
  const baselineRssKB = Math.round(process.memoryUsage().rss / 1024);
  const options = {
    source,
    rowFields: ['Row'],
    columnFields: [mode === 'tall' ? 'Group' : 'Column'],
    values: [{ field: 'Amount', aggregator: 'sum' }],
  };
  const start = performance.now();
  const workbook = createPivotWorkbook(options);
  const elapsedMs = performance.now() - start;
  const summary = workbook.worksheets.find(sheet => sheet.name === 'Pivot Summary');
  const summaryGrandTotal = summary.data.at(-1)?.at(-1);
  const dimensions = {
    sourceRows: source.rows.length,
    sourceColumns: source.columns.length,
    distinctRowKeys: new Set(source.rows.map(row => row[0])).size,
    distinctColumnKeys: new Set(source.rows.map(row => row[1])).size,
    summaryRows: summary.data.length,
    summaryColumns: Math.max(...summary.data.map(row => row.length)),
    populatedSummaryCells: summary.data.reduce((n, row) => n + row.filter(cell => cell != null).length, 0),
    sourceTotal: source.rows.reduce((n, row) => n + row[2], 0),
    summaryGrandTotal,
  };
  const expected = mode === 'tall' ? { summaryRows: 2003, summaryColumns: 22 } : { summaryRows: 2003, summaryColumns: 2002 };
  if (
    dimensions.sourceRows !== 4000 ||
    dimensions.distinctRowKeys !== 2000 ||
    dimensions.distinctColumnKeys !== (mode === 'tall' ? 20 : 2000) ||
    dimensions.summaryRows !== expected.summaryRows ||
    dimensions.summaryColumns !== expected.summaryColumns ||
    dimensions.sourceTotal !== 4000 ||
    summaryGrandTotal !== 4000
  ) {
    throw new Error(`Unexpected dimensions or total: ${JSON.stringify(dimensions)}`);
  }
  console.log(JSON.stringify({ mode, elapsedMs, baselineRssKB, dimensions }));
}

function makeSource(mode) {
  const rows = [];
  for (let i = 0; i < 2000; i++) {
    for (let repeat = 0; repeat < 2; repeat++) {
      if (mode === 'tall') {
        // Sparse diagonal: each Row occurs with one Group; both dimensions are populated.
        rows.push([`R${i}`, `G${i % 20}`, 1]);
      } else {
        // Pair each row with its own distinct column.
        rows.push([`R${i}`, `C${i}`, 1]);
      }
    }
  }
  return { columns: mode === 'tall' ? ['Row', 'Group', 'Amount'] : ['Row', 'Column', 'Amount'], rows };
}
