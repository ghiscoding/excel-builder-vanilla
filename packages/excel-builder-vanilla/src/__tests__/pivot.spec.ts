import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { createExcelFile, Worksheet } from '../index.js';
import { createPivotWorkbook, type PivotWorkbookOptions } from '../pivot.js';
import { nodeExcelStream } from '../streaming.js';

function xmlParts(bytes: Uint8Array) {
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, data]) => [path, strFromU8(data)]));
}

/** Builds a one-row-field, one-sum PivotTable. */
function pivotWorkbook({
  rows,
  rowField,
  valueField,
  sourceSheetName,
}: {
  rows: (string | number)[][];
  rowField: string;
  valueField: string;
  sourceSheetName?: string;
}) {
  return createPivotWorkbook({
    source: { columns: [rowField, valueField], rows },
    sourceSheetName,
    rowFields: [rowField],
    values: [{ field: valueField }],
  });
}

async function consume(stream: AsyncIterable<Uint8Array>, chunks: Uint8Array[] = []) {
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

it('exports a linked PivotTable, saved cache, and precomputed summary through both exporters', async () => {
  const rows: [string, number][] = [
    ['West & North', 4],
    ['East', 2],
    ['West & North', -1],
  ];
  const workbook = pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows });
  rows[0][1] = 100;

  const files = xmlParts(await createExcelFile(workbook, 'Uint8Array'));
  const streamed = await consume(nodeExcelStream(workbook, { chunkSize: 37 }));
  expect(xmlParts(streamed)).toEqual(files);
  for (const xml of Object.values(files)) {
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')).toBeNull();
  }

  expect(files['[Content_Types].xml']).toContain('spreadsheetml.pivotCacheRecords+xml');
  const workbookXml = new DOMParser().parseFromString(files['xl/workbook.xml'], 'application/xml');
  const cacheRegistration = workbookXml.querySelector('pivotCache[cacheId="1"]')?.getAttribute('r:id');
  expect(cacheRegistration).toBeTruthy();
  const workbookRelationships = new DOMParser().parseFromString(files['xl/_rels/workbook.xml.rels'], 'application/xml');
  const cacheRelationship = workbookRelationships.querySelector(`Relationship[Id="${cacheRegistration}"]`);
  expect(cacheRelationship?.getAttribute('Target')).toBe('pivotCache/pivotCacheDefinition1.xml');
  expect(cacheRelationship?.getAttribute('Type')).toBe(
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition',
  );
  expect(files['xl/worksheets/_rels/sheet1.xml.rels']).toContain('Target="../pivotTables/pivotTable1.xml"');
  expect(files['xl/pivotTables/_rels/pivotTable1.xml.rels']).toContain('Target="../pivotCache/pivotCacheDefinition1.xml"');
  expect(files['xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels']).toContain('Target="pivotCacheRecords1.xml"');
  expect(files['xl/pivotTables/pivotTable1.xml']).toContain('<dataField name="Sum of Sales" fld="1" subtotal="sum"/>');
  expect(files['xl/pivotCache/pivotCacheDefinition1.xml']).toContain('<s v="West &amp; North"/>');
  expect(files['xl/pivotCache/pivotCacheDefinition1.xml']).toContain('<worksheetSource ref="A1:B4" sheet="Source Data"/>');
  expect(files['xl/pivotCache/pivotCacheRecords1.xml']).toContain(
    '<r><x v="0"/><n v="4"/></r><r><x v="1"/><n v="2"/></r><r><x v="0"/><n v="-1"/></r>',
  );
  expect(files['xl/worksheets/sheet1.xml']).toContain('r="B2"><v>3</v></c>');
  expect(files['xl/worksheets/sheet1.xml']).toContain('r="B4"><v>5</v></c>');
  expect(workbookXml.querySelector('sheets sheet:first-child')?.getAttribute('name')).toBe('Pivot Summary');
});

it('rejects empty sources, duplicate headers, and non-finite measures', () => {
  expect(() => pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [] })).toThrow(RangeError);
  expect(() => pivotWorkbook({ rowField: 'Sales', valueField: 'sales', rows: [['West', 1]] })).toThrow(/distinct/);
  expect(() => pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', Infinity]] })).toThrow(/finite/);
});

it('uses the configured worksheet name for the PivotTable refresh range', async () => {
  const workbook = pivotWorkbook({
    rowField: 'Region',
    valueField: 'Sales',
    rows: [['West', 1]],
    sourceSheetName: 'Pivot & Input',
  });
  const files = await workbook.generateFiles();
  expect(workbook.worksheets[1].name).toBe('Pivot & Input');
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain('ref="A1:B2" sheet="Pivot &amp; Input"');
});

it('rejects invalid or reserved PivotTable source worksheet names', () => {
  for (const sourceSheetName of ['Pivot Summary', 'History', "Name'", 'Source/Input', 'x'.repeat(32)]) {
    expect(() => pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 1]], sourceSheetName })).toThrow(
      /source worksheet name/,
    );
  }
});

