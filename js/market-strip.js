/* Dải chỉ số thị trường dưới header.
   - Năm thẻ chỉ số (VN-Index, VN30, HNX-Index, HNX30, UPCoM-Index): dữ liệu từ bảng giá SSI iBoard, tự cập nhật mỗi 15 giây.
   - Thanh hàng hóa (dầu, vàng, bạc): widget TradingView.
   CÁCH DÙNG: trong trang muốn hiện dải này, ngay dưới <div id="site-header"></div> thêm:
       <div id="market-strip"></div>
       <script src="js/market-strip.js"></script>
   (Trang chủ và thi-truong.html đã được header.html tự chèn.)
   CẤU HÌNH: điền địa chỉ Cloudflare Worker vào WORKER_URL bên dưới. Để trống thì trang gọi thẳng SSI từ trình duyệt
   (chỉ chạy nếu SSI cho phép, nên dùng Worker để ổn định).
   LƯU Ý: đây không phải API chính thức của SSI, có thể đổi hoặc ngừng hoạt động bất cứ lúc nào. */
(function () {
  var host = document.getElementById('market-strip');
  if (!host || host.getAttribute('data-ready')) return;
  host.setAttribute('data-ready', '1');

  var WORKER_URL = 'msc-news.msccapitall.workers.dev
';            /* ví dụ: 'https://msc-news.tenban.workers.dev' (không có dấu / ở cuối) */
  var REFRESH_MS = 15000;

  var INDEX_LIST = [
    { id: 'VNINDEX',       name: 'VN-Index' },
    { id: 'VN30',          name: 'VN30' },
    { id: 'HNXIndex',      name: 'HNX-Index' },
    { id: 'HNX30',         name: 'HNX30' },
    { id: 'HNXUpcomIndex', name: 'UPCoM-Index' }
  ];
  var COMMODITIES = [
    { proName: 'TVC:USOIL',  title: 'Dầu WTI' },
    { proName: 'TVC:UKOIL',  title: 'Dầu Brent' },
    { proName: 'TVC:GOLD',   title: 'Vàng' },
    { proName: 'TVC:SILVER', title: 'Bạc' }
  ];
  var CDN = 'https://s3.tradingview.com/external-embedding/';

  var nf0 = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
  var nf2 = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function num(x) { return typeof x === 'number' && isFinite(x) ? x : null; }

  /* ---------- CSS ---------- */
  var css = document.createElement('style');
  css.textContent =
    '#market-strip{ background:var(--panel-solid,#0e1510); border-bottom:1px solid var(--line,#1d2a21); padding:12px 0 8px; }' +
    '#market-strip .ms-grid{ display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:10px; }' +
    '#market-strip .ms-card{ border:1px solid var(--line,#1d2a21); background:var(--black,#090d0a); padding:12px 14px 10px; min-width:0; }' +
    '#market-strip .ms-top{ display:flex; justify-content:space-between; align-items:baseline; gap:8px; }' +
    '#market-strip .ms-name{ font-family:var(--font-display,inherit); font-weight:700; font-size:15px; color:var(--text,#edf3ee); }' +
    '#market-strip .ms-stat{ font-size:11.5px; color:var(--text-faint,#7d8a80); white-space:nowrap; }' +
    '#market-strip .ms-dot{ display:inline-block; width:6px; height:6px; border-radius:50%; background:#4ade80; margin-right:5px; vertical-align:middle; }' +
    '#market-strip .ms-dot.off{ background:#7d8a80; }' +
    '#market-strip .ms-val{ font-family:var(--font-display,inherit); font-weight:700; font-size:24px; line-height:1.2; margin-top:6px; }' +
    '#market-strip .ms-chg{ font-size:13px; margin-top:1px; }' +
    '#market-strip .ms-up{ color:#4ade80; } #market-strip .ms-down{ color:#f87171; } #market-strip .ms-flat{ color:#facc15; }' +
    '#market-strip svg{ display:block; width:100%; height:34px; margin:6px 0 4px; }' +
    '#market-strip .ms-meta{ font-size:12px; color:var(--text-faint,#7d8a80); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }' +
    '#market-strip .ms-breadth{ font-size:12px; margin-top:3px; white-space:nowrap; }' +
    '#market-strip .ms-breadth span{ margin-right:8px; }' +
    '#market-strip .ms-err{ grid-column:1/-1; font-size:13px; color:var(--text-faint,#7d8a80); padding:10px 0; }' +
    '#market-strip .ms-com{ margin-top:10px; border:1px solid var(--line,#1d2a21); background:var(--black,#090d0a); height:78px; overflow:hidden; }' +
    '#market-strip .tradingview-widget-container, #market-strip .tradingview-widget-container__widget{ height:100%; width:100%; }' +
    '#market-strip .ms-note{ font-size:12px; color:var(--text-faint,#7d8a80); margin:6px 0 0; max-width:none; }' +
    '@media (max-width:1100px){ #market-strip .ms-grid{ grid-template-columns:repeat(3,minmax(0,1fr)); } }' +
    '@media (max-width:640px){ #market-strip .ms-grid{ grid-template-columns:repeat(2,minmax(0,1fr)); } #market-strip .ms-com{ height:110px; } }';
  document.head.appendChild(css);

  /* ---------- lấy dữ liệu ---------- */
  function normalize(raw, name) {
    var d = raw && raw.data;
    if (!d || typeof d.indexValue !== 'number') return null;
    var hist = (Array.isArray(d.history) ? d.history : []).map(function (h) { return h && h.indexValue; }).filter(function (v) { return typeof v === 'number' && isFinite(v); });
    var step = Math.max(1, Math.ceil(hist.length / 60));
    var spark = hist.filter(function (_, i) { return i % step === 0; });
    if (hist.length && spark[spark.length - 1] !== hist[hist.length - 1]) spark.push(hist[hist.length - 1]);
    return { id: d.indexId, name: name, value: d.indexValue, prev: d.prevIndexValue, change: d.change, percent: d.changePercent, time: d.time,
             advances: d.advances, nochanges: d.nochanges, declines: d.declines, ceiling: d.ceiling, floor: d.floor,
             qty: d.totalQtty, amount: d.totalValue, spark: spark };
  }

  function fetchIndices() {
    if (WORKER_URL) {
      return fetch(WORKER_URL.replace(/\/+$/, '') + '/indices')
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) { return j.items || []; });
    }
    return Promise.all(INDEX_LIST.map(function (ix) {
      return fetch('https://iboard-query.ssi.com.vn/exchange-index/' + encodeURIComponent(ix.id) + '?hasHistory=true', { headers: { Accept: 'application/json' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return normalize(j, ix.name); })
        .catch(function () { return null; });
    })).then(function (arr) { return arr.filter(Boolean); });
  }

  /* ---------- vẽ thẻ ---------- */
  function sparkline(it, color) {
    var v = it.spark || [];
    if (v.length < 2) return '<svg viewBox="0 0 100 34" preserveAspectRatio="none"></svg>';
    var all = v.slice(); if (num(it.prev) !== null) all.push(it.prev);
    var min = Math.min.apply(null, all), max = Math.max.apply(null, all), rng = (max - min) || 1;
    function y(val) { return (30 - ((val - min) / rng) * 26 + 2).toFixed(1); }
    var pts = v.map(function (val, i) { return (i / (v.length - 1) * 100).toFixed(1) + ',' + y(val); }).join(' ');
    var ref = num(it.prev) !== null ? '<line x1="0" x2="100" y1="' + y(it.prev) + '" y2="' + y(it.prev) + '" stroke="#7d8a80" stroke-width="0.6" stroke-dasharray="2 2" vector-effect="non-scaling-stroke"/>' : '';
    return '<svg viewBox="0 0 100 34" preserveAspectRatio="none">' + ref + '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>';
  }

  function cardHTML(it) {
    var ch = num(it.change) || 0, pc = num(it.percent) || 0;
    var cls = ch > 0 ? 'ms-up' : ch < 0 ? 'ms-down' : 'ms-flat';
    var color = ch > 0 ? '#4ade80' : ch < 0 ? '#f87171' : '#facc15';
    var sign = ch > 0 ? '+' : ch < 0 ? '−' : '';
    var live = num(it.time) !== null && (Date.now() - it.time) < 10 * 60 * 1000;
    var meta = [];
    if (num(it.qty) !== null) meta.push('KL: ' + nf0.format(it.qty));
    if (num(it.amount) !== null) meta.push('GT: ' + nf2.format(it.amount / 1e9) + ' tỷ');
    var breadth = (num(it.advances) !== null && num(it.declines) !== null)
      ? '<div class="ms-breadth"><span class="ms-up">↗ ' + it.advances + (num(it.ceiling) ? ' (' + it.ceiling + ')' : '') + '</span>' +
        '<span class="ms-flat">■ ' + (num(it.nochanges) || 0) + '</span>' +
        '<span class="ms-down">↘ ' + it.declines + (num(it.floor) ? ' (' + it.floor + ')' : '') + '</span></div>' : '';
    return '<div class="ms-card">' +
      '<div class="ms-top"><span class="ms-name">' + esc(it.name) + '</span><span class="ms-stat"><i class="ms-dot' + (live ? '' : ' off') + '"></i>' + (live ? 'Liên tục' : 'Đóng cửa') + '</span></div>' +
      '<div class="ms-val ' + cls + '">' + nf2.format(it.value) + '</div>' +
      '<div class="ms-chg ' + cls + '">' + sign + nf2.format(Math.abs(ch)) + ' (' + sign + nf2.format(Math.abs(pc)) + '%)</div>' +
      sparkline(it, color) +
      '<div class="ms-meta">' + esc(meta.join(' · ')) + '</div>' + breadth + '</div>';
  }

  /* ---------- dựng khung ---------- */
  var wrap = document.createElement('div');
  wrap.className = 'wrap';
  var grid = document.createElement('div');
  grid.className = 'ms-grid';
  grid.innerHTML = '<p class="ms-err">Đang tải chỉ số...</p>';
  wrap.appendChild(grid);

  function widget(parent, file, config) {
    var box = document.createElement('div');
    box.className = 'tradingview-widget-container';
    var inner = document.createElement('div');
    inner.className = 'tradingview-widget-container__widget';
    box.appendChild(inner);
    var s = document.createElement('script');
    s.type = 'text/javascript';
    s.async = true;
    s.src = CDN + file;
    s.text = JSON.stringify(config);      /* TradingView đọc cấu hình từ nội dung thẻ script */
    box.appendChild(s);
    parent.appendChild(box);
  }
  var com = document.createElement('div');
  com.className = 'ms-com';
  widget(com, 'embed-widget-tickers.js', { symbols: COMMODITIES, colorTheme: 'dark', isTransparent: true, showSymbolLogo: false, locale: 'vi_VN' });
  wrap.appendChild(com);

  var note = document.createElement('p');
  note.className = 'ms-note';
  note.textContent = 'Dữ liệu chỉ số từ SSI iBoard, hàng hóa từ TradingView. Có thể chậm so với thị trường, không phải khuyến nghị đầu tư.';
  wrap.appendChild(note);
  host.appendChild(wrap);

  /* ---------- cập nhật định kỳ ---------- */
  var order = {};
  INDEX_LIST.forEach(function (ix, i) { order[ix.id] = i; });
  function refresh() {
    if (document.hidden && grid.getAttribute('data-loaded')) return;
    fetchIndices().then(function (items) {
      if (!items.length) throw new Error('empty');
      items.sort(function (a, b) { return (order[a.id] === undefined ? 99 : order[a.id]) - (order[b.id] === undefined ? 99 : order[b.id]); });
      grid.innerHTML = items.map(cardHTML).join('');
      grid.setAttribute('data-loaded', '1');
    }).catch(function () {
      if (!grid.getAttribute('data-loaded')) grid.innerHTML = '<p class="ms-err">Chưa tải được chỉ số thị trường. Vui lòng thử lại sau.</p>';
    });
  }
  refresh();
  setInterval(refresh, REFRESH_MS);
})();
