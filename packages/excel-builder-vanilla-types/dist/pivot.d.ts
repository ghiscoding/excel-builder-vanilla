import { Workbook } from "./index.js";
export interface PivotWorkbookOptions {
	/** Name of the worksheet used as the PivotTable refresh source. Defaults to Source Data. */
	sourceSheetName?: string;
	/** Source column header for the text labels. */
	rowField: string;
	/** Source column header for the numeric values to sum. */
	valueField: string;
	/** Source rows in worksheet order. Labels must be nonempty and values finite. */
	rows: ReadonlyArray<readonly [label: string, value: number]>;
}
/**
 * Creates a workbook containing one PivotTable with a text row field and a numeric sum.
 * Supply the complete source data here. Recreate the workbook when the input changes.
 */
export declare function createPivotWorkbook(options: PivotWorkbookOptions): Workbook;