/* 모임마켓 관리자 화면: 신청 확인, 입금·환불 기록, 삭제
 * 볼 수 있는 사람은 화면이 아니라 데이터베이스가 정합니다 (supabase/setup.sql) */
(function () {
  'use strict';
  const CFG = window.MOIM_CONFIG || {};
  const D = CFG.database || {};
  const $app = document.getElementById('adm-app');
  const $msg = document.getElementById('adm-msg');
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const won = (n) => Number(n).toLocaleString('ko-KR') + '원';
  const base = (D.url || '').replace(/\/+$/, '');

  const KINDS = {
    meet:     { label: '참가 신청', status: { 접수: '새 신청', 확인: '확인함', 입금: '입금함', 취소: '취소' } },
    interest: { label: '관심 등록', status: { 접수: '새 신청', 확인: '확인함', 취소: '취소' } },
    suggest:  { label: '주제 제안', status: { 접수: '새 신청', 확인: '확인함', 취소: '취소' } },
    open:     { label: '개설 신청', status: { 접수: '새 신청', 확인: '승인함', 취소: '올리지 않음' } },
    lead:     { label: '진행자 문의', status: { 접수: '새 신청', 확인: '확인함', 완료: '처리 끝' } },
    partner:  { label: '제휴 매장', status: { 접수: '새 신청', 확인: '제휴 중', 취소: '제휴 안 함·끝' } }
  };
  let token = null;      // 로그인 정보는 이 화면을 닫으면 사라집니다
  let tab = 'meet';
  let rows = [];
  let pays = [];
  let meets = [];        // 개설한 모임
  let editing = null;    // 고치는 중인 모임. 새 모임이면 id 가 없습니다
  let msgTimer;

  function say(text) {
    clearTimeout(msgTimer);
    $msg.textContent = text;
    $msg.hidden = false;
    msgTimer = setTimeout(() => { $msg.hidden = true; }, 5000);
  }

  async function api(path, method, body) {
    const r = await fetch(base + path, {
      method: method || 'GET',
      headers: { apikey: D.key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (r.status === 401) { token = null; login('로그인 시간이 끝났습니다. 다시 로그인해 주세요.'); throw new Error('login'); }
    const text = await r.text();
    if (!r.ok) throw new Error(text);
    return text ? JSON.parse(text) : null;
  }
  // 고치거나 지운 줄이 없으면 실패로 봅니다
  async function change(path, method, body, done) {
    try {
      const res = await api(path, method, body);
      if (!Array.isArray(res) || !res.length) throw new Error('empty');
      await load();
      say(done);
    } catch (e) {
      if (e.message !== 'login') say('저장하지 못했습니다. 새로 고친 뒤 다시 해 주세요.');
    }
  }

  function login(note) {
    $app.innerHTML = '<form class="adm-card adm-login"><h1>관리자 로그인</h1>' +
      '<p class="adm-sub">' + esc(note || '등록된 관리자만 들어올 수 있습니다.') + '</p>' +
      '<label>이메일<input name="email" type="email" autocomplete="username" required></label>' +
      '<label>비밀번호<input name="password" type="password" autocomplete="current-password" required></label>' +
      '<button class="adm-btn main">로그인</button></form>';
    $app.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const r = await fetch(base + '/auth/v1/token?grant_type=password', {
          method: 'POST', headers: { apikey: D.key, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: f.get('email'), password: f.get('password') })
        });
        if (!r.ok) return say(r.status === 429 ? '여러 번 시도했습니다. 잠시 뒤에 다시 해 주세요.' : '이메일이나 비밀번호가 맞지 않습니다.');
        token = (await r.json()).access_token;
        if (await api('/rest/v1/rpc/is_admin', 'POST', {}) !== true) { token = null; return login('관리자로 등록되지 않은 계정입니다.'); }
        const n = await api('/rest/v1/rpc/purge_expired', 'POST', {});
        await load();
        if (n) say('보관 기간이 지난 신청 ' + n + '건을 삭제했습니다.');
      } catch (err) {
        if (err.message !== 'login') say('연결하지 못했습니다. 수파베이스가 멈춰 있는지 확인해 주세요.');
      }
    });
  }

  async function load() {
    [rows, pays, meets] = await Promise.all([
      api('/rest/v1/applications?select=*&order=created_at.desc&limit=1000'),
      api('/rest/v1/payments?select=*&order=paid_on.desc&limit=1000'),
      api('/rest/v1/meetings?select=*&order=sort.asc,created_at.desc')
    ]);
    draw();
  }

  const refundAsked = (a) => a.self_note === '환불 요청' && a.status === '입금';
  function card(a) {
    const k = KINDS[a.kind];
    const pay = pays.filter((p) => p.application_id === a.id);
    const open = pay.find((p) => !p.refunded_on);
    const facts = [a.born ? a.born + '년생' : a.age_group, a.gender, a.job, a.region, a.slot, a.place ? '원하는 장소: ' + a.place : '', a.free_time]
      .filter(Boolean);
    const more = Object.entries(a.shop || {}).filter((r) => r[1]);
    return '<article class="adm-card" data-id="' + a.id + '">' +
      '<h2>' + esc(a.name) + ' ' + (a.status === '접수' ? '<span class="adm-new">새 신청</span>' : '') + (a.self_note ? ' <span class="adm-self' + (refundAsked(a) ? ' is-hot' : '') + '">' + esc(a.self_note) + ' ' + new Date(a.self_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' }) + '</span>' : '') + '</h2>' +
      '<p><a href="tel:' + esc(a.phone) + '">' + esc(a.phone) + '</a></p>' +
      (a.topic ? '<p><strong>' + esc(a.topic) + '</strong>' + (a.event_key ? ' <span class="adm-sub">' + esc(a.event_key) + '</span>' : '') + '</p>' : '') +
      '<p>' + facts.map(esc).join(' · ') + '</p>' +
      more.map((r) => '<p class="adm-line"><strong>' + esc(r[0]) + '</strong> ' + esc(r[1]) + '</p>').join('') +
      '<p class="adm-sub">신청 ' + new Date(a.created_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }) +
        (a.delete_after ? ' · 자동 삭제 ' + esc(a.delete_after) + ' 이후' : '') + '</p>' +
      pay.map((p) => '<p>입금 ' + esc(p.paid_on) + ' ' + esc(p.payer) + ' ' + won(p.amount) +
        (p.refunded_on ? ' → 환불 ' + esc(p.refunded_on) + ' ' + won(p.refund_amount) : '') + '</p>').join('') +
      '<div class="adm-row">' +
        '<label>상태<select data-f="status">' + Object.entries(k.status).map(([v, t]) =>
          '<option value="' + v + '"' + (v === a.status ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
        (a.kind === 'meet' ? '<label>모임 날짜<input type="date" data-f="meet_date" value="' + esc(a.meet_date) + '"></label>' : '') +
        '<label class="wide">메모<input data-f="memo" maxlength="200" value="' + esc(a.memo) + '"></label>' +
      '</div><div class="adm-row">' +
        '<button type="button" class="adm-btn main" data-do="save">저장</button>' +
        (a.kind === 'open' && !a.event_key && a.status !== '취소' ? '<button type="button" class="adm-btn main" data-do="mfrom">승인하고 모임 만들기</button>' : '') +
        (a.kind === 'meet' && !open && a.status !== '취소' ? '<button type="button" class="adm-btn" data-do="pay">입금 기록</button>' : '') +
        (open ? '<button type="button" class="adm-btn" data-do="refund" data-pay="' + open.id + '" data-amount="' + open.amount + '">환불 기록</button>' : '') +
        '<button type="button" class="adm-btn danger" data-do="del">삭제</button>' +
      '</div><div data-extra></div></article>';
  }

  function draw() {
    const list = rows.filter((r) => r.kind === tab);
    const fresh = (k) => rows.filter((r) => r.kind === k && (r.status === '접수' || refundAsked(r))).length;
    const events = {};
    if (tab === 'meet') list.filter((r) => r.status === '확인' || r.status === '입금').forEach((r) => {
      const e = events[r.event_key] = events[r.event_key] || { topic: r.topic, 남자: 0, 여자: 0, 입금: 0, times: {}, places: {} };
      e[r.gender] += 1;
      if (r.status === '입금') e.입금 += 1;
      (r.slot || '').split(', ').filter(Boolean).forEach((t) => { e.times[t] = (e.times[t] || 0) + 1; });
      if (r.place) e.places[r.place] = (e.places[r.place] || 0) + 1;
    });
    $app.innerHTML =
      '<div class="adm-top"><h1>모임마켓 관리자</h1><button type="button" class="adm-btn" data-do="out">로그아웃</button></div>' +
      '<div class="adm-tabs">' + Object.entries(KINDS).map(([k, v]) =>
        '<button type="button" data-tab="' + k + '" aria-pressed="' + (k === tab) + '">' + v.label + (fresh(k) ? ' (새 ' + fresh(k) + ')' : '') + '</button>').join('') +
        '<button type="button" data-tab="meets" aria-pressed="' + (tab === 'meets') + '">모임 개설</button>' +
        '<button type="button" data-tab="money" aria-pressed="' + (tab === 'money') + '">입금 장부</button>' +
        '<button type="button" data-tab="stat" aria-pressed="' + (tab === 'stat') + '">통계</button>' +
        '<button type="button" data-tab="set" aria-pressed="' + (tab === 'set') + '">알림</button></div>' +
      Object.entries(events).map(([k, e]) => '<div class="adm-card"><strong>' + esc(e.topic) + '</strong> <span class="adm-sub">' + esc(k) + '</span>' +
        '<p>확인한 신청 ' + (e.남자 + e.여자) + '명 (남자 ' + e.남자 + ', 여자 ' + e.여자 + '), 입금 ' + e.입금 + '명</p>' +
        [['고른 시간', e.times], ['원하는 장소', e.places]].map(([t, n]) => (Object.keys(n).length ? '<p>' + t + ': ' + Object.entries(n).sort((x, y) => y[1] - x[1]).map((v) => esc(v[0]) + ' ' + v[1] + '명').join(', ') + '</p>' : '')).join('') + '</div>').join('') +
      (tab === 'meet' ? '<p class="adm-sub">신청하신 분께 확인한 뒤 ‘확인함’으로 바꾸면 사이트의 모집 인원에 들어갑니다. 사이트에는 3명부터 나옵니다.</p>' : '') +
      (tab === 'set' ? settingsForm() : tab === 'meets' ? (editing ? meetForm(editing) : meetList()) : tab === 'stat' ? statList() : tab === 'money' ? moneyList() : list.length ? list.map(card).join('') : '<p class="adm-card">아직 신청이 없습니다.</p>');
    if (tab === 'meets' && editing) bindMeetForm();
    if (tab === 'set') api('/rest/v1/settings?select=alert_topic').then((s) => {
      const el = $app.querySelector('[name=alert]');
      if (el && s[0]) el.value = s[0].alert_topic || '';
    }).catch(() => say('알림 설정을 불러오지 못했습니다.'));
  }

  // 모임 개설
  const MSTATE = { 모집: '모집 중', 희망자: '희망자 접수', 마감: '마감', 숨김: '숨김' };
  const EMOJI = ['🌿', '🏠', '🤲', '🧰', '🎈', '🌱', '📚', '🎵', '🥾', '🍳', '🎨', '📷', '🧶', '💬', '☕️', '🌻'];
  const AGES = [[40, 50], [50, 60], [60, 70]];
  const ageName = (a) => a[0] + '~' + a[1] + '대';
  // 연말에는 다음 해를 기준으로 출생연도를 계산합니다
  const baseYear = () => +today().slice(0, 4) + (today().slice(5, 7) === '12' ? 1 : 0);
  const bornOf = (a) => [baseYear() - a[1] - 10, baseYear() - a[0]];
  const talkText = (t) => (t || []).map((g) => g.title + (g.items.length ? ': ' + g.items.join(' / ') : '')).join('\n');
  const talkList = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.indexOf(':');
    return i < 0 ? { title: l, items: [] } : { title: l.slice(0, i).trim(), items: l.slice(i + 1).split('/').map((x) => x.trim()).filter(Boolean) };
  });
  const newMeet = () => ({ status: '모집', emoji: '💬', title: '', descr: '', area: '김포', ages: '50~60대', born_from: bornOf([50, 60])[0], born_to: bornOf([50, 60])[1],
    place: '미정', meet_date: '', start_time: '', talk: [], notes: [], ask_job: false });
  const meetList = () => '<div class="adm-card"><h2>모임 개설</h2><p>새 모임을 열거나, 이미 연 모임의 날짜와 장소를 고칩니다. 저장하면 사이트에 바로 나옵니다.</p>' +
    '<div class="adm-row"><button type="button" class="adm-btn main" data-do="mnew">+ 새 모임 열기</button></div></div>' +
    meets.map((m) => {
      const n = rows.filter((r) => r.kind === 'meet' && r.event_key === m.key && r.status !== '취소').length;
      const host = rows.find((r) => r.kind === 'open' && r.event_key === m.key);
      return '<article class="adm-card"><p><span class="adm-self">' + MSTATE[m.status] + '</span></p><h2>' + esc(m.emoji) + ' ' + (m.status === '희망자' ? '' : '[' + esc(m.area) + '] ') + esc(m.title) + '</h2>' +
        '<p>' + esc(m.descr) + '</p><p class="adm-sub">' + esc(m.ages) + ' · 장소 ' + esc(m.place) + ' · ' + (m.meet_date ? esc(m.meet_date) + ' ' + esc((m.start_time || '').slice(0, 5)) : '날짜 미정') +
        ' · 참가 신청 ' + n + '명' + (host ? ' · 여는 분 ' + esc(host.name) + ' ' + esc(host.phone) : '') + '</p><div class="adm-row">' +
        '<button type="button" class="adm-btn main" data-do="medit" data-m="' + m.id + '">고치기</button>' +
        '<button type="button" class="adm-btn" data-do="mcopy" data-m="' + m.id + '">복사해서 새로 열기</button>' +
        (m.status === '숨김' ? '' : '<a class="adm-btn" target="_blank" rel="noopener" href="./meeting.html?m=' + encodeURIComponent(m.key) + '">사이트에서 보기</a>') + '</div></article>';
    }).join('');
  const opts = (list, now) => list.map(([v, t]) => '<option value="' + esc(v) + '"' + (v === now ? ' selected' : '') + '>' + esc(t) + '</option>').join('');
  const meetForm = (m) => '<form class="adm-card adm-meet" data-form="meet"><h2>' + (m.id ? '모임 고치기' : '새 모임 열기') + '</h2>' +
    (m.from ? '<p>' + esc(m.from.name) + '님의 개설 신청입니다. 내용을 다듬어 저장하면 승인되고 사이트에 나옵니다. 승인 소식은 문자로 직접 알려 주세요.</p>' : '') +
    '<label>상태<select name="status">' + opts([['모집', '모집 중 (참가 신청을 받습니다)'], ['희망자', '희망자 접수 (관심 있는 분만 받습니다)'], ['마감', '마감'], ['숨김', '숨김 (사이트에 나오지 않습니다)']], m.status) + '</select></label>' +
    '<label>주제<input name="title" required maxlength="40" placeholder="예: 혼자 사는 이야기" value="' + esc(m.title) + '"></label>' +
    '<label>소개 한두 문장<textarea name="descr" required maxlength="200" rows="3" placeholder="예: 혼자 지내며 좋은 점과 불편한 점, 살림 요령을 나눕니다.">' + esc(m.descr) + '</textarea></label>' +
    '<div class="adm-row"><label>그림<select name="emoji">' + opts([...new Set([m.emoji, ...EMOJI])].map((e) => [e, e]), m.emoji) + '</select></label>' +
    '<label class="wide">지역<input name="area" required maxlength="20" value="' + esc(m.area) + '"></label></div>' +
    '<div class="adm-row"><label>연령대<select name="ages">' + opts([...new Set([m.ages, ...AGES.map(ageName)])].map((a) => [a, a]), m.ages) + '</select></label>' +
    '<label>가장 이른 출생연도<input name="born_from" type="number" required min="1920" max="2010" value="' + m.born_from + '"></label>' +
    '<label>가장 늦은 출생연도<input name="born_to" type="number" required min="1920" max="2010" value="' + m.born_to + '"></label></div>' +
    '<label>장소<select name="place">' + opts([['미정', '미정 (신청할 때 원하는 장소를 고릅니다)'], ['카페', '카페 (4~6명)'], ['대관모임공간', '대관모임공간 (4~10명)']], m.place) + '</select></label>' +
    '<div class="adm-row"><label>날짜<input name="meet_date" type="date" value="' + esc(m.meet_date) + '"></label>' +
    '<label>시작 시간<input name="start_time" type="time" step="600" value="' + esc((m.start_time || '').slice(0, 5)) + '"></label></div>' +
    '<p class="adm-sub">날짜와 시간을 비워 두면 신청할 때 참석 가능한 시간을 고르게 합니다. 끝나는 시간은 90분 뒤로 나옵니다. 가게 이름과 주소는 적지 마세요.</p>' +
    '<label>나눌 이야기 (한 줄에 하나, 선택)<textarea name="talk" rows="4" maxlength="800" placeholder="밥과 살림: 혼자 먹는 밥 / 간단한 반찬과 장보기">' + esc(talkText(m.talk)) + '</textarea></label>' +
    '<label>이 모임에서 꼭 지킬 것 (한 줄에 하나, 선택)<textarea name="notes" rows="3" maxlength="600">' + esc((m.notes || []).join('\n')) + '</textarea></label>' +
    '<label class="adm-check"><input type="checkbox" name="ask_job"' + (m.ask_job ? ' checked' : '') + '> 희망자를 받을 때 하시는 일을 묻기 (같은 업종 모임)</label>' +
    '<div class="adm-row"><button class="adm-btn main">저장하기</button><button type="button" class="adm-btn" data-do="mback">그만두기</button></div></form>';
  function bindMeetForm() {
    const f = $app.querySelector('[data-form=meet]');
    f.ages.addEventListener('change', () => {
      const a = AGES.find((x) => ageName(x) === f.ages.value);
      if (a) [f.born_from.value, f.born_to.value] = bornOf(a);
    });
  }
  async function saveMeet(form) {
    const f = new FormData(form);
    const v = (n) => (f.get(n) || '').trim();
    if (!v('title') || !v('descr') || !v('area')) return say('주제, 소개, 지역을 적어 주세요.');
    if (!v('meet_date') !== !v('start_time')) return say('날짜와 시작 시간은 함께 적거나 함께 비워 주세요.');
    if (v('meet_date') && v('status') === '모집' && v('meet_date') < today()) return say('이미 지난 날짜입니다. 날짜를 확인해 주세요.');
    if (+v('born_from') > +v('born_to')) return say('출생연도의 앞뒤가 바뀌었습니다.');
    const body = { status: v('status'), title: v('title'), descr: v('descr'), emoji: v('emoji'), area: v('area'), ages: v('ages'), born_from: +v('born_from'), born_to: +v('born_to'),
      place: v('place'), meet_date: v('meet_date') || null, start_time: v('start_time') || null, talk: talkList(v('talk')),
      notes: v('notes').split('\n').map((l) => l.trim()).filter(Boolean), ask_job: f.get('ask_job') === 'on' };
    const btn = form.querySelector('.main');
    btn.disabled = true;
    try {
      const res = await api('/rest/v1/meetings' + (editing.id ? '?id=eq.' + editing.id : ''), editing.id ? 'PATCH' : 'POST', body);
      if (!Array.isArray(res) || !res.length) throw new Error('empty');
      // 개설을 신청한 분의 신청서와 모임을 잇습니다. 모임 날짜는 신청서의 삭제 날짜에도 쓰입니다
      const from = editing.from;
      const host = from || rows.find((r) => r.kind === 'open' && r.event_key === res[0].key);
      editing = null;
      if (host) await api('/rest/v1/applications?id=eq.' + host.id, 'PATCH', { event_key: res[0].key, meet_date: body.meet_date, ...(from ? { status: '확인' } : {}) })
        .catch(() => alert('모임은 저장했지만 개설 신청의 상태를 바꾸지 못했습니다. ‘개설 신청’에서 직접 바꿔 주세요.'));
      await load();
      say(body.status === '숨김' ? '저장했습니다. 사이트에는 나오지 않습니다.' : '저장했습니다. 사이트에 나옵니다.');
      window.scrollTo(0, 0);
    } catch (e) {
      btn.disabled = false;
      if (e.message !== 'login') say('저장하지 못했습니다. 적은 내용은 그대로 있으니 다시 눌러 주세요.');
    }
  }

  // 통계: 취소하지 않은 참가 신청과 관심 등록·주제 제안을 셉니다
  const statList = () => {
    const all = rows.filter((r) => ['meet', 'interest', 'suggest'].includes(r.kind) && r.status !== '취소');
    const day = (r) => new Date(r.created_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
    const box = (title, list, pick, byName) => {
      const n = {};
      list.forEach((r) => [].concat(pick(r)).filter(Boolean).forEach((v) => { n[v] = (n[v] || 0) + 1; }));
      const rs = Object.entries(n).sort((x, y) => (byName ? (x[0] < y[0] ? 1 : -1) : y[1] - x[1])).slice(0, 30);
      const max = Math.max(1, ...rs.map((r) => r[1]));
      return '<div class="adm-card"><h2>' + title + '</h2>' + (rs.length ? rs.map((r) =>
        '<div class="adm-stat"><span>' + esc(r[0]) + '</span><i><b style="width:' + Math.round(r[1] / max * 100) + '%"></b></i><strong>' + r[1] + '명</strong></div>').join('')
        : '<p class="adm-sub">아직 없습니다.</p>') + '</div>';
    };
    const many = (k) => (r) => (r[k] || '').split(', ');
    const meet = all.filter((r) => r.kind === 'meet');
    return '<p class="adm-sub">취소한 분을 뺀 신청 ' + all.length + '명 (참가 신청 ' + meet.length + ', 관심 등록·주제 제안 ' + (all.length - meet.length) + '). 보관 기간이 지나 지워진 신청은 세지 않습니다.</p>' +
      box('시간별 (여러 개 고름)', all, many('slot')) +
      box('지역별', all, (r) => r.region) +
      box('원하는 장소', all, (r) => r.place) +
      box('성별 (참가 신청)', meet, (r) => r.gender) +
      box('출생연도별', all, (r) => (r.born ? Math.floor(r.born / 5) * 5 + '~' + (Math.floor(r.born / 5) * 5 + 4) + '년생' : r.age_group)) +
      box('주제별', all, (r) => r.topic) +
      box('날짜별 신청', all, day, true);
  };

  const moneyList = () => {
    const sum = (k) => pays.reduce((n, p) => n + (p[k] || 0), 0);
    return '<div class="adm-card"><strong>입금 ' + won(sum('amount')) + ', 환불 ' + won(sum('refund_amount')) + '</strong><p class="adm-sub">신청을 지워도 여기에는 5년 동안 남습니다.</p></div>' +
      pays.map((p) => '<div class="adm-card"><strong>' + esc(p.payer) + ' ' + won(p.amount) + '</strong><p>' + esc(p.paid_on) + ' 입금' +
        (p.refunded_on ? ' · ' + esc(p.refunded_on) + ' 환불 ' + won(p.refund_amount) : '') + '</p><p class="adm-sub">' + esc(p.topic) + '</p></div>').join('');
  };

  const settingsForm = () => '<form class="adm-card" data-form="alert"><h2>새 신청 알림</h2>' +
    '<p>휴대전화에 ntfy 앱을 설치하고, 아래와 똑같은 이름을 구독하면 새 신청이 올 때 알림이 울립니다. 알림에는 이름과 전화번호가 들어가지 않습니다.</p>' +
    '<div class="adm-row"><label class="wide">알림 이름 (영문, 숫자 12자 이상)<input name="alert" pattern="[A-Za-z0-9_\\-]{12,64}" autocomplete="off"></label>' +
    '<button type="button" class="adm-btn" data-do="name">이름 만들기</button><button class="adm-btn main">저장</button></div>' +
    '<p class="adm-sub">비워 두고 저장하면 알림을 끕니다.</p></form>';

  const payForm = (a) => '<form data-form="pay" class="adm-row"><label>입금자 이름<input name="payer" maxlength="20" required value="' + esc(a.name) + '"></label>' +
    '<label>금액<input name="amount" type="number" min="1" required value="30000"></label>' +
    '<label>입금 날짜<input name="date" type="date" required value="' + today() + '"></label><button class="adm-btn main">입금 저장</button></form>';
  const refundForm = (b) => '<form data-form="refund" data-pay="' + b.dataset.pay + '" class="adm-row"><label>환불 금액<input name="amount" type="number" min="1" max="' + b.dataset.amount + '" required value="' + b.dataset.amount + '"></label>' +
    '<label>환불 날짜<input name="date" type="date" required value="' + today() + '"></label><button class="adm-btn main">환불 저장</button></form>';

  $app.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) {
      if (editing && !confirm('적던 모임을 저장하지 않고 나갈까요?')) return;
      editing = null;
      tab = t.dataset.tab;
      return draw();
    }
    const b = e.target.closest('[data-do]');
    if (!b) return;
    const box = b.closest('[data-id]');
    const id = box && box.dataset.id;
    const a = rows.find((r) => r.id === id);
    if (b.dataset.do === 'out') {
      fetch(base + '/auth/v1/logout', { method: 'POST', headers: { apikey: D.key, Authorization: 'Bearer ' + token } }).catch(() => {});
      token = null; rows = []; pays = []; meets = []; editing = null;
      login('로그아웃했습니다.');
    } else if (b.dataset.do === 'mnew' || b.dataset.do === 'medit' || b.dataset.do === 'mcopy') {
      const m = meets.find((x) => x.id === b.dataset.m);
      editing = !m ? newMeet() : b.dataset.do === 'medit' ? { ...m } : { ...m, id: null, key: null, status: '모집', meet_date: '', start_time: '', place: '미정' };
      draw();
      window.scrollTo(0, 0);
    } else if (b.dataset.do === 'mfrom') {
      const s = a.shop || {};
      const ages = AGES.find((x) => ageName(x) === s['함께할 연령대']) || [50, 60];
      editing = { ...newMeet(), from: a, title: (a.topic || '').slice(0, 40), descr: s['소개'] || '', area: (a.region || '김포').slice(0, 20),
        ages: ageName(ages), born_from: bornOf(ages)[0], born_to: bornOf(ages)[1], place: ['카페', '대관모임공간'].includes(a.place) ? a.place : '미정',
        talk: talkList(s['나눌 이야기'] || '') };
      tab = 'meets';
      draw();
      window.scrollTo(0, 0);
    } else if (b.dataset.do === 'mback') {
      editing = null;
      draw();
    } else if (b.dataset.do === 'name') {
      $app.querySelector('[name=alert]').value = 'moim-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');
    } else if (b.dataset.do === 'save') {
      const body = {};
      box.querySelectorAll('[data-f]').forEach((el) => { body[el.dataset.f] = el.value || null; });
      change('/rest/v1/applications?id=eq.' + id, 'PATCH', body, '저장했습니다.');
    } else if (b.dataset.do === 'pay') {
      box.querySelector('[data-extra]').innerHTML = payForm(a);
    } else if (b.dataset.do === 'refund') {
      box.querySelector('[data-extra]').innerHTML = refundForm(b);
    } else if (b.dataset.do === 'del') {
      if (confirm(a.name + '님의 신청을 지울까요? 되돌릴 수 없습니다. 입금 기록은 남습니다.')) change('/rest/v1/applications?id=eq.' + id, 'DELETE', null, '삭제했습니다.');
    }
  });

  $app.addEventListener('submit', (e) => {
    const kind = e.target.dataset.form;
    if (!kind) return;
    e.preventDefault();
    if (kind === 'meet') return saveMeet(e.target);
    const f = new FormData(e.target);
    if (kind === 'alert') {
      api('/rest/v1/settings?id=eq.1', 'PATCH', { alert_topic: f.get('alert') || null })
        .then(() => say('알림 설정을 저장했습니다.')).catch(() => say('저장하지 못했습니다.'));
    } else if (kind === 'pay') {
      const a = rows.find((r) => r.id === e.target.closest('[data-id]').dataset.id);
      change('/rest/v1/payments', 'POST', { application_id: a.id, topic: a.topic, payer: f.get('payer').trim(), amount: +f.get('amount'), paid_on: f.get('date') }, '입금을 기록했습니다.');
    } else {
      change('/rest/v1/payments?id=eq.' + e.target.dataset.pay, 'PATCH', { refund_amount: +f.get('amount'), refunded_on: f.get('date') }, '환불을 기록했습니다.');
    }
  });

  if (D.enabled !== true || !base || !D.key) {
    $app.innerHTML = '<div class="adm-card"><h1>아직 켜지 않았습니다</h1><p>저장 기능이 꺼져 있어 신청을 문자로 받고 있습니다.</p></div>';
  } else login();
})();
