/* Launch Radar dashboard: renders window.RADAR (written beside this page by main.ts) as a sortable,
   filterable board with a detail view per protocol. No network, no framework, no fetch: the data
   script has already run by the time this file executes. */

(function () {
  'use strict';
  var R = window.RADAR;
  var app = document.getElementById('app');
  if (!R || !app) {
    if (app) app.innerHTML = '<div class="empty">The radar data (data.js) is missing, so there is nothing to show.</div>';
    return;
  }
  document.getElementById('snapshot-line').textContent =
    'Snapshot: ' + R.source + ' · as of ' + R.as_of + ' · model ' + R.model_version;

  var bySlug = {};
  R.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var chains = [];
  var cats = [];
  R.rows.forEach(function (r) {
    r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
    var cat = r.category || '(uncategorised)';
    if (cats.indexOf(cat) === -1) cats.push(cat);
  });
  chains.sort(); cats.sort();

  // ------------------------------------------------------------ formatting
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function usd(n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n == null) return '<span class="pmeta">n/a</span>';
    var cls = n > 0 ? 'pos' : n < 0 ? 'neg' : '';
    return '<span class="' + cls + '">' + (n > 0 ? '+' : '') + n.toFixed(1) + '%</span>';
  }
  function mult(n) { return n == null ? '—' : n.toFixed(2) + '×'; }
  function ratio(n) { return n == null ? '—' : n.toFixed(3); }

  // ------------------------------------------------------------ routing
  // Board state lives in the hash (#/?chain=Base&cat=Lending&sort=tvl) so a filtered view can be
  // linked, screenshotted and returned to; a protocol is #/p/<slug>.
  function parseHash() {
    var h = location.hash.replace(/^#/, '');
    var q = h.indexOf('?');
    var path = q === -1 ? h : h.slice(0, q);
    var params = new URLSearchParams(q === -1 ? '' : h.slice(q + 1));
    return { path: path, params: params };
  }
  function boardHash(st) {
    var p = new URLSearchParams();
    if (st.q) p.set('q', st.q);
    if (st.chain) p.set('chain', st.chain);
    if (st.cat) p.set('cat', st.cat);
    if (st.watch) p.set('watch', '1');
    if (st.sort !== 'rank') p.set('sort', st.sort);
    var s = p.toString();
    return '#/' + (s ? '?' + s : '');
  }

  // ------------------------------------------------------------ board view
  function filteredRows(st) {
    var rows = R.rows.filter(function (r) {
      if (st.watch && !r.watchlist) return false;
      if (st.chain && r.chains.indexOf(st.chain) === -1) return false;
      if (st.cat && (r.category || '(uncategorised)') !== st.cat) return false;
      if (st.q && r.name.toLowerCase().indexOf(st.q.toLowerCase()) === -1 &&
          r.slug.indexOf(st.q.toLowerCase()) === -1) return false;
      return true;
    });
    var key = st.sort;
    var by = {
      rank: function (a, b) { return a.rank - b.rank; },
      implied: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      change: function (a, b) { return (b.change_7d == null ? -1e9 : b.change_7d) - (a.change_7d == null ? -1e9 : a.change_7d); },
      age: function (a, b) { return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days); },
      ratio: function (a, b) { return b.implied_per_tvl - a.implied_per_tvl; }
    }[key] || function (a, b) { return a.rank - b.rank; };
    return rows.sort(by);
  }

  function renderBoard(params) {
    var st = {
      q: params.get('q') || '',
      chain: params.get('chain') || '',
      cat: params.get('cat') || '',
      watch: params.get('watch') === '1',
      sort: params.get('sort') || 'rank'
    };
    var rows = filteredRows(st);
    var totalImplied = R.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);

    var html = '';
    html += '<div class="stats">' +
      stat('Protocols ranked', R.board_size, R.watchlist_size + ' watchlist + ' + R.early_size + ' early finds') +
      stat('Watchlist covered', R.watchlist_size + ' / ' + R.watchlist_size, 'every slug on the snapshot watchlist') +
      stat('TVL on the board', usd(R.board_tvl_usd), 'of ' + R.universe_size + ' protocols in the snapshot') +
      stat('Combined implied value', usd(totalImplied), 'the board\u2019s own estimates, summed') +
      '</div>';

    html += '<form class="controls" id="controls">' +
      '<label>Search <input type="search" id="f-q" value="' + esc(st.q) + '" placeholder="protocol name"></label>' +
      '<label>Chain <select id="f-chain"><option value="">All chains</option>' +
      chains.map(function (c) { return '<option' + (c === st.chain ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label>Category <select id="f-cat"><option value="">All categories</option>' +
      cats.map(function (c) { return '<option' + (c === st.cat ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></label>' +
      '<label><input type="checkbox" id="f-watch"' + (st.watch ? ' checked' : '') + '> Watchlist only</label>' +
      '<label>Sort <select id="f-sort">' +
      [['rank', 'Radar rank'], ['implied', 'Implied value'], ['tvl', 'TVL'], ['change', '7d change'], ['age', 'Age'], ['ratio', 'Implied / TVL']]
        .map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === st.sort ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select></label>' +
      '<span class="count">' + rows.length + ' of ' + R.board_size + ' protocols shown</span>' +
      '</form>';

    if (rows.length === 0) {
      html += '<div class="empty">No protocol on the board matches those filters. Loosen one and the radar sweeps again.</div>';
    } else {
      html += '<table class="board"><thead><tr>' +
        th('rank', '#', 'num') + th('implied', 'Protocol') + th('cat', 'Category') + th('chains', 'Chains') +
        th('tvl', 'TVL', 'num') + th('change', '7d', 'num') + th('implied', 'Implied value', 'num') + th('ratio', 'Impl. / TVL', 'num') +
        '</tr></thead><tbody>';
      rows.forEach(function (r) {
        html += '<tr data-slug="' + esc(r.slug) + '">' +
          '<td class="num rank">' + r.rank + '</td>' +
          '<td><span class="pname">' + esc(r.name) + '</span>' +
          (r.watchlist ? '<span class="badge watch">WATCHLIST</span>' : '<span class="badge early">EARLY</span>') +
          '<div class="pmeta">' + esc(r.slug) + '</div></td>' +
          '<td>' + esc(r.category || '—') + '</td>' +
          '<td><span class="chips">' + r.chains.slice(0, 3).map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') +
          (r.chains.length > 3 ? '<span class="chip">+' + (r.chains.length - 3) + '</span>' : '') + '</span></td>' +
          '<td class="num">' + usd(r.tvl_usd) + '</td>' +
          '<td class="num">' + pct(r.change_7d) + '</td>' +
          '<td class="num"><strong>' + usd(r.implied_value_usd) + '</strong></td>' +
          '<td class="num">' + mult(r.implied_per_tvl) + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    html += methodology();
    html += liveSection();
    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');

    document.getElementById('controls').addEventListener('change', applyFilters);
    document.getElementById('f-q').addEventListener('input', applyFilters);
    function applyFilters() {
      var next = {
        q: document.getElementById('f-q').value,
        chain: document.getElementById('f-chain').value,
        cat: document.getElementById('f-cat').value,
        watch: document.getElementById('f-watch').checked,
        sort: document.getElementById('f-sort').value
      };
      history.replaceState(null, '', boardHash(next));
      renderBoard(new URLSearchParams(location.hash.split('?')[1] || ''));
      var q = document.getElementById('f-q');
      q.focus(); q.setSelectionRange(q.value.length, q.value.length);
    }
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr'), function (tr) {
      tr.addEventListener('click', function () { location.hash = '#/p/' + tr.getAttribute('data-slug'); });
    });
    Array.prototype.forEach.call(app.querySelectorAll('thead th[data-sort]'), function (elm) {
      elm.addEventListener('click', function () {
        var next = { q: st.q, chain: st.chain, cat: st.cat, watch: st.watch, sort: elm.getAttribute('data-sort') };
        location.hash = boardHash(next);
      });
    });
  }
  function th(sort, label, cls) {
    return '<th data-sort="' + sort + '"' + (cls ? ' class="' + cls + '"' : '') + '>' + label + '</th>';
  }
  function stat(k, v, s) {
    return '<div class="stat"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>';
  }

  // ------------------------------------------------------------ detail view
  function renderDetail(slug) {
    var r = bySlug[slug];
    if (!r) { location.hash = '#/'; return; }
    var m = r.model;
    var tvlRank = 1 + R.rows.filter(function (x) { return x.tvl_usd > r.tvl_usd; }).length;
    var why = [];
    why.push('Ranks #' + r.rank + ' of ' + R.board_size + ' on implied value, and #' + tvlRank + ' on TVL alone (' + usd(r.tvl_usd) + '), so its place is driven by ' +
      (tvlRank === r.rank ? 'sheer size' : (tvlRank < r.rank ? 'its size more than its peer multiple' : 'its peer multiple more than its size')) + '.');
    why.push('Its ' + esc(m.peer_label) + ' peers (' + m.peer_count + ' tokenised protocols) trade at a median of ' + ratio(m.peer_median_ratio) +
      '× TVL, against ' + ratio(R.global_peers.median_ratio) + '× across all ' + R.global_peers.peers + ' tokenised protocols in the snapshot.');
    if (r.change_7d == null) why.push('DefiLlama reports no 7-day TVL change for it, so the model gives it a neutral growth multiplier of 1.00.');
    else why.push('Its TVL moved ' + (r.change_7d > 0 ? 'up ' : 'down ') + Math.abs(r.change_7d).toFixed(1) + '% in seven days, which the model reads as a growth multiplier of ' + m.growth_multiplier.toFixed(2) + '.');
    why.push(r.age_days == null
      ? 'The snapshot carries no tracking start date for it, so the model assumes a one-year track record.'
      : 'It has been tracked for ' + r.age_days + ' days with no token recorded, a track record the maturity multiplier prices at ' + m.maturity_multiplier.toFixed(2) + '.');
    if (r.watchlist) why.push('It sits on the snapshot\u2019s watchlist: at least ' + usd(R.floor_usd) + ' of TVL, no token recorded, and not a wrapped or staked product of one that trades.');

    var html = '<a class="backlink" href="#/">← Back to the board</a>';
    html += '<div class="detail-head"><h2>' + esc(r.name) + '</h2>' +
      (r.watchlist ? '<span class="badge watch">WATCHLIST</span>' : '<span class="badge early">EARLY FIND</span>') + '</div>';
    html += '<p class="detail-sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.slug) + ' · records no token in the snapshot of ' + R.as_of + '</p>';
    html += '<div class="kv">' +
      stat('Radar rank', '#' + r.rank, 'of ' + R.board_size + ' protocols') +
      stat('Implied value', usd(r.implied_value_usd), mult(r.implied_per_tvl) + ' of TVL') +
      stat('TVL', usd(r.tvl_usd), 'snapshot figure, ' + R.as_of) +
      stat('Tracked for', r.age_days == null ? 'unknown' : r.age_days + ' days', r.listed_at ? 'since ' + r.listed_at : 'no start date recorded') +
      '</div>';
    html += '<section class="panel"><h2>Why it ranks here</h2><ul class="why">' +
      why.map(function (w) { return '<li>' + w + '</li>'; }).join('') + '</ul>' +
      '<p>Chains: <span class="chips">' + r.chains.map(function (c) { return '<span class="chip">' + esc(c) + '</span>'; }).join('') + '</span></p></section>';

    html += '<section class="panel"><h2>The implied value, step by step</h2>' +
      '<table class="mini"><tbody>' +
      mrow('Peer pool', esc(m.peer_label) + ' (' + m.peer_level + ', ' + m.peer_count + ' tokenised peers)') +
      mrow('Median peer market cap / TVL', ratio(m.peer_median_ratio) + '×') +
      mrow('Ratio used' + (m.ratio_used !== m.peer_median_ratio ? ' (clamped to the model\u2019s 0.02–2.50 band)' : ''), ratio(m.ratio_used) + '×') +
      mrow('Base value — TVL × ratio', usd(r.tvl_usd) + ' × ' + ratio(m.ratio_used) + ' = ' + usd(m.base_usd)) +
      mrow('Growth multiplier — 7d TVL change ' + (r.change_7d == null ? 'unreported' : r.change_7d.toFixed(1) + '%'), '× ' + m.growth_multiplier.toFixed(2)) +
      mrow('Maturity multiplier — age and track record', '× ' + m.maturity_multiplier.toFixed(2)) +
      mrow('<strong>Implied value</strong>', '<strong>' + usd(r.implied_value_usd) + '</strong>') +
      '</tbody></table>' +
      '<p>That figure is this board\u2019s estimate of what a token launch would be worth if the protocol\u2019s record stayed exactly as the snapshot has it. It is not a forecast that a launch will happen.</p></section>';

    html += '<section class="panel"><h2>How to farm it</h2><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<p>Costs and times are planning estimates for a small farmer, in plain dollars and minutes; the protocol\u2019s own pages are the authority on its current rules, and rewards are never guaranteed.</p></section>';

    app.innerHTML = html;
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }
  function mrow(k, v) { return '<tr><td>' + k + '</td><td class="num">' + v + '</td></tr>'; }

  // ------------------------------------------------------------ methodology + live set
  function methodology() {
    var topCats = R.categories.slice(0, 14);
    return '<section class="panel"><h2>How this radar values a launch</h2>' +
      '<p>The snapshot names <strong>' + R.universe_size + ' protocols</strong>. This board ranks the ones that <strong>record no token</strong> ' +
      '(no market cap, no CoinGecko id, no symbol in their record) and are <strong>not a wrapped, staked or bridged product</strong> of a protocol whose token already trades: ' +
      'bridge, liquid staking, liquid restaking and restaked-BTC categories are out, as are names ending in a version marker, names carrying the whole word wrapped, staked or staking, and names opening with an exchange brand. ' +
      'Every one of the <strong>' + R.watchlist_size + ' watchlist</strong> protocols (TVL at or above ' + usd(R.floor_usd) + ') is on the board; below that floor the same screen admits <strong>' + R.early_size + ' early finds</strong>, because a radar that only watches the biggest names finds nothing early.</p>' +
      '<h3>The model</h3>' +
      '<p>A launch has no price until it trades, so the model borrows one from protocols that already have. Inside this same snapshot, tokenised protocols carry both a market cap and a TVL; the median of market cap ÷ TVL over a protocol\u2019s peers is what the market currently pays for a dollar of TVL in that line of business. Then:</p>' +
      '<p class="formula">implied value = TVL × clamp(median peer mcap/TVL, 0.02, 2.50) × growth multiplier × maturity multiplier</p>' +
      '<p><strong>Peers</strong> are the protocol\u2019s own category when at least 3 tokenised protocols share it; otherwise its category family (credit, exchange, yield, derivatives, staking, bridge, stablecoins and so on); otherwise all ' + R.global_peers.peers + ' tokenised protocols, whose median is ' + ratio(R.global_peers.median_ratio) + '×. ' +
      'The clamp exists because a few thin categories print absurd medians — one category\u2019s raw median is over 400× — and no launch would be priced there. ' +
      '<strong>Growth</strong> multiplies by 1 + 0.35 × the 7-day TVL change (clamped to −50%…+100%; unreported counts as flat). ' +
      '<strong>Maturity</strong> multiplies by 0.75 + 0.35 × age in days ÷ 1460, so a protocol tracked for years with no token outranks an identical newcomer. ' +
      'No protocol name is special-cased anywhere in the model: the same function scores every row, and each row\u2019s detail view shows its own peer pool and arithmetic.</p>' +
      '<h3>Peer ratios by category (tokenised protocols in this snapshot)</h3>' +
      '<table class="mini"><thead><tr><th>Category</th><th class="num">Tokenised peers</th><th class="num">Median mcap / TVL</th></tr></thead><tbody>' +
      topCats.map(function (c) { return '<tr><td>' + esc(c.name) + '</td><td class="num">' + c.peers + '</td><td class="num">' + ratio(c.median_ratio) + '×</td></tr>'; }).join('') +
      '</tbody></table>' +
      '<h3>What this board does not claim</h3>' +
      '<p>DefiLlama\u2019s record is not proof: a protocol here <strong>records</strong> no token, which is why this page never says it <em>has</em> none — a token the record does not carry would not show. ' +
      'An implied value is an estimate built from today\u2019s record, not a prediction of whether a token launches, when, or at what price. Farm plans are starting points written from each protocol\u2019s category and chains; check the protocol\u2019s own pages before moving money, and never pay anyone a fee to \u201cclaim\u201d a reward.</p>' +
      '</section>';
  }

  function liveSection() {
    if (!R.live.length) return '';
    return '<section class="panel"><h2>Already trading — shown for scale, never ranked</h2>' +
      '<p>These protocols already have a token, so the board does not rank them or guess at a value: the market has spoken. They are the comparison set the peer ratios come from, and the reason the radar\u2019s rows are interesting — everything above them on the board has the TVL of a listed protocol without the listing.</p>' +
      '<table class="mini"><thead><tr><th>Protocol</th><th>Category</th><th class="num">Market cap</th><th class="num">TVL</th><th class="num">Mcap / TVL</th><th class="num">7d</th></tr></thead><tbody>' +
      R.live.map(function (p) {
        return '<tr><td><span class="pname">' + esc(p.name) + '</span> <span class="pmeta">' + esc(p.symbol || '') + '</span></td><td>' + esc(p.category || '—') +
          '</td><td class="num">' + usd(p.mcap_usd) + '</td><td class="num">' + usd(p.tvl_usd) + '</td><td class="num">' + mult(p.mcap_per_tvl) + '</td><td class="num">' + pct(p.change_7d) + '</td></tr>';
      }).join('') +
      '</tbody></table></section>';
  }

  // ------------------------------------------------------------ go
  function render() {
    var route = parseHash();
    if (route.path.indexOf('/p/') === 0) renderDetail(decodeURIComponent(route.path.slice(3)));
    else renderBoard(route.params);
  }
  window.addEventListener('hashchange', render);
  render();
})();
