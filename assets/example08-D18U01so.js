var e=`<div class="example08">
  <div class="row">
    <div class="col-md-12 title-desc">
      <h2 class="bd-title">
        Example 08: Formulas
        <span class="float-end links">
          Code <span class="fa fa-link"></span>
          <span class="small">
            <a
              target="_blank"
              href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example08.html"
              >html</a
            >
            |
            <a target="_blank" href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example08.ts"
              >ts</a
            >
          </span>
        </span>
      </h2>
      <div class="demo-subtitle">
        We can set a formula by using the metadata object
        <code>&#123; value: &#39;C2+D2&#39;, metadata: &#123; type: &#39;formula&#39; &#125; &#125;</code>
      </div>
    </div>
  </div>

  <div class="mb-2">
    <button id="export" type="button" class="btn btn-success btn-sm">
      <i class="fa fa-download"></i>
      Excel Export
    </button>
  </div>

  <div class="row">
    <div class="table-container col-sm-8">
      <table class="table table-bordered">
        <thead>
          <tr>
            <th scope="col">Artist</th>
            <th scope="col">Album</th>
            <th scope="col">Price</th>
            <th scope="col">Quantity</th>
            <th scope="col">Taxable</th>
            <th scope="col">Sub-Total</th>
            <th scope="col">Taxes</th>
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Buckethead</td>
            <td>Albino Slug</td>
            <td class="currency">$8.99</td>
            <td>5</td>
            <td>Yes</td>
            <td class="currency">$44.95</td>
            <td class="currency">$3.37</td>
            <td class="currency">$48.32</td>
          </tr>
          <tr>
            <td>Buckethead</td>
            <td>Electric Tears</td>
            <td class="currency">$13.99</td>
            <td>7</td>
            <td>Yes</td>
            <td class="currency">$97.93</td>
            <td class="currency">$7.34</td>
            <td class="currency">$105.27</td>
          </tr>
          <tr>
            <td>Buckethead</td>
            <td>Colma</td>
            <td class="currency">$11.34</td>
            <td>9</td>
            <td>No</td>
            <td class="currency">$102.06</td>
            <td class="currency">$0.00</td>
            <td class="currency">$102.06</td>
          </tr>
          <tr>
            <td>Crystal Method</td>
            <td>Vegas</td>
            <td class="currency">$10.54</td>
            <td>3</td>
            <td>Yes</td>
            <td class="currency">$31.62</td>
            <td class="currency">$2.37</td>
            <td class="currency">$33.99</td>
          </tr>
          <tr>
            <td>Crystal Method</td>
            <td>Tweekend</td>
            <td class="currency">$10.64</td>
            <td>1</td>
            <td>No</td>
            <td class="currency">$10.64</td>
            <td class="currency">$0.00</td>
            <td class="currency">$10.64</td>
          </tr>
          <tr>
            <td>Crystal Method</td>
            <td>Divided By Night</td>
            <td class="currency">$8.99</td>
            <td>56</td>
            <td>Yes</td>
            <td class="currency">$503.44</td>
            <td class="currency">$37.76</td>
            <td class="currency">$541.20</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</div>
`;export{e as default};