it('rejects ambiguous labels and text that cannot be preserved', () => {
  const create = (rows: [string, number][]) => pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows });
  for (const [first, second] of [
    ['West', 'WEST'],
    ['STRASSE', 'Straße'],
    ['σ', 'ς'],
  ]) {
    expect(() =>
      create([
        [first, 1],
        [second, 2],
      ]),
    ).toThrow(/case/);
  }
  expect(() => create([['_x0041_', 1]])).toThrow();
  expect(() => create([['x'.repeat(32768), 1]])).toThrow();
  expect(() => pivotWorkbook({ rowField: 'Region', valueField: 'x'.repeat(32761), rows: [['West', 1]] })).toThrow(/caption/);
  expect(create([['x'.repeat(32767), 1]])).toBeDefined();
});

it('prevents edits that would leave the pivot cache and source out of sync', async () => {
  const create = () => pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 1]] });
  const renamed = create();
  renamed.worksheets[1].name = 'Transactions';
  await expect(createExcelFile(renamed, 'Uint8Array')).rejects.toThrow(/renamed/);
  for (const sheet of create().worksheets) {
    expect(() => {
      sheet.data[1][1] = 20;
    }).toThrow(TypeError);
    expect(Reflect.deleteProperty(sheet.data[1], 1)).toBe(false);
    expect(() => sheet.data.push(['East', 2])).toThrow(TypeError);
  }
  for (const index of [0, 1]) {
    const replaced = create();
    replaced.worksheets[index].data = replaced.worksheets[index].data.map(row => [...row]);
    await expect(createExcelFile(replaced, 'Uint8Array')).rejects.toThrow(/cannot be replaced/);
    await expect(consume(nodeExcelStream(replaced))).rejects.toThrow(/cannot be replaced/);
  }
});

it('exports the validated pivot worksheet names even when they change during streaming', async () => {
  const workbook = pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 10]] });
  const expected = xmlParts(await createExcelFile(workbook, 'Uint8Array'));
  const stream = nodeExcelStream(workbook);
  const first = await stream.next();
  expect(first.done).toBe(false);
  workbook.worksheets[1].name = 'Transactions';
  workbook.worksheets[0].name = 'Totals';
  expect(xmlParts(await consume(stream, [first.value!]))).toEqual(expected);
});

it('writes complete cache records across XML chunk boundaries', async () => {
  const rows: [string, number][] = Array.from({ length: 3000 }, (_, index) => [`Region ${index % 2}`, index]);
  const workbook = pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows });
  const files = xmlParts(await createExcelFile(workbook, 'Uint8Array'));
  const records = new DOMParser().parseFromString(files['xl/pivotCache/pivotCacheRecords1.xml'], 'application/xml');
  const entries = records.querySelectorAll('r');
  expect(records.querySelector('parsererror')).toBeNull();
  expect(entries).toHaveLength(rows.length);
  expect(entries[0].querySelector('n')?.getAttribute('v')).toBe('0');
  expect(entries[2999].querySelector('n')?.getAttribute('v')).toBe('2999');
});

it('rejects sums that overflow even when each source value is finite', () => {
  for (const labels of [
    ['West', 'West'],
    ['West', 'East'],
  ]) {
    expect(() =>
      pivotWorkbook({
        rowField: 'Region',
        valueField: 'Sales',
        rows: [
          [labels[0], Number.MAX_VALUE],
          [labels[1], Number.MAX_VALUE],
        ],
      }),
    ).toThrow('Pivot sum exceeds the numeric range.');
  }
});

it('rejects running totals and differences that overflow when every sum is finite', () => {
  const rows = [
    ['A', Number.MAX_VALUE],
    ['C', -Number.MAX_VALUE],
    ['B', Number.MAX_VALUE],
  ];
  const showDataAs = [
    { type: 'runningTotal', baseField: 'Region' },
    { type: 'difference', baseField: 'Region', baseItem: 'previous' },
  ] as const;
  for (const type of showDataAs) {
    const options = {
      source: { columns: ['Region', 'Sales'], rows: type.type === 'difference' ? [rows[0], rows[1]] : rows },
      rowFields: [{ field: 'Region', sort: 'ascending' }],
      values: [{ field: 'Sales', showDataAs: type }],
      grandTotals: { rows: false, columns: false },
    } satisfies PivotWorkbookOptions;
    expect(() => createPivotWorkbook(options)).toThrow('Pivot summary values exceed the numeric range.');
  }
});

it('rejects a summary that exceeds the worksheet row limit', () => {
  const rows: [string, number][] = Array.from({ length: 1_048_575 }, (_, index) => [`Group ${index}`, 1]);
  expect(() => pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows })).toThrow(
    'The pivot summary exceeds the worksheet row limit.',
  );
}, 60_000);

it('rejects export when either generated worksheet is removed', async () => {
  for (const index of [0, 1]) {
    const workbook = pivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 1]] });
    workbook.worksheets.splice(index, 1);
    await expect(createExcelFile(workbook, 'Uint8Array')).rejects.toThrow(
      'Pivot source and summary worksheets must remain in the workbook.',
    );
  }
});

const salesColumns = ['Region', 'Country', 'Channel', 'Order Id', 'Order Date', 'Amount'];
const salesRows = [
  ['West', 'USA', 'Web', 'A1', new Date(2024, 0, 15), 100],
  ['West', 'Canada', 'Store', 'A2', new Date(2024, 1, 15), 50],
  ['East', 'Japan', 'Web', 'A3', new Date(2025, 1, 12), 70],
  ['West', 'USA', 'Store', 'A4', new Date(2025, 2, 4), 30],
];
const salesSource = { columns: salesColumns, rows: salesRows };

