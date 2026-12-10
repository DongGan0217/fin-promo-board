/* fin-promo-board — 바닐라 JS. data/index.json + 시즌별 data/<시즌>.json(언론 보도 인사만, D-20)을 읽어
   회사별·최신 발표·인물 검색을 그린다. 처음엔 index와 최신 시즌만 받고, 다른 시즌은 고를 때 받아 메모리에 둔다.
   라우트: #/·#/latest[?o=<날짜>|<회사id>,…](첫 화면 = 최신 발표, FR-8a · 펼친 카드 FR-8b) · #/companies · #/company/<id>[?s=2026S] · #/search[?q=…]  (카톡 링크로 회사 바로 열기) */
(function () {
  "use strict";
  var LEVELS = ["CEO", "임원", "본부장", "부서장", "지점장"];
  var GROUPS = [{ label: "CEO · 임원", lv: ["CEO", "임원"] }, { label: "본부장", lv: ["본부장"] }, { label: "부서장", lv: ["부서장"] }];
  var KINDS = ["승진", "신규선임", "연임", "전보"];          // S27(D-34): 연임 = CEO·임원 연임·유임·재선임 확정
  var KCLS = { "승진": "p", "신규선임": "n", "연임": "r", "전보": "t" };
  var KOPT = { "신규선임": 1, "연임": 1 };                    // 집계표: 있을 때만 열을 그리는 구분
  var DOW = ["일", "월", "화", "수", "목", "금", "토"];
  var NOTE = "언론 보도 기반 자동 정리 · 생성형 AI 활용 · 정정 요청은 원문 기사 참고";
  var PAGE = 5, SEARCH_PAGE = 20;
  var SECTORS = ["금융지주", "시중은행", "지방·인터넷", "증권", "생명보험", "손해보험", "저축은행", "카드", "캐피탈", "금고", "금융공기관"];
  var REGIONS = ["서울 강남", "서울 강북", "경기 남부", "경기 북부", "인천", "부산·경남", "대구·경북", "광주·호남", "대전·충청", "강원·제주", "기타"];
  var D = null, CO = {}, CIDX = {}, CACHE = {}, INFLIGHT = {}, app = document.getElementById("app");
  var S = { season: null, sector: "전체", q: "", field: "all", open: {}, more: {}, br: null, searchMore: 0 };
  var mq = window.matchMedia("(min-width:1024px)");

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function ms(name, fill) { return '<span class="ms' + (fill ? " f" : "") + '" aria-hidden="true">' + name + "</span>"; }
  function md(a) { return a ? (+a.slice(5, 7)) + "." + a.slice(8, 10) : ""; }
  function num(n) { return n.toLocaleString("ko-KR"); }
  function seasonTitle(s) {
    if (!s) return "인사";
    var y = +s.slice(0, 4);
    return s.slice(4) === "S" ? y + "년 하반기 인사" : (y + 1) + "년 상반기 인사";
  }
  function seasonSub(s) { return s && s.slice(4) === "S" ? "3~10월 발표분" : "11~2월 발표분"; }
  function badge(k) { return '<span class="bd ' + (KCLS[k] || "t") + '">' + esc(k) + "</span>"; }
  // FR-11(v2.1): 내정 = 회색 '내정' 배지 + 내정일, 확정(내정 거친 건) = "MM.DD 내정 → MM.DD 선임"
  function mmdd(a) { return a ? a.slice(5, 7) + "." + a.slice(8, 10) : ""; }
  function njBadge(e) { return e.stage === "내정" ? '<span class="bd nj">내정</span>' : ""; }
  function stageText(e) {
    if (e.stage === "내정") return mmdd(e.designated_on || e.announced) + " 내정";
    if (e.designated_on) return "확정 · " + mmdd(e.designated_on) + " 내정" + (e.confirmed_on ? " → " + mmdd(e.confirmed_on) + " 선임" : "");
    return "";
  }
  function stageLine(e) { var t = stageText(e); return t ? '<div class="l2 stg">' + esc(t) + "</div>" : ""; }
  // S32 D-XL9=A: 같은 사람·시즌 단계 인사(R2)는 한 줄 + 앞 사건 비고 "MM.DD 직위 구분 →" (엑셀 비고와 같은 문구)
  function histText(e) {
    return (e.history || []).map(function (h) { return (mmdd(h.announced) + " " + (h.title || "") + " " + (h.kind || "")).trim() + " →"; }).join(" ");
  }
  function histLine(e) { var t = histText(e); return t ? '<div class="l2 num">' + esc(t) + "</div>" : ""; }
  function link(u, cls) {
    return u ? '<a class="lnk' + (cls ? " " + cls : "") + '" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">원문' + ms("north_east") + "</a>" : "";
  }
  function hl(text, q) {
    text = String(text || "");
    if (!q) return esc(text);
    var i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + '<span class="hl">' + esc(text.slice(i, i + q.length)) + "</span>" + esc(text.slice(i + q.length));
  }
  function desk() { return mq.matches; }
  function nb(x) { return '<span class="num">' + x + "</span>"; }   // FR-12 R2: 숫자 = tabular-nums
  // FR-12 R5: 상태 컴포넌트 — 빈 상태 · 로딩(Skeleton shimmer) · 오류(red500 + 원인 1줄 + [다시 시도] weak, S21 D-T7=A)
  // 목록 안 부분 빈 행(예: 회사 상세의 '본부장 · 부서장 — 이번 시즌 발표 없음')은 카드 안 .a-empty 그대로
  function empty(title, desc) {
    return '<div class="a-card"><div class="a-empty"><b>' + esc(title) + "</b><span>" + esc(desc) + "</span></div></div>";
  }
  // S21 D-T7=A: 화면 전체 빈 상태 = 사업공고 보드 .st.st-empty(카드 밖 · 큰 아이콘 + 제목 + 안내 1줄 + 필요 시 weak 버튼)
  function emptyState(title, desc, icon, btn) {
    return '<div class="st st-empty">' + ms(icon || "inbox") + "<b>" + esc(title) + "</b><p>" + esc(desc) + "</p>" + (btn || "") + "</div>";
  }
  function skeleton() {
    var r = '<div class="sk-row"><span class="sk sk-av"></span><span class="sk-tx"><span class="sk sk-l1"></span><span class="sk sk-l2"></span></span></div>';
    return '<div aria-busy="true"><span class="sr">불러오는 중</span><div class="sk sk-title"></div><div class="a-card">' + r + r + r + r +
      '</div><div class="a-card">' + r + r + r + "</div></div>";
  }
  // D-T6=A: 오류 원인 → 한글 1줄. 브라우저 원문(Failed to fetch·HTTP 404 등)은 화면에 넣지 않는다(console.warn만)
  function errorText(e) {
    var m = String((e && e.message) || ""), n = String((e && e.name) || ""), h = /^HTTP (\d+)/.exec(m);
    if (h) return h[1] === "404" ? "데이터 파일을 찾지 못했어요" : "서버 응답이 올바르지 않아요 (HTTP " + h[1] + ")";
    if (n === "SyntaxError" || /JSON/.test(m)) return "데이터 형식을 읽지 못했어요";
    if (n === "TypeError" || n === "NetworkError" || /NetworkError|Failed to fetch|Load failed/i.test(m)) return "네트워크 연결을 확인해 주세요";
    return "잠시 후 다시 시도해 주세요";
  }
  function errorState(e) {
    return '<div class="st st-error" role="alert">' + ms("error", true) + "<b>데이터를 불러오지 못했어요</b><p>" + esc(errorText(e)) + "</p>" +
      '<button type="button" class="btn-weak tap" data-act="retry">' + ms("refresh") + "다시 시도</button></div>";
  }

  // ── 데이터 ────────────────────────────────────────────────────────
  function seasons() { return D.seasons.map(function (x) { return x.season; }); }
  function meta(s) { return D.seasons.filter(function (x) { return x.season === s; })[0]; }
  function ev(season) { return CACHE[season] || []; }
  function loaded() { return seasons().filter(function (s) { return CACHE[s]; }); }
  function load(s) {
    if (CACHE[s]) return Promise.resolve(CACHE[s]);
    if (INFLIGHT[s]) return INFLIGHT[s];
    var m = meta(s);
    if (!m) return Promise.reject(new Error("시즌 없음 " + s));
    INFLIGHT[s] = fetch("data/" + m.file, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (d) { CACHE[s] = d.events || []; delete INFLIGHT[s]; return CACHE[s]; },
      function (e) { delete INFLIGHT[s]; throw e; });
    return INFLIGHT[s];
  }
  function loadSeq(list) { return list.reduce(function (p, s) { return p.then(function () { return load(s); }); }, Promise.resolve()); }
  function people(list) { var s = {}; list.forEach(function (e) { s[e.company + "|" + e.name] = 1; }); return Object.keys(s).length; }
  function byCompany(season) {
    var m = {};
    ev(season).forEach(function (e) { (m[e.company] = m[e.company] || []).push(e); });
    return m;
  }
  function stats(list) {
    var k = {}, urls = {}, last = "";
    list.forEach(function (e) {
      k[e.kind] = (k[e.kind] || 0) + 1;
      if (e.url) urls[e.url] = 1;
      if (e.announced && e.announced > last) last = e.announced;
    });
    return { n: list.length, kinds: k, urls: Object.keys(urls).length, last: last };
  }
  /* FR-13.3 RANK BEGIN */
  // 직위 서열(17단계, xlsx_export.RANKS와 같은 표). 괄호 밖 직위어 우선 → 괄호 안 → 못 찾으면 99(그 직급군 맨 뒤).
  // 긴 직위어부터 찾아 그 자리를 지우고('수석부행장'≠'부행장'), 여러 개면 가장 높은 서열('대표이사 사장' = 대표이사).
  var RANKS = [["회장", "이사장", "총재"], ["부회장"], ["은행장", "행장", "대표이사", "원장"], ["사장"],
    ["부총재", "수석부행장", "부사장", "부원장"], ["부행장"], ["전무", "부총재보"], ["부행장보"], ["상무", "상임이사"], ["상무보"],
    ["이사", "준법감시인", "임원"], ["부문장", "그룹장"], ["본부장", "단장"], ["실장", "센터장"], ["부장", "국장"], ["팀장", "파트장"],
    ["지점장", "지원장", "소장"]];
  var RANK_UNKNOWN = 99, RANK_OF = {}, RANK_WORDS = [];
  RANKS.forEach(function (ws, i) { ws.forEach(function (w) { RANK_OF[w] = i + 1; RANK_WORDS.push(w); }); });
  RANK_WORDS = RANK_WORDS.map(function (w, i) { return [w, i]; })
    .sort(function (a, b) { return b[0].length - a[0].length || a[1] - b[1]; }).map(function (x) { return x[0]; });
  function rankScan(t) {
    var best = 0;
    RANK_WORDS.forEach(function (w) {
      if (t.indexOf(w) >= 0) { best = Math.min(best || RANK_UNKNOWN, RANK_OF[w]); t = t.split(w).join("\u0000"); }
    });
    return best;
  }
  function rankOf(title) {
    var t = String(title || "").normalize("NFKC").replace(/\s*\(\s*내정\s*\)\s*$/, ""), inner = [];
    var outer = t.replace(/\(([^()]*)\)/g, function (m, x) { inner.push(x); return " "; });
    return rankScan(outer) || rankScan(inner.join(" ")) || RANK_UNKNOWN;
  }
  function lvIdx(l) { var i = LEVELS.indexOf(l); return i < 0 ? 9 : i; }
  function strCmp(a, b) { a = a || ""; b = b || ""; return a < b ? -1 : a > b ? 1 : 0; }
  // 업권 → 회사(보드 순서) → 직급군 → 직위 서열 → 이름 (xlsx_export.rank_key와 같은 순서)
  function cmpEv(a, b) {
    var ca = CO[a.company] || {}, cb = CO[b.company] || {}, sa = SECTORS.indexOf(ca.sector), sb = SECTORS.indexOf(cb.sector);
    var ia = CIDX[a.company], ib = CIDX[b.company];
    return (sa < 0 ? RANK_UNKNOWN : sa) - (sb < 0 ? RANK_UNKNOWN : sb) ||
      (ia === undefined ? 1e6 : ia) - (ib === undefined ? 1e6 : ib) || lvIdx(a.level) - lvIdx(b.level) ||
      rankOf(a.title) - rankOf(b.title) || strCmp(a.name, b.name) || strCmp(a.title, b.title) || strCmp(a.announced, b.announced);
  }
  /* FR-13.3 RANK END */
  function kindSum(k) {
    return KINDS.filter(function (x) { return k[x]; }).map(function (x) { return badge(x) + '<span class="g num">' + k[x] + "</span>"; }).join("");
  }

  // ── 공통 조각 ────────────────────────────────────────────────────
  function themeBtn(extra) {
    var dark = isDark();
    return '<button class="thm tap' + (extra || "") + '" type="button" data-act="theme" aria-label="화면 테마 바꾸기">' + ms(dark ? "light_mode" : "dark_mode") + "</button>";
  }
  // FR-13 D-XL1=B: 엑셀 다운로드 = 헤더 맨 오른쪽(테마 버튼 오른쪽) 아이콘, 테마 버튼과 같은 크기
  function xlsxBtn(extra) {
    return '<button class="thm tap' + (extra || "") + '" type="button" data-act="xlsx" aria-label="엑셀 다운로드">' + ms("download") + "</button>";
  }
  function seasonBtn() {
    return '<button class="a-l1 tap" type="button" data-act="season">' + esc(seasonTitle(S.season)) + ms("expand_more") + "</button>";
  }
  function header(withSummary, brand) {
    var h = '<div class="a-hd">' + (brand !== false ? '<div class="a-br m-only">금융권 인사 보드</div>' : "") + themeBtn(" m-only") + xlsxBtn(" m-only") + seasonBtn();
    if (withSummary) {
      var bc = byCompany(S.season), n = Object.keys(bc).length;
      h += '<div class="a-l1c num"><span>' + esc(S.season) + "</span><span>" + D.companies.length + "개사 중 " + n + "개사 발표</span><span>" +
        num(people(ev(S.season))) + "명</span></div>";
    }
    return h + "</div>";
  }
  function footer() {
    var ts = D.generated_at ? D.generated_at.slice(0, 16).replace("T", " ").replace(/-/g, ".") : "";
    return '<div class="fn">' + NOTE + (ts ? "<br>데이터 기준 " + nb(esc(ts)) : "") + "</div>";
  }
  function row(e, opt) {
    opt = opt || {};
    var q = opt.q || "";
    var l2 = "";
    if (opt.company) l2 += '<div class="l2">' + hl(CO[e.company] ? CO[e.company].name : e.company, opt.f === "co" || opt.f === "all" ? q : "") +
      " · " + esc(e.level) + (opt.season ? " · " + esc(e.season) : "") + "</div>";
    if (e.prev_title) l2 += '<div class="l2">← ' + hl(e.prev_title, opt.f === "ti" || opt.f === "all" ? q : "") + "</div>";
    l2 += histLine(e) + stageLine(e);
    if (e.concurrent) l2 += '<div><span class="dual">지주·은행 겸직</span></div>';
    var nq = opt.f === "nm" || opt.f === "all" ? q : "", tq = opt.f === "ti" || opt.f === "all" ? q : "";
    return '<div class="lr a-pr"><span class="lr-left">' + badge(e.kind) + '</span><div class="lr-contents tx"><div class="l1"><b>' + hl(e.name, nq) + "</b>" + hl(e.title, tq) +
      (opt.lv ? '<span class="lv">(' + esc(e.level) + ")</span>" : "") + njBadge(e) + "</div>" + l2 +
      '</div><div class="lr-right"><span class="m"><span class="num">' + md(e.announced) + "</span>" + link(e.url) + "</span></div></div>";
  }

  // ── 회사별 ───────────────────────────────────────────────────────
  function sectorCompanies(sector) { return D.companies.filter(function (c) { return c.sector === sector; }); }
  function companyItem(c, list, sel) {
    if (!list) {
      return '<div class="lr a-co off"><span class="lr-left a-av">' + esc(c.name.charAt(0)) + '</span><div class="lr-contents tx"><b>' + esc(c.name) +
        "</b><span>아직 발표 전</span></div></div>";
    }
    var st = stats(list);
    return '<a class="lr a-co tap' + (sel ? " sel" : "") + '" href="#/company/' + encodeURIComponent(c.id) + '"><span class="lr-left a-av">' + esc(c.name.charAt(0)) +
      '</span><div class="lr-contents tx"><b>' + esc(c.name) + '</b><span class="num">' + (st.last ? md(st.last) + " 발표" : "발표") + '</span></div><div class="lr-right"><span class="ct num">' +
      people(list) + "<small>명</small></span>" + (desk() ? "" : ms("chevron_right")) + "</div></a>";
  }
  function sectorCard(sector, bc, selId, all) {
    var cos = sectorCompanies(sector), on = cos.filter(function (c) { return bc[c.id]; });
    if (all && !on.length) return "";
    var h = '<div class="a-card"><div class="a-st"><b>' + esc(sector) + "</b><small class=\"num\">" + cos.length + "개사 중 " + on.length + "개사 발표</small></div>";
    cos.forEach(function (c) { if (bc[c.id]) h += companyItem(c, bc[c.id], c.id === selId); });
    if (all) {
      if (cos.length > on.length) h += '<div class="a-offs num">발표 전 ' + (cos.length - on.length) + "개사</div>";
    } else cos.forEach(function (c) { if (!bc[c.id]) h += companyItem(c, null); });
    return h + "</div>";
  }
  function chips(bc) {
    var h = '<div class="a-chips" role="tablist"><button type="button" class="tap' + (S.sector === "전체" ? " on" : "") + '" data-sector="전체">전체</button>';
    SECTORS.forEach(function (s) {
      var n = sectorCompanies(s).filter(function (c) { return bc[c.id]; }).length;
      h += '<button type="button" class="tap' + (S.sector === s ? " on" : "") + '" data-sector="' + esc(s) + '">' + esc(s) + ' <i class="num">' + n + "</i></button>";
    });
    return h + "</div>";
  }
  function listHtml(bc, selId) {
    var secs = S.sector === "전체" ? SECTORS : [S.sector];
    var h = secs.map(function (s) { return sectorCard(s, bc, selId, S.sector === "전체"); }).join("");
    return h || emptyState("발표 없음", "이 시즌에 발표된 인사가 없어요");
  }
  function viewCompanies() {
    var bc = byCompany(S.season);
    var h = header(true) + chips(bc);
    if (!desk()) return h + listHtml(bc) + footer();
    var secs = S.sector === "전체" ? SECTORS : [S.sector], first = null;
    secs.some(function (s) { return sectorCompanies(s).some(function (c) { if (bc[c.id]) { first = c.id; return true; } }); });
    return h + '<div class="dk-grid"><div>' + listHtml(bc, first) + '</div><div class="dk-detail">' +
      (first ? detailBody(first, bc[first]) : "") + "</div></div>" + footer();
  }

  // ── 회사 상세 ────────────────────────────────────────────────────
  function groupCard(g, list, cid) {
    var key = cid + "|" + g.label, open = S.open[key] !== false, more = S.more[key];
    var h = '<div class="a-card"><button type="button" class="a-st" data-open="' + esc(key) + '" aria-expanded="' + open + '"><b>' + esc(g.label) +
      "</b><em class=\"num\">" + list.length + '</em><span class="sp"></span>' + ms(open ? "expand_less" : "expand_more") + "</button>";
    if (open) {
      var show = more ? list : list.slice(0, PAGE);
      h += show.map(function (e) { return row(e); }).join("");
      if (list.length > show.length) h += '<button type="button" class="a-more tap" data-more="' + esc(key) + '">' + nb((list.length - show.length) + "명 더 보기") + ms("expand_more") + "</button>";
    }
    return h + "</div>";
  }
  function branchCard(list, cid) {
    var key = cid + "|지점장", def = desk(), open = S.open[key] === undefined ? def : S.open[key];
    var h = '<div class="a-card"><button type="button" class="a-st" data-open="' + esc(key) + '" aria-expanded="' + open + '"><b>지점장</b><em class="num">' + list.length +
      '</em><span class="sp"></span>' + ms(open ? "expand_less" : "expand_more") + "</button>";
    if (!open) return h + "</div>";
    var kinds = KINDS.filter(function (k) { return !KOPT[k] || list.some(function (e) { return e.kind === k; }); });
    var regs = REGIONS.filter(function (r) { return list.some(function (e) { return e.region === r; }); });
    var br = S.br && S.br.cid === cid ? S.br : null;
    function cnt(r, k) { return list.filter(function (e) { return (r === "*" || e.region === r) && (k === "*" || e.kind === k); }).length; }
    h += '<div class="b-hint"><span>칸을 누르면 명단</span><span>지역은 지점명 기준 추정</span></div><table class="b-mx num"><thead><tr><th>지역</th>' +
      kinds.map(function (k) { return "<th>" + esc(k) + "</th>"; }).join("") + "<th>계</th></tr></thead><tbody>";
    regs.forEach(function (r) {
      var rowOn = br && br.r === r && br.k === "*";
      h += '<tr class="' + (rowOn ? "rg-on" : "") + '"><td><button type="button" data-br="' + esc(r) + '|*">' + esc(r) + "</button></td>";
      kinds.forEach(function (k) {
        var n = cnt(r, k), on = br && br.r === r && br.k === k;
        h += '<td class="c' + (n ? "" : " z") + (on ? " on" : "") + '"><button type="button"' + (n ? ' data-br="' + esc(r) + "|" + esc(k) + '"' : " disabled") + ">" + n + "</button></td>";
      });
      h += '<td class="tt">' + cnt(r, "*") + "</td></tr>";
    });
    h += '<tr class="ft"><td>합계</td>' + kinds.map(function (k) { return "<td>" + cnt("*", k) + "</td>"; }).join("") + "<td>" + list.length + "</td></tr></tbody></table>";
    if (br) {
      var pick = list.filter(function (e) { return (br.r === "*" || e.region === br.r) && (br.k === "*" || e.kind === br.k); })
        .sort(function (a, b) { return a.title < b.title ? -1 : a.title > b.title ? 1 : 0; });
      var label = (br.r === "*" ? "전체 지역" : br.r) + (br.k === "*" ? "" : " · " + br.k);
      h += '<div class="b-flt"><button type="button" class="tap" data-br="">' + nb(esc(label) + " " + pick.length) + ms("close") + "</button></div>";
      h += '<div class="b-gl">' + esc(label) + ' <em class="num">' + pick.length + "</em></div>" + pick.map(brRow).join("");
      if (br.r !== "*" && br.k !== "*") {
        var rest = list.filter(function (e) { return e.region === br.r && e.kind !== br.k; });
        if (rest.length) h += '<div class="b-gl">같은 지역 다른 구분 <em class="num">' + rest.length + "</em></div>" + rest.map(brRow).join("");
      }
    }
    return h + '<div class="sp8"></div></div>';
  }
  function brRow(e) {
    var m = (histText(e) ? histText(e) + " " : "") + (e.prev_title ? "← " + e.prev_title + " · " : "") + (stageText(e) || md(e.announced));
    return '<div class="lr b-r1"><span class="lr-left">' + badge(e.kind) + '</span><div class="lr-contents tx"><b>' + esc(e.name) + "</b>" + esc(e.title) + njBadge(e) + '<span class="m num">' + esc(m) + "</span></div>" +
      (e.url ? '<span class="lr-right">' + link(e.url, "lk") + "</span>" : "") + "</div>";
  }
  function detailBody(cid, list) {
    var c = CO[cid], st = stats(list || []);
    list = (list || []).slice().sort(cmpEv);
    var h = '<div class="a-l2">' + esc(c.name) + '</div><div class="a-l2s"><span>' + esc(c.sector) + "</span>" +
      (st.last ? '<span class="num">' + md(st.last) + " 발표</span>" : "") + (st.urls ? '<span class="num">원문 기사 ' + st.urls + "건</span>" : "") + "</div>";
    if (!list.length) return h + emptyState("아직 발표 전", "이 시즌에 발표된 인사가 없어요");
    h += '<div class="a-sum"><span class="cnt">' + people(list) + "명</span>" + kindSum(st.kinds) + "</div>";
    var left = "", empties = [];
    function flush() { if (empties.length) { left += empty(empties.join(" · "), "이번 시즌 발표 없음"); empties = []; } }
    GROUPS.forEach(function (g) {
      var gl = list.filter(function (e) { return g.lv.indexOf(e.level) >= 0; });
      if (!gl.length) { empties.push(g.label); return; }
      flush();
      left += groupCard(g, gl, cid);
    });
    var bl = list.filter(function (e) { return e.level === "지점장"; });
    var right = bl.length ? branchCard(bl, cid) : "";
    if (!bl.length) empties.push("지점장");
    flush();
    return h + (desk() ? '<div class="dk-cols"><div>' + left + "</div><div>" + right + "</div></div>" : left + right);
  }
  function viewCompany(cid) {
    var bc = byCompany(S.season);
    if (desk()) {
      var sec = CO[cid].sector;
      if (S.sector !== "전체" && S.sector !== sec) S.sector = sec;
      return header(true) + chips(bc) + '<div class="dk-grid"><div>' + listHtml(bc, cid) + '</div><div class="dk-detail">' + detailBody(cid, bc[cid]) + "</div></div>" + footer();
    }
    return '<div class="a-top"><a class="bk tap" href="#/companies" aria-label="뒤로">' + ms("arrow_back") + '</a><span class="sp"></span>' + themeBtn() + xlsxBtn() +
      '</div><div class="a-hd top0">' + seasonBtn() + "</div>" + detailBody(cid, bc[cid]) + footer();
  }

  // ── 최신 발표 ────────────────────────────────────────────────────
  function dateLabel(a) {
    if (!a) return "발표일 미상";
    var d = new Date(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
    return (+a.slice(5, 7)) + "월 " + (+a.slice(8, 10)) + "일 (" + DOW[d.getDay()] + ")";
  }
  // S36 FR-8b-A(D-40=A): 카드 = 펼침/접힘 토글. 펼친 카드 = 해시 #/latest?o=<날짜>|<회사id>[,…] (replaceState, 뒤로 가기 기록 없음)
  function latestOpen(r) { return (r.p.o || "").split(",").filter(Boolean); }
  function latestHash(p, open) {
    var q = Object.keys(p).filter(function (k) { return k !== "o" && p[k] !== ""; }).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(p[k]); });
    if (open.length) q.push("o=" + open.map(function (k) { return k.split("|").map(encodeURIComponent).join("|"); }).join(","));
    return "#/latest" + (q.length ? "?" + q.join("&") : "");
  }
  function latestCard(k, list, open, idx) {
    var cid = k.split("|")[1], st = stats(list), c = CO[cid] || { name: cid, sector: "" }, id = "lo-" + idx;
    var h = '<div class="a-card a-fc' + (open ? " open" : " tap") + '" data-lo="' + esc(k) + '"><button type="button" class="a-ft" aria-expanded="' + open + '" aria-controls="' + id + '">' +
      '<span class="a-fh"><span class="a-av">' + esc(c.name.charAt(0)) + '</span><span class="tx"><b>' +
      esc(c.name) + "</b><span>" + esc(c.sector) + '</span></span><span class="ct num">' + people(list) + "<small>명</small></span>" + ms(open ? "expand_less" : "expand_more") + "</span>" +
      '<span class="a-fb">' + KINDS.filter(function (x) { return st.kinds[x]; }).map(function (x) { return '<span class="num">' + badge(x) + st.kinds[x] + "</span>"; }).join("") + "</span>";
    if (!open) {                                              // 접힘 = 현행 상위 2명 미리보기
      return h + list.slice(0, 2).map(function (e) {
        return '<span class="a-fp"><b>' + esc(e.name) + "</b><span>" + esc(e.title) + "</span>" + njBadge(e) + '<span class="o">' + (e.prev_title ? "← " + esc(e.prev_title) : "") + "</span>" + badge(e.kind) + "</span>";
      }).join("") + "</button></div>";
    }
    return h + '</button><div class="a-fl" id="' + id + '">' + list.map(function (e) { return row(e, { lv: true }); }).join("") +   // 펼침 = 전원(미리보기 대체)
      '<a class="a-fco" href="#/company/' + encodeURIComponent(cid) + '">회사 전체 이력 보기 ›</a></div></div>';
  }
  function viewLatest() {
    var groups = {}, open = latestOpen(route()), n = 0;
    ev(S.season).forEach(function (e) {
      var k = (e.announced || "") + "|" + e.company;
      (groups[k] = groups[k] || []).push(e);
    });
    var keys = Object.keys(groups).sort(function (a, b) {
      var da = a.split("|")[0], db = b.split("|")[0];
      if (da !== db) return !da ? 1 : !db ? -1 : da < db ? 1 : -1;
      return people(groups[b]) - people(groups[a]);
    });
    var h = header(false) + '<div class="a-l2 lt">최신 발표</div><div class="a-l2s"><span>발표일 최신순</span></div>';
    var cur = null;
    if (!keys.length) h += emptyState("발표 없음", "이 시즌에 발표된 인사가 없어요");
    keys.forEach(function (k) {
      var d = k.split("|")[0];
      if (d !== cur) { cur = d; h += '<div class="a-dt num">' + esc(dateLabel(d)) + "</div>"; }
      h += latestCard(k, groups[k].slice().sort(cmpEv), open.indexOf(k) >= 0, n++);
    });
    return h + footer();
  }

  // ── 인물 검색 ────────────────────────────────────────────────────
  function matches(q) {
    var ql = q.toLowerCase(), r = { nm: [], co: [], ti: [] }, pool = [];
    loaded().forEach(function (s) { pool = pool.concat(CACHE[s]); });
    pool.forEach(function (e) {
      if (e.name.toLowerCase().indexOf(ql) >= 0) r.nm.push(e);
      if ((CO[e.company] ? CO[e.company].name : "").toLowerCase().indexOf(ql) >= 0) r.co.push(e);
      if ((e.title + " " + (e.prev_title || "")).toLowerCase().indexOf(ql) >= 0 || e.kind === q.trim()) r.ti.push(e);   // S27: 구분명(예: 연임)과 같으면 직위 필터에
    });
    var seen = {}, all = [];
    r.nm.concat(r.co, r.ti).forEach(function (e) { var k = pool.indexOf(e); if (!seen[k]) { seen[k] = 1; all.push(e); } });
    r.all = all;
    var srt = function (a, b) { return a.season < b.season ? 1 : a.season > b.season ? -1 : cmpEv(a, b); };
    ["nm", "co", "ti", "all"].forEach(function (k) { r[k].sort(srt); });
    return r;
  }
  function searchResults() {
    var q = S.q.trim();
    if (!q) return '<p class="a-hint">이름 · 회사 · 직위로 찾아보세요</p>';
    var r = matches(q), list = r[S.field], show = list.slice(0, SEARCH_PAGE * (1 + S.searchMore));
    var f = [["all", "전체"], ["nm", "이름"], ["co", "회사"], ["ti", "직위"]];
    var h = '<div class="a-chips">' + f.map(function (x) {
      return '<button type="button" class="tap' + (S.field === x[0] ? " on" : "") + '" data-field="' + x[0] + '">' + x[1] + ' <i class="num">' + r[x[0]].length + "</i></button>";
    }).join("") + "</div>";
    var ld = loaded(), left = seasons().length - ld.length;
    var allBtn = left ? '<div class="fcta"><button type="button" class="tap" data-act="sall">전체 시즌에서 찾기</button></div>' : "";   // FR-12 R6
    if (!list.length) {                                       // 필드 칩으로 0건이면 [필터 해제] weak, 전체 시즌은 FixedBottomCTA 그대로
      var rst = S.field !== "all" && r.all.length ? '<button type="button" class="btn-weak tap" data-field="all">' + ms("filter_alt_off") + "필터 해제</button>" : "";
      return h + emptyState("검색 결과 없음", ld.join(" · ") + " 시즌에서 찾는 인물이 없어요", "search", rst) + allBtn;
    }
    h += '<div class="a-card"><div class="a-st"><b class="num">' + list.length + '건</b><small class="num">' + esc(ld.join(" · ")) + (left ? " 시즌" : " 전체 시즌") + "</small></div>" +
      show.map(function (e) { return row(e, { company: true, season: true, q: q, f: S.field }); }).join("");
    if (list.length > show.length) h += '<button type="button" class="a-more tap" data-act="smore">' + nb((list.length - show.length) + "건 더 보기") + ms("expand_more") + "</button>";
    return h + "</div>" + allBtn;
  }
  function viewSearch() {
    return '<div class="a-hd"><div class="a-br m-only">금융권 인사 보드</div>' + themeBtn(" m-only") + xlsxBtn(" m-only") + '<div class="a-l1">인물 검색</div></div>' +
      '<label class="a-srch">' + ms("search") + '<input id="q" type="search" placeholder="이름 · 회사 · 직위" autocomplete="off" value="' + esc(S.q) + '">' +
      (S.q ? '<button type="button" class="clr" data-act="clear" aria-label="지우기">' + ms("cancel", true) + "</button>" : "") +
      '</label><div id="results">' + searchResults() + "</div>" + footer();
  }

  // ── 시즌 시트 ────────────────────────────────────────────────────
  function openSheet() {
    var h = '<div class="a-scrim" data-act="close"></div><div class="a-sheet" role="dialog" aria-label="시즌 선택"><div class="hd"></div><h4>시즌 선택</h4><p>정기 인사는 1월(W)·7월(S)에 몰려요</p>';
    seasons().forEach(function (s) {
      var on = s === S.season, m = meta(s);
      h += '<button type="button" class="a-opt tap' + (on ? " on" : "") + '" data-season="' + esc(s) + '"><div class="tx"><b>' + esc(seasonTitle(s)) + "</b><span>" +
        nb(esc(s) + " · " + seasonSub(s) + " · " + num(m.count) + "건") + "</span></div>" + (on ? ms("check_circle", true) : "") + "</button>";
    });
    document.getElementById("sheet").innerHTML = h + "</div>";
  }
  function closeSheet() { document.getElementById("sheet").innerHTML = ""; }
  // FR-13 D-XL2=A: 시즌 1개 선택 → 미리 만든 data/xlsx/<시즌>.xlsx를 <a download>로 바로 내려받기(건수·파일 크기 표시)
  function kb(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB"; }
  function openXlsxSheet() {
    var h = '<div class="a-scrim" data-act="close"></div><div class="a-sheet" role="dialog" aria-label="엑셀 다운로드 시즌 선택"><div class="hd"></div>' +
      "<h4>엑셀로 내려받을 시즌</h4><p>시즌별 명단 1개 시트 · 업권 → 회사 → 직급 → 직위 순</p>";
    var any = false;
    D.seasons.forEach(function (m) {
      if (!m.xlsx) return;
      any = true;
      var s = m.season, on = s === S.season;
      h += '<button type="button" class="a-opt tap' + (on ? " on" : "") + '" data-xlsx="' + esc(s) + '"><div class="tx"><b>' + esc(seasonTitle(s)) + "</b><span>" +
        nb(esc(s) + " · " + seasonSub(s) + " · " + num(m.count) + "건 · " + kb(m.xlsx_bytes || 0)) + "</span></div>" + ms("download") + "</button>";
    });
    if (!any) h += "<p>엑셀 파일을 준비하고 있어요</p>";
    document.getElementById("sheet").innerHTML = h + "</div>";
  }
  function downloadXlsx(s) {
    var m = meta(s);
    if (!m || !m.xlsx) return;
    var a = document.createElement("a");
    a.href = "data/" + m.xlsx + "?v=" + encodeURIComponent(m.updated || "");
    a.download = "금융권인사_" + s + "_" + seasonTitle(s).replace(/\s/g, "") + ".xlsx";
    document.body.appendChild(a); a.click(); a.remove();
    closeSheet();
  }

  // ── 테마 ─────────────────────────────────────────────────────────
  function isDark() {
    var t = document.documentElement.getAttribute("data-theme");
    return t ? t === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function toggleTheme() {
    var t = isDark() ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem("fpb-theme", t); } catch (e) { /* 저장 불가 무시 */ }
    render();
  }

  // ── 라우터 ───────────────────────────────────────────────────────
  function route() {
    var h = location.hash.replace(/^#\/?/, ""), qs = "", i = h.indexOf("?");
    if (i >= 0) { qs = h.slice(i + 1); h = h.slice(0, i); }
    var p = {};
    qs.split("&").forEach(function (kv) { if (kv) { var a = kv.split("="); p[decodeURIComponent(a[0])] = decodeURIComponent(a[1] || ""); } });
    var parts = h.split("/").filter(Boolean).map(decodeURIComponent);
    return { name: parts[0] || "", id: parts[1], p: p };
  }
  function render() {
    if (!D) return;
    var r = route(), tab = "co", html;
    if (r.p.s && seasons().indexOf(r.p.s) >= 0) S.season = r.p.s;
    if (!CACHE[S.season]) {                                   // 고른 시즌 파일을 아직 안 받았으면 받고 다시 그린다
      app.innerHTML = skeleton();
      load(S.season).then(render, fail);
      return;
    }
    if (r.name === "company" && CO[r.id]) {
      var mine = function (s) { return (CACHE[s] || []).some(function (e) { return e.company === r.id; }); };
      if (!r.p.s && !mine(S.season) && S.hunt !== r.id) {   // 카톡 링크: 이번 시즌에 없으면 다른 시즌을 차례로 받아 찾는다
        S.hunt = r.id;
        var rest = seasons().filter(function (s) { return s !== S.season; });
        loadSeq(rest).then(function () {
          var hit = rest.filter(mine)[0];
          if (hit && route().id === r.id) { S.season = hit; render(); }
        }, function () { /* 못 받으면 현재 시즌 그대로 */ });
      }
      html = viewCompany(r.id);
      document.title = CO[r.id].name + " · 금융권 인사 보드";
    } else if (r.name === "companies") { html = viewCompanies(); document.title = "금융권 인사 보드"; }
    else if (r.name === "search") {
      tab = "search";
      if (r.p.q !== undefined && r.p.q !== S.q) S.q = r.p.q;
      html = viewSearch(); document.title = "인물 검색 · 금융권 인사 보드";
    } else { tab = "latest"; html = viewLatest(); document.title = "최신 발표 · 금융권 인사 보드"; }   // #/latest·#/·빈 해시 = 첫 화면(FR-8a)
    app.className = tab === "co" ? "" : "narrow";
    app.innerHTML = html;
    [].forEach.call(document.querySelectorAll("[data-tab]"), function (a) {
      var on = a.getAttribute("data-tab") === tab;
      a.classList.toggle("on", on);
      var icon = a.querySelector(".ms");
      if (icon) icon.classList.toggle("f", on);
    });
    var tb = document.querySelector(".gnb .thm .ms");
    if (tb) tb.textContent = isDark() ? "light_mode" : "dark_mode";
    var g = document.getElementById("gnb-q");
    if (g && document.activeElement !== g) g.value = tab === "search" ? S.q : "";
    if (S.jump) {                                             // S36: 첫 진입·해시 이동 — 펼친 카드(공유 링크)가 있으면 그 위치로, 없으면 맨 위
      S.jump = false;
      var oc = tab === "latest" && app.querySelector(".a-fc.open");
      if (oc) oc.scrollIntoView({ block: "start" }); else window.scrollTo(0, 0);
    }
  }
  function rerenderKeepScroll() { var y = window.scrollY; render(); window.scrollTo(0, y); }
  function latestCardEl(k) { return [].filter.call(app.querySelectorAll(".a-fc"), function (c) { return c.getAttribute("data-lo") === k; })[0]; }
  function toggleLatest(k, refocus) {                         // S36: 펼침/접힘 = 해시 o 갱신(replaceState) + 제자리 재렌더
    var r = route(), open = latestOpen(r), i = open.indexOf(k);
    if (i < 0) open.push(k); else open.splice(i, 1);
    history.replaceState(history.state, "", latestHash(r.p, open));
    rerenderKeepScroll();
    var card = latestCardEl(k);
    if (!card) return;
    if (refocus) card.querySelector(".a-ft").focus({ preventScroll: true });
    if (i >= 0 && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: "start" });   // 긴 목록 아래에서 접으면 카드 머리로
  }

  document.addEventListener("click", function (ev0) {
    var t = ev0.target.closest("[data-act],[data-sector],[data-open],[data-more],[data-br],[data-season],[data-field],[data-xlsx],[data-lo]");
    if (!t) return;
    if (t.hasAttribute("data-lo")) {
      if (ev0.target.closest("a")) return;                   // 원문↗·회사 전체 이력 링크 = 링크 동작만(토글로 전파하지 않음)
      return toggleLatest(t.getAttribute("data-lo"), !!ev0.target.closest(".a-ft") && document.activeElement === ev0.target.closest(".a-ft"));
    }
    var a = t.getAttribute("data-act");
    if (a === "theme") return toggleTheme();
    if (a === "season") return openSheet();
    if (a === "xlsx") { if (D) openXlsxSheet(); return; }
    if (t.hasAttribute("data-xlsx")) return downloadXlsx(t.getAttribute("data-xlsx"));
    if (a === "retry") { if (D) render(); else boot(); return; }
    if (a === "close") return closeSheet();
    if (a === "clear") { S.q = ""; render(); var q = document.getElementById("q"); if (q) q.focus(); return; }
    if (a === "smore") { S.searchMore++; document.getElementById("results").innerHTML = searchResults(); return; }
    if (a === "sall") {
      t.disabled = true;
      t.lastChild.textContent = "다른 시즌 불러오는 중…";
      loadSeq(seasons()).then(function () { var el = document.getElementById("results"); if (el) el.innerHTML = searchResults(); }, fail);
      return;
    }
    if (t.hasAttribute("data-season")) {
      S.season = t.getAttribute("data-season"); S.br = null; closeSheet();
      var r = route();
      if (r.p.s) location.hash = "#/" + (r.name ? r.name + (r.id ? "/" + encodeURIComponent(r.id) : "") : "");
      else {
        if (r.p.o) history.replaceState(history.state, "", latestHash(r.p, []));   // S36: 다른 시즌엔 같은 묶음이 없으니 펼침 해제
        render();
      }
      return;
    }
    if (t.hasAttribute("data-sector")) {
      S.sector = t.getAttribute("data-sector");
      if (route().name === "company") location.hash = "#/companies"; else rerenderKeepScroll();
      return;
    }
    if (t.hasAttribute("data-open")) {
      var k = t.getAttribute("data-open"), def = /\|지점장$/.test(k) ? desk() : true;
      S.open[k] = !(S.open[k] === undefined ? def : S.open[k]);
      return rerenderKeepScroll();
    }
    if (t.hasAttribute("data-more")) { S.more[t.getAttribute("data-more")] = 1; return rerenderKeepScroll(); }
    if (t.hasAttribute("data-br")) {
      var v = t.getAttribute("data-br"), cid = route().id;
      if (!v) S.br = null;
      else {
        var rk = v.split("|");
        S.br = S.br && S.br.cid === cid && S.br.r === rk[0] && S.br.k === rk[1] ? null : { cid: cid, r: rk[0], k: rk[1] };
      }
      return rerenderKeepScroll();
    }
    if (t.hasAttribute("data-field")) { S.field = t.getAttribute("data-field"); S.searchMore = 0; document.getElementById("results").innerHTML = searchResults(); }
  });
  document.addEventListener("input", function (e0) {
    if (e0.target.id === "q") {
      S.q = e0.target.value; S.searchMore = 0;
      document.getElementById("results").innerHTML = searchResults();
      var g = document.getElementById("gnb-q"); if (g) g.value = S.q;
    } else if (e0.target.id === "gnb-q") {
      S.q = e0.target.value; S.searchMore = 0;
      if (route().name !== "search") location.hash = "#/search";
      else { var r0 = document.getElementById("results"), q0 = document.getElementById("q"); if (r0) r0.innerHTML = searchResults(); if (q0) q0.value = S.q; }
    }
  });
  document.addEventListener("keydown", function (e0) { if (e0.key === "Escape") closeSheet(); });
  window.addEventListener("hashchange", function () { closeSheet(); S.jump = true; render(); });
  mq.addEventListener ? mq.addEventListener("change", render) : mq.addListener(render);
  var sysDark = window.matchMedia("(prefers-color-scheme: dark)");
  sysDark.addEventListener ? sysDark.addEventListener("change", render) : sysDark.addListener(render);

  function fail(e) {
    if (window.console) console.warn("[인사보드] 데이터 불러오기 실패:", e && e.name, e && e.message);   // 원문은 콘솔에만
    app.className = ""; app.innerHTML = errorState(e);
  }
  function boot() {
    app.innerHTML = skeleton();
    S.jump = true;
    fetch("data/index.json", { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(function (d) {
      D = d;
      d.companies.forEach(function (c, i) { CO[c.id] = c; CIDX[c.id] = i; });
      S.season = d.seasons.length ? d.seasons[0].season : null;
      if (!S.season) { app.innerHTML = emptyState("공개된 인사 없음", "아직 공개된 인사가 없어요"); return; }
      return load(S.season).then(render);
    }).catch(fail);
  }
  boot();
})();
