var e=`<section>
  <h2 class="bd-title">
    Example 16: Streaming Features Demo <small>(50,000 rows)</small>
    <span class="float-end links">
      Code <span class="fa fa-link"></span>
      <span class="small">
        <a target="_blank" href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example16.html"
          >html</a
        >
        |
        <a target="_blank" href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example16.ts"
          >ts</a
        >
      </span>
    </span>
  </h2>
  <div class="subtitle">
    This demo showcases merged features: merged header, row height, styles, fonts, colors, borders, number/date formatting alignment and
    formulas (from Example 02-08 but using Streaming Export).
  </div>

  <button id="export" type="button" class="btn btn-success btn-sm">
    <i class="fa fa-download"></i>
    Stream Excel Export
  </button>
  <div
    id="progress"
    class="progress"
    role="progressbar"
    aria-label="Streaming Export Progress"
    aria-valuenow="0"
    aria-valuemin="0"
    aria-valuemax="100"
    style="height: 20px;"
  >
    <div class="progress-bar" style="width: 0%;">0%</div>
  </div>
  <h3>Excel Output Preview</h3>
  <div class="table-container col-sm-8">
    <table id="excel-preview" class="excel-preview example02 example04">
      <thead>
        <tr>
          <th colspan="5" style="color: #2b995d; font-size: 20px; font-weight: bold; border: none; text-align: center;">Merged Header</th>
        </tr>
        <tr>
          <th style="color: red; border: 1px solid red; border-right: 1px dashed red; font-weight: bold;">Artist</th>
          <th style="font-weight: bold;">Album (hidden column)</th>
          <th style="font-weight: bold;">Price</th>
          <th style="font-weight: bold;">Quantity</th>
          <th style="font-weight: bold;">Total</th>
        </tr>
      </thead>
      <tbody>
        <tr style="height: 40px;">
          <td style="text-align: center;">Artist 1</td>
          <td>Album 1</td>
          <td style="text-align: right;">$8.99</td>
          <td style="text-align: center;">5</td>
          <td style="text-align: right;">$44.95</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 2</td>
          <td>Album 2</td>
          <td style="text-align: right;">$13.99</td>
          <td style="text-align: center;">7</td>
          <td style="text-align: right;">$97.93</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 3</td>
          <td>Album 3</td>
          <td style="text-align: right;">$11.34</td>
          <td style="text-align: center;">9</td>
          <td style="text-align: right;">$102.06</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 4</td>
          <td>Album 4</td>
          <td style="text-align: right;">$10.54</td>
          <td style="text-align: center;">3</td>
          <td style="text-align: right;">$31.62</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 5</td>
          <td>Album 5</td>
          <td style="text-align: right;">$10.64</td>
          <td style="text-align: center;">1</td>
          <td style="text-align: right;">$10.64</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 6</td>
          <td>Album 6</td>
          <td style="text-align: right;">$8.99</td>
          <td style="text-align: center;">56</td>
          <td style="text-align: right;">$503.44</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 7</td>
          <td>Album 7</td>
          <td style="text-align: right;">$9.99</td>
          <td style="text-align: center;">2</td>
          <td style="text-align: right;">$19.98</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 8</td>
          <td>Album 8</td>
          <td style="text-align: right;">$12.49</td>
          <td style="text-align: center;">4</td>
          <td style="text-align: right;">$49.96</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 9</td>
          <td>Album 9</td>
          <td style="text-align: right;">$7.99</td>
          <td style="text-align: center;">8</td>
          <td style="text-align: right;">$63.92</td>
        </tr>
        <tr>
          <td style="text-align: center;">Artist 10</td>
          <td>Album 10</td>
          <td style="text-align: right;">$15.00</td>
          <td style="text-align: center;">3</td>
          <td style="text-align: right;">$45.00</td>
        </tr>
        <tr>
          <td style="text-align: center;">...</td>
          <td>...</td>
          <td style="text-align: right;">...</td>
          <td style="text-align: center;">...</td>
          <td style="text-align: right;">...</td>
        </tr>
      </tbody>
    </table>
  </div>
</section>
`;export{e as default};