function parse(xml: string) {
  return new DOMParser().parseFromString(xml, 'application/xml');
}

async function pivotParts(options: PivotWorkbookOptions) {
  const files = await createPivotWorkbook(options).generateFiles();
  return {
    files,
    table: parse(files['/xl/pivotTables/pivotTable1.xml']),
    cache: parse(files['/xl/pivotCache/pivotCacheDefinition1.xml']),
    records: parse(files['/xl/pivotCache/pivotCacheRecords1.xml']),
  };
}

function attributes(node: Document | Element, selector: string, name: string) {
  return [...node.querySelectorAll(selector)].map(element => element.getAttribute(name));
}

it('exports a multi-field PivotTable with a date group, a filter, and several value fields', async () => {
  const { files, table, cache, records } = await pivotParts({
    source: salesSource,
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
  for (const doc of [table, cache, records]) {
    expect(doc.querySelector('parsererror')).toBeNull();
  }
  expect(cache.querySelector('worksheetSource')?.getAttribute('ref')).toBe('A1:F5');
  expect(attributes(cache, 'cacheField', 'name')).toEqual([...salesColumns, 'Years (Order Date)']);
  const dateField = cache.querySelectorAll('cacheField')[4];
  expect(dateField.getAttribute('numFmtId')).toBe('14');
  expect(dateField.querySelector('sharedItems')?.getAttribute('containsDate')).toBe('1');
  expect(dateField.querySelector('d')?.getAttribute('v')).toBe('2024-01-15T00:00:00');
  expect(dateField.querySelector('fieldGroup')?.getAttribute('par')).toBe('6');
  const years = cache.querySelectorAll('cacheField')[6];
  expect(years.getAttribute('databaseField')).toBe('0');
  expect(years.querySelector('fieldGroup')?.getAttribute('base')).toBe('4');
  expect(years.querySelector('rangePr')?.getAttribute('groupBy')).toBe('years');
  expect(attributes(years, 'groupItems s', 'v')).toEqual(['<1/15/2024', '2024', '2025', '>3/5/2025']);
  expect(records.querySelectorAll('r')).toHaveLength(4);
  expect(files['/xl/pivotCache/pivotCacheRecords1.xml']).toContain(
    'count="4"><r><x v="0"/><x v="0"/><x v="0"/><s v="A1"/><x v="0"/><n v="100"/></r>',
  );

  expect(table.querySelector('location')?.getAttribute('ref')).toBe('A3:G13');
  expect(table.querySelector('location')?.getAttribute('rowPageCount')).toBe('1');
  expect(attributes(table, 'rowFields field', 'x')).toEqual(['0', '1']);
  expect(attributes(table, 'colFields field', 'x')).toEqual(['6', '-2']);
  expect(attributes(table, 'pageFields pageField', 'fld')).toEqual(['2']);
  expect(attributes(table, 'pivotField', 'axis')).toEqual(['axisRow', 'axisRow', 'axisPage', null, null, null, 'axisCol']);
  expect(attributes(table, 'pivotField', 'subtotalTop')).toEqual(Array(7).fill('0'));
  expect(attributes(table, 'rowItems i', 't')).toEqual([null, null, null, 'default', null, null, 'default', 'grand']);
  expect(attributes(table, 'colItems i', 't')).toEqual([null, null, null, null, 'grand', 'grand']);
  const dataFields = table.querySelectorAll('dataField');
  expect(dataFields[0].getAttribute('subtotal')).toBe('sum');
  expect(dataFields[1].getAttribute('name')).toBe('Count of Order Id');
  expect(dataFields[1].getAttribute('subtotal')).toBe('count');
  const formatId = dataFields[0].getAttribute('numFmtId');
  expect(files['/xl/styles.xml']).toContain(`<numFmt numFmtId="${formatId}" formatCode="&quot;$&quot;#,##0"/>`);

  // The precomputed cells hold the values Excel displays before any refresh.
  const summary = files['/xl/worksheets/sheet1.xml'];
  expect(summary).toMatch(/r="B13"><v>150<\/v>/);
  expect(summary).toMatch(/r="F13"><v>250<\/v>/);
  expect(summary).toMatch(/r="G13"><v>4<\/v>/);
  expect(files['/xl/workbook.xml']).toContain('<sheet name="Pivot"');
});

it('applies layout, subtotal, grand total, values axis, and sort options', async () => {
  const outline = await pivotParts({
    source: salesSource,
    rowFields: [{ field: 'Region', sort: 'ascending' }, 'Country'],
    values: [{ field: 'Amount' }, { field: 'Amount', aggregator: 'average' }],
    valuesAxis: 'rows',
    layout: 'outline',
    subtotals: 'none',
    grandTotals: { rows: false, columns: false },
  });
  const root = outline.table.documentElement;
  expect(root.getAttribute('dataOnRows')).toBe('1');
  expect(root.getAttribute('compact')).toBe('0');
  expect(root.getAttribute('outline')).toBe('1');
  expect(root.getAttribute('rowGrandTotals')).toBe('0');
  expect(root.getAttribute('colGrandTotals')).toBe('0');
  expect(attributes(outline.table, 'rowFields field', 'x')).toEqual(['0', '1', '-2']);
  const region = outline.table.querySelector('pivotField')!;
  expect(region.getAttribute('sortType')).toBe('ascending');
  expect(region.getAttribute('defaultSubtotal')).toBe('0');
  expect(attributes(region, 'item', 'x')).toEqual(['1', '0']);
  expect(outline.table.querySelector('rowItems i[t]')).toBeNull();
  expect(attributes(outline.table, 'dataField', 'subtotal')).toEqual(['sum', 'average']);

  const tabular = await pivotParts({
    source: salesSource,
    rowFields: ['Region', 'Country'],
    values: [{ field: 'Amount' }],
    layout: 'tabular',
  });
  expect(tabular.table.documentElement.getAttribute('outline')).toBeNull();
  expect(attributes(tabular.table, 'pivotField', 'outline')).toEqual(Array(6).fill('0'));
  expect(attributes(tabular.table, 'rowItems i', 'r')).toEqual([null, '1', null, null, null, null]);
  expect(attributes(tabular.table, 'rowItems i', 't')).toEqual([null, null, 'default', null, 'default', 'grand']);
});

it('accepts numeric, boolean, date, and blank items and labels blanks', async () => {
  const { files, table, cache } = await pivotParts({
    source: {
      columns: ['Key', 'Value'],
      rows: [
        [1, 1],
        [true, 2],
        [null, 3],
        ['', 4],
        [new Date(2024, 0, 2), 5],
        ['Text', null],
      ],
    },
    rowFields: ['Key'],
    values: [{ field: 'Value', aggregator: 'max' }],
    blankLabel: 'Missing',
  });
  const shared = cache.querySelector('sharedItems')!;
  expect(shared.getAttribute('containsBlank')).toBe('1');
  expect(shared.getAttribute('containsMixedTypes')).toBe('1');
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain(
    'count="5"><n v="1"/><b v="1"/><m/><d v="2024-01-02T00:00:00"/><s v="Text"/></sharedItems>',
  );
  expect(cache.querySelectorAll('sharedItems')[1].getAttribute('containsBlank')).toBe('1');
  expect(table.querySelector('item[n]')?.getAttribute('n')).toBe('Missing');
  expect(table.querySelector('item[n]')?.getAttribute('x')).toBe('2');
  const source = files['/xl/worksheets/sheet2.xml'];
  expect(source).toContain('<row r="4"><c r="B4"><v>3</v></c></row>');
  expect(source).toContain('<row r="7"><c t="s" r="A7"><v>');
  expect(files['/xl/sharedStrings.xml']).toContain('<t>Missing</t>');
});

it('writes page selections, date groups, and Show Values As settings', async () => {
  const { table, cache } = await pivotParts({
    source: salesSource,
    rowFields: ['Region'],
    columnFields: [{ field: 'Order Date', groupBy: ['months', 'years', 'quarters', 'days'] }],
    filterFields: [
      { field: 'Channel', selectedItems: ['Web'] },
      { field: 'Country', selectedItems: ['USA', 'Japan'] },
    ],
    values: [
      { field: 'Amount', showDataAs: 'percentOfTotal' },
      { field: 'Amount', caption: 'Share', showDataAs: 'percentOfColumn', numberFormat: '0.0%' },
      { field: 'Amount', caption: 'Running', showDataAs: { type: 'runningTotal', baseField: 'Region' } },
      { field: 'Amount', caption: 'Change', showDataAs: { type: 'difference', baseField: 'Region', baseItem: 'previous' } },
      { field: 'Amount', caption: 'Versus West', showDataAs: { type: 'difference', baseField: 'Region', baseItem: { value: 'West' } } },
    ],
  });
  const groups = [...cache.querySelectorAll('cacheField[databaseField="0"]')];
  expect(groups.map(field => field.querySelector('rangePr')?.getAttribute('groupBy'))).toEqual(['days', 'months', 'quarters', 'years']);
  expect(groups.map(field => field.querySelector('groupItems')?.getAttribute('count'))).toEqual(['368', '14', '6', '4']);
  expect(attributes(table, 'colFields field', 'x')).toEqual(['9', '8', '7', '6', '-2']);
  expect(attributes(table, 'pageField', 'item')).toEqual(['0', null]);
  const country = table.querySelectorAll('pivotField')[1];
  expect(country.getAttribute('multipleItemSelectionAllowed')).toBe('1');
  expect(attributes(country, 'item', 'h')).toEqual([null, '1', null, null]);
  expect(attributes(table, 'dataField', 'showDataAs')).toEqual(['percentOfTotal', 'percentOfCol', 'runTotal', 'difference', 'difference']);
  expect(attributes(table, 'dataField', 'baseItem')).toEqual(['0', '0', '0', '1048828', '0']);
  expect(table.querySelector('dataField')?.getAttribute('numFmtId')).toBe('10');
});

it('composes with caller worksheets, configurable names, and the active sheet', async () => {
  const workbook = createPivotWorkbook({
    source: salesSource,
    sourceSheetName: 'Orders',
    summarySheetName: 'Summary',
    rowFields: ['Region'],
    values: [{ field: 'Amount' }],
  });
  const cover = workbook.createWorksheet({ name: 'Cover' });
  workbook.addWorksheet(cover);
  workbook.worksheets.unshift(workbook.worksheets.pop()!);
  const files = await workbook.generateFiles();
  expect(attributes(parse(files['/xl/workbook.xml']), 'sheet', 'name')).toEqual(['Cover', 'Summary', 'Orders']);
  expect(files['/xl/workbook.xml']).toContain('<bookViews><workbookView activeTab="1"/></bookViews><sheets>');
  expect(files['/xl/worksheets/_rels/sheet2.xml.rels']).toContain('Target="../pivotTables/pivotTable1.xml"');
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain('sheet="Orders"');

  const opensOnCover = createPivotWorkbook({
    source: salesSource,
    rowFields: ['Region'],
    values: [{ field: 'Amount' }],
    activeSheet: 'Cover',
  });
  await expect(opensOnCover.generateFiles()).rejects.toThrow(/active worksheet "Cover"/);
  opensOnCover.addWorksheet(opensOnCover.createWorksheet({ name: 'Cover' }));
  expect((await opensOnCover.generateFiles())['/xl/workbook.xml']).toContain('activeTab="2"');

  workbook.worksheets[1].name = 'Renamed';
  await expect(workbook.generateFiles()).rejects.toThrow(/renamed/);
  expect(() => createPivotWorkbook({ source: salesSource, summarySheetName: 'Bad/Name', values: [{ field: 'Amount' }] })).toThrow(
    /summary worksheet name/,
  );
});

it('uses an existing worksheet range as the source without modifying it', async () => {
  const date = new Date(2024, 4, 6);
  const sheet = new Worksheet({ name: 'Data' });
  const data = [['Title'], [null, 'Region', 'Day', 'Amount'], [null, 'West', date, 10], [null, 'East', date, 5], ['outside']];
  sheet.setData(data as any);
  const workbook = createPivotWorkbook({
    source: { worksheet: sheet, range: 'B2:D4' },
    rowFields: [{ field: 'Day', groupBy: ['years'] }],
    values: [{ field: 'Amount' }],
  });
  const files = await workbook.generateFiles();
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain('<worksheetSource ref="B2:D4" sheet="Data"/>');
  expect(files['/xl/worksheets/sheet2.xml']).toMatch(/<c s="\d+" r="C3"><v>4541[78]/);
  expect(sheet.data[2][2]).toBe(date);
  expect(files['/xl/worksheets/sheet1.xml']).toContain('<v>15</v>');

  sheet.data[3][3] = 6;
  await expect(workbook.generateFiles()).rejects.toThrow(/source worksheet changed/);
  expect(() => createPivotWorkbook({ source: { worksheet: sheet, range: 'B2' }, values: [{ field: 'Amount' }] })).toThrow(/range/);
});

it('exports worksheet date timestamps with the same serial and cache item as Date objects', async () => {
  const date = new Date(2024, 0, 1, 12);
  const timestamp = { value: date.getTime(), metadata: { type: 'date' as const } };
  const sheet = new Worksheet({ name: 'Data' });
  sheet.setData([
    ['Day', 'Amount'],
    [timestamp, 2],
    [date, 3],
  ]);
  const workbook = createPivotWorkbook({
    source: { worksheet: sheet },
    rowFields: ['Day'],
    values: [{ field: 'Amount' }],
  });
  const files = await workbook.generateFiles();
  const source = parse(files['/xl/worksheets/sheet2.xml']);
  const numericDate = source.querySelector('c[r="A2"]');
  const objectDate = source.querySelector('c[r="A3"]');
  expect(numericDate?.getAttribute('s')).toMatch(/^[1-9]\d*$/);
  expect(numericDate?.textContent).toBe(objectDate?.textContent);
  const dateFromSerial = new Date(Math.round((Number(numericDate?.textContent) - 25569) * 86_400_000));
  const cache = parse(files['/xl/pivotCache/pivotCacheDefinition1.xml']);
  expect(attributes(cache, 'sharedItems d', 'v')).toEqual([dateFromSerial.toISOString().slice(0, 19)]);
  expect(workbook.worksheets[0].data[1][1]).toBe(5);
  expect(sheet.data[1][0]).toBe(timestamp);
  expect(timestamp.metadata).toEqual({ type: 'date' });
});

it('ignores overflow in unused sums without suppressing overflow for averages', () => {
  const source = {
    columns: ['Label', 'Large', 'Small'],
    rows: [
      ['A', 1e308, 1],
      ['A', 1e308, 2],
    ],
  };
  const workbook = createPivotWorkbook({
    source,
    rowFields: ['Label'],
    values: [
      { field: 'Large', aggregator: 'count' },
      { field: 'Large', aggregator: 'countNums' },
      { field: 'Large', aggregator: 'min' },
      { field: 'Large', aggregator: 'max' },
      { field: 'Small' },
    ],
  });
  expect(workbook.worksheets[0].data[2].slice(1)).toEqual([2, 2, 1e308, 1e308, 3]);
  expect(() => createPivotWorkbook({ source, values: [{ field: 'Large', aggregator: 'average' }] })).toThrow(/sum exceeds/);
});

it('rejects unknown fields, invalid aggregators, and duplicate headers', () => {
  const create = (options: Partial<PivotWorkbookOptions>) =>
    createPivotWorkbook({ source: salesSource, values: [{ field: 'Amount' }], ...options });
  expect(() => create({ rowFields: ['Missing'] })).toThrow('Unknown pivot field "Missing".');
  expect(() => create({ values: [{ field: 'Region', aggregator: 'sum' }] })).toThrow(/must contain only numbers/);
  expect(() => create({ values: [{ field: 'Country', aggregator: 'average' }] })).toThrow(/average aggregator/);
  expect(() => create({ values: [{ field: 'Region', aggregator: 'distinctCount' as any }] })).toThrow(/Data Model/);
  expect(() => create({ source: { columns: ['Amount', 'amount'], rows: [[1, 2]] } })).toThrow(/distinct/);
  expect(() => create({ rowFields: ['Region'], columnFields: ['region'] })).toThrow(/only be used once/);
  expect(() => create({ rowFields: [{ field: 'Region', groupBy: ['years'] }] })).toThrow(/only dates to be grouped/);
  expect(() => create({ filterFields: [{ field: 'Channel', selectedItems: ['Phone'] }] })).toThrow(/was not found/);
  expect(() => create({ values: [] })).toThrow(/at least one value/);
  expect(() => create({ values: [{ field: 'Amount', caption: 'Region' }] })).toThrow(/must differ/);
  expect(() =>
    create({
      rowFields: ['Region'],
      source: {
        columns: ['Region', 'Amount'],
        rows: [
          ['West', 1],
          ['WEST', 2],
        ],
      },
    }),
  ).toThrow(/differ only by case/);
  expect(() => create({ source: { columns: ['Region', 'Amount'], rows: [['_x0041_', 1]] } })).toThrow(/escape/);
});

it('infers a source range from a worksheet with 150,000 data rows', () => {
  const sheet = new Worksheet({ name: 'Large source' });
  const row = [1];
  sheet.setData([['Amount'], ...Array<typeof row>(150_000).fill(row)]);
  const workbook = createPivotWorkbook({ source: { worksheet: sheet }, values: [{ field: 'Amount' }] });
  expect(workbook.worksheets[0].data[1][1]).toBe(150_000);
});

it('keeps generated formatted source and summary cells immutable', async () => {
  const workbook = createPivotWorkbook({
    source: { columns: ['Day', 'Amount'], rows: [[new Date(2024, 0, 1), 2]] },
    rowFields: ['Day'],
    values: [{ field: 'Amount', numberFormat: '0.00' }],
  });
  const sourceDate = workbook.worksheets[1].data[1][0];
  const summaryValue = workbook.worksheets[0].data[1][1];
  expect(sourceDate).toMatchObject({ metadata: { type: 'number' } });
  expect(summaryValue).toMatchObject({ value: 2, metadata: { style: expect.any(Number) } });
  for (const cell of [sourceDate, summaryValue]) {
    if (!cell || typeof cell !== 'object' || !('metadata' in cell) || !cell.metadata) {
      throw new Error('Expected a formatted cell with metadata.');
    }
    expect(Reflect.set(cell, 'value', 45_000)).toBe(false);
    expect(Reflect.set(cell.metadata, 'style', 0)).toBe(false);
  }
  const files = await workbook.generateFiles();
  expect(files['/xl/worksheets/sheet2.xml']).toContain('<v>45292</v>');
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain('<d v="2024-01-01T00:00:00"/>');
});

it('computes running totals across sparse positions without crossing outer fields or the opposite axis', () => {
  const options = {
    source: {
      columns: ['Team', 'Stage', 'Channel', 'Amount'],
      rows: [
        ['A', 1, 'Web', 4],
        ['A', 4, 'Web', 8],
        ['A', 3, 'Store', 10],
        ['B', 2, 'Web', 2],
        ['B', 3, 'Store', 3],
      ],
    },
    values: [{ field: 'Amount', showDataAs: { type: 'runningTotal', baseField: 'Stage' } }],
    layout: 'tabular',
    subtotals: 'none',
    grandTotals: { rows: false, columns: false },
  } satisfies PivotWorkbookOptions;
  const axis = ['Team', { field: 'Stage', sort: 'ascending' }] as const;
  const alongRows = createPivotWorkbook({ ...options, rowFields: axis, columnFields: ['Channel'] });
  expect(alongRows.worksheets[0].data.slice(-5).map(row => row.slice(2))).toEqual([
    [4, 0],
    [4, 10],
    [12, 10],
    [2, 0],
    [2, 3],
  ]);
  const alongColumns = createPivotWorkbook({ ...options, rowFields: ['Channel'], columnFields: axis });
  expect(alongColumns.worksheets[0].data.slice(-2).map(row => row.slice(1))).toEqual([
    [4, 4, 12, 2, 2],
    [0, 10, 10, 0, 3],
  ]);
});

const baseOptions = {
  source: {
    columns: ['Region', 'Sales'],
    rows: [
      ['West', 1],
      ['East', 2],
    ],
  },
  rowFields: ['Region'],
  values: [{ field: 'Sales' }],
};
const create = (changes: Record<string, unknown>) => createPivotWorkbook({ ...baseOptions, ...changes } as PivotWorkbookOptions);
const dayOptions = {
  source: {
    columns: ['Day', 'Sales'],
    rows: [
      [new Date(2024, 0, 5), 1],
      [new Date(2025, 2, 5), 2],
    ],
  },
  values: [{ field: 'Sales' }],
};

it('rejects invalid source cells and source shapes', () => {
  const sheet = new Worksheet({ name: 'Data' });
  const source = (columns: string[], rows: unknown[]) => ({ source: { columns, rows } });
  const cases: [Record<string, unknown>, RegExp][] = [
    [source(['Region', 'Sales'], [[{ value: '=1', metadata: { type: 'formula' } }, 1]]), /cannot contain formulas/],
    [source(['Region', 'Sales'], [[new Date(Number.NaN), 1]]), /between 1900 and 9999/],
    [source(['Region', 'Sales'], [[1n, 1]]), /must be strings, numbers/],
    [source(['Region', 'Sales'], ['West']), /rows must be arrays/],
    [source(['Region', 'Sales'], [['West', 1, 2]]), /more cells than there are columns/],
    [source([], [[]]), /1 to 16,384 columns/],
    [{ source: {} }, /requires columns and rows/],
    [{ source: { worksheet: sheet }, sourceSheetName: 'Other' }, /cannot be combined with a worksheet source/],
  ];
  for (const [changes, message] of cases) {
    expect(() => create(changes)).toThrow(message);
  }
});

it('rejects invalid axis, filter, layout, and value options', () => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ rowFields: [{ field: 'Region', sort: 'sideways' }] }, /sort order/],
    [{ rowFields: [], filterFields: [{ field: 'Region', selectedItems: [] }] }, /requires at least one selected item/],
    [{ layout: 'grid' }, /Unsupported pivot layout/],
    [{ subtotals: 'middle' }, /Unsupported pivot subtotals/],
    [{ blankLabel: ' ' }, /blank label/],
    [{ valuesAxis: 'diagonal' }, /values axis/],
    [{ values: [{ field: 'Sales', aggregator: 'median' }] }, /Unsupported pivot aggregator/],
    [{ values: [{ field: 'Sales', caption: ' ' }] }, /caption/],
    [{ values: [{ field: 'Sales', numberFormat: ' ' }] }, /number formats/],
    [{ values: [{ field: 'Sales', showDataAs: 'bogus' }] }, /Unsupported pivot showDataAs/],
    [{ values: [{ field: 'Sales', showDataAs: { type: 'runningTotal', baseField: 'Sales' } }] }, /ungrouped row or column field/],
    [
      { values: [{ field: 'Sales', showDataAs: { type: 'difference', baseField: 'Region', baseItem: { value: 'North' } } }] },
      /base item was not found/,
    ],
  ];
  for (const [changes, message] of cases) {
    expect(() => create(changes)).toThrow(message);
  }
  expect(() => createPivotWorkbook({ ...dayOptions, rowFields: [{ field: 'Day', groupBy: ['decades'] }] } as any)).toThrow(
    /Unsupported pivot date grouping/,
  );
});

