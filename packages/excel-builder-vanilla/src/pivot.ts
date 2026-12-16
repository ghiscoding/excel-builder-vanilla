import {
  type ExcelColumnMetadata,
  htmlEscape,
  type RelationshipManager,
  Util,
  uniqueId,
  Workbook,
  type Worksheet,
  XMLDOM,
} from './index.js';
import type {
  PivotAggregator,
  PivotAxisField,
  PivotDateGrouping,
  PivotFilterField,
  PivotTableSource,
  PivotValueField,
  PivotWorkbookOptions,
  PivotWorksheetSource,
} from './pivot-interfaces.js';

const tablePart = 'pivotTables/pivotTable1.xml';
const cachePart = 'pivotCache/pivotCacheDefinition1.xml';
const recordsPart = 'pivotCache/pivotCacheRecords1.xml';
const cacheId = 1;
const ns = Util.schemas.spreadsheetml;
const relNs = Util.schemas.relationships;
const maxSheetRows = 1_048_576;
const maxSheetColumns = 16_384;
// Excel's reserved baseItem values for "(previous)" and "(next)".
const previousItem = 1_048_828;
const nextItem = 1_048_829;
const dateNumberFormatId = 14;
const percentNumberFormatId = 10;
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const leapMonthDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export type {
  PivotAggregator,
  PivotAxisField,
  PivotCellValue,
  PivotDateGrouping,
  PivotFilterField,
  PivotShowDataAs,
  PivotTableSource,
  PivotValueField,
  PivotWorkbookOptions,
  PivotWorksheetSource,
} from './pivot-interfaces.js';

const dateGroupOrder: PivotDateGrouping[] = ['years', 'quarters', 'months', 'days'];

type ItemKind = 'n' | 's' | 'b' | 'd' | 'm';
type SheetCell = string | number | boolean | null | ExcelColumnMetadata;

interface PivotItem {
  kind: ItemKind;
  /** Dates hold their Excel serial number. */
  value: string | number | boolean | null;
}

interface CacheField {
  name: string;
  items: PivotItem[];
  keys: Map<string, number>;
  /** Item index for each record. */
  records: Uint32Array;
  kinds: Set<ItemKind>;
  dateBounds?: [min: number, max: number];
  longText: boolean;
  enumerated: boolean;
  group?: { base: number; by: PivotDateGrouping; start: number; end: number };
  parent?: number;
  /** Item indexes in display order. */
  order?: number[];
  /** Display position for each item index. */
  positions?: Int32Array;
  sort?: 'ascending' | 'descending';
}

interface ValueSpec {
  field: number;
  aggregator: PivotAggregator;
  caption: string;
  styleId?: number;
  numFmtId?: number;
  showDataAs?: 'percentOfTotal' | 'percentOfRow' | 'percentOfCol' | 'difference' | 'runTotal';
  baseField?: number;
  baseItem?: number;
}

interface AxisLine {
  type?: 'default' | 'grand';
  r: number;
  x: number[];
  /** Aggregate key, or `null` for label-only lines. */
  key: string | null;
  data: number;
  labels: [position: number, value: SheetCell][];
}

type AxisNode = { position: number; key: string; children: AxisNode[] };

const aggregatorNames: Record<PivotAggregator, string> = {
  sum: 'Sum',
  count: 'Count',
  average: 'Average',
  min: 'Min',
  max: 'Max',
  countNums: 'Count',
};

function addPartRelationship(relations: RelationshipManager, type: string, target: string) {
  const id = uniqueId('rId');
  relations.relations[id] = { id, schema: `${relNs}/${type}`, object: { id, target } };
  return id;
}

function partRelationships(type: string, target: string) {
  return `${XMLDOM.declaration}<Relationships xmlns="${Util.schemas.relationshipPackage}"><Relationship Id="rId1" Type="${relNs}/${type}" Target="${target}"/></Relationships>`;
}

/** Text that the cache can store without XML escapes or characters that Excel rejects. */
function isStorableText(value: string) {
  return value.length <= 32767 && !/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(value) && !/_x[0-9a-f]{4}_/iu.test(value);
}

function isPivotText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && isStorableText(value);
}

function pivotLabelKey(value: string) {
  // Use each character's full case mappings to catch expansions such as ß to ss
  // and contextual variants such as final sigma. Keep dotless i distinct.
  return value
    .replace(/[^\p{ASCII}]/gu, character => (character === 'ı' ? character : character.toLowerCase().toUpperCase()))
    .toLowerCase();
}

function validateSheetName(name: unknown, kind: string, reserved: string[]): asserts name is string {
  if (
    !isPivotText(name) ||
    name.length > 31 ||
    /[\\/?*:[\]]/.test(name) ||
    name.startsWith("'") ||
    name.endsWith("'") ||
    reserved.includes(name.toLowerCase())
  ) {
    throw new Error(`Invalid PivotTable ${kind} worksheet name.`);
  }
}

function* chunkXml(fragments: Iterable<string>) {
  let chunk = '';
  for (const fragment of fragments) {
    chunk += fragment;
    if (chunk.length >= 32768) {
      yield chunk;
      chunk = '';
    }
  }
  if (chunk) {
    yield chunk;
  }
}

function serialToDate(serial: number) {
  return new Date(Math.round((serial - 25569) * 86_400_000));
}

function isoDate(serial: number) {
  return serialToDate(serial).toISOString().slice(0, 19);
}

