# PivotTable prototype audit

Reviewed the working tree on feat/pivot at base revision 3cf95ee. Scope included the optional library entry, declaration packaging, demo export, normal and streaming writers, and desktop-reader behavior. The audit made no implementation changes.

## Findings

1. **High — literal labels can silently merge.** With rows [["_x0041_", 1], ["A", 2]], the writer saves two groups. LibreOffice Calc interprets both labels as A and displays a single total of 3 on open and after refresh. XML delimiter escaping in pivot.ts does not preserve literal SpreadsheetML escape sequences. Preserve the literal text consistently in both worksheet strings and pivot metadata, or reject ambiguous input in the prototype. Cover source cells, group captions, and refresh in a regression test.
2. **Medium — the saved grouping and the reader can disagree on case.** For West, WEST, and west with values 1, 2, and 4, the exact-text Map saves three groups. Calc shows West with a total of 7 on open and after refresh. Establish and test a supported grouping rule or reject ambiguous variants. Simply lowercasing all labels requires a decision about locale and which spelling to display.
3. **Medium — renaming the source sheet leaves a broken source reference.** Rename the first worksheet to Transactions before exporting. The workbook registers Transactions but the cache still points to Source Data. Changing its sales value from 10 to 20 also leaves 10 in the saved cache. The factory documents rebuilding for data changes, but the ordinary Workbook it returns permits both operations. Resolve the sheet name at export and either synchronize source edits or explicitly guard unsupported edits.
4. **Medium — text validation accepts values beyond Excel's worksheet limit.** A 32,768-character ASCII label passes validation and is written to a cell. Excel documents a maximum of 32,767 characters per cell. Check labels, headers, and generated captions at their applicable boundaries. Calc accepted the long label in this audit. Excel's behavior on this fixture was not tested. [Excel specifications and limits](https://support.microsoft.com/en-us/excel/excel-specifications-and-limits)

## Verification

- Ran the full unit suite including the library/companion declaration compatibility test (341 passed) and the Chromium suite including the demo download (26 passed).
- Generated edge-case XLSX files with the built plugin and normal exporter. Opened each in headless LibreOffice Calc and refreshed the native PivotTable through its UNO API. The control dataset West 1, West 2, East 4 produced West 3, East 4 and a grand total of 7 on open and refresh.
- Compared emitted worksheet data, workbook metadata and cache XML after editing the public workbook in JavaScript. The renamed sheet and stale-cache mismatch were present in the exported parts.
- Compared the existing built root JavaScript to the pre-plugin build recorded during the prototype. The artifacts were byte-identical. The separate pivot entry and paired declaration files are exposed through the package export maps.
- Direct Microsoft Excel open, refresh and save/reopen behavior remains unverified. Keep the experimental designation pending the data-fidelity fixes and an Excel round-trip.
