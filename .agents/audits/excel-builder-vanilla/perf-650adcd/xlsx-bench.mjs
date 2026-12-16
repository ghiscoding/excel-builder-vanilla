import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createExcelFile, createExcelFileStream, Workbook } from '../../../../packages/excel-builder-vanilla/dist/index.js';
import { unzipSync } from '../../../../packages/excel-builder-vanilla/node_modules/fflate/esm/browser.js';

const zipOptions = { level: 6 };
function makeWorkbook(rows) {
  const wb = new Workbook();
  const sheet = wb.createWorksheet({ name: 'Data' });
  const data = Array.from({ length: rows }, (_, r) =>
    Array.from({ length: 20 }, (_, c) => (c % 2 ? (r * 17 + c) % 100000 : `group-${(r + c) % 128}`)),
  );
  sheet.setData(data);
  wb.addWorksheet(sheet);
  return wb;
}

async function collect(stream) {
  const chunks = [];
  let first;
  const start = performance.now();
  for await (const chunk of stream) {
    if (first === undefined) {
      first = performance.now() - start;
    }
    chunks.push(chunk);
  }
  const size = chunks.reduce((n, x) => n + x.length, 0);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  return { bytes, firstChunkMs: first };
}
function verify(a, b) {
  const za = unzipSync(a),
    zb = unzipSync(b);
  const paths = Object.keys(za).sort();
  if (paths.join('|') !== Object.keys(zb).sort().join('|')) {
    throw new Error('ZIP entry path mismatch');
  }
  for (const p of paths) {
    const x = za[p],
      y = zb[p];
    if (x.length !== y.length || x.some((v, i) => v !== y[i])) {
      throw new Error(`entry mismatch ${p}`);
    }
  }
  return { entries: paths.length, sheetXmlBytes: za['xl/worksheets/sheet1.xml'].length };
}
for (const cellCount of [100000, 500000]) {
  const rows = cellCount / 20;
  console.log(`workload=${cellCount} cells rows=${rows} cols=20`);
  const wb = makeWorkbook(rows);
  // Warmup uses the same data shape and compression configuration.
  await createExcelFile(wb, 'Uint8Array', { zipOptions });
  await collect(createExcelFileStream(wb, { zipOptions, chunkSize: 65536 }));
  const normal = [],
    streaming = [];
  for (let rep = 1; rep <= 3; rep++) {
    const delay = monitorEventLoopDelay({ resolution: 10 });
    delay.enable();
    let t = performance.now();
    const bytes = await createExcelFile(wb, 'Uint8Array', { zipOptions });
    const normalMs = performance.now() - t;
    const normalDelay = delay.max / 1e6;
    delay.disable();
    const rssAfterNormal = process.memoryUsage().rss;
    const streamDelay = monitorEventLoopDelay({ resolution: 10 });
    streamDelay.enable();
    t = performance.now();
    const result = await collect(createExcelFileStream(wb, { zipOptions, chunkSize: 65536 }));
    const streamingMs = performance.now() - t;
    const streamMaxDelay = streamDelay.max / 1e6;
    streamDelay.disable();
    const verifyInfo = verify(bytes, result.bytes);
    normal.push({
      ms: +normalMs.toFixed(1),
      bytes: bytes.length,
      maxEventLoopDelayMs: +normalDelay.toFixed(1),
      rssMiB: +(rssAfterNormal / 1048576).toFixed(1),
    });
    streaming.push({
      ms: +streamingMs.toFixed(1),
      firstChunkMs: +result.firstChunkMs.toFixed(1),
      bytes: result.bytes.length,
      maxEventLoopDelayMs: +streamMaxDelay.toFixed(1),
    });
    console.log(JSON.stringify({ rep, normal: normal.at(-1), streaming: streaming.at(-1), parity: verifyInfo }));
  }
  const median = xs => [...xs].sort((a, b) => a - b)[1];
  console.log(
    JSON.stringify({
      summary: cellCount,
      medianNormalMs: median(normal.map(x => x.ms)),
      medianStreamingMs: median(streaming.map(x => x.ms)),
      medianFirstChunkMs: median(streaming.map(x => x.firstChunkMs)),
      zipBytes: normal[0].bytes,
      maxRssMiB: Math.max(...normal.map(x => x.rssMiB)),
    }),
  );
}
