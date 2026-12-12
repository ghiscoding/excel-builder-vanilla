# PivotTable plugin

The optional `excel-builder-vanilla/pivot` entry creates a workbook containing one native, refreshable Excel PivotTable, its source worksheet, and a precomputed summary so the values are visible before any refresh. Import it statically or with `await import('excel-builder-vanilla/pivot')` to load it only when needed; it is not part of the main entry.

## Multi-field PivotTable

```ts
import { downloadExcelFile } from 'excel-builder-vanilla';
import { createPivotWorkbook } from 'excel-builder-vanilla/pivot';

const workbook = createPivotWorkbook({
  source: {
    columns: ['Region', 'Country', 'Channel', 'Order Id', 'Order Date', 'Amount'],
    rows: [
      ['West', 'USA', 'Web', 'A1', new Date(2024, 0, 15), 100],
      ['West', 'Canada', 'Store', 'A2', new Date(2024, 1, 15), 50],
      ['East', 'Japan', 'Web', 'A3', new Date(2025, 1, 12), 70],
    ],
  },
  sourceSheetName: 'Source Data',
  summarySheetName: 'Pivot',
  rowFields: ['Region', 'Country'],
  columnFields: [{ field: 'Order Date', groupBy: ['years'] }],
  filterFields: [{ field: 'Channel' }],
  values: [
    { field: 'Amount', aggregator: 'sum', caption: 'Sum of Amount', numberFormat: '"$"#,##0' },
    { field: 'Order Id', aggregator: 'count' },
  ],
  layout: 'compact',
  subtotals: 'bottom',
  grandTotals: { rows: true, columns: true },
});

await downloadExcelFile(workbook, 'Sales.xlsx');
```

Fields are referenced by header name (case-insensitive). Source cells can be strings, numbers, booleans, `Date` objects, or blanks (`null`, `undefined`, or `''`). A cell can also be wrapped as `{ value, metadata: { type: 'date' } }`; a numeric value there is a Unix timestamp in milliseconds (interpreted as UTC unless the source worksheet sets a date offset), not an Excel serial number.

## Options

| Option | Description |
| --- | --- |
| `source` | `{ columns, rows }` written to a generated source sheet, or `{ worksheet, range? }` to use a worksheet you created (for example `range: 'B2:F120'`; the first range row holds the headers). |
| `sourceSheetName` | Generated source sheet name. Defaults to `Source Data`. Not allowed with a worksheet source. |
| `summarySheetName` | PivotTable sheet name. Defaults to `Pivot Summary`. |
| `rowFields`, `columnFields` | Field names or `{ field, sort?, groupBy? }`, outermost first. `sort` is `'ascending'` or `'descending'`; the default is first-seen order. |
| `filterFields` | Report filters: names or `{ field, selectedItems? }`. Use `null` to select blank items. |
| `values` | One or more `{ field, aggregator?, caption?, numberFormat?, showDataAs? }`. `numberFormat` is an Excel format code such as `'"$"#,##0'` or `'0.0%'`. |
| `valuesAxis` | Places the "Σ Values" field on `'columns'` (default) or `'rows'` when there are several values. |
| `layout` | `'compact'` (default), `'outline'`, or `'tabular'`. |
| `subtotals` | `'top'` (default), `'bottom'`, or `'none'`. The tabular layout always shows subtotals at the bottom. |
| `grandTotals` | `{ rows, columns }`, both `true` by default. `rows` is the Grand Total row at the bottom; `columns` is the Grand Total column on the right. Excel's ribbon labels these the other way around. |
| `blankLabel` | Label for blank items. Defaults to `(blank)`. |
| `activeSheet` | Sheet the workbook opens on, resolved by name at export. Defaults to the summary sheet. |
| `refreshOnLoad` | Asks Excel to refresh the PivotTable when the file opens. Defaults to `false`. |

### Aggregators

| `aggregator` | Excel function | Source values |
| --- | --- | --- |
| `sum` (default) | Sum | Numbers, dates, or blanks |
| `count` | Count (nonblank cells) | Any |
| `average` | Average | Numbers, dates, or blanks |
| `min` / `max` | Min / Max | Numbers, dates, or blanks |
| `countNums` | Count Numbers | Any |

### Date grouping

`groupBy` accepts `'years'`, `'quarters'`, `'months'`, and `'days'` and creates Excel's own date groups, always arranged from years to days. The field must contain only dates. A single period such as `['months']` combines the same month across years, as in Excel.

### Show Values As

`showDataAs` accepts `'percentOfTotal'`, `'percentOfRow'`, `'percentOfColumn'`, `{ type: 'runningTotal', baseField }`, and `{ type: 'difference', baseField, baseItem }` where `baseItem` is `'previous'`, `'next'`, or `{ value }`. The base field must be an ungrouped row or column field. Percentages use the `0.00%` format unless `numberFormat` is set.

## Composing with other worksheets

The returned workbook accepts additional worksheets. Add them with `addWorksheet()` and reorder `workbook.worksheets` as needed; the workbook still opens on the summary sheet unless `activeSheet` names another one.

```ts
const cover = workbook.createWorksheet({ name: 'Cover' });
cover.setData([['Sales report']]);
workbook.addWorksheet(cover);
workbook.worksheets.unshift(workbook.worksheets.pop()!); // move the cover first
```

The generated sheet names are fixed at creation. Export rejects renaming, removing, or replacing the data of the generated source and summary sheets, and it rejects a worksheet source whose cells changed after creation. Generated rows and their formatted cell objects are frozen. Create a new pivot workbook when the input changes. Unstyled date cells in a worksheet source are exported with a short date format so Excel recognizes them as dates; your worksheet data is not modified. As in other worksheets, a numeric cell with `metadata.type: 'date'` is a Unix timestamp in milliseconds, not an Excel serial number.

## Rules and limitations

- Requires Excel 2007 or later (`.xlsx`).
- Version 5.5 replaced the `{ rowField, valueField, rows }` options. Use `{ source: { columns: [rowField, valueField], rows }, rowFields: [rowField], values: [{ field: valueField }] }` instead.
- `distinctCount` is not supported because it requires the Excel Data Model.
- Each field can appear only once across rows, columns, and filters. A field used on an axis can also be a value field.
- Headers must be distinct, ignoring case. Labels that differ only by case in a row, column, or filter field are rejected because Excel merges them on refresh.
- Text containing control characters or Excel escape sequences such as `_x0041_` is rejected. Text is limited to 32,767 UTF-16 code units.
- Numbers must be finite, and dates must fall between 1900 and 9999. Numeric aggregators reject fields that contain text or booleans.
- Export throws a `RangeError` when a Sum or Average, or a running total, difference, or other displayed value, exceeds the numeric range.
- Precomputed cells match Excel's English captions (`Row Labels`, `Grand Total`, `Qtr1`, `Jan`, and so on). Excel replaces them with localized captions on refresh.
- When an average has no numbers or a percentage has a zero total, the precomputed cell is blank, while Excel displays `#DIV/0!` after a refresh.
