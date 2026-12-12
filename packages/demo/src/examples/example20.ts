import { downloadExcelFile } from 'excel-builder-vanilla';
import { createPivotWorkbook } from 'excel-builder-vanilla/pivot';

const regions = ['West', 'East', 'North', 'South'];
// Each row of amounts represents four separate sales, one per region.
const saleAmounts = [
  [120, 90, 75, 105],
  [180, 60, 95, 130],
  [145, 110, 80, 90],
  [90, 135, 115, 80],
  [210, 75, 125, 155],
  [135, 125, 70, 100],
  [160, 80, 90, 145],
  [125, 150, 105, 115],
  [175, 95, 85, 165],
  [110, 140, 110, 85],
  [155, 100, 100, 120],
  [195, 115, 130, 140],
];
const sales = saleAmounts.flatMap(amounts => amounts.map((amount, index): [string, number] => [regions[index], amount]));
// The same sales with a channel and an order date (2024 and 2025) for the advanced PivotTable.
const detailedSales = saleAmounts.flatMap((amounts, round) =>
  amounts.map((amount, index): [string, string, Date, number] => [
    regions[index],
    (round + index) % 2 ? 'Web' : 'Store',
    new Date(2024 + Math.floor(round / 6), (round % 6) * 2, 5 + index),
    amount,
  ]),
);

function appendSaleRow(table: HTMLTableSectionElement, label: string, amount: number) {
  const row = table.insertRow();
  const heading = document.createElement('th');
  heading.scope = 'row';
  heading.textContent = label;
  row.appendChild(heading);
  row.insertCell().textContent = String(amount);
}

export default class Example20 {
  private button?: HTMLButtonElement | null;
  private advancedButton?: HTMLButtonElement | null;

  private exportWorkbook = () => {
    const workbook = createPivotWorkbook({
      source: { columns: ['Region', 'Sales'], rows: sales },
      rowFields: ['Region'],
      values: [{ field: 'Sales' }],
    });
    return downloadExcelFile(workbook, 'Workbook-PivotTable.xlsx');
  };

  private exportAdvancedWorkbook = () => {
    const workbook = createPivotWorkbook({
      source: { columns: ['Region', 'Channel', 'Order Date', 'Sales'], rows: detailedSales },
      rowFields: [{ field: 'Region', sort: 'ascending' }],
      columnFields: [{ field: 'Order Date', groupBy: ['years'] }],
      filterFields: ['Channel'],
      values: [
        { field: 'Sales', caption: 'Revenue', numberFormat: '"$"#,##0' },
        { field: 'Sales', aggregator: 'average', caption: 'Avg Sale', numberFormat: '"$"#,##0.00' },
        { field: 'Sales', aggregator: 'count', caption: 'Orders' },
        { field: 'Sales', caption: '% of Revenue', showDataAs: 'percentOfTotal' },
      ],
    });
    return downloadExcelFile(workbook, 'Workbook-PivotTable-Advanced.xlsx');
  };

  mount() {
    const example = document.querySelector('.example20');
    this.button = example?.querySelector('#export-pivot-table');
    this.button?.addEventListener('click', this.exportWorkbook);
    this.advancedButton = example?.querySelector('#export-pivot-table-advanced');
    this.advancedButton?.addEventListener('click', this.exportAdvancedWorkbook);

    const preview = example?.querySelector<HTMLTableSectionElement>('#pivot-source-preview');
    const summary = example?.querySelector<HTMLTableSectionElement>('#pivot-summary-preview');
    const footer = example?.querySelector<HTMLTableSectionElement>('#pivot-summary-total');
    if (preview && summary && footer) {
      preview.replaceChildren();
      summary.replaceChildren();
      footer.replaceChildren();
      for (const [region, amount] of sales.slice(0, 13)) {
        appendSaleRow(preview, region, amount);
      }
      const totals = new Map<string, number>();
      let grandTotal = 0;
      for (const [region, amount] of sales) {
        totals.set(region, (totals.get(region) ?? 0) + amount);
        grandTotal += amount;
      }
      for (const [region, amount] of totals) {
        appendSaleRow(summary, region, amount);
      }
      appendSaleRow(footer, 'Grand Total', grandTotal);
    }
  }

  unmount() {
    this.button?.removeEventListener('click', this.exportWorkbook);
    this.advancedButton?.removeEventListener('click', this.exportAdvancedWorkbook);
  }
}
