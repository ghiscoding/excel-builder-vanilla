# Library performance audit · v5.5.0

Revision `650adcd7a6b4a3ca2fc0e78283fa1590700942bc`. Scope covers the library's XLSX export paths and optional PivotTable plugin. No runtime, API, dependency or declaration changes. A single revision cannot establish a regression against earlier releases.

## Priorities

Paths are relative to `packages/excel-builder-vanilla/src/`. Proposed savings are unmeasured.

### 1. Sparse PivotTables pay for the full summary rectangle

`pivot.ts:577–605, 1159–1163, 1209–1230` checks individual worksheet dimensions, allocates every row at full width, fills it with nulls and evaluates every data intersection for keyed rows. Missing pairs incur lookup work. The workbook retains the frozen grid. Later, `Excel/Worksheet.ts:284–294` visits every slot again and skips nulls. Construction occurs before streaming can start.

Group or filter high-cardinality fields before placing them on opposite axes. For an initial optimization, index observed aggregates by row and visit only populated columns for ordinary sums. Preserve frozen arrays, explicit nulls, ordering, subtotals, styles and grand totals. This could save lookup time but leaves dense storage and serialization scans. Running totals and differences can produce values at missing intersections. A sparse public representation or new rejection threshold would change behavior and needs separate agreement.

### 2. Pivot source indexes and temporary copies increase memory

`pivot.ts:388–393, 425–465, 525, 575, 821, 1336–1363` builds a key map per field. For array sources the last lookup occurs during option resolution. Clear those maps before aggregation for array sources only. Keep ordered items and record indexes for XML. Worksheet sources still need maps to detect edits on every export. Test high-cardinality identifiers, explicit base items, filters and repeat exports.

Worksheet sources also copy the selected rectangle, including padding, before validating headers. Read headers first and project one source row at a time during cache construction. Preserve missing cells, range offsets, date conversion and mutation detection. Check validation order for invalid inputs.

### 3. Complete-file export holds multiple representations

`Excel/Workbook.ts:510–527` joins each XML part and retains the file map. `factory.ts:33–42` makes a shallow map copy, encodes the parts and retains the byte arrays for ZIP creation. The shallow copy protects custom exporters and does not duplicate string contents by itself. For large files, write the stream directly to a sink when possible. For complete files, prototype encoding built-in entries as they arrive, retaining the original fallback for overridden `generateFiles()`. Measure peak process memory, pauses and total time. Preserve entry order, custom XML and error propagation.

### 4. Output chunk size does not bound all synchronous work

- `pivot.ts:1525–1535` builds every item tag for a field before yielding the first one. Compute the count from the order length and subtotal flag, then yield individual tags in order. Check filtered, blank and subtotal items against existing XML.
- `streaming.ts:99–117` and `utilities/zip.ts` convert a whole string entry to bytes before the 32 KiB compression loop. A large base64 image can delay cancellation and increase transient memory. Profile media separately before changing decoding. Verify byte equality, malformed input behavior and cancellation.
- `Excel/Worksheet.ts:662–682` batches complete rows. A wide row can exceed the XML batch target. Reducing the emitted byte limit cannot cap the time taken to serialize one row.

## Measurements

Linux x64, Intel Core i7-8750H, Node 24.16.0, Vite 8.4.1, fflate 0.8.3. Used locally installed dependencies and pnpm 11.17.0 with dependency verification disabled for the JS build because pinned pnpm 11.29.0 was unavailable on PATH. Small samples on a shared machine may include concurrent activity. No browser, Excel or LibreOffice validation.

### XLSX export

| Cells | Complete median | Stream median | First chunk median | ZIP bytes complete / stream |
| ---: | ---: | ---: | ---: | ---: |
| 100,000 | 403.6 ms | 706.7 ms | 2.4 ms | 424,850 / 425,471 |
| 500,000 | 1,420.2 ms | 1,697.0 ms | 2.8 ms | 2,114,069 / 2,118,024 |

5,000 and 25,000 rows × 20 columns alternating integers and 128 repeated strings. Level 6 compression, 64 KiB stream limit. One full warmup per path and three pairs per size, complete first, reusing the workbook in one process. Timed from export call to Uint8Array availability, including collecting and concatenating stream chunks. First chunk measured from consumption. Workbook creation and verification excluded. All eight unzipped entries matched byte for byte in each pair. No XML parser used.

At 500k cells streaming ranged from 1,034.5 to 4,307.1 ms versus 1,253.4 to 1,460.1 ms complete. Avoid a fixed speed ratio. Maximum observed event loop delays per run were 23.4–45.6 ms streaming and 72.1–104.8 ms complete at 10 ms monitoring resolution. Sampling can miss stalls. RSS samples in the log were taken after complete exports in a shared process with prior verification allocations. They cannot compare peak memory across modes.

### PivotTable construction

| Distinct column labels | Summary dimensions | Non-null cells | Median creation | Median sampled peak process RSS |
| ---: | ---: | ---: | ---: | ---: |
| 20 | 2,003 × 22 | 6,046 | 52.5 ms | 75.6 MiB |
| 2,000 | 2,003 × 2,002 | 10,006 | 575.5 ms | 160.8 MiB |

Both workloads use 4,000 rows × 3 fields, 2,000 row labels, two identical observations per pair and one sum. The wide case took about 11× as long with just 0.25% of summary slots populated. Column cardinality also changes cache construction and totals, so this comparison does not isolate the render loop.

One discarded process per case followed by three fresh Node processes. Timed only createPivotWorkbook. Verified dimensions and grand total of 4,000 afterward. No ZIP export in this test. Parent sampled Linux VmRSS every 1 ms throughout child lifetime including validation, so peaks may miss brief allocations and include runtime overhead. Median pre-construction process RSS was about 57.4 MiB in both cases.

## Reproduction

Run from repository root with installed dependencies. Scripts were formatted and paths made relative after collection. Raw samples are in [xlsx-results.txt](xlsx-results.txt) and [pivot-bench-results.txt](pivot-bench-results.txt). Save new results separately.

```sh
rtk proxy pnpm --filter excel-builder-vanilla exec vite build
rtk proxy node .agents/audits/excel-builder-vanilla/perf-650adcd/xlsx-bench.mjs
rtk proxy node .agents/audits/excel-builder-vanilla/perf-650adcd/pivot-bench.mjs
```