it('rejects a summary that exceeds the worksheet column limit', () => {
  const rows = Array.from({ length: 16_400 }, (_, index) => ['West', `Column ${index}`, 1]);
  expect(() =>
    createPivotWorkbook({
      source: { columns: ['Region', 'Channel', 'Sales'], rows },
      rowFields: ['Region'],
      columnFields: ['Channel'],
      values: [{ field: 'Sales' }],
    }),
  ).toThrow('The pivot summary exceeds the worksheet column limit.');
}, 60_000);

it('orders numbers before text and sorts date groups in descending order', async () => {
  const mixed = create({
    source: {
      columns: ['Region', 'Sales'],
      rows: [
        ['b', 1],
        [1, 2],
        ['a', 3],
      ],
    },
    rowFields: [{ field: 'Region', sort: 'ascending' }],
  });
  expect(mixed.worksheets[0].data.map(row => row[0])).toEqual(['Row Labels', 1, 'a', 'b', 'Grand Total']);

  const grouped = createPivotWorkbook({ ...dayOptions, rowFields: [{ field: 'Day', groupBy: ['years'], sort: 'descending' }] });
  expect(grouped.worksheets[0].data.map(row => row[0])).toEqual(['Row Labels', '2025', '2024', 'Grand Total']);
});

it('generates unique names for date groups and default value captions', async () => {
  const workbook = createPivotWorkbook({
    source: { columns: ['Day', 'Years (Day)', 'Sales'], rows: [[new Date(2024, 0, 5), 'x', 1]] },
    rowFields: [{ field: 'Day', groupBy: ['years'] }],
    values: [{ field: 'Sales' }, { field: 'Sales' }, { field: 'Sales' }],
  });
  const files = await workbook.generateFiles();
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain('name="Years (Day) 2"');
  const table = files['/xl/pivotTables/pivotTable1.xml'];
  for (const caption of ['Sum of Sales', 'Sum of Sales (Total)', 'Sum of Sales2']) {
    expect(table).toContain(`name="${caption}"`);
  }
});

