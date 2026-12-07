var e=`<div class="example20">
  <div class="row">
    <div class="col-md-12 title-desc">
      <h2 class="bd-title">
        Example 20: PivotTable
        <span class="float-end links">
          Code <span class="fa fa-link"></span>
          <span class="small">
            <a
              target="_blank"
              href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example20.html"
              >html</a
            >
            |
            <a target="_blank" href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example20.ts"
              >ts</a
            >
          </span>
        </span>
      </h2>
      <div class="demo-subtitle">
        Start with 48 individual sales and use a PivotTable to answer one question: how much did each region sell?
      </div>
    </div>
  </div>
  <button id="export-pivot-table" type="button" class="btn btn-success btn-sm mb-3">
    <i class="fa fa-download"></i>
    Download Pivot Table
  </button>
  <div class="row">
    <div class="col-sm-6 col-lg-4">
      <table class="table table-bordered table-sm">
        <caption class="caption-top">
          Pivot Summary — 4 regional totals
        </caption>
        <thead>
          <tr>
            <th scope="col">Region</th>
            <th scope="col">Sum of Sales</th>
          </tr>
        </thead>
        <tbody id="pivot-summary-preview"></tbody>
        <tfoot id="pivot-summary-total" class="table-light fw-semibold"></tfoot>
      </table>
    </div>
    <div class="col-sm-6 col-lg-4">
      <table class="table table-bordered table-sm">
        <caption class="caption-top">
          Source Data — first 13 of 48 sales
        </caption>
        <thead>
          <tr>
            <th scope="col">Region</th>
            <th scope="col">Sales</th>
          </tr>
        </thead>
        <tbody id="pivot-source-preview"></tbody>
        <tbody>
          <tr>
            <td>...</td>
            <td>...</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <p>
    The PivotTable puts <strong>Region</strong> in <strong>Rows</strong> and <strong>Sales</strong> in <strong>Values</strong>, summarized
    by Sum.
  </p>
  <p>
    To see it recalculate, change the first West sale on <strong>Source Data</strong> from 120 to 220. On <strong>Pivot Summary</strong>,
    right-click the PivotTable and choose <strong>Refresh</strong>. The West total and grand total both rise by 100.
  </p>
</div>
`;export{e as default};