# Pivot plugin PR readiness

Reviewed the working tree on feat/pivot after the first audit fixes. Hold the PR for the following reproducible issues.

| Location | Reproduction and impact |
| --- | --- |
| src/pivot.ts, line 103 | Lowercasing accepts both STRASSE and Straße and both Greek σ and ς. Each two-row fixture held values 1 and 2. The writer saved two groups, while LibreOffice displayed one group totaling 3 on open and refresh. Cover Unicode case folding with reader fixtures. |
| src/pivot.ts, line 192 | Delete the numeric cell with `delete workbook.worksheets[0].data[1][1]`. The array keeps its length and the inner some callback skips the hole. Export succeeds with a shared string in the source cell and the original numeric value in the cache. Compare each expected cell against its actual value. |
| src/pivot.ts, line 201 | Start a Node stream with a West sale of 10. After awaiting the first chunk, set the summary's B2 to 100 and drain the stream. The emitted worksheet contains 100 and the pivot retains the sale of 10. Preflight checks cannot protect live worksheet arrays during incremental serialization. Export the validated snapshot or enforce immutability while streaming. |
| packages/demo/src/examples/example20.html | The repository-wide Biome format check reports this template as its sole error. Format the file and rerun the check. |

345 unit tests passed with coverage and 26 Chromium tests passed. The demo type check and production build passed. The package lint command completed with warnings. Direct desktop Excel validation remains outstanding. The review produced no implementation changes.
