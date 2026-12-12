# PR #247: independent production-consumer and performance audit

Compared PR head `7516ff5` to base `3bfada4`. The experimental API break is accepted for this review. Read [the earlier audit](../PR-247.md); no `PR-272.md` was present in the checkout. No production code, generated declarations, or snapshots changed in this audit.

## What ships

The base already shipped an optional Pivot entry. The relevant comparison is the same app at both revisions, not the sum of all JavaScript files in the package. Last run, bytes (raw JS / gzip level 9):

| Output | Base | Head | Gzip delta |
| --- | ---: | ---: | ---: |
| Library: core | 68,298 / 17,371 | 68,333 / 17,377 | +6 |
| Library: Pivot | 7,694 / 2,859 | 37,387 / 11,771 | +8,912 |
| App: root import only | 49,578 / 16,503 | 49,602 / 16,513 | **+10** |
| App: static root + Pivot | 56,243 / 18,548 | 79,714 / 26,235 | +7,687 |
| App: lazy Pivot, initial chunk | 51,411 / 17,278 | 51,435 / 17,289 | +11 |
| App: lazy Pivot, on-demand chunk | 6,688 / 2,556 | 30,044 / 10,522 | +7,966 |

The module graph contained **no Pivot implementation** in the root-only app, either library core chunk, or either lazy initial chunk. The static head app costs 9,722 gzip bytes more than its core-only counterpart. The bigger Pivot file is part of the installed package, not automatically part of the browser download. Measurements exclude source maps and declarations; they are not npm tarball measurements. Compressed sizes varied by up to two bytes between runs.

**Isolation passes; literal zero growth does not.** The only changed runtime code reachable from the root is the null/undefined branch in [Worksheet](../../../../packages/excel-builder-vanilla/src/Excel/Worksheet.ts#L285). It fixes an observable worksheet behavior independently of Pivot. If the requirement is zero core change from this PR, separate that fix as an explicit prerequisite rather than dropping blank handling or moving Pivot logic into core.

## Findings, by priority

1. **Correctness / DRY: worksheet-source blanks can disagree with the saved cache.** A typed worksheet cell `{ value: null }` is legal. With headers `Label, Amount` and one data row `[{ value: null }, 1]`, the exported source `A2` references the shared string `"null"`, but the cache definition contains `<m/>`. Both came from the same XLSX. [Worksheet](../../../../packages/excel-builder-vanilla/src/Excel/Worksheet.ts#L285) tests for missing values before unwrapping; [Pivot](../../../../packages/excel-builder-vanilla/src/pivot.ts#L198) tests after unwrapping. A refresh reads a different grouping key from the saved one. Fix before sign-off: decide the wrapped-blank behavior, assert source/cache parity for this case, and cover explicit worksheet types in parity tests. If preserving core bytes is mandatory, match the worksheet's exported semantics on the plugin side. Do not expose a new core API merely to share a few lines.
2. **Scaling: sparse input can still create an enormous dense summary.** [The renderer](../../../../packages/excel-builder-vanilla/src/pivot.ts#L1161) fills `height * width` slots and then visits row/column intersections synchronously. A diagonal workload with one row/column label per record, one Sum, default totals, produced 10,506 / 252,506 / 1,005,006 summary slots from just 100 / 500 / 1,000 records. Median creation was 2 / 29 / 84 ms (one warmup, three runs per size, no export). A 10,000-record diagonal projects to about 100 million slots; **not run**. Individual Excel row/column limits do not bound their product to a practical size. Document this before recommending interactive high-cardinality pivots; evaluate a preflight cell budget or sparse rendering separately. Do not skip unobserved intersections unconditionally: running totals and percentages can display values there.
3. **Runtime: common-case setup regressed more than ZIP export.** On the equivalent single-group-field Sum case (50,000 rows, 100 labels, 100,000 input cells), construction took 7 -> 27 ms, export including ZIP took 249 -> 257 ms, and total took 252 -> 283 ms (independent medians). A second measurement of that workload was 5 -> 25 ms construction and 257 -> 277 ms total. Output size: 561,134 -> 561,148 bytes. Both revisions produced the correct grand total and exported cache record count. The general [accumulator](../../../../packages/excel-builder-vanilla/src/pivot.ts#L832) maintains five numeric statistics per configured value at every pair of axis prefixes, even for one Sum or repeated measures on the same field. Profile aggregation by distinct source field before adding a second, legacy fast path. No evidence that this cost reaches core-only users.
4. **Keep the useful sharing.** Row and column axes already share [line construction](../../../../packages/excel-builder-vanilla/src/pivot.ts#L942), [axis XML](../../../../packages/excel-builder-vanilla/src/pivot.ts#L1473), and [item ordering](../../../../packages/excel-builder-vanilla/src/pivot.ts#L718). The plugin imports workbook, XML and escaping helpers from the existing core entry. Splitting the file without changing imports or features is not a size optimization. Another bounded improvement for large axes: emit [axis item XML](../../../../packages/excel-builder-vanilla/src/pivot.ts#L1459) incrementally instead of concatenating an entire axis before yielding it. That is a peak-allocation recommendation, not a measured memory saving.

## Reproduction and limits

From the repository root with locked dependencies installed, run `node .agents/audits/pivot-plugin/7516ff5/measure.mjs`. The [measurement script](./measure.mjs) builds archived package sources with each revision's own production config, builds minified Vite apps through real package exports with `fflate` bundled, inspects chunk module membership, and removes its temporary files. Environment: Windows x64, i7-12800H, Node 24.22.3, pnpm 11.29.0, Vite 8.4.1.

For the like-for-like benchmark: one full-workload warmup, five measured repetitions per revision; same input, ZIP level 6, grand-total and ZIP/XML assertions outside timing. Durations are local wall-clock observations, not CI thresholds. The diagonal case measures synchronous creation only. No isolated heap, streaming latency, browser responsiveness, or desktop Excel/LibreOffice refresh measurement was performed.

- `pnpm exec vitest run --config vitest/vitest.config.mts pivot.spec.ts Worksheet.spec.ts`: passed, 65 tests.
- `pnpm exec vitest run --config vitest/vitest.browser.config.mts excel-export.browser.spec.ts`: passed, 23 tests.
- `pnpm exec tsc --noEmit -p packages/excel-builder-vanilla/tsconfig.json`: passed.
