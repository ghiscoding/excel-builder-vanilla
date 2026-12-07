var e=`<div class="example17">
  <div class="row">
    <div class="col-md-12 title-desc">
      <h2 class="bd-title">
        Example 17: Streaming Export with Images
        <span class="float-end links">
          Code <span class="fa fa-link"></span>
          <span class="small">
            <a
              target="_blank"
              href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example17.html"
              >html</a
            >
            |
            <a target="_blank" href="https://github.com/ghiscoding/excel-builder-vanilla/blob/main/packages/demo/src/examples/example17.ts"
              >ts</a
            >
          </span>
        </span>
      </h2>
      <div class="demo-subtitle">
        Streaming Excel export with images using the new Streaming API. Images must be provided in <code>base64</code>
        format.
      </div>
    </div>
  </div>

  <div class="mb-2">
    <button id="export" type="button" class="btn btn-success btn-sm">
      <i class="fa fa-download"></i>
      Streaming Excel Export
    </button>
  </div>

  <div class="row">
    <div class="table-container col-sm-8">
      <table class="table">
        <thead>
          <tr>
            <th scope="col"><span>A</span></th>
            <th scope="col"><span>B</span></th>
            <th scope="col"><span>C</span></th>
            <th scope="col"><span>D</span></th>
            <th scope="col"><span>E</span></th>
            <th scope="col"><span>F</span></th>
            <th scope="col"><span>G</span></th>
            <th scope="col"><span>H</span></th>
          </tr>
          <tr>
            <th scope="col" class="table-col">
              <span>Artist</span>
              <span class="fa fa-caret-square-o-down"></span>
            </th>
            <th scope="col" class="table-col">
              <span>Album</span>
              <span class="fa fa-caret-square-o-down"></span>
            </th>
            <th scope="col" class="table-col">
              <span>Price</span>
              <span class="fa fa-caret-square-o-down"></span>
            </th>
            <th scope="col"></th>
            <th scope="col"></th>
            <th scope="col"></th>
            <th scope="col"></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="table-cell">Buckethead</td>
            <td class="table-cell">Albino Slug</td>
            <td class="table-cell text-right">8.99</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
            <td>&nbsp;</td>
          </tr>
          <tr>
            <td class="table-cell">Buckethead</td>
            <td class="table-cell">Electric Tears</td>
            <td class="table-cell text-right">13.99</td>
            <td></td>
            <td></td>
            <td colspan="2" rowspan="5"><img id="pic1" src="" height="150" width="150" alt="some images"></td>
          </tr>
          <tr>
            <td class="table-cell">Buckethead</td>
            <td class="table-cell">Colma</td>
            <td class="table-cell text-right">11.34</td>
          </tr>
          <tr>
            <td class="table-cell">Crystal Method</td>
            <td class="table-cell">Vegas</td>
            <td class="table-cell text-right">10.54</td>
          </tr>
          <tr>
            <td class="table-cell">Crystal Method</td>
            <td class="table-cell">Tweekend</td>
            <td class="table-cell text-right">10.64</td>
          </tr>
          <tr>
            <td class="table-cell">Crystal Method</td>
            <td class="table-cell">Divided By Night</td>
            <td class="table-cell text-right">8.99</td>
          </tr>
          <tr>
            <td></td>
            <td></td>
            <td></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</div>
`;export{e as default};