function shortDate(serial: number) {
  const date = serialToDate(serial);
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`;
}

function frozenNumberCell(value: number, style: number | undefined, type?: 'number'): ExcelColumnMetadata {
  const metadata = type ? { style, type } : { style };
  return Object.freeze({ value, metadata: Object.freeze(metadata) });
}

function itemKey(kind: ItemKind, value: unknown) {
  return kind === 'm' ? 'm' : `${kind}${String(value)}`;
}

function needsDateStyle(raw: unknown) {
  if (raw instanceof Date) {
    return true;
  }
  const { metadata, value } = raw as ExcelColumnMetadata;
  return metadata?.style === undefined && (metadata?.type === 'date' || (!metadata?.type && value instanceof Date));
}

/** Converts a source cell to a cache item. Dates use the worksheet's local time offset when supplied. */
function toItem(raw: unknown, dateOffset?: number): PivotItem {
  let value = raw;
  let type: string | undefined;
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    type = (value as ExcelColumnMetadata).metadata?.type;
    value = (value as ExcelColumnMetadata).value;
  }
  if (type === 'formula') {
    throw new Error('Pivot worksheet sources cannot contain formulas.');
  }
  if (value === null || value === undefined || value === '') {
    return { kind: 'm', value: null };
  }
  if (type === 'date' || value instanceof Date) {
    const time = value instanceof Date ? value.getTime() : Number(value);
    const offset = dateOffset ?? (value instanceof Date ? value.getTimezoneOffset() * 60_000 : 0);
    const serial = 25569 + (time - offset) / 86_400_000;
    if (!Number.isFinite(serial) || serial < 1 || serial >= 2_958_466) {
      throw new RangeError('Pivot source dates must be valid dates between 1900 and 9999.');
    }
    return { kind: 'd', value: serial };
  }
  if (type === 'number' || (type === undefined && typeof value === 'number')) {
    if (!Number.isFinite(Number(value))) {
      throw new Error('Pivot source numbers must be finite.');
    }
    return { kind: 'n', value: Number(value) };
  }
  if (type === 'boolean' || (type === undefined && typeof value === 'boolean')) {
    return { kind: 'b', value: Boolean(value) };
  }
  if (type === undefined && typeof value !== 'string') {
    throw new TypeError('Pivot source cells must be strings, numbers, booleans, Dates, or null.');
  }
  const text = String(value);
  if (!isStorableText(text)) {
    throw new Error('Pivot source text must not contain control characters or Excel escape sequences such as _x0041_.');
  }
  return { kind: 's', value: text };
}

function columnNumber(letters: string) {
  let column = 0;
  for (const letter of letters.toUpperCase()) {
    column = column * 26 + letter.charCodeAt(0) - 64;
  }
  return column;
}

function parseRange(range: string) {
  const match = /^\$?([A-Z]{1,3})\$?(\d{1,7}):\$?([A-Z]{1,3})\$?(\d{1,7})$/i.exec(range.trim());
  const bounds = match && {
    left: columnNumber(match[1]),
    top: Number(match[2]),
    right: columnNumber(match[3]),
    bottom: Number(match[4]),
  };
  if (
    !bounds ||
    bounds.top < 1 ||
    bounds.left > bounds.right ||
    bounds.top >= bounds.bottom ||
    bounds.right > maxSheetColumns ||
    bounds.bottom > maxSheetRows
  ) {
    throw new Error(`Invalid PivotTable source range "${range}". Use a range such as A1:F100 with a header row and data rows.`);
  }
  return bounds;
}

function compareItems(a: PivotItem, b: PivotItem, collator: Intl.Collator) {
  const rank = (item: PivotItem) => ({ n: 0, d: 0, s: 1, b: 2, m: 3 })[item.kind];
  const difference = rank(a) - rank(b);
  if (difference !== 0) {
    return difference;
  }
  if (a.kind === 's') {
    return collator.compare(a.value as string, b.value as string);
  }
  return Number(a.value) - Number(b.value);
}

function dateGroupLabels(by: PivotDateGrouping, start: number, end: number) {
  const labels = [`<${shortDate(start)}`];
  if (by === 'years') {
    for (let year = serialToDate(start).getUTCFullYear(); year <= serialToDate(end - 1).getUTCFullYear(); year++) {
      labels.push(String(year));
    }
  } else if (by === 'quarters') {
    labels.push('Qtr1', 'Qtr2', 'Qtr3', 'Qtr4');
  } else if (by === 'months') {
    labels.push(...monthNames);
  } else {
    leapMonthDays.forEach((days, month) => {
      for (let day = 1; day <= days; day++) {
        labels.push(`${day}-${monthNames[month]}`);
      }
    });
  }
  labels.push(`>${shortDate(end)}`);
  return labels;
}

function dateGroupIndex(by: PivotDateGrouping, serial: number, start: number) {
  const date = serialToDate(Math.floor(serial));
  const month = date.getUTCMonth();
  if (by === 'years') {
    return date.getUTCFullYear() - serialToDate(start).getUTCFullYear() + 1;
  }
  if (by === 'quarters') {
    return Math.floor(month / 3) + 1;
  }
  if (by === 'months') {
    return month + 1;
  }
  return leapMonthDays.slice(0, month).reduce((sum, days) => sum + days, 0) + date.getUTCDate();
}

function commonPrefix(a: number[], b: number[]) {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) {
    length++;
  }
  return length;
}

class PivotWorkbook extends Workbook {
  private readonly _cacheRelationship: string;
  private readonly _summaryName: string;
  private readonly _sourceName: string;
  private readonly _activeSheet?: string;
  private readonly _refreshOnLoad: boolean;
  private readonly _source: Worksheet;
  private readonly _summary: Worksheet;
  private readonly _sourceRows?: SheetCell[][];
  private readonly _summaryRows: SheetCell[][];
  private readonly _external?: { worksheet: Worksheet; left: number; top: number; dateOffset: number };
  /** Source columns holding unstyled Date cells in a caller-owned worksheet. */
  private readonly _externalDates = new Set<number>();
  private readonly _sourceRef: string;
  private readonly _recordCount: number;
  private readonly _fields: CacheField[] = [];
  private readonly _values: ValueSpec[] = [];
  private readonly _rowAxis: number[] = [];
  private readonly _columnAxis: number[] = [];
  private readonly _pageFields: { field: number; selected?: Set<number> }[] = [];
  private readonly _dataOnRows: boolean = false;
  private readonly _layout: 'compact' | 'outline' | 'tabular';
  private readonly _subtotals: 'top' | 'bottom' | 'none';
  private readonly _grandRow: boolean;
  private readonly _grandColumn: boolean;
  private readonly _blankLabel: string;
  private readonly _rowLines: AxisLine[] = [];
  private readonly _columnLines: AxisLine[] = [];
  private readonly _location: string;
  private readonly _firstDataRow: number;
  private readonly _firstDataCol: number;
  private _dateStyle?: number;

  constructor(options: PivotWorkbookOptions) {
    super();
    this._refreshOnLoad = !!options.refreshOnLoad;
    const summaryName = options.summarySheetName ?? 'Pivot Summary';
    validateSheetName(summaryName, 'summary', ['history']);
    this._summaryName = summaryName;
    const source = options.source as Partial<PivotTableSource & PivotWorksheetSource>;
    if (source?.worksheet && options.sourceSheetName !== undefined) {
      throw new Error('sourceSheetName cannot be combined with a worksheet source. Name the worksheet instead.');
    }
    this._sourceName = source?.worksheet ? source.worksheet.name : (options.sourceSheetName ?? 'Source Data');
    validateSheetName(this._sourceName, 'source', [summaryName.toLowerCase(), 'history']);

    // Read the header row and the source cells.
    let headers: unknown[];
    let rows: ReadonlyArray<ReadonlyArray<unknown>>;
    let dateOffset: number | undefined;
    let width: number;
    let firstRow = 0;
    let firstColumn = 0;
    if (source?.worksheet) {
      const worksheet = source.worksheet;
      const data = worksheet.data;
      let range = source.range;
      if (range === undefined) {
        let lastColumn = 1;
        for (const row of data) {
          lastColumn = Math.max(lastColumn, row.length);
        }
        range = `A1:${Util.positionToLetterRef(lastColumn, Math.max(2, data.length))}`;
      }
      const bounds = parseRange(range);
      width = bounds.right - bounds.left + 1;
      firstRow = bounds.top;
      firstColumn = bounds.left - 1;
      headers = Array.from({ length: width }, (_, column) => data[firstRow - 1]?.[firstColumn + column]);
      rows = data;
      this._recordCount = bounds.bottom - firstRow;
      // Match the worksheet's own Date conversion so the cache agrees with the exported cells.
      // biome-ignore lint/complexity/useLiteralKeys: The offset is a private Worksheet member.
      dateOffset = worksheet['_timezoneOffset'];
      this._external = { worksheet, left: bounds.left, top: bounds.top, dateOffset: dateOffset ?? 0 };
      this._sourceRef = `${Util.positionToLetterRef(bounds.left, bounds.top)}:${Util.positionToLetterRef(bounds.right, bounds.bottom)}`;
    } else {
      if (!source || !Array.isArray(source.columns) || !Array.isArray(source.rows)) {
        throw new TypeError('A pivot source requires columns and rows, or a worksheet.');
      }
      headers = [...source.columns];
      rows = source.rows;
      this._recordCount = rows.length;
      width = headers.length;
      this._sourceRef = `A1:${Util.positionToLetterRef(Math.max(width, 1), rows.length + 1)}`;
    }
    const headerKeys = new Map<string, number>();
    for (const [index, header] of headers.entries()) {
      const key = isPivotText(header) ? pivotLabelKey(header) : undefined;
      if (key === undefined || headerKeys.has(key)) {
        throw new Error('Pivot source headers must be nonempty, distinct text without control characters.');
      }
      headerKeys.set(key, index);
    }
    if (width === 0 || width > maxSheetColumns) {
      throw new RangeError('A pivot source requires 1 to 16,384 columns.');
    }
    if (this._recordCount === 0 || this._recordCount >= maxSheetRows) {
      throw new RangeError('A pivot workbook requires 1 to 1,048,575 source rows.');
    }

    // Build one cache field per source column with its distinct items in first-seen order.
    for (const header of headers as string[]) {
      this._fields.push({
        name: header,
        items: [],
        keys: new Map(),
        records: new Uint32Array(this._recordCount),
        kinds: new Set(),
        longText: false,
        enumerated: false,
      });
    }
    const sourceRows: SheetCell[][] | undefined = source?.worksheet ? undefined : [headers as string[]];
    for (let row = 0; row < this._recordCount; row++) {
      const cells = rows[firstRow + row];
      if (sourceRows && !Array.isArray(cells)) {
        throw new TypeError('Pivot source rows must be arrays.');
      }
      if (sourceRows && cells.length > width) {
        throw new Error('Pivot source rows cannot have more cells than there are columns.');
      }
      const sheetRow: SheetCell[] | undefined = sourceRows && [];
      for (let column = 0; column < width; column++) {
        const cell = cells?.[firstColumn + column];
        const item = toItem(cell, dateOffset);
        if (this._external && item.kind === 'd' && needsDateStyle(cell)) {
          this._externalDates.add(column);
          this._ensureDateStyle();
        }
        const field = this._fields[column];
        const key = itemKey(item.kind, item.value);
        let index = field.keys.get(key);
        if (index === undefined) {
          index = field.items.length;
          field.items.push(item);
          field.keys.set(key, index);
          field.kinds.add(item.kind);
          if (item.kind === 'd') {
            const serial = item.value as number;
            field.dateBounds ??= [serial, serial];
            const bounds = field.dateBounds;
            bounds[0] = Math.min(bounds[0], serial);
            bounds[1] = Math.max(bounds[1], serial);
          }
          if (item.kind === 's' && [...(item.value as string)].length > 255) {
            field.longText = true;
          }
        }
        field.records[row] = index;
        if (sheetRow) {
          sheetRow.push(item.kind === 'd' ? this._dateCell(item.value as number) : (item.value as SheetCell));
        }
      }
      sourceRows?.push(sheetRow!);
    }

    const fieldIndex = (name: unknown) => {
      const index = typeof name === 'string' ? headerKeys.get(pivotLabelKey(name)) : undefined;
      if (index === undefined) {
        throw new Error(`Unknown pivot field "${String(name)}".`);
      }
      return index;
    };

    // Resolve the row, column, and filter fields. A field can appear on only one axis.
    const used = new Set<number>();
    const claim = (name: unknown) => {
      const index = fieldIndex(name);
      if (used.has(index)) {
        throw new Error(`Pivot field "${this._fields[index].name}" can only be used once across rows, columns, and filters.`);
      }
      used.add(index);
      return index;
    };
    const resolveAxis = (fields: ReadonlyArray<string | PivotAxisField> = [], axis: number[]) => {
      for (const entry of fields) {
        const spec: PivotAxisField = typeof entry === 'string' ? { field: entry } : entry;
        const index = claim(spec.field);
        if (spec.sort !== undefined && spec.sort !== 'ascending' && spec.sort !== 'descending') {
          throw new Error(`Unsupported pivot sort order "${String(spec.sort)}".`);
        }
        if (spec.groupBy?.length) {
          axis.push(...this._groupDates(index, spec.groupBy, spec.sort));
        } else {
          this._fields[index].enumerated = true;
          this._fields[index].sort = spec.sort;
          axis.push(index);
        }
      }
    };
    resolveAxis(options.rowFields, this._rowAxis);
    resolveAxis(options.columnFields, this._columnAxis);
    for (const entry of options.filterFields ?? []) {
      const spec: PivotFilterField = typeof entry === 'string' ? { field: entry } : entry;
      const index = claim(spec.field);
      const field = this._fields[index];
      field.enumerated = true;
      let selected: Set<number> | undefined;
      if (spec.selectedItems) {
        selected = new Set();
        for (const value of spec.selectedItems) {
          const item = toItem(value, dateOffset);
          const itemIndex = field.keys.get(itemKey(item.kind, item.value));
          if (itemIndex === undefined) {
            throw new Error(`Pivot filter item "${String(value)}" was not found in field "${field.name}".`);
          }
          selected.add(itemIndex);
        }
        if (selected.size === 0) {
          throw new Error(`Pivot filter field "${field.name}" requires at least one selected item.`);
        }
      }
      this._pageFields.push({ field: index, selected });
    }

    // Excel merges items that differ only by case, so the saved cache could not match a refresh.
    for (const field of this._fields) {
      if (field.enumerated && !field.group) {
        const labels = new Set<string>();
        for (const item of field.items) {
          if (item.kind === 's') {
            const key = pivotLabelKey(item.value as string);
            if (labels.has(key)) {
              throw new Error('Pivot labels that differ only by case are not supported.');
            }
            labels.add(key);
          }
        }
        this._orderItems(field);
      }
    }

    this._layout = options.layout ?? 'compact';
    if (!['compact', 'outline', 'tabular'].includes(this._layout)) {
      throw new Error(`Unsupported pivot layout "${String(options.layout)}".`);
    }
    this._subtotals = options.subtotals ?? 'top';
    if (!['top', 'bottom', 'none'].includes(this._subtotals)) {
      throw new Error(`Unsupported pivot subtotals option "${String(options.subtotals)}".`);
    }
    this._grandRow = options.grandTotals?.rows ?? true;
    this._grandColumn = options.grandTotals?.columns ?? true;
    this._blankLabel = options.blankLabel ?? '(blank)';
    if (!isPivotText(this._blankLabel)) {
      throw new Error('The pivot blank label must be nonempty text without control characters.');
    }

    this._resolveValues(options.values, fieldIndex);
    if (options.valuesAxis !== undefined && options.valuesAxis !== 'rows' && options.valuesAxis !== 'columns') {
      throw new Error(`Unsupported pivot values axis "${String(options.valuesAxis)}".`);
    }
    this._dataOnRows = this._values.length > 1 && options.valuesAxis === 'rows';
    this._resolveShowDataAs(options.values, fieldIndex, dateOffset);
    if (!this._external) {
      for (const field of this._fields) {
        field.keys.clear();
      }
    }

    // Aggregate the filtered records and lay out the rendered PivotTable.
    const { aggregates, rowRoot, columnRoot } = this._aggregate();
    const columnEntries = this._columnAxis.length + (this._values.length > 1 && !this._dataOnRows ? 1 : 0);
    this._buildAxisLines(rowRoot, true);
    this._buildAxisLines(columnRoot, false);
    const rowEntries = this._rowAxis.length + (this._dataOnRows ? 1 : 0);
    this._firstDataCol = this._layout === 'compact' ? 1 : Math.max(1, rowEntries);
    this._firstDataRow = columnEntries === 0 ? 1 : columnEntries + 1;
    const pageRows = this._pageFields.length;
    const top = pageRows > 0 ? pageRows + 1 : 0;
    const height = top + this._firstDataRow + this._rowLines.length;
    const summaryWidth = this._firstDataCol + this._columnLines.length;
    if (height > maxSheetRows) {
      throw new RangeError('The pivot summary exceeds the worksheet row limit.');
    }
    if (summaryWidth > maxSheetColumns) {
      throw new RangeError('The pivot summary exceeds the worksheet column limit.');
    }
    this._location = `${Util.positionToLetterRef(1, top + 1)}:${Util.positionToLetterRef(summaryWidth, height)}`;
    const summaryRows = this._render(aggregates, top, columnEntries);

    // The worksheets share these frozen rows, so the pivot cache cannot drift from the exported cells.
    for (const rowSet of [sourceRows, summaryRows]) {
      if (rowSet) {
        for (const row of rowSet) {
          Object.freeze(row);
        }
        Object.freeze(rowSet);
      }
    }
    this._sourceRows = sourceRows;
    this._summaryRows = summaryRows;

    let sourceSheet: Worksheet;
    if (source?.worksheet) {
      sourceSheet = source.worksheet;
    } else {
      sourceSheet = this.createWorksheet({ name: this._sourceName });
      sourceSheet.setData(sourceRows!);
      sourceSheet.setColumns(headers.map(header => Math.min(50, Math.max(12, String(header).length + 4))).map(width => ({ width })));
    }
    this._source = sourceSheet;
    const summary = this.createWorksheet({ name: summaryName });
    this._summary = summary;
    summary.setData(summaryRows);
    summary.setColumns(
      Array.from({ length: summaryWidth }, (_, column) => (column < this._firstDataCol ? 24 : 18)).map(width => ({
        width,
      })),
    );

    // The PivotTable sheet opens first, like Excel's own "New Worksheet" destination.
    this.addWorksheet(summary);
    this.addWorksheet(sourceSheet);
    this._activeSheet = options.activeSheet;

    this._cacheRelationship = addPartRelationship(this.relations, 'pivotCacheDefinition', cachePart);
    // The destination worksheet links to the PivotTable through an implicit package relationship.
    if (summary.relations) {
      addPartRelationship(summary.relations, 'pivotTable', `../${tablePart}`);
    }
  }

  private _ensureDateStyle() {
    this._dateStyle ??= this.styleSheet.createFormat({ format: dateNumberFormatId as unknown as string }).id;
    return this._dateStyle;
  }

  private _dateCell(serial: number): ExcelColumnMetadata {
    return frozenNumberCell(serial, this._ensureDateStyle(), 'number');
  }

  /** Adds Excel's derived date-group fields and returns them from the coarsest to the finest period. */
  private _groupDates(index: number, groupBy: readonly PivotDateGrouping[], sort?: 'ascending' | 'descending') {
    const base = this._fields[index];
    if (base.kinds.size !== 1 || !base.dateBounds) {
      throw new Error(`Pivot field "${base.name}" must contain only dates to be grouped.`);
    }
    const periods = new Set(groupBy);
    for (const period of periods) {
      if (!dateGroupOrder.includes(period)) {
        throw new Error(`Unsupported pivot date grouping "${String(period)}".`);
      }
    }
    const [min, max] = base.dateBounds;
    const start = Math.floor(min);
    const end = Math.floor(max) + 1;
    base.enumerated = true;
    const names = new Set(this._fields.map(field => pivotLabelKey(field.name)));
    // Excel stores the finest period first and links the base field to the last, coarsest group.
    const derived = new Map<PivotDateGrouping, number>();
    for (const by of [...dateGroupOrder].reverse()) {
      if (!periods.has(by)) {
        continue;
      }
      let name = `${by[0].toUpperCase()}${by.slice(1)} (${base.name})`;
      for (let suffix = 2; names.has(pivotLabelKey(name)); suffix++) {
        name = `${by[0].toUpperCase()}${by.slice(1)} (${base.name}) ${suffix}`;
      }
      names.add(pivotLabelKey(name));
      const labels = dateGroupLabels(by, start, end);
      const records = new Uint32Array(this._recordCount);
      for (let row = 0; row < records.length; row++) {
        records[row] = dateGroupIndex(by, base.items[base.records[row]].value as number, start);
      }
      const field: CacheField = {
        name,
        items: labels.map(label => ({ kind: 's', value: label })),
        keys: new Map(),
        records,
        kinds: new Set(['s']),
        longText: false,
        enumerated: true,
        group: { base: index, by, start, end },
        sort,
      };
      const order = labels.map((_, item) => item);
      if (sort === 'descending') {
        order.reverse();
      }
      this._setItemOrder(field, order);
      derived.set(by, this._fields.length);
      base.parent = this._fields.length;
      this._fields.push(field);
    }
    return dateGroupOrder.filter(by => derived.has(by)).map(by => derived.get(by)!);
  }

  private _orderItems(field: CacheField) {
    const order = field.items.map((_, index) => index);
    if (field.sort) {
      const collator = new Intl.Collator('en', { sensitivity: 'base' });
      order.sort((a, b) => {
        const result = compareItems(field.items[a], field.items[b], collator);
        // Blank items stay last in both directions, as in Excel.
        return field.items[a].kind === 'm' || field.items[b].kind === 'm' || field.sort === 'ascending' ? result : -result;
      });
    }
    this._setItemOrder(field, order);
  }

  private _setItemOrder(field: CacheField, order: number[]) {
    const positions = new Int32Array(order.length);
    order.forEach((item, position) => {
      positions[item] = position;
    });
    field.order = order;
    field.positions = positions;
  }

  private _resolveValues(values: readonly PivotValueField[], fieldIndex: (name: unknown) => number) {
    if (!Array.isArray(values) || values.length === 0) {
      throw new Error('A pivot table requires at least one value field.');
    }
    const captionKeys = new Set(this._fields.map(field => pivotLabelKey(field.name)));
    const numberFormats = new Map<string, { id: number; numFmtId: number }>();
    for (const value of values) {
      const field = fieldIndex(value.field);
      const aggregator: PivotAggregator = value.aggregator ?? 'sum';
      if ((aggregator as string) === 'distinctCount') {
        throw new Error('The distinctCount aggregator requires the Excel Data Model and is not supported.');
      }
      if (!Object.prototype.hasOwnProperty.call(aggregatorNames, aggregator)) {
        throw new Error(`Unsupported pivot aggregator "${String(aggregator)}".`);
      }
      const kinds = this._fields[field].kinds;
      if (['sum', 'average', 'min', 'max'].includes(aggregator) && (kinds.has('s') || kinds.has('b'))) {
        throw new Error(
          `Pivot value field "${this._fields[field].name}" must contain only numbers, dates, or blanks to use the ${aggregator} aggregator.`,
        );
      }
      let caption: string;
      if (value.caption !== undefined) {
        caption = value.caption;
        if (!isPivotText(caption)) {
          throw new Error('Pivot value caption exceeds the supported text length.');
        }
        if (captionKeys.has(pivotLabelKey(caption))) {
          throw new Error(`Pivot value caption "${caption}" must differ from source headers and other captions.`);
        }
      } else {
        const base = `${aggregatorNames[aggregator]} of ${this._fields[field].name}`;
        caption = captionKeys.has(pivotLabelKey(base)) ? `${base} (Total)` : base;
        for (let suffix = 2; captionKeys.has(pivotLabelKey(caption)); suffix++) {
          caption = `${base}${suffix}`;
        }
        if (!isPivotText(caption)) {
          throw new Error('Pivot value caption exceeds the supported text length.');
        }
      }
      captionKeys.add(pivotLabelKey(caption));
      const spec: ValueSpec = { field, aggregator, caption };
      if (value.numberFormat !== undefined) {
        if (!isPivotText(value.numberFormat) || value.numberFormat.length > 255) {
          throw new Error('Pivot number formats must be nonempty Excel format codes up to 255 characters.');
        }
        let format = numberFormats.get(value.numberFormat);
        if (!format) {
          const style = this.styleSheet.createFormat({ format: value.numberFormat });
          format = { id: style.id, numFmtId: style.numFmtId };
          numberFormats.set(value.numberFormat, format);
        }
        spec.styleId = format.id;
        spec.numFmtId = format.numFmtId;
      }
      this._values.push(spec);
    }
  }

  private _resolveShowDataAs(values: readonly PivotValueField[], fieldIndex: (name: unknown) => number, dateOffset?: number) {
    let percentStyle: number | undefined;
    values.forEach((value, index) => {
      const showAs = value.showDataAs;
      if (showAs === undefined) {
        return;
      }
      const spec = this._values[index];
      if (showAs === 'percentOfTotal' || showAs === 'percentOfRow' || showAs === 'percentOfColumn') {
        spec.showDataAs = showAs === 'percentOfColumn' ? 'percentOfCol' : showAs;
        if (spec.numFmtId === undefined) {
          percentStyle ??= this.styleSheet.createFormat({ format: percentNumberFormatId as unknown as string }).id;
          spec.styleId = percentStyle;
          spec.numFmtId = percentNumberFormatId;
        }
        return;
      }
      if (showAs?.type !== 'difference' && showAs?.type !== 'runningTotal') {
        throw new Error(`Unsupported pivot showDataAs option "${JSON.stringify(showAs)}".`);
      }
      const baseField = fieldIndex(showAs.baseField);
      if (!this._rowAxis.includes(baseField) && !this._columnAxis.includes(baseField)) {
        throw new Error(`The showDataAs base field "${showAs.baseField}" must be an ungrouped row or column field.`);
      }
      spec.baseField = baseField;
      if (showAs.type === 'runningTotal') {
        spec.showDataAs = 'runTotal';
        return;
      }
      spec.showDataAs = 'difference';
      if (showAs.baseItem === 'previous' || showAs.baseItem === 'next') {
        spec.baseItem = showAs.baseItem === 'previous' ? previousItem : nextItem;
      } else {
        const field = this._fields[baseField];
        const item = toItem(showAs.baseItem?.value, dateOffset);
        const itemIndex = field.keys.get(itemKey(item.kind, item.value));
        if (itemIndex === undefined) {
          throw new Error(`The showDataAs base item was not found in field "${field.name}".`);
        }
        spec.baseItem = field.positions![itemIndex];
      }
    });
  }

  private _aggregate() {
    const values = this._values;
    const size = values.length * 5;
    const aggregates = new Map<string, Float64Array>();
    const nodes = (axis: number[]) => {
      const root: AxisNode = { position: 0, key: '', children: [] };
      const map = new Map<string, AxisNode>([['', root]]);
      return { root, map, keys: new Array<string>(axis.length + 1).fill('') };
    };
    const rows = nodes(this._rowAxis);
    const columns = nodes(this._columnAxis);
    const fill = (axis: number[], tree: ReturnType<typeof nodes>, record: number) => {
      let parent = tree.root;
      for (let depth = 0; depth < axis.length; depth++) {
        const field = this._fields[axis[depth]];
        const position = field.positions![field.records[record]];
        const key = depth === 0 ? String(position) : `${tree.keys[depth]},${position}`;
        tree.keys[depth + 1] = key;
        let node = tree.map.get(key);
        if (!node) {
          node = { position, key, children: [] };
          tree.map.set(key, node);
          parent.children.push(node);
        }
        parent = node;
      }
    };
    for (let record = 0; record < this._recordCount; record++) {
      if (this._pageFields.some(page => page.selected && !page.selected.has(this._fields[page.field].records[record]))) {
        continue;
      }
      fill(this._rowAxis, rows, record);
      fill(this._columnAxis, columns, record);
      for (const rowKey of rows.keys) {
        for (const columnKey of columns.keys) {
          const key = `${rowKey}|${columnKey}`;
          let accumulator = aggregates.get(key);
          if (!accumulator) {
            accumulator = new Float64Array(size);
            for (let offset = 0; offset < size; offset += 5) {
              accumulator[offset + 3] = Infinity;
              accumulator[offset + 4] = -Infinity;
            }
            aggregates.set(key, accumulator);
          }
          for (let index = 0, offset = 0; index < values.length; index++, offset += 5) {
            const field = this._fields[values[index].field];
            const item = field.items[field.records[record]];
            if (item.kind === 'm') {
              continue;
            }
            accumulator[offset + 1]++;
            if (item.kind === 'n' || item.kind === 'd') {
              const number = item.value as number;
              accumulator[offset] += number;
              accumulator[offset + 2]++;
              accumulator[offset + 3] = Math.min(accumulator[offset + 3], number);
              accumulator[offset + 4] = Math.max(accumulator[offset + 4], number);
            }
          }
        }
      }
    }
    const sumOffsets: number[] = [];
    values.forEach(({ aggregator }, index) => {
      if (aggregator === 'sum' || aggregator === 'average') {
        sumOffsets.push(index * 5);
      }
    });
    if (sumOffsets.length) {
      for (const accumulator of aggregates.values()) {
        for (const offset of sumOffsets) {
          if (!Number.isFinite(accumulator[offset])) {
            throw new RangeError('Pivot sum exceeds the numeric range.');
          }
        }
      }
    }
    const sortTree = (node: AxisNode) => {
      node.children.sort((a, b) => a.position - b.position);
      node.children.forEach(sortTree);
    };
    sortTree(rows.root);
    sortTree(columns.root);
    return { aggregates, rowRoot: rows.root, columnRoot: columns.root };
  }

  private _itemCell(field: number, position: number): SheetCell {
    const cacheField = this._fields[field];
    const item = cacheField.items[cacheField.order![position]];
    if (item.kind === 'm') {
      return this._blankLabel;
    }
    return item.kind === 'd' ? this._dateCell(item.value as number) : (item.value as SheetCell);
  }

  private _itemText(field: number, position: number) {
    const cacheField = this._fields[field];
    const item = cacheField.items[cacheField.order![position]];
    switch (item.kind) {
      case 'm':
        return this._blankLabel;
      case 'b':
        return item.value ? 'TRUE' : 'FALSE';
      case 'd':
        return shortDate(item.value as number);
      default:
        return String(item.value);
    }
  }

  private _buildAxisLines(root: AxisNode, onRows: boolean) {
    const axis = onRows ? this._rowAxis : this._columnAxis;
    const lines = onRows ? this._rowLines : this._columnLines;
    const data = this._values.length > 1 && this._dataOnRows === onRows;
    const dataIndexes = data ? this._values.map((_, index) => index) : [-1];
    const stackedRows = onRows && this._layout !== 'tabular';
    const labelLevel = (depth: number) => (onRows && this._layout === 'compact' ? 0 : depth);
    const subtotals = this._subtotals !== 'none';
    const top = stackedRows && subtotals && !data && this._subtotals === 'top';
    const subtotalLines = (node: AxisNode, depth: number) => {
      const label = this._itemText(axis[depth], node.position);
      for (const index of dataIndexes) {
        lines.push({
          type: 'default',
          r: depth,
          x: [node.position],
          key: node.key,
          data: index,
          labels: [[labelLevel(depth), `${label} ${index >= 0 ? this._values[index].caption : 'Total'}`]],
        });
      }
    };
    let previous: number[] = [];
    const walk = (node: AxisNode, depth: number, path: number[]) => {
      for (const child of node.children) {
        const leaf = depth === axis.length - 1;
        const childPath = stackedRows ? path : [...path, child.position];
        if (stackedRows) {
          lines.push({
            r: depth,
            x: [child.position],
            key: (leaf ? !data : top) ? child.key : null,
            data: -1,
            labels: [[labelLevel(depth), this._itemCell(axis[depth], child.position)]],
          });
        }
        if (!leaf) {
          walk(child, depth + 1, childPath);
          if (subtotals && !top) {
            subtotalLines(child, depth);
          }
          continue;
        }
        if (stackedRows && !data) {
          continue;
        }
        for (const index of dataIndexes) {
          if (stackedRows) {
            const level = depth + 1;
            lines.push({ r: level, x: [index], key: child.key, data: index, labels: [[labelLevel(level), this._values[index].caption]] });
            continue;
          }
          const members = index >= 0 ? [...childPath, index] : childPath;
          const r = commonPrefix(previous, members);
          previous = members;
          const labels: [number, SheetCell][] = [];
          for (let level = r; level < members.length; level++) {
            const position = members[level];
            labels.push([level, level < axis.length ? this._itemCell(axis[level], position) : this._values[position].caption]);
          }
          lines.push({ r, x: members.slice(r), key: child.key, data: index, labels });
        }
      }
    };
    if (axis.length === 0) {
      for (const index of dataIndexes) {
        const caption = index >= 0 || (onRows && this._values.length === 1) ? this._values[Math.max(index, 0)].caption : null;
        lines.push({
          r: 0,
          x: index >= 0 ? [index] : [],
          key: '',
          data: index,
          labels: caption === null ? [] : [[0, caption]],
        });
      }
      return;
    }
    walk(root, 0, []);
    if (onRows ? this._grandRow : this._grandColumn) {
      for (const index of dataIndexes) {
        lines.push({
          type: 'grand',
          r: 0,
          x: [0],
          key: '',
          data: index,
          labels: [[0, index >= 0 ? `Total ${this._values[index].caption}` : 'Grand Total']],
        });
      }
    }
  }

  private _rawValue(accumulator: Float64Array | undefined, index: number): number | null {
    const offset = index * 5;
    // Excel leaves a cell blank when it summarizes no nonblank source values.
    if (!accumulator?.[offset + 1]) {
      return null;
    }
    switch (this._values[index].aggregator) {
      case 'count':
        return accumulator[offset + 1];
      case 'countNums':
        return accumulator[offset + 2];
      case 'average':
        return accumulator[offset + 2] ? accumulator[offset] / accumulator[offset + 2] : null;
      case 'min':
        return accumulator[offset + 2] ? accumulator[offset + 3] : 0;
      case 'max':
        return accumulator[offset + 2] ? accumulator[offset + 4] : 0;
      default:
        return accumulator[offset];
    }
  }

  private _runningTotals(aggregates: Map<string, Float64Array>, index: number) {
    const baseField = this._values[index].baseField!;
    const onRows = this._rowAxis.includes(baseField);
    const depth = (onRows ? this._rowAxis : this._columnAxis).indexOf(baseField);
    const context = (rowKey: string, columnKey: string) => {
      const axisKey = onRows ? rowKey : columnKey;
      const path = axisKey === '' ? [] : axisKey.split(',');
      if (path.length <= depth) {
        return null;
      }
      const position = Number(path[depth]);
      path[depth] = '';
      return { position, key: onRows ? `${path.join(',')}|${columnKey}` : `${rowKey}|${path.join(',')}` };
    };
    const series = new Map<string, [position: number, total: number][]>();
    for (const [key, accumulator] of aggregates) {
      const value = this._rawValue(accumulator, index);
      if (!value) {
        continue;
      }
      const separator = key.indexOf('|');
      const entry = context(key.slice(0, separator), key.slice(separator + 1));
      if (!entry) {
        continue;
      }
      let points = series.get(entry.key);
      if (!points) {
        points = [];
        series.set(entry.key, points);
      }
      points.push([entry.position, value]);
    }
    // Keep only observed positions; other items in the field may not occur in this context.
    for (const points of series.values()) {
      points.sort((a, b) => a[0] - b[0]);
      let total = 0;
      for (const point of points) {
        total += point[1];
        point[1] = total;
      }
    }
    return (rowKey: string, columnKey: string) => {
      const entry = context(rowKey, columnKey);
      if (!entry) {
        return null;
      }
      const points = series.get(entry.key);
      if (!points) {
        return 0;
      }
      let low = 0;
      let high = points.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (points[mid][0] <= entry.position) {
          low = mid + 1;
        } else {
          high = mid;
        }
      }
      return low === 0 ? 0 : points[low - 1][1];
    };
  }

  /** Returns the displayed value of one data field, applying its "Show Values As" calculation. */
  private _cellValue(aggregates: Map<string, Float64Array>, rowKey: string, columnKey: string, index: number): number | null {
    const raw = (rows: string, columns: string) => this._rawValue(aggregates.get(`${rows}|${columns}`), index);
    const value = raw(rowKey, columnKey);
    const spec = this._values[index];
    const ratio = (denominator: number | null) => (denominator ? (value ?? 0) / denominator : null);
    switch (spec.showDataAs) {
      case 'percentOfTotal':
        return ratio(raw('', ''));
      case 'percentOfRow':
        return ratio(raw(rowKey, ''));
      case 'percentOfCol':
        return ratio(raw('', columnKey));
      case 'difference': {
        const onRows = this._rowAxis.includes(spec.baseField!);
        const depth = (onRows ? this._rowAxis : this._columnAxis).indexOf(spec.baseField!);
        const key = onRows ? rowKey : columnKey;
        const path = key === '' ? [] : key.split(',').map(Number);
        if (path.length <= depth) {
          return null;
        }
        const lookup = (position: number) => {
          const changed = [...path];
          changed[depth] = position;
          return onRows ? raw(changed.join(','), columnKey) : raw(rowKey, changed.join(','));
        };
        const current = path[depth];
        const target = spec.baseItem === previousItem ? current - 1 : spec.baseItem === nextItem ? current + 1 : spec.baseItem!;
        if (target === current || target < 0 || target >= this._fields[spec.baseField!].items.length) {
          return null;
        }
        const base = lookup(target);
        return value === null && base === null ? null : (value ?? 0) - (base ?? 0);
      }
      default:
        return value;
    }
  }

  private _render(aggregates: Map<string, Float64Array>, top: number, columnEntries: number) {
    const height = top + this._firstDataRow + this._rowLines.length;
    const width = this._firstDataCol + this._columnLines.length;
    const grid: SheetCell[][] = Array.from({ length: height }, () => new Array<SheetCell>(width).fill(null));
    this._pageFields.forEach((page, row) => {
      const field = this._fields[page.field];
      let label: SheetCell = '(All)';
      if (page.selected?.size === 1) {
        label = this._itemCell(page.field, field.positions![[...page.selected][0]]);
      } else if (page.selected) {
        label = '(Multiple Items)';
      }
      grid[row][0] = field.name;
      grid[row][1] = label;
    });
    const headerRow = top + (columnEntries === 0 ? 0 : columnEntries);
    const compact = this._layout === 'compact';
    const entryName = (field: number) => (field === -2 ? 'Values' : this._fields[field].name);
    const rowEntries = [...this._rowAxis, ...(this._dataOnRows ? [-2] : [])];
    const columnFields = [...this._columnAxis, ...(this._values.length > 1 && !this._dataOnRows ? [-2] : [])];
    if (compact) {
      if (rowEntries.length) {
        grid[headerRow][0] = 'Row Labels';
      }
    } else {
      rowEntries.forEach((field, column) => {
        grid[headerRow][column] = entryName(field);
      });
    }
    if (columnEntries > 0) {
      if (this._values.length === 1 && rowEntries.length) {
        grid[top][0] = this._values[0].caption;
      }
      if (compact) {
        grid[top][this._firstDataCol] = columnFields.length === 1 && columnFields[0] === -2 ? 'Values' : 'Column Labels';
      } else {
        columnFields.forEach((field, index) => {
          grid[top][this._firstDataCol + index] = entryName(field);
        });
      }
    } else if (this._values.length === 1) {
      grid[headerRow][this._firstDataCol] = this._values[0].caption;
    }
    this._columnLines.forEach((line, column) => {
      for (const [level, value] of line.labels) {
        grid[top + (columnEntries === 0 ? 0 : 1 + level)][this._firstDataCol + column] = value;
      }
    });
    const runningTotals = this._values.map((spec, index) =>
      spec.showDataAs === 'runTotal' ? this._runningTotals(aggregates, index) : undefined,
    );
    // Ordinary aggregations leave missing intersections blank. Index observed columns
    // so sparse summaries avoid scanning the entire rectangle.
    let sparseColumns: Map<string, number[]> | undefined;
    const intersections = this._rowLines.length * this._columnLines.length;
    if (aggregates.size * this._values.length < intersections && this._values.every(value => !value.showDataAs)) {
      sparseColumns = new Map();
      const columnsByKey = new Map<string, number[]>();
      this._columnLines.forEach((line, index) => {
        if (line.key !== null) {
          const columns = columnsByKey.get(line.key) ?? [];
          columns.push(index);
          columnsByKey.set(line.key, columns);
        }
      });
      for (const key of aggregates.keys()) {
        const separator = key.indexOf('|');
        const rowKey = key.slice(0, separator);
        const columns = columnsByKey.get(key.slice(separator + 1));
        if (columns) {
          const matches = sparseColumns.get(rowKey) ?? [];
          matches.push(...columns);
          sparseColumns.set(rowKey, matches);
        }
      }
    }
    this._rowLines.forEach((line, index) => {
      const row = grid[top + this._firstDataRow + index];
      for (const [column, value] of line.labels) {
        row[column] = value;
      }
      if (line.key === null) {
        return;
      }
      const columns = sparseColumns ? (sparseColumns.get(line.key) ?? []) : this._columnLines.keys();
      for (const column of columns) {
        const columnLine = this._columnLines[column];
        const dataIndex = line.data >= 0 ? line.data : Math.max(columnLine.data, 0);
        const runningTotal = runningTotals[dataIndex];
        const value = runningTotal
          ? runningTotal(line.key, columnLine.key!)
          : this._cellValue(aggregates, line.key, columnLine.key!, dataIndex);
        // Running totals and differences are derived from finite sums but can still overflow.
        if (value !== null && !Number.isFinite(value)) {
          throw new RangeError('Pivot summary values exceed the numeric range.');
        }
        const style = this._values[dataIndex].styleId;
        row[this._firstDataCol + column] = value === null || style === undefined ? value : frozenNumberCell(value, style);
      }
    });
    return grid;
  }

  override createContentTypes() {
    const doc = super.createContentTypes();
    for (const [part, type] of [
      [tablePart, 'pivotTable'],
      [cachePart, 'pivotCacheDefinition'],
      [recordsPart, 'pivotCacheRecords'],
    ]) {
      doc.documentElement.appendChild(
        Util.createElement(doc, 'Override', [
          ['PartName', `/xl/${part}`],
          ['ContentType', `application/vnd.openxmlformats-officedocument.spreadsheetml.${type}+xml`],
        ]),
      );
    }
    return doc;
  }

  override toXML() {
    const doc = super.toXML();
    const activeName = this._activeSheet ?? this._summaryName;
    const activeTab = this.worksheets.findIndex(sheet => sheet.name === activeName);
    if (activeTab < 0) {
      throw new Error(`The active worksheet "${activeName}" was not found in the pivot workbook.`);
    }
    if (activeTab > 0) {
      const views = doc.createElement('bookViews');
      views.appendChild(Util.createElement(doc, 'workbookView', [['activeTab', activeTab]]));
      doc.documentElement.children.unshift(views);
      doc.documentElement.firstChild = views;
    }
    const caches = doc.createElement('pivotCaches');
    caches.appendChild(
      Util.createElement(doc, 'pivotCache', [
        ['cacheId', cacheId],
        ['r:id', this._cacheRelationship],
      ]),
    );
    doc.documentElement.appendChild(caches);
    return doc;
  }

  override *generateFileEntries(): Generator<[string, string | Iterable<string>]> {
    if (!this.worksheets.includes(this._source) || !this.worksheets.includes(this._summary)) {
      throw new Error('Pivot source and summary worksheets must remain in the workbook.');
    }
    // Generated cells and rows are frozen, but callers can still replace the data array.
    if ((this._sourceRows && this._source.data !== this._sourceRows) || this._summary.data !== this._summaryRows) {
      throw new Error('Pivot source and summary data cannot be replaced after creation. Create a new pivot workbook.');
    }
    if (this._source.name !== this._sourceName || this._summary.name !== this._summaryName) {
      throw new Error('Pivot source and summary worksheets cannot be renamed after creation.');
    }
    this._verifyExternalSource();
    // Snapshot the pivot worksheets so a rename during incremental export cannot desynchronize the cache.
    const worksheets = this.worksheets.map(sheet => {
      if (sheet !== this._source && sheet !== this._summary) {
        return sheet;
      }
      const copy: Worksheet = Object.assign(Object.create(Object.getPrototypeOf(sheet)), sheet);
      if (sheet === this._external?.worksheet && this._externalDates.size) {
        copy.data = this._styledExternalData();
      }
      return copy;
    });
    const snapshot: Workbook = Object.assign(Object.create(Object.getPrototypeOf(this)), this, { worksheets });
    yield* super.generateFileEntries.call(snapshot);
    yield [`/xl/${tablePart}`, chunkXml(this._tableXml())];
    yield [`/xl/${cachePart}`, chunkXml(this._cacheXml())];
    yield [`/xl/${recordsPart}`, chunkXml(this._recordXml())];
    yield ['/xl/pivotTables/_rels/pivotTable1.xml.rels', partRelationships('pivotCacheDefinition', `../${cachePart}`)];
    yield ['/xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels', partRelationships('pivotCacheRecords', 'pivotCacheRecords1.xml')];
  }

  /**
   * Excel recognizes dates by their number format, so unstyled Date cells in the source range are
   * exported with a short date format. The caller's rows are copied, not modified.
   */
  private _styledExternalData() {
    const { worksheet, left, top } = this._external!;
    const style = this._dateStyle;
    return worksheet.data.map((row, index) => {
      if (index < top || index >= top + this._recordCount) {
        return row;
      }
      let copy: typeof row | undefined;
      for (const column of this._externalDates) {
        const sourceColumn = left - 1 + column;
        const cell = row[sourceColumn];
        if (cell !== null && typeof cell === 'object' && needsDateStyle(cell)) {
          const value = cell instanceof Date ? cell : cell.value;
          if (value === null || value === '') {
            continue;
          }
          copy ??= [...row];
          copy[sourceColumn] = { value, metadata: { type: 'date', style } };
        }
      }
      return copy ?? row;
    });
  }

  /** Rejects export when a caller-owned source worksheet no longer matches the saved cache. */
  private _verifyExternalSource() {
    const external = this._external;
    if (!external) {
      return;
    }
    const data = external.worksheet.data;
    const changed = () =>
      new Error('The pivot source worksheet changed after the pivot workbook was created. Create a new pivot workbook.');
    const headerRow = data[external.top - 1];
    this._fields.forEach((field, column) => {
      if (!field.group && headerRow?.[external.left - 1 + column] !== field.name) {
        throw changed();
      }
    });
    for (let record = 0; record < this._recordCount; record++) {
      const row = data[external.top + record];
      for (let column = 0; column < this._fields.length; column++) {
        const field = this._fields[column];
        if (field.group) {
          break;
        }
        const item = toItem(row?.[external.left - 1 + column], external.dateOffset);
        if (field.keys.get(itemKey(item.kind, item.value)) !== field.records[record]) {
          throw changed();
        }
      }
    }
  }

  private _sharedItemAttributes(field: CacheField) {
    const kinds = field.kinds;
    const has = (kind: ItemKind) => kinds.has(kind);
    const nonDate = has('n') || has('s') || has('b');
    const semiMixed = has('s') || has('b') || has('m');
    let attributes = '';
    if (!semiMixed) {
      attributes += ' containsSemiMixedTypes="0"';
    }
    if (!semiMixed || !nonDate) {
      attributes += ` containsNonDate="${nonDate ? 1 : 0}"`;
    }
    if (has('d')) {
      attributes += ' containsDate="1"';
    }
    if (!has('s') && !has('b')) {
      attributes += ' containsString="0"';
    }
    if (has('m')) {
      attributes += ' containsBlank="1"';
    }
    if ([has('s'), has('b'), has('n'), has('d')].filter(Boolean).length > 1) {
      attributes += ' containsMixedTypes="1"';
    }
    if (has('n')) {
      attributes += ' containsNumber="1"';
    }
    if (field.dateBounds) {
      const [min, max] = field.dateBounds;
      attributes += ` minDate="${isoDate(min)}" maxDate="${isoDate(max)}"`;
    }
    if (field.enumerated) {
      attributes += ` count="${field.items.length}"`;
    }
    if (field.longText) {
      attributes += ' longText="1"';
    }
    return attributes;
  }

  private _itemXml(item: PivotItem) {
    switch (item.kind) {
      case 'm':
        return '<m/>';
      case 'b':
        return `<b v="${item.value ? 1 : 0}"/>`;
      case 'd':
        return `<d v="${isoDate(item.value as number)}"/>`;
      default:
        return `<${item.kind} v="${htmlEscape(String(item.value))}"/>`;
    }
  }

  private *_cacheXml() {
    const refresh = this._refreshOnLoad ? ' refreshOnLoad="1"' : '';
    yield `${XMLDOM.declaration}<pivotCacheDefinition xmlns="${ns}" xmlns:r="${relNs}" r:id="rId1"${refresh} recordCount="${this._recordCount}" createdVersion="3" refreshedVersion="3" minRefreshableVersion="3">`;
    yield `<cacheSource type="worksheet"><worksheetSource ref="${this._sourceRef}" sheet="${htmlEscape(this._sourceName)}"/></cacheSource>`;
    yield `<cacheFields count="${this._fields.length}">`;
    for (const field of this._fields) {
      const group = field.group;
      if (group) {
        yield `<cacheField name="${htmlEscape(field.name)}" numFmtId="0" databaseField="0"><fieldGroup base="${group.base}">`;
        yield `<rangePr groupBy="${group.by}" startDate="${isoDate(group.start)}" endDate="${isoDate(group.end)}"/>`;
        yield `<groupItems count="${field.items.length}">`;
        for (const item of field.items) {
          yield this._itemXml(item);
        }
        yield '</groupItems></fieldGroup></cacheField>';
        continue;
      }
      const format = field.kinds.has('d') ? ` numFmtId="${dateNumberFormatId}"` : '';
      const attributes = this._sharedItemAttributes(field);
      if (!field.enumerated) {
        yield `<cacheField name="${htmlEscape(field.name)}"${format}><sharedItems${attributes}/></cacheField>`;
        continue;
      }
      yield `<cacheField name="${htmlEscape(field.name)}"${format}><sharedItems${attributes}>`;
      for (const item of field.items) {
        yield this._itemXml(item);
      }
      yield `</sharedItems>${field.parent === undefined ? '' : `<fieldGroup par="${field.parent}"/>`}</cacheField>`;
    }
    yield '</cacheFields></pivotCacheDefinition>';
  }

  private *_recordXml() {
    const fields = this._fields.filter(field => !field.group);
    yield `${XMLDOM.declaration}<pivotCacheRecords xmlns="${ns}" count="${this._recordCount}">`;
    for (let record = 0; record < this._recordCount; record++) {
      let xml = '<r>';
      for (const field of fields) {
        const index = field.records[record];
        xml += field.enumerated ? `<x v="${index}"/>` : this._itemXml(field.items[index]);
      }
      yield `${xml}</r>`;
    }
    yield '</pivotCacheRecords>';
  }

  private _linesXml(name: string, lines: AxisLine[]) {
    let xml = `<${name} count="${lines.length}">`;
    for (const line of lines) {
      const type = line.type ? ` t="${line.type}"` : '';
      const repeat = line.r ? ` r="${line.r}"` : '';
      const data = line.data > 0 ? ` i="${line.data}"` : '';
      const members = line.x.map(value => (value ? `<x v="${value}"/>` : '<x/>')).join('');
      xml += members ? `<i${type}${repeat}${data}>${members}</i>` : `<i${type}${repeat}${data}/>`;
    }
    return `${xml}</${name}>`;
  }

  private *_axisXml(prefix: 'row' | 'col', fields: number[], lines: AxisLine[], hasValues: boolean) {
    const entries = hasValues ? [...fields, -2] : fields;
    if (entries.length) {
      yield `<${prefix}Fields count="${entries.length}">${entries.map(field => `<field x="${field}"/>`).join('')}</${prefix}Fields>`;
    }
    yield this._linesXml(`${prefix}Items`, lines);
  }

  private *_tableXml() {
    const layout = this._layout;
    const values = this._values;
    const dataOnColumns = values.length > 1 && !this._dataOnRows;
    let attributes = `name="PivotTable1" cacheId="${cacheId}"`;
    attributes += this._dataOnRows ? ' dataOnRows="1"' : '';
    attributes += ' dataCaption="Values"';
    attributes += this._grandRow ? '' : ' rowGrandTotals="0"';
    attributes += this._grandColumn ? '' : ' colGrandTotals="0"';
    attributes += layout === 'compact' ? '' : ' compact="0" compactData="0"';
    attributes += ' createdVersion="3" updatedVersion="3" minRefreshableVersion="3"';
    attributes += layout === 'tabular' ? '' : ' outline="1" outlineData="1"';
    yield `${XMLDOM.declaration}<pivotTableDefinition xmlns="${ns}" ${attributes}>`;
    const pages = this._pageFields.length ? ` rowPageCount="${this._pageFields.length}" colPageCount="1"` : '';
    yield `<location ref="${this._location}" firstHeaderRow="1" firstDataRow="${this._firstDataRow}" firstDataCol="${this._firstDataCol}"${pages}/>`;
    yield `<pivotFields count="${this._fields.length}">`;
    for (const [index, field] of this._fields.entries()) {
      const axis = this._rowAxis.includes(index)
        ? 'axisRow'
        : this._columnAxis.includes(index)
          ? 'axisCol'
          : this._pageFields.some(page => page.field === index)
            ? 'axisPage'
            : undefined;
      const page = this._pageFields.find(entry => entry.field === index);
      let xml = '<pivotField';
      xml += axis ? ` axis="${axis}"` : '';
      xml += values.some(value => value.field === index) ? ' dataField="1"' : '';
      xml += layout === 'compact' ? '' : ' compact="0"';
      xml += layout === 'tabular' ? ' outline="0"' : '';
      xml += field.kinds.has('d') && !field.group ? ` numFmtId="${dateNumberFormatId}"` : '';
      xml += page?.selected && page.selected.size > 1 ? ' multipleItemSelectionAllowed="1"' : '';
      xml += this._subtotals === 'bottom' && layout !== 'tabular' ? ' subtotalTop="0"' : '';
      xml += ' showAll="0"';
      xml += axis && field.sort ? ` sortType="${field.sort}"` : '';
      const noSubtotal = this._subtotals === 'none' && (axis === 'axisRow' || axis === 'axisCol');
      xml += noSubtotal ? ' defaultSubtotal="0"' : '';
      if (!field.enumerated) {
        yield `${xml}/>`;
        continue;
      }
      const hidden = page?.selected && page.selected.size > 1 ? page.selected : undefined;
      yield `${xml}><items count="${field.order!.length + (noSubtotal ? 0 : 1)}">`;
      for (const item of field.order!) {
        const caption = field.items[item].kind === 'm' && this._blankLabel !== '(blank)' ? ` n="${htmlEscape(this._blankLabel)}"` : '';
        yield `<item${hidden && !hidden.has(item) ? ' h="1"' : ''}${caption} x="${item}"/>`;
      }
      if (!noSubtotal) {
        yield '<item t="default"/>';
      }
      yield '</items></pivotField>';
    }
    yield '</pivotFields>';
    yield* this._axisXml('row', this._rowAxis, this._rowLines, this._dataOnRows);
    yield* this._axisXml('col', this._columnAxis, this._columnLines, dataOnColumns);
    if (this._pageFields.length) {
      yield `<pageFields count="${this._pageFields.length}">`;
      for (const page of this._pageFields) {
        const item = page.selected?.size === 1 ? ` item="${this._fields[page.field].positions![[...page.selected][0]]}"` : '';
        yield `<pageField fld="${page.field}"${item} hier="-1"/>`;
      }
      yield '</pageFields>';
    }
    yield `<dataFields count="${values.length}">`;
    for (const value of values) {
      let xml = `<dataField name="${htmlEscape(value.caption)}" fld="${value.field}" subtotal="${value.aggregator}"`;
      if (value.showDataAs) {
        xml += ` showDataAs="${value.showDataAs}" baseField="${value.baseField ?? 0}" baseItem="${value.baseItem ?? 0}"`;
      }
      xml += value.numFmtId === undefined ? '' : ` numFmtId="${value.numFmtId}"`;
      yield `${xml}/>`;
    }
    yield '</dataFields>';
    yield '<pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1"/></pivotTableDefinition>';
  }
}

/**
 * Creates a workbook containing one native PivotTable, its source worksheet, and a precomputed summary.
 * Supply the complete source data here. Recreate the workbook when the input changes.
 */
export function createPivotWorkbook(options: PivotWorkbookOptions): Workbook {
  return new PivotWorkbook(options);
}
