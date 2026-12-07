import { htmlEscape, type RelationshipManager, Util, uniqueId, Workbook, XMLDOM } from './index.js';

const tablePart = 'pivotTables/pivotTable1.xml';
const cachePart = 'pivotCache/pivotCacheDefinition1.xml';
const recordsPart = 'pivotCache/pivotCacheRecords1.xml';
const cacheId = 1;
const ns = Util.schemas.spreadsheetml;
const relNs = Util.schemas.relationships;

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

function addPartRelationship(relations: RelationshipManager, type: string, target: string) {
  const id = uniqueId('rId');
  relations.relations[id] = { id, schema: `${relNs}/${type}`, object: { id, target } };
  return id;
}

function partRelationships(type: string, target: string) {
  return `${XMLDOM.declaration}<Relationships xmlns="${Util.schemas.relationshipPackage}"><Relationship Id="rId1" Type="${relNs}/${type}" Target="${target}"/></Relationships>`;
}

function isPivotText(value: string) {
  return (
    typeof value === 'string' &&
    value.length <= 32767 &&
    value.trim().length > 0 &&
    !/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(value) &&
    !/_x[0-9a-f]{4}_/iu.test(value)
  );
}

function pivotLabelKey(value: string) {
  // Use each character's full case mappings to catch expansions such as ß to ss
  // and contextual variants such as final sigma. Keep dotless i distinct.
  return value
    .replace(/[^\p{ASCII}]/gu, character => (character === 'ı' ? character : character.toLowerCase().toUpperCase()))
    .toLowerCase();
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

class PivotWorkbook extends Workbook {
  private readonly _groups = new Map<string, { index: number; sum: number }>();
  private readonly _cacheRelationship: string;
  private readonly _sourceSheetName: string;
  private readonly _rowField: string;
  private readonly _valueField: string;
  private readonly _dataCaption: string;
  private readonly _source: ReturnType<Workbook['createWorksheet']>;
  private readonly _summary: ReturnType<Workbook['createWorksheet']>;
  private readonly _sourceRows: [string, string | number][];
  private readonly _summaryRows: (string | number)[][];

  constructor({ rowField, valueField, rows, sourceSheetName = 'Source Data' }: PivotWorkbookOptions) {
    super();
    if (
      !isPivotText(sourceSheetName) ||
      sourceSheetName.length > 31 ||
      /[\\/?*:[\]]/.test(sourceSheetName) ||
      sourceSheetName.startsWith("'") ||
      sourceSheetName.endsWith("'") ||
      ['pivot summary', 'history'].includes(sourceSheetName.toLowerCase())
    ) {
      throw new Error('Invalid PivotTable source worksheet name.');
    }
    this._sourceSheetName = sourceSheetName;
    if (!isPivotText(rowField) || !isPivotText(valueField) || pivotLabelKey(rowField) === pivotLabelKey(valueField)) {
      throw new Error('Pivot source headers must be nonempty, distinct text without control characters.');
    }
    if (rows.length === 0 || rows.length >= 1_048_576) {
      throw new RangeError('A pivot workbook requires 1 to 1,048,575 source rows.');
    }

    this._rowField = rowField;
    this._valueField = valueField;
    const caption = `Sum of ${valueField}`;
    this._dataCaption = pivotLabelKey(caption) === pivotLabelKey(rowField) ? `${caption} (Total)` : caption;
    if (!isPivotText(this._dataCaption)) {
      throw new Error('Pivot value caption exceeds the supported text length.');
    }

    let total = 0;
    const sourceRows: [string, string | number][] = [[rowField, valueField]];
    const labelKeys = new Set<string>();
    for (const [label, value] of rows) {
      if (!Number.isFinite(value)) {
        throw new Error('Pivot source rows require a finite number.');
      }
      let group = this._groups.get(label);
      if (!group) {
        // Validate each distinct label once; repeated labels were already checked.
        const key = isPivotText(label) ? pivotLabelKey(label) : undefined;
        if (key === undefined) {
          throw new Error('Pivot source rows require a nonempty text label without control characters.');
        }
        if (labelKeys.has(key)) {
          throw new Error('Pivot labels that differ only by case are not supported.');
        }
        labelKeys.add(key);
        group = { index: this._groups.size, sum: 0 };
        this._groups.set(label, group);
      }
      group.sum += value;
      total += value;
      if (!Number.isFinite(group.sum) || !Number.isFinite(total)) {
        throw new RangeError('Pivot sum exceeds the numeric range.');
      }
      sourceRows.push([label, value]);
    }
    if (this._groups.size + 2 > 1_048_576) {
      throw new RangeError('The pivot summary exceeds the worksheet row limit.');
    }

    // The worksheets share these frozen rows, so the pivot cache cannot drift from the exported cells.
    const summaryRows: (string | number)[][] = [
      [rowField, this._dataCaption],
      ...Array.from(this._groups, ([label, group]): [string, number] => [label, group.sum]),
      ['Grand Total', total],
    ];
    for (const rowSet of [sourceRows, summaryRows]) {
      for (const row of rowSet) {
        Object.freeze(row);
      }
      Object.freeze(rowSet);
    }
    this._sourceRows = sourceRows;
    this._summaryRows = summaryRows;

    const source = this.createWorksheet({ name: this._sourceSheetName });
    this._source = source;
    source.setData(sourceRows);
    source.setColumns([{ width: 20 }, { width: 18 }]);

    const summary = this.createWorksheet({ name: 'Pivot Summary' });
    this._summary = summary;
    summary.setData(summaryRows);
    summary.setColumns([{ width: 20 }, { width: 22 }]);

    // The PivotTable sheet opens first, like Excel's own "New Worksheet" destination.
    this.addWorksheet(summary);
    this.addWorksheet(source);

    this._cacheRelationship = addPartRelationship(this.relations, 'pivotCacheDefinition', cachePart);
    // The destination worksheet links to the PivotTable through an implicit package relationship.
    if (summary.relations) {
      addPartRelationship(summary.relations, 'pivotTable', `../${tablePart}`);
    }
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
    // The frozen rows cannot be edited in place, so only replacing a worksheet's data array can desynchronize the cache.
    if (this._source.data !== this._sourceRows || this._summary.data !== this._summaryRows) {
      throw new Error('Pivot source and summary data cannot be replaced after creation. Create a new pivot workbook.');
    }
    if (this._source.name !== this._sourceSheetName || this._summary.name !== 'Pivot Summary') {
      throw new Error('Pivot source and summary worksheets cannot be renamed after creation.');
    }
    // Snapshot the pivot worksheets so a rename during incremental export cannot desynchronize the cache.
    const worksheets = this.worksheets.map(sheet =>
      sheet === this._source || sheet === this._summary ? Object.assign(Object.create(Object.getPrototypeOf(sheet)), sheet) : sheet,
    );
    const snapshot: Workbook = Object.assign(Object.create(Object.getPrototypeOf(this)), this, { worksheets });
    yield* super.generateFileEntries.call(snapshot);
    yield [`/xl/${tablePart}`, chunkXml(this._tableXml())];
    yield [`/xl/${cachePart}`, chunkXml(this._cacheXml())];
    yield [`/xl/${recordsPart}`, chunkXml(this._recordXml())];
    yield ['/xl/pivotTables/_rels/pivotTable1.xml.rels', partRelationships('pivotCacheDefinition', `../${cachePart}`)];
    yield ['/xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels', partRelationships('pivotCacheRecords', 'pivotCacheRecords1.xml')];
  }

  private *_cacheXml() {
    yield `${XMLDOM.declaration}<pivotCacheDefinition xmlns="${ns}" xmlns:r="${relNs}" r:id="rId1" recordCount="${this._sourceRows.length - 1}" createdVersion="3" refreshedVersion="3" minRefreshableVersion="3">`;
    yield `<cacheSource type="worksheet"><worksheetSource ref="A1:B${this._sourceRows.length}" sheet="${htmlEscape(this._sourceSheetName)}"/></cacheSource>`;
    yield `<cacheFields count="2"><cacheField name="${htmlEscape(this._rowField)}"><sharedItems count="${this._groups.size}">`;
    for (const label of this._groups.keys()) {
      yield `<s v="${htmlEscape(label)}"/>`;
    }
    yield `</sharedItems></cacheField><cacheField name="${htmlEscape(this._valueField)}"><sharedItems containsSemiMixedTypes="0" containsNonDate="1" containsString="0" containsNumber="1"/></cacheField></cacheFields></pivotCacheDefinition>`;
  }

  private *_recordXml() {
    const rows = this._sourceRows;
    yield `${XMLDOM.declaration}<pivotCacheRecords xmlns="${ns}" count="${rows.length - 1}">`;
    for (let row = 1; row < rows.length; row++) {
      yield `<r><x v="${this._groups.get(rows[row][0] as string)!.index}"/><n v="${rows[row][1]}"/></r>`;
    }
    yield '</pivotCacheRecords>';
  }

  private *_tableXml() {
    const count = this._groups.size;
    yield `${XMLDOM.declaration}<pivotTableDefinition xmlns="${ns}" name="PivotTable1" cacheId="${cacheId}" dataCaption="Values" compact="0" compactData="0" createdVersion="3" updatedVersion="3" minRefreshableVersion="3">`;
    yield `<location ref="A1:B${count + 2}" firstHeaderRow="1" firstDataRow="1" firstDataCol="1"/>`;
    yield `<pivotFields count="2"><pivotField axis="axisRow" showAll="0"><items count="${count + 1}">`;
    for (let index = 0; index < count; index++) {
      yield `<item x="${index}"/>`;
    }
    yield '<item t="default"/></items></pivotField><pivotField dataField="1" showAll="0"/></pivotFields>';
    yield `<rowFields count="1"><field x="0"/></rowFields><rowItems count="${count + 1}">`;
    for (let index = 0; index < count; index++) {
      yield `<i><x v="${index}"/></i>`;
    }
    yield '<i t="grand"><x/></i></rowItems><colItems count="1"><i><x/></i></colItems>';
    yield `<dataFields count="1"><dataField name="${htmlEscape(this._dataCaption)}" fld="1" subtotal="sum"/></dataFields>`;
    yield '<pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1"/></pivotTableDefinition>';
  }
}

/**
 * Creates a workbook containing one PivotTable with a text row field and a numeric sum.
 * Supply the complete source data here. Recreate the workbook when the input changes.
 */
export function createPivotWorkbook(options: PivotWorkbookOptions): Workbook {
  return new PivotWorkbook(options);
}
