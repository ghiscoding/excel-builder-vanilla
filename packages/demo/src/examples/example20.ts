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

  private exportWorkbook = () => {
    const workbook = createPivotWorkbook({
      source: { columns: ['Region', 'Sales'], rows: sales },
      rowFields: ['Region'],
      values: [{ field: 'Sales' }],
    });
    return downloadExcelFile(workbook, 'Workbook-PivotTable.xlsx');
  };

  mount() {
    const example = document.querySelector('.example20');
    this.button = example?.querySelector('#export-pivot-table');
    this.button?.addEventListener('click', this.exportWorkbook);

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
  }
}
