# PivotTable plugin

```ts
import { downloadExcelFile } from 'excel-builder-vanilla';
import { createPivotWorkbook } from 'excel-builder-vanilla/pivot';

const workbook = createPivotWorkbook({
  rowField: 'Region',
  valueField: 'Sales',
  rows: [
    ['West', 120],
    ['East', 90],
    ['West', 180],
  ],
});

await downloadExcelFile(workbook, 'Sales-by-region.xlsx');
```

The plugin generates the **Pivot Summary** and **Source Data** sheets together, and the workbook opens on **Pivot Summary**. It accepts one text row field and one numeric field with a sum. Use distinct headers, nonempty labels, and finite numbers. Labels that differ only by case in the same dataset and text containing an Excel escape sequence such as `_x0041_` are rejected. Text is limited to 32,767 UTF-16 code units, including the generated value caption. The initial summary groups labels in first-seen order. The workbook includes both the displayed summary and the source data cache. Edit values within the existing source range in the spreadsheet application and refresh the PivotTable to update its totals.

Pass the complete dataset to the factory and call it again when the input changes. The factory builds the cache and summary once from the supplied rows. The generated source and summary rows are frozen, so JavaScript cannot edit them in place, and export rejects replacing their `data` arrays or renaming the sheets. Set `sourceSheetName` when creating the workbook to choose the source sheet name. Use `createExcelFile` or `createExcelFileStream` for other export destinations. Applications can also dynamically import `excel-builder-vanilla/pivot` to defer loading the plugin until needed.

The default source sheet name is `Source Data`. Each export captures the generated sheets' names when it begins.