it('labels boolean, blank, and date items in subtotal rows', () => {
  const workbook = createPivotWorkbook({
    source: {
      columns: ['Flag', 'Region', 'Sales'],
      rows: [
        [true, 'a', 1],
        [null, 'a', 2],
        [new Date(2024, 0, 5), 'a', 3],
      ],
    },
    rowFields: ['Flag', 'Region'],
    values: [{ field: 'Sales' }],
    subtotals: 'bottom',
  });
  const labels = workbook.worksheets[0].data.map(row => row[0]);
  expect(labels).toEqual(expect.arrayContaining(['TRUE Total', '(blank) Total', '1/5/2024 Total']));
});

it('computes running totals over zero values and percentages of a row', () => {
  const running = createPivotWorkbook({
    source: {
      columns: ['Region', 'Channel', 'Sales'],
      rows: [
        ['A', 'x', 0],
        ['B', 'x', 0],
        ['A', 'y', 1],
        ['B', 'y', 2],
      ],
    },
    rowFields: [{ field: 'Region', sort: 'ascending' }],
    columnFields: [{ field: 'Channel', sort: 'ascending' }],
    values: [{ field: 'Sales', showDataAs: { type: 'runningTotal', baseField: 'Region' } }],
    grandTotals: { rows: false, columns: false },
  });
  expect(running.worksheets[0].data.slice(-2).map(row => row.slice(1))).toEqual([
    [0, 1],
    [0, 3],
  ]);

  const percent = createPivotWorkbook({
    source: {
      columns: ['Region', 'Channel', 'Sales'],
      rows: [
        ['A', 'x', 1],
        ['A', 'y', 3],
      ],
    },
    rowFields: ['Region'],
    columnFields: ['Channel'],
    values: [{ field: 'Sales', showDataAs: 'percentOfRow' }],
  });
  expect(percent.worksheets[0].data.slice(-2).map(row => row.slice(1).map(cell => (cell as { value: number }).value))).toEqual([
    [0.25, 0.75, 1],
    [0.25, 0.75, 1],
  ]);
});

