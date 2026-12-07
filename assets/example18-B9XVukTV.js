var e=`<div class="example18">
  <div class="row">
    <div class="col-md-12 title-desc">
      <h2 class="bd-title">
        Example 18: Create Charts
        <span class="float-end links">
          Code <span class="fa fa-link"></span>
          <span class="small">
            <a
              target="_blank"
              href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example18.html"
              >html</a
            >
            |
            <a target="_blank" href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example18.ts"
              >ts</a
            >
          </span>
        </span>
      </h2>
      <div class="demo-subtitle">
        Create multiple chart types (column, bar, line, pie, doughnut, scatter + stacked & percent stacked variants) and export them to an
        Excel file.
      </div>
    </div>
  </div>

  <div>
    <div class="mb-2">
      <button id="export-chart" type="button" class="btn btn-success btn-sm">
        <i class="fa fa-download"></i>
        Excel Export
      </button>
    </div>
    <div class="row">
      <div class="table-container col-sm-6">
        <div class="screenshot-wrapper mt-2">
          <h5 class="mb-2">Excel Preview (single sheet example)</h5>
          <p class="small text-muted mt-1">
            This screenshot shows one chart sheet only. The exported workbook includes every chart listed on the right.
          </p>
          <img id="chart-screenshot" alt="Chart" class="img-fluid rounded border" style="max-width: 100%; height: auto;">
        </div>
      </div>
      <div class="col-sm-5 offset-sm-1 mt-2">
        <h5>Charts Created:</h5>
        <ul class="chart-list small mb-3">
          <li>Column</li>
          <li>Bar</li>
          <li>Line</li>
          <li>Pie</li>
          <li>Doughnut</li>
          <li>Scatter</li>
          <li>Column Stacked</li>
          <li>Bar Stacked</li>
          <li>Line Stacked</li>
          <li>Column % Stacked</li>
          <li>Bar % Stacked</li>
          <li>Line % Stacked</li>
        </ul>
        <p class="small text-muted">Each item becomes a worksheet with its own data table and chart.</p>
      </div>
    </div>
  </div>
</div>
`;export{e as default};