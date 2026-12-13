// Launch Radar's page. It reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, its filters, a per-protocol detail view with the model's arithmetic and the
// farm plan, the model itself, and the listed protocols the prices were read from. No network:
// every byte it shows arrived in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('app');
  var bySlug = {};
  DATA.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var catPricing = {};
  DATA.categories.forEach(function (c) { catPricing[c.category || ''] = c; });

  var state = { q: '', cat: 'all', chain: 'all', min: 0, wl: false, sort: 'rank', dir: 1, p: null };

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var q = new URLSearchParams(h);
    if (q.get('q')) state.q = q.get('q');
    if (q.get('cat')) state.cat = q.get('cat');
    if (q.get('chain')) state.chain = q.get('chain');
    if (q.get('min')) state.min = Number(q.get('min')) || 0;
    if (q.get('wl')) state.wl = q.get('wl') === '1';
    if (q.get('p')) state.p = q.get('p');
  }
  function writeHash() {
    var q = new URLSearchParams();
    if (state.q) q.set('q', state.q);
    if (state.cat !== 'all') q.set('cat', state.cat);
    if (state.chain !== 'all') q.set('chain', state.chain);
    if (state.min) q.set('min', String(state.min));
    if (state.wl) q.set('wl', '1');
    if (state.p) q.set('p', state.p);
    var s = q.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 335) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30.4) + ' mo';
    return days + ' d';
  }
  function fmtMult(n) { return n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '.0') + 'x'; }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.wl && !r.watchlist) return false;
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.min && r.tvl_usd < state.min) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var key = state.sort, dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -1e9 : a.change_7d; bv = b.change_7d === null ? -1e9 : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'mult') { av = a.model.category_multiple; bv = b.model.category_multiple; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.rank - b.rank;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'sweep' }), el('span', { class: 'brand-name', text: 'Launch Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Pre-token protocols, priced by their listed peers' }),
        el('span', { class: 'dot' }),
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { class: 'dot' }),
        el('span', { text: 'Model ' + DATA.model_version })
      )
    );
  }

  function stats() {
    var total = DATA.rows.reduce(function (n, r) { return n + r.implied_value_usd; }, 0);
    var fact = function (label, value, sub) {
      return el('div', { class: 'fact' }, el('span', { text: label }), el('b', { text: value }), el('small', { text: sub }));
    };
    return el('section', { class: 'stats' },
      fact('Watchlist covered', DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'every protocol over the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor'),
      fact('Pre-token rows ranked', String(DATA.board_size), 'the full radar, not a top slice'),
      fact('Combined implied value', fmtUsd(total), 'the board\u2019s own claims, summed'),
      fact('Median listed multiple', fmtMult(DATA.global_median), 'market cap / TVL across ' + DATA.global_peers + ' listed peers')
    );
  }

  function controls(shown) {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category, chain\u2026', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    function select(id, label, options, current, onchange) {
      var s = el('select', { id: id, 'aria-label': label },
        options.map(function (o) { return el('option', { value: o[0], text: o[1], selected: String(o[0]) === String(current) ? 'selected' : null }); }));
      s.addEventListener('change', function () { onchange(s.value); writeHash(); render(); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), s);
    }
    var wlBox = el('input', { type: 'checkbox', id: 'wl', checked: state.wl ? 'checked' : null });
    wlBox.addEventListener('change', function () { state.wl = wlBox.checked; writeHash(); render(); });
    return el('div', { class: 'controls' },
      el('div', { class: 'field grow' }, el('label', { for: 'q', text: 'Search' }), search),
      select('cat', 'Category', [['all', 'All categories']].concat(cats.map(function (c) { return [c, c]; })), state.cat, function (v) { state.cat = v; }),
      select('chain', 'Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })), state.chain, function (v) { state.chain = v; }),
      select('min', 'Min TVL', [[0, 'Any size'], [1e7, '$10M and up'], [5e7, '$50M and up'], [2.5e8, '$250M and up']], state.min, function (v) { state.min = Number(v) || 0; }),
      el('div', { class: 'field check' }, el('label', { class: 'checklabel', for: 'wl' }, wlBox, el('span', { text: 'Watchlist only' }))),
      el('span', { class: 'count', text: shown + ' of ' + DATA.board_size + ' rows' })
    );
  }

  function sortTh(key, label, cls) {
    var active = state.sort === key;
    return el('th', { scope: 'col', class: cls || '' },
      el('button', { type: 'button', class: 'sortbtn' + (active ? ' active' : ''), onclick: function () {
        if (active) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; if (key === 'rank') state.dir = 1; }
        render();
      } }, label, active ? el('span', { text: state.dir > 0 ? ' \u25B2' : ' \u25BC' }) : null));
  }

  function board(list) {
    if (list.length === 0) {
      return el('div', { class: 'panel empty' },
        el('h2', { text: 'Nothing on the radar matches' }),
        el('p', { text: 'Loosen the filters: clear the search, widen the category or lower the TVL floor.' }),
        el('button', { class: 'btn', type: 'button', text: 'Clear all filters', onclick: function () {
          state.q = ''; state.cat = 'all'; state.chain = 'all'; state.min = 0; state.wl = false; writeHash(); render();
        } }));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; }));
    var tbody = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', { tabindex: '0', onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } } },
        el('td', { class: 'num rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'pname' },
          el('b', { text: r.name }),
          r.watchlist ? el('span', { class: 'badge', text: 'watchlist' }) : null,
          el('span', { class: 'sub', text: (r.category || 'Uncategorised') + ' \u00B7 ' + ((r.chains || []).slice(0, 3).join(', ') || 'chain not recorded') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtMult(r.model.category_multiple) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar' }, el('i', { style: 'width:' + Math.max(2, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num strong', text: fmtUsd(r.implied_value_usd) })
        ))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'tablewrap' },
        el('table', null,
          el('caption', { text: 'Every protocol in the snapshot that records no token and is not a product of one that trades, ranked by implied value. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortTh('rank', '#'), sortTh('name', 'Protocol'), sortTh('tvl', 'TVL', 'numh'),
            sortTh('growth', '7d TVL', 'numh'), sortTh('age', 'Age', 'numh'), sortTh('mult', 'Peer multiple', 'numh'),
            sortTh('rank', 'Implied value')
          )),
          tbody
        )
      )
    );
  }

  function modelSection() {
    return el('section', { class: 'panel prose' },
      el('h2', { text: 'How the radar prices a launch' }),
      el('p', { text: 'The snapshot prices the protocols whose token already trades: each carries a market cap and a TVL. Grouped by category, their median market-cap-to-TVL ratio is the market\u2019s own answer to what a dollar of TVL is worth as a token in that line of work. Launch Radar reads that multiple from the listed peers \u2014 shrunk toward the global median of ' + fmtMult(DATA.global_median) + ' when a category has few peers, with each peer\u2019s own ratio read capped at 3x (past that a market cap pays for something TVL does not measure), and kept inside 0.02x\u20132.00x \u2014 and applies it to the TVL of the same category\u2019s pre-token protocols.' }),
      el('div', { class: 'formula', text: 'implied value  =  TVL  \u00D7  category peer multiple  \u00D7  momentum  \u00D7  maturity  \u00D7  breadth' }),
      el('p', { text: 'Three tilts, all from the protocol\u2019s own record: momentum follows its seven-day TVL change (clamped to \u221250%\u2026+100%, weighted 0.35); maturity rises from 0.85 to 1.15 across the first four years it has run with no token, because a launch priced after years of operation rests on more than a season\u2019s TVL; breadth adds 2% per extra chain, up to five. A protocol whose listing date is not recorded is priced at the board\u2019s median age.' }),
      el('p', { text: 'Set aside, and never ranked: protocols whose token already trades (their market cap is a fact, shown below), exchanges, superseded versions, and wrapped, staked or bridged products of a traded token \u2014 WBTC is Bitcoin in another wrapper, not a launch to come. No protocol\u2019s name is read by the model; the same arithmetic scores every row, and every row\u2019s detail view shows its own four factors.' })
    );
  }

  function liveSection() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('b', { text: r.name }), el('span', { class: 'sub', text: ' ' + (r.category || '') })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: fmtMult(r.ratio) })
      ));
    });
    return el('section', { class: 'panel' },
      el('h2', { class: 'paneltitle', text: 'Already trading \u2014 the comparables' }),
      el('p', { class: 'sub pad', text: 'These protocols have a token, so they are not ranked; their market caps are the evidence the multiples above were read from (ratios shown raw here; the model reads each one capped at 3x). Largest by market cap:' }),
      el('div', { class: 'tablewrap' }, el('table', null,
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', class: 'numh', text: 'TVL' }),
          el('th', { scope: 'col', class: 'numh', text: 'Market cap' }), el('th', { scope: 'col', class: 'numh', text: 'Mcap / TVL' }))),
        tbody))
    );
  }

  function detailView(r) {
    var pricing = catPricing[r.category || ''] || { multiple: r.model.category_multiple, raw_median: null, peers: r.model.category_peers, top_peers: [] };
    var cell = function (label, value, sub) {
      return el('div', { class: 'cell' }, el('span', { text: label }), el('b', { class: 'num', text: value }), sub ? el('small', { text: sub }) : null);
    };
    var eq = el('div', { class: 'equation' },
      cell('TVL', fmtUsd(r.tvl_usd), 'snapshot figure'),
      el('span', { class: 'op', text: '\u00D7' }),
      cell('Peer multiple', fmtMult(r.model.category_multiple), (r.category || 'Uncategorised') + ' median, ' + r.model.category_peers + ' listed peers'),
      el('span', { class: 'op', text: '\u00D7' }),
      cell('Momentum', r.model.momentum_factor.toFixed(2) + 'x', 'from ' + fmtPct(r.change_7d) + ' in 7 days'),
      el('span', { class: 'op', text: '\u00D7' }),
      cell('Maturity', r.model.maturity_factor.toFixed(2) + 'x', fmtAge(r.age_days) + ' with no token'),
      el('span', { class: 'op', text: '\u00D7' }),
      cell('Breadth', r.model.breadth_factor.toFixed(2) + 'x', (r.chains || []).length + ' chain' + ((r.chains || []).length === 1 ? '' : 's')),
      el('span', { class: 'op', text: '=' }),
      cell('Implied value', fmtUsd(r.implied_value_usd), 'rank ' + r.rank + ' of ' + DATA.board_size)
    );
    var peers = pricing.top_peers && pricing.top_peers.length ? el('div', { class: 'peers' },
      el('h3', { text: 'The peers behind the multiple' }),
      el('p', { class: 'sub', text: 'Largest listed ' + (r.category || 'protocols') + ' by market cap. The category\u2019s raw median is ' + (pricing.raw_median === null ? 'not available' : fmtMult(pricing.raw_median)) + ', shrunk toward the global median before use.' }),
      pricing.top_peers.map(function (p) {
        return el('div', { class: 'peer' }, el('b', { text: p.name }), el('span', { class: 'num', text: fmtUsd(p.mcap_usd) + ' on ' + fmtUsd(p.tvl_usd) + ' TVL \u00B7 ' + fmtMult(p.ratio) }));
      })
    ) : el('p', { class: 'sub', text: 'No listed protocol shares this category, so this row is priced at the global median multiple of ' + fmtMult(DATA.global_median) + ' across all ' + DATA.global_peers + ' listed protocols.' });
    return el('div', { class: 'detail' },
      el('button', { class: 'btn back', type: 'button', text: '\u2190 Back to the board', onclick: function () { state.p = null; writeHash(); render(); } }),
      el('div', { class: 'detail-head' },
        el('div', null,
          el('span', { class: 'rankline', text: 'Rank ' + r.rank + ' of ' + DATA.board_size + (r.watchlist ? ' \u00B7 on the house watchlist' : ' \u00B7 early radar, below the watchlist floor') }),
          el('h1', { text: r.name }),
          el('p', { class: 'sub', text: (r.category || 'Uncategorised') + ' \u00B7 ' + ((r.chains || []).join(', ') || 'chain not recorded') + ' \u00B7 first tracked ' + (r.listed_at || 'date not recorded') })
        ),
        el('span', { class: 'status', text: 'no token on record' })
      ),
      el('section', { class: 'panel' }, el('h2', { class: 'paneltitle', text: 'What a launch would be worth, on today\u2019s record' }), eq, peers),
      el('section', { class: 'panel' },
        el('h2', { class: 'paneltitle', text: 'Farm plan' }),
        el('p', { class: 'sub pad', text: 'Concrete steps for this protocol, written from its category, chains, size and age. Costs are the plan\u2019s own estimates at the snapshot date.' }),
        el('ol', { class: 'steps' }, r.farm_steps.map(function (s) {
          var at = s.indexOf(' Cost: ');
          var action = at >= 0 ? s.slice(0, at) : s;
          var tail = at >= 0 ? s.slice(at + 1) : '';
          return el('li', null, el('b', { text: action }), tail ? el('span', { class: 'costline', text: tail }) : null);
        }))
      )
    );
  }

  function openDetail(slug) { state.p = slug; writeHash(); render(); window.scrollTo(0, 0); }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    if (state.p && bySlug[state.p]) {
      shell.appendChild(detailView(bySlug[state.p]));
    } else {
      var list = sorted(visibleRows());
      shell.appendChild(stats());
      shell.appendChild(controls(list.length));
      shell.appendChild(board(list));
      shell.appendChild(modelSection());
      shell.appendChild(liveSection());
    }
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
  }

  readHash();
  render();
})();
