import { Workbook, Worksheet } from "./index.js";
/** Value accepted in a PivotTable source cell. `null`, `undefined`, and `''` are blank cells. */
type PivotCellValue = string | number | boolean | Date | null | undefined;
/** Summary function applied to a value field. */
type PivotAggregator = 'sum' | 'count' | 'average' | 'min' | 'max' | 'countNums';
/** Date grouping periods. */
type PivotDateGrouping = 'years' | 'quarters' | 'months' | 'days';
/** Tabular source data written by the plugin to its own source worksheet. */
interface PivotTableSource {
	/** Header row. Each header names a PivotTable field and must be distinct, ignoring case. */
	columns: readonly string[];
	/** Data rows. Each row is read in column order; missing trailing cells are blank. */
	rows: ReadonlyArray<ReadonlyArray<PivotCellValue>>;
}
/** Existing worksheet used as the PivotTable source. Its first range row holds the headers. */
interface PivotWorksheetSource {
	/** Worksheet created by the caller. The plugin adds it to the generated workbook. */
	worksheet: Worksheet;
	/** Source range such as `A1:F120`. Defaults to every populated row and column starting at A1. */
	range?: string;
}
/** Row or column field. */
interface PivotAxisField {
	/** Source header name. */
	field: string;
	/** Item order. Defaults to first-seen order (chronological order for date groups). */
	sort?: 'ascending' | 'descending';
	/** Groups a date field into the listed periods, always arranged from years to days. */
	groupBy?: readonly PivotDateGrouping[];
}
/** Report filter (page) field. */
interface PivotFilterField {
	/** Source header name. */
	field: string;
	/** Items to keep. Use `null` for blank cells. Defaults to every item. */
	selectedItems?: readonly PivotCellValue[];
}
/** "Show Values As" calculation applied to a value field. */
type PivotShowDataAs = 'percentOfTotal' | 'percentOfRow' | 'percentOfColumn' | {
	type: 'difference';
	baseField: string;
	baseItem: 'previous' | 'next' | {
		value: PivotCellValue;
	};
} | {
	type: 'runningTotal';
	baseField: string;
};
/** Value (data) field. */
interface PivotValueField {
	/** Source header name. */
	field: string;
	/** Summary function. Defaults to `sum`. */
	aggregator?: PivotAggregator;
	/** Caption shown in the PivotTable. Defaults to Excel's caption, such as `Sum of Amount`. */
	caption?: string;
	/** Excel number format code such as `"$"#,##0` or `0.0%`. */
	numberFormat?: string;
	/** Optional "Show Values As" calculation. */
	showDataAs?: PivotShowDataAs;
}
/** Options for a PivotTable workbook built from any tabular source. */
interface PivotWorkbookOptions {
	/** Source data, or an existing worksheet and range. */
	source: PivotTableSource | PivotWorksheetSource;
	/** Name of the generated source worksheet. Defaults to Source Data. Not used with a worksheet source. */
	sourceSheetName?: string;
	/** Name of the worksheet holding the PivotTable. Defaults to Pivot Summary. */
	summarySheetName?: string;
	/** Row fields from outermost to innermost. */
	rowFields?: ReadonlyArray<string | PivotAxisField>;
	/** Column fields from outermost to innermost. */
	columnFields?: ReadonlyArray<string | PivotAxisField>;
	/** Report filter fields, listed from top to bottom. */
	filterFields?: ReadonlyArray<string | PivotFilterField>;
	/** One or more value fields. */
	values: readonly PivotValueField[];
	/** Axis of the "Σ Values" field when there is more than one value. Defaults to `columns`. */
	valuesAxis?: 'rows' | 'columns';
	/** Report layout. Defaults to `compact`. */
	layout?: 'compact' | 'outline' | 'tabular';
	/** Subtotal position. Defaults to `top`. The tabular layout always shows subtotals at the bottom. */
	subtotals?: 'top' | 'bottom' | 'none';
	/** `rows` shows the Grand Total row at the bottom; `columns` shows the Grand Total column at the right. Both default to `true`. */
	grandTotals?: {
		rows?: boolean;
		columns?: boolean;
	};
	/** Label displayed for blank items. Defaults to `(blank)`. */
	blankLabel?: string;
	/** Worksheet the workbook opens on, resolved by name when exporting. Defaults to the summary worksheet. */
	activeSheet?: string;
	/** Asks Excel to refresh the PivotTable when the file opens. Defaults to `false`. */
	refreshOnLoad?: boolean;
}
/**
 * Creates a workbook containing one native PivotTable, its source worksheet, and a precomputed summary.
 * Supply the complete source data here. Recreate the workbook when the input changes.
 */
export declare function createPivotWorkbook(options: PivotWorkbookOptions): Workbook;
export type { PivotAggregator, PivotAxisField, PivotCellValue, PivotDateGrouping, PivotFilterField, PivotShowDataAs, PivotTableSource, PivotValueField, PivotWorkbookOptions, PivotWorksheetSource };