it('exports wrapped nulls as blanks in both the source worksheet and the saved Pivot cache', async () => {
  const sheet = new Worksheet({ name: 'Data' });
  sheet.setData([
    ['Label', 'Amount'],
    [{ value: null }, 1],
    [{ value: null, metadata: { type: 'date' } }, 2],
  ]);
  const workbook = createPivotWorkbook({ source: { worksheet: sheet }, rowFields: ['Label'], values: [{ field: 'Amount' }] });
  const parts = xmlParts(await createExcelFile(workbook, 'Uint8Array'));
  const source = parse(parts['xl/worksheets/sheet2.xml']);
  expect(attributes(source, 'row c', 'r')).toEqual(['A1', 'B1', 'B2', 'B3']);
  expect(parts['xl/sharedStrings.xml']).not.toContain('<t>null</t>');
  const cache = parse(parts['xl/pivotCache/pivotCacheDefinition1.xml']);
  expect(cache.querySelector('cacheField[name="Label"] sharedItems')?.firstElementChild?.localName).toBe('m');
  const records = parse(parts['xl/pivotCache/pivotCacheRecords1.xml']);
  expect(attributes(records, 'r x', 'v')).toEqual(['0', '0']);
});

it('exports blank date cells and long text in worksheet sources and rejects changed headers', async () => {
  const sheet = new Worksheet({ name: 'Data' });
  sheet.setData([
    ['Day', 'Note', 'Amount'],
    [new Date(2024, 0, 5), 'x'.repeat(256), 1],
    [{ value: null, metadata: { type: 'date' } }, 'short', 2],
    [{ value: '', metadata: { type: 'date' } }, 'short', 3],
  ] as any);
  const workbook = createPivotWorkbook({ source: { worksheet: sheet, range: 'A1:C6' }, rowFields: ['Day'], values: [{ field: 'Amount' }] });
  const files = await workbook.generateFiles();
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain('longText="1"');
  expect(files['/xl/pivotCache/pivotCacheDefinition1.xml']).toContain('<worksheetSource ref="A1:C6" sheet="Data"/>');

  sheet.data[0][0] = 'Other';
  await expect(workbook.generateFiles()).rejects.toThrow(/source worksheet changed/);
});

it('renders sparse summaries with multiple values and preserves blank intersections on export', async () => {
  const workbook = createPivotWorkbook({
    source: {
      columns: ['Region', 'Channel', 'Sales', 'Count'],
      rows: [
        ['A', 'x', 2, 1],
        ['B', 'y', 3, 4],
        ['C', 'z', 5, 6],
        ['D', 'w', 7, 8],
      ],
    },
    rowFields: ['Region'],
    columnFields: ['Channel'],
    values: [{ field: 'Sales' }, { field: 'Count' }],
    grandTotals: { rows: false, columns: false },
  });
  expect(workbook.worksheets[0].data.slice(-4).map(row => row.slice(1))).toEqual([
    [2, 1, null, null, null, null, null, null],
    [null, null, 3, 4, null, null, null, null],
    [null, null, null, null, 5, 6, null, null],
    [null, null, null, null, null, null, 7, 8],
  ]);
  const files = xmlParts(await createExcelFile(workbook, 'Uint8Array'));
  expect(xmlParts(await consume(nodeExcelStream(workbook)))).toEqual(files);
});
