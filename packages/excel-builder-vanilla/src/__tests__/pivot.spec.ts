import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { createExcelFile } from '../index.js';
import { createPivotWorkbook } from '../pivot.js';
import { nodeExcelStream } from '../streaming.js';

function xmlParts(bytes: Uint8Array) {
  return Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, data]) => [path, strFromU8(data)]));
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
  const workbook = createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows });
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
  expect(() => createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [] })).toThrow(RangeError);
  expect(() => createPivotWorkbook({ rowField: 'Sales', valueField: 'sales', rows: [['West', 1]] })).toThrow(/distinct/);
  expect(() => createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', Infinity]] })).toThrow(/finite/);
});

it('uses the configured worksheet name for the PivotTable refresh range', async () => {
  const workbook = createPivotWorkbook({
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
    expect(() => createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 1]], sourceSheetName })).toThrow(
      /source worksheet name/,
    );
  }
});

it('rejects ambiguous labels and text that cannot be preserved', () => {
  const create = (rows: [string, number][]) => createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows });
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
  expect(() => createPivotWorkbook({ rowField: 'Region', valueField: 'x'.repeat(32761), rows: [['West', 1]] })).toThrow(/caption/);
  expect(create([['x'.repeat(32767), 1]])).toBeDefined();
});

it('prevents edits that would leave the pivot cache and source out of sync', async () => {
  const create = () => createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 1]] });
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
  const workbook = createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 10]] });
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
  const workbook = createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows });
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
      createPivotWorkbook({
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

it('rejects a summary that exceeds the worksheet row limit', () => {
  const rows: [string, number][] = Array.from({ length: 1_048_575 }, (_, index) => [`Group ${index}`, 1]);
  expect(() => createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows })).toThrow(
    'The pivot summary exceeds the worksheet row limit.',
  );
}, 60_000);

it('rejects export when either generated worksheet is removed', async () => {
  for (const index of [0, 1]) {
    const workbook = createPivotWorkbook({ rowField: 'Region', valueField: 'Sales', rows: [['West', 1]] });
    workbook.worksheets.splice(index, 1);
    await expect(createExcelFile(workbook, 'Uint8Array')).rejects.toThrow(
      'Pivot source and summary worksheets must remain in the workbook.',
    );
  }
});
