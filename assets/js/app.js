/* ════════════════════════════════════════════════════════════════
 * 모임마켓 — 화면 동작
 * 글자 크기 / 모바일 메뉴 / 모임 일정·상세 / 신청 창 / 생활 습관 / 운영자 정보
 * 연락처와 일정은 config.js 에서 고칩니다.
 * ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const CFG = window.MOIM_CONFIG || {};
  const CONTACT = CFG.contact || {};
  // 저장 기능(수파베이스): 꺼져 있으면 지금처럼 문자로 신청을 받습니다
  const DBC = CFG.database || {};
  const DB = DBC.enabled === true && /^https?:\/\//.test(DBC.url || '') && !!DBC.key && !/^sb_secret_/.test(DBC.key);
  document.querySelectorAll('[data-db]').forEach((el) => { el.hidden = !DB; });
  document.querySelectorAll('[data-nodb]').forEach((el) => { el.hidden = DB; });
  document.querySelectorAll('[data-db-since]').forEach((el) => { if (DB && DBC.since) el.textContent = DBC.since; });
  async function rpc(name, body) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetch(DBC.url.replace(/\/+$/, '') + '/rest/v1/rpc/' + name, {
        method: 'POST', signal: ctl.signal,
        headers: { apikey: DBC.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  }

  // 모임 = 공통 내용 + 장소(rooms) + 그 모임에만 적은 내용
  const AREAS = CFG.areas || [];
  const TIMES = CFG.times || [];
  const PLACES = CFG.places || [];
  const ANY = CFG.placeAny || '어디든 좋아요';
  const build = (list) => list.map((ev) => {
    const room = (CFG.rooms || {})[ev.room] || {};
    return {
      ...CFG.common, ...room, ...ev,
      askTime: !ev.time, askPlace: !room.place,   // 아직 정하지 않은 것만 신청 창에서 묻습니다
      time: ev.time || '신청할 때 참석 가능한 시간을 고릅니다 (90분)',
      tags: [room.tag].filter(Boolean),
      notes: [...(ev.notes || []), ...(room.notes || [])]
    };
  });
  // 저장 기능을 켜면 관리자 화면에서 개설한 모임을 불러오고, 불러오지 못하면 config.js 의 모임을 보여 줍니다
  let EVENTS = build(CFG.events || []);
  const noSeats = () => ({ 남자: { 신청: 0, 입금: 0 }, 여자: { 신청: 0, 입금: 0 } });
  const clock = (min) => (min < 720 ? '오전 ' : '오후 ') + (Math.floor(min / 60) % 12 || 12) + '시' + (min % 60 ? ' ' + (min % 60) + '분' : '');
  function fromDb(m) {
    const waiting = m.status === '희망자';
    const d = !waiting && m.meet_date ? new Date(m.meet_date + 'T00:00:00') : null;
    const t = d && m.start_time ? m.start_time.split(':') : null;
    const from = t ? +t[0] * 60 + +t[1] : 0;
    return {
      key: m.key, emoji: m.emoji, title: m.title, desc: m.descr, area: m.area, ages: [m.ages], born: m.born_from + '~' + m.born_to + '년생',
      waiting, closed: m.status === '마감', room: waiting ? '미정' : m.place,
      date: d ? (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + '일월화수목금토'[d.getDay()] + '요일'
        : waiting ? '같은 주제에 희망자가 모이면 정합니다' : '가장 많이 고른 시간부터 정합니다',
      time: t ? clock(from) + '~' + ((from < 720) === (from + 90 < 720) ? clock(from + 90).slice(3) : clock(from + 90)) : '',
      talk: m.talk || [], notes: m.notes || [], askJob: m.ask_job, seats: noSeats(), seatsDate: ''
    };
  }
  const findEvent = (ref) => EVENTS.find((e) => e.key && e.key === ref) || EVENTS.find((e) => e.title === ref);
  // 모집 중인 모임은 제목 앞에 지역을 붙입니다. 희망자를 받는 주제는 아직 지역이 없습니다
  const fullTitle = (ev) => (!ev.waiting && ev.area ? '[' + ev.area + '] ' : '') + ev.title;
  const BIZ = CFG.business || {};
  const TALK = CFG.talk || {};

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const digits = (v) => String(v || '').replace(/[^0-9+]/g, '');
  // 모집 인원 계산
  const SHOW_FROM = 3;   // 신청이 이 숫자 이상일 때만 인원수를 보여 줍니다
  const seatList = (ev) => Object.entries(ev.seats || {});
  const seatSum = (ev, key) => seatList(ev).reduce((a, [, s]) => a + (s[key] || 0), 0);
  const seatCap = (ev) => ev.maxPeople || 10;
  const seatOk = (ev, key) => seatSum(ev, key) >= (ev.minPeople || 0);   // 남녀를 합쳐 최소 인원을 채웠는지
  const isFull = (ev) => !ev.waiting && seatList(ev).length > 0 && seatSum(ev, '신청') >= seatCap(ev);
  // 한쪽 성별로만 채워지지 않도록 성별마다 받는 최대 인원을 둡니다
  const genderMax = (ev) => Math.min(ev.genderMax || seatCap(ev), seatCap(ev));
  const genderFull = (ev, g) => isFull(ev) || (ev.seats[g].신청 || 0) >= genderMax(ev);
  const webUrl = (v) => (/^https?:\/\//i.test(v || '') ? v : '');

  const FORM_URL = webUrl(CONTACT.formUrl);
  const KAKAO_URL = webUrl(CONTACT.kakaoUrl);
  const PHONE = CONTACT.phone || '';
  const TEL = digits(PHONE);

  // ──────────────────────────────────────────────
  // 1) 글자 크기
  // ──────────────────────────────────────────────
  const SCALE_KEY = 'cy_font_scale';
  const fontButtons = document.querySelectorAll('.font-toggle button');

  function readScale() {
    try { return localStorage.getItem(SCALE_KEY) || '1'; } catch (e) { return '1'; }
  }
  function applyScale(scale) {
    document.documentElement.style.setProperty('--scale', scale);
    fontButtons.forEach((b) => {
      const on = b.dataset.scale === scale;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  applyScale(readScale());
  fontButtons.forEach((btn) => btn.addEventListener('click', () => {
    applyScale(btn.dataset.scale);
    try { localStorage.setItem(SCALE_KEY, btn.dataset.scale); } catch (e) { /* 저장 불가 환경 */ }
  }));

  // ──────────────────────────────────────────────
  // 2) 모바일 메뉴
  // ──────────────────────────────────────────────
  const $menu = document.getElementById('mobile-menu');
  const $menuOverlay = document.getElementById('mobile-overlay');
  function setMenu(open) {
    $menu?.classList.toggle('is-open', open);
    $menuOverlay?.classList.toggle('is-open', open);
  }
  document.getElementById('hamburger-btn')?.addEventListener('click', () => setMenu(true));
  document.getElementById('mobile-close-btn')?.addEventListener('click', () => setMenu(false));
  $menuOverlay?.addEventListener('click', () => setMenu(false));
  $menu?.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setMenu(false)));

  // ──────────────────────────────────────────────
  // 3) 알림 문구
  // ──────────────────────────────────────────────
  const $toast = document.getElementById('toast');
  let toastTimer;
  function toast(msg) {
    if (!$toast) return;
    clearTimeout(toastTimer);
    $toast.textContent = msg;
    $toast.classList.add('is-shown');
    toastTimer = setTimeout(() => $toast.classList.remove('is-shown'), 3200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  // ──────────────────────────────────────────────
  // 4) 모달
  // ──────────────────────────────────────────────
  const $overlay = document.getElementById('modal-overlay');
  const $card = document.getElementById('modal-card');
  const closeBtn = '<button type="button" class="modal-close" data-close aria-label="닫기">✕</button>';
  let lastFocus = null;

  function openModal(html, onMount) {
    if (!$overlay.classList.contains('is-open')) lastFocus = document.activeElement;
    $card.innerHTML = closeBtn + html;
    $card.scrollTop = 0;
    $overlay.classList.add('is-open');
    $overlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    $card.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
    if (onMount) onMount($card);
    const title = $card.querySelector('h3');
    if (title) { title.tabIndex = -1; title.focus(); }
  }
  function closeModal() {
    $overlay.classList.remove('is-open');
    $overlay.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    $card.innerHTML = '';
    lastFocus?.focus?.();
  }
  $overlay?.addEventListener('click', (e) => { if (e.target === $overlay) closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $overlay?.classList.contains('is-open')) closeModal();
  });

  // ──────────────────────────────────────────────
  // 5) 신청 창: 서버 없이 문자·전화·카카오톡으로 전달
  // ──────────────────────────────────────────────
  const ALL_AGES = ['20대', '30대', '40대', '50대', '60대', '70대 이상'];
  const KINDS = {
    meet: {
      title: '모임 참가 신청', sub: '지금은 돈을 내지 않습니다. 날짜와 장소가 정해진 뒤, 참석하실 분만 입금하시면 됩니다.',
      keep: '모임이 끝난 뒤 30일 안에 삭제(입금·환불 기록은 5년)', rules: true
    },
    interest: {
      title: '관심 모임 알려주기', sub: '관심 있는 분이 모이면 모임을 열고 연락드립니다.',
      keep: '등록한 날부터 6개월 안에 삭제'
    },
    suggest: {
      title: '주제 제안하기', sub: '같은 이야기를 하고 싶은 분이 모이면 모임을 열고 연락드립니다.',
      keep: '등록한 날부터 6개월 안에 삭제'
    },
    lead: {
      title: '진행자 문의', sub: '이끌고 싶은 모임을 알려 주세요.',
      keep: '문의 처리 후 30일 안에 삭제', noAge: true
    }
  };

  // 입력 칸 하나: [이름, 표시 글자, 예시, 필수 여부, 추가 속성]
  function field(name, label, example, required, extra) {
    return '<div class="field-group"><label for="f-' + name + '">' + label + (required ? '' : ' (선택)') + '</label>' +
      '<input class="field" id="f-' + name + '" name="' + name + '"' + (required ? ' required' : '') +
      ' placeholder="' + esc(example) + '" ' + (extra || 'maxlength="60"') + '></div>';
  }

  // '1957~1977년생' → ['1957년생', …, '1977년생']
  const bornYears = (ev) => {
    const m = /(\d{4})\D+(\d{4})/.exec(ev.born || '');
    return m ? Array.from({ length: m[2] - m[1] + 1 }, (_, i) => (+m[1] + i) + '년생') : null;
  };
  const pick = (name, label, options) => '<div class="field-group"><label for="f-' + name + '">' + label + '</label>' +
    '<select class="field" id="f-' + name + '" name="' + name + '" required><option value="">선택해 주세요</option>' +
    options.map((t) => '<option>' + esc(t) + '</option>').join('') + '</select></div>';
  // 여러 개를 고르는 칸
  const pickMany = (name, label, options) => '<fieldset class="field-group multi"><legend>' + label + '</legend>' +
    options.map((t) => '<label class="life-opt"><input type="checkbox" name="' + name + '" value="' + esc(t) + '"><span>' + esc(t) + '</span></label>').join('') + '</fieldset>';
  const FAR = '다른 지역';
  // 원하는 장소: 좋은 점과 아쉬운 점을 보고 하나를 고릅니다
  const points = (p) => '<span class="pt is-good"><b>좋은 점</b>' + p.good.map((t) => '<span>' + esc(t) + '</span>').join('') + '</span>' +
    '<span class="pt is-bad"><b>아쉬운 점</b>' + p.bad.map((t) => '<span>' + esc(t) + '</span>').join('') + '</span>';
  const placeBlock = (now) => '<fieldset class="field-group multi place-pick"><legend>원하는 장소</legend>' +
    [...PLACES, { name: ANY }].map((p) => '<label class="life-opt"><input type="radio" name="place" value="' + esc(p.name) + '" required' + (p.name === now ? ' checked' : '') + '>' +
      '<span><strong>' + esc((p.emoji ? p.emoji + ' ' : '') + p.name) + '</strong>' + (p.good ? points(p) : '') + '</span></label>').join('') + '</fieldset>' +
    '<p class="field-help">4~5명은 카페, 6명은 많이 고르신 곳, 7명부터는 대관모임공간에서 모입니다. 정해진 장소가 마음에 들지 않으시면 입금하지 않으셔도 됩니다.</p>';
  // 시간을 빠뜨리지 않았는지 봅니다. 문제가 없으면 true
  function checkPicks(root, get, askTime) {
    if (askTime && !get('slot') && !get('when')) {
      root.querySelector('[name=slot]').focus();
      toast('참석 가능한 시간을 하나 이상 골라 주세요.');
      return false;
    }
    return true;
  }

  function openApply(kind, preset, region) {
    const k = KINDS[kind] || KINDS.meet;

    if (FORM_URL && !DB) {
      window.open(FORM_URL, '_blank', 'noopener');
      return;
    }
    if (!TEL && !KAKAO_URL && !DB) {
      openModal(
        '<h3>' + k.title + '</h3>' +
        '<p class="modal-sub">신청 접수를 준비하고 있습니다.<br>조금만 기다려 주세요.</p>' +
        '<button type="button" class="btn-primary btn-block" data-close>확인</button>'
      );
      return;
    }

    // 참가 신청은 모집 중인 모임에만 받습니다
    let ages = ALL_AGES;
    let topic = preset || '';
    let seats = null;   // 성별을 고르는 모임
    let years = null;   // 출생연도를 고르는 모임
    let picked2 = null; // 참가 신청하는 모임
    const picked = findEvent(topic) || {};
    if (picked.title) topic = picked.title;
    const note = picked.applyNote;
    const wish = kind === 'suggest' || kind === 'interest';
    const job = wish && picked.askJob;
    if (k.rules) {
      const open = EVENTS.filter((e) => !e.closed && !e.waiting && !isFull(e));
      if (!preset && open.length > 1) return openChoose(open);
      const ev = open.find((e) => e === picked) || open[0];
      if (!ev) return openApply('interest', '다음 모임');
      topic = ev.title;
      picked2 = ev;
      if (ev.ages && ev.ages.length) ages = ev.ages;
      years = bornYears(ev);
      seats = ev.seats && ev;
    } else {
      if (picked.ages && picked.ages.length) ages = picked.ages;
      years = bornYears(picked);
    }
    const ask = wish || !!picked2;                          // 지역을 묻는 신청
    const askTime = wish || !!(picked2 && picked2.askTime);
    const askPlace = wish || !!(picked2 && picked2.askPlace);
    const moved = region && kind === 'interest';            // 모집하지 않는 지역을 골라 넘어온 경우

    openModal(
      '<h3>' + k.title + '</h3>' +
      '<p class="modal-sub">' + k.sub + (note ? ' <strong>' + esc(note) + '</strong>' : '') +
        (moved ? ' <strong>고르신 지역은 아직 모집하지 않아 희망자로 받습니다.</strong>' : '') + '</p>' +
      '<form id="apply-form">' +
        (k.rules
          ? '<p class="picked">신청 모임<strong>' + esc(fullTitle(picked2)) + '</strong></p><input type="hidden" name="topic" value="' + esc(topic) + '">'
          : field('topic', kind === 'lead' ? '이끌고 싶은 모임' : kind === 'suggest' ? '나누고 싶은 이야기' : '하고 싶은 모임', kind === 'suggest' ? '예: 텃밭 가꾸기, 손주 돌보기' : '예: 혼자 사는 이야기', true, 'maxlength="60" value="' + esc(topic) + '"')) +
        (job ? field('job', '하시는 일', '예: 식당, 화물 운전', true, 'maxlength="40"') : '') +
        (ask ? pick('region', '모임에 나오실 지역', [...new Set([picked2 && picked2.area, ...AREAS, FAR].filter(Boolean))]) +
          '<div data-far hidden>' + field('far', '어느 지역인가요?', '예: 인천 서구, 부산 해운대구', true, 'maxlength="30" disabled') + '</div>' : '') +
        (askTime ? pickMany('slot', '참석 가능한 시간 (여러 개 고를 수 있습니다)', TIMES) +
          '<p class="field-help">가장 많이 고르신 시간부터 엽니다. 모임은 90분입니다.</p>' : '') +
        (askPlace ? placeBlock() : '') +
        field('name', '이름 또는 별명', '', true, 'maxlength="20" autocomplete="name"') +
        field('phone', '연락받을 전화번호', '010-0000-0000', true, 'type="tel" maxlength="14" autocomplete="tel"') +
        (DB && ask ? field('pin', '확인용 숫자 4자리', '예: 4821', true, 'type="text" inputmode="numeric" maxlength="4" autocomplete="off"') +
          '<p class="field-help">나중에 ‘나의 신청’에서 바꾸거나 취소할 때 씁니다. 잊지 않게 적어 두세요. 통장 비밀번호는 쓰지 마세요.</p>' : '') +
        (k.noAge ? '' :
          '<div class="field-group"><label for="f-age">' + (years ? '출생연도' : '연령대') + '</label>' +
            '<select class="field" id="f-age" name="' + (years ? 'born' : 'age') + '" required><option value="">선택해 주세요</option>' +
              (years || ages).map((a) => '<option>' + esc(a) + '</option>').join('') + '</select>' +
            (k.rules ? '<button type="button" class="text-btn" data-other-age>다른 연령대이신가요? 열리면 연락받기</button>' : '') +
          '</div>') +
        (seats ? '<div class="field-group"><label for="f-gender">성별</label>' +
          '<select class="field" id="f-gender" name="gender" required><option value="">선택해 주세요</option>' +
            seatList(seats).map(([g]) => genderFull(seats, g)
              ? '<option disabled>' + esc(g) + ' (마감)</option>' : '<option>' + esc(g) + '</option>').join('') +
          '</select></div>' : '') +
        (askTime || !ask ? field('when', askTime ? '위에 없는 편한 시간' : '편한 요일과 시간', askTime ? '예: 평일 저녁 7시' : '예: 평일 오후 2시 이후', false) : '') +
        '<div class="consent-box">' +
          '<strong>개인정보 수집 안내</strong>' +
          '<ul><li>항목: 이름(별명), 전화번호' + (k.noAge ? '' : years ? ', 출생연도' : ', 연령대') + (seats ? ', 성별' : '') + (ask ? ', 지역' : '') + (DB && ask ? ', 확인용 숫자 4자리' : '') + (askPlace ? ', 원하는 장소' : '') + (job ? ', 하시는 일' : '') + (askTime || !ask ? ', 편한 시간' : '') + '</li>' +
          '<li>목적: ' + '신청 확인과 일정 안내' + (k.rules ? ', 남녀 인원 안내, 참가비 확인과 환불' : '') + '</li>' +
          '<li>보관: ' + k.keep + '</li>' +
          (DB ? '<li>보관 장소: 수파베이스(Supabase) 서버</li>' : '') +
          '<li>동의하지 않을 수 있으며, 이 경우 신청이 어렵습니다.</li></ul>' +
          '<a href="./privacy.html" target="_blank" rel="noopener">개인정보처리방침 보기</a>' +
        '</div>' +
        '<label class="check-row"><input type="checkbox" name="agree" required><span>[필수] 만 19세 이상이며, 개인정보 수집에 동의합니다.</span></label>' +
        (k.rules ? '<label class="check-row"><input type="checkbox" name="rules" required><span>[필수] <a href="./rules.html" target="_blank" rel="noopener">모임 약속</a>을 지키겠습니다. 하루 전까지 취소하면 전액 환불되고, 당일 취소나 불참은 환불되지 않는 것을 확인했습니다.</span></label>' : '') +
        '<button type="submit" class="btn-primary btn-block">' + (DB ? '신청 보내기' : '다음') + '</button>' +
        (TEL ? '<p class="ask-line">문자 문의 <a href="sms:' + TEL + '">' + esc(PHONE) + '</a></p>' : '') +
      '</form>',
      (root) => {
        root.querySelector('[data-other-age]')?.addEventListener('click', () => openApply('interest', '다른 연령대 모임'));
        const $region = root.querySelector('[name=region]');
        const $far = root.querySelector('[data-far]');
        const showFar = () => {
          const on = $region.value === FAR;
          $far.hidden = !on;
          $far.querySelector('input').disabled = !on;
        };
        $region?.addEventListener('change', () => {
          // 모집 중인 지역이 아니면 같은 주제의 희망자 접수로 바꿉니다
          if (picked2 && $region.value && $region.value !== picked2.area) return openApply('interest', picked2.key || topic, $region.value);
          showFar();
        });
        if ($region && region) { $region.value = region; showFar(); }
        root.querySelector('#apply-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const get = (n) => fd.getAll(n).map((v) => v.toString().trim()).filter(Boolean).join(', ');
          if (get('far')) fd.set('region', get('far'));
          fd.delete('far');
          if (!checkPicks(root, get, askTime)) return;
          if (picked2) fd.set('topic', fullTitle(picked2));
          if (!get('name') || (ask && !get('region')) || !get('topic')) return toast('빈칸을 채워 주세요.');
          if (!/^0\d{8,10}$/.test(digits(get('phone')))) return toast('전화번호를 다시 확인해 주세요.');
          if (DB && ask && !/^\d{4}$/.test(get('pin'))) return toast('확인용 숫자 4자리를 적어 주세요.');
          if (DB && ask && /^(\d)\1{3}$|^1234$/.test(get('pin'))) return toast('1234나 같은 숫자 네 개는 남이 맞히기 쉽습니다. 다른 숫자로 정해 주세요.');
          const lines = [
            '[모임마켓 ' + k.title + ']',
            ...[['내용', 'topic'], ['하는 일', 'job'], ['지역', 'region'], ['참석 가능한 시간', 'slot'], ['원하는 장소', 'place'], ['이름', 'name'],
              ['전화', 'phone'], ['출생연도', 'born'], ['연령대', 'age'], ['성별', 'gender'], [askTime ? '다른 편한 시간' : '편한 시간', 'when']]
              .filter((r) => get(r[1])).map((r) => r[0] + ': ' + get(r[1])),
            '만 19세 이상, 개인정보 수집 동의함' + (k.rules ? ', 모임 약속·환불 안내 동의함' : '')
          ];
          const text = lines.join('\n');
          if (!DB) return openSend(text);
          const data = Object.fromEntries([...fd.keys()].map((n) => [n, get(n)]));
          const btn = e.target.querySelector('[type=submit]');
          btn.disabled = true;
          btn.textContent = '보내는 중입니다';
          rpc('submit_application', { p: { ...data, kind: KINDS[kind] ? kind : 'meet', event_key: picked2 ? picked2.key : '', agree: 'true', rules: k.rules ? 'true' : '' } })
            .then(() => openDone(k, DB && ask))
            .catch(() => openSend(text, true));   // 저장하지 못하면 문자 신청으로 안내합니다
        });
      }
    );
  }

  // 모임개설 신청서: 운영자가 관리자 화면에서 검토한 뒤 사이트에 올립니다
  function openHost() {
    const area = (name, label, example, required, max) => '<div class="field-group"><label for="f-' + name + '">' + label + (required ? '' : ' (선택)') + '</label>' +
      '<textarea class="field" id="f-' + name + '" name="' + name + '" rows="3" maxlength="' + max + '"' + (required ? ' required' : '') + ' placeholder="' + esc(example) + '"></textarea></div>';
    const lines = [['주제', 'topic'], ['소개', 'descr'], ['나눌 이야기', 'talk'], ['연령대', 'target'], ['지역', 'region'], ['장소', 'place'], ['생각해 둔 장소', 'spot'],
      ['열 수 있는 시간', 'slot'], ['다른 시간', 'when'], ['경험', 'career'], ['이름', 'name'], ['전화', 'phone'], ['신청하시는 분 연령대', 'age']];
    openModal('<h3>모임개설 신청</h3>' +
      '<p class="modal-sub">적어 주신 내용을 운영자가 검토하고 연락드립니다. 승인되면 사이트에 올려드립니다. <strong>모임을 여시는 분은 참가비가 없습니다.</strong></p>' +
      '<form id="host-form">' +
        field('topic', '모임 주제', '예: 텃밭 가꾸는 이야기', true, 'maxlength="40"') +
        area('descr', '어떤 모임인가요?', '예: 텃밭을 하거나 시작하려는 분들이 요령과 실패담을 나눕니다.', true, 200) +
        area('talk', '나누고 싶은 이야기', '예: 올해 심은 것, 벌레 막는 법, 수확한 것 나누기', false, 300) +
        pick('target', '함께할 분들의 연령대', ['40~50대', '50~60대', '60~70대', '운영자와 상의할게요']) +
        pick('region', '모임을 열 지역', [...AREAS, FAR]) +
        '<div data-far hidden>' + field('far', '어느 지역인가요?', '예: 인천 서구', true, 'maxlength="30" disabled') + '</div>' +
        pick('place', '장소', [...PLACES.map((p) => p.name), '운영자와 상의할게요']) +
        '<p class="field-help">대관모임공간은 6명부터 엽니다. 인원이 그보다 적으면 카페에서 모입니다.</p>' +
        field('spot', '생각해 둔 장소', '예: 사우동 ○○카페', false, 'maxlength="60"') +
        pickMany('slot', '열 수 있는 시간 (여러 개 고를 수 있습니다)', TIMES) +
        field('when', '위에 없는 시간', '예: 평일 저녁 7시', false) +
        area('career', '모임을 이끌거나 참석해 본 경험', '예: 동네 독서 모임을 1년 했습니다. 처음이셔도 괜찮습니다.', false, 200) +
        field('name', '이름', '', true, 'maxlength="20" autocomplete="name"') +
        field('phone', '연락받을 전화번호', '010-0000-0000', true, 'type="tel" maxlength="14" autocomplete="tel"') +
        pick('age', '신청하시는 분의 연령대', ALL_AGES) +
        '<div class="consent-box"><strong>모임을 여실 때 지킬 것</strong><ul>' +
          '<li>물건 판매, 투자, 보험, 종교, 정치, 이성 소개가 목적인 모임은 열 수 없습니다.</li>' +
          '<li>참가자의 참가비는 모임마켓이 받습니다. 참가자에게 따로 돈을 받지 않습니다.</li>' +
          '<li>참가자의 전화번호는 알려드리지 않습니다. 모임에서도 묻지 않습니다.</li>' +
          '<li>검토한 뒤 내용을 고쳐서 올리거나, 올리지 않을 수 있습니다.</li></ul></div>' +
        '<label class="check-row"><input type="checkbox" name="rules" required><span>[필수] 위 내용과 <a href="./rules.html" target="_blank" rel="noopener">모임 약속</a>을 지키겠습니다.</span></label>' +
        '<div class="consent-box"><strong>개인정보 수집 안내</strong><ul>' +
          '<li>항목: 이름, 전화번호, 연령대, 지역, 열 수 있는 시간, 모임 경험, 모임 내용</li><li>목적: 모임개설 검토와 연락</li>' +
          '<li>보관: 올리지 않으면 검토가 끝난 날부터 30일, 올리면 모임이 끝난 날부터 30일. 날짜가 정해지지 않으면 신청한 날부터 6개월</li>' +
          (DB ? '<li>보관 장소: 수파베이스(Supabase) 서버</li>' : '') +
          '<li>동의하지 않을 수 있으며, 이 경우 신청이 어렵습니다.</li></ul><a href="./privacy.html" target="_blank" rel="noopener">개인정보처리방침 보기</a></div>' +
        '<label class="check-row"><input type="checkbox" name="agree" required><span>[필수] 만 19세 이상이며, 개인정보 수집에 동의합니다.</span></label>' +
        '<button type="submit" class="btn-primary btn-block">' + (DB ? '신청서 보내기' : '다음') + '</button>' +
        (TEL ? '<p class="ask-line">문자 문의 <a href="sms:' + TEL + '">' + esc(PHONE) + '</a></p>' : '') +
      '</form>', (root) => {
      const form = root.querySelector('#host-form');
      const $far = root.querySelector('[data-far]');
      form.region.addEventListener('change', () => {
        $far.hidden = form.region.value !== FAR;
        form.far.disabled = $far.hidden;
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const get = (n) => fd.getAll(n).map((v) => v.toString().trim()).filter(Boolean).join(', ');
        if (get('far')) fd.set('region', get('far'));
        fd.delete('far');
        if (!get('topic') || !get('descr') || !get('name') || !get('region')) return toast('빈칸을 채워 주세요.');
        if (!checkPicks(root, get, true)) return;
        if (!/^0\d{8,10}$/.test(digits(get('phone')))) return toast('전화번호를 다시 확인해 주세요.');
        const text = ['[모임마켓 모임개설 신청]', ...lines.filter((r) => get(r[1])).map((r) => r[0] + ': ' + get(r[1])),
          '만 19세 이상, 개인정보 수집과 모임 약속에 동의함'].join('\n');
        if (!DB) return openSend(text);
        const btn = form.querySelector('[type=submit]');
        btn.disabled = true;
        btn.textContent = '보내는 중입니다';
        rpc('submit_application', { p: { ...Object.fromEntries([...fd.keys()].map((n) => [n, get(n)])), kind: 'open', agree: 'true', rules: 'true' } })
          .then(() => openModal('<h3>신청서를 받았습니다</h3><p class="modal-sub">운영자가 검토하고 적어 주신 번호로 연락드립니다. 승인되면 사이트에 올려드립니다.</p>' +
            '<button type="button" class="btn-primary btn-block" data-close>확인</button>'))
          .catch(() => openSend(text, true));
      });
    });
  }

  // 모집 중인 모임이 여럿이면 먼저 고르게 합니다
  function openChoose(open) {
    openModal('<h3>어느 모임에 신청하시겠어요?</h3>' + open.map((ev) =>
      '<button type="button" class="btn-secondary btn-block event-more" data-pick="' + esc(ev.key || ev.title) + '">' + esc(fullTitle(ev)) + '</button>').join(''), (root) => {
      root.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => openApply('meet', b.dataset.pick)));
    });
  }

  function openDone(k, mine) {
    openModal(
      '<h3>신청이 접수되었습니다</h3>' +
      '<p class="modal-sub">' + (k.rules ? '운영자가 확인한 뒤 문자로 연락드립니다. 아직 돈을 보내지 마세요.' : '운영자가 확인한 뒤 연락드립니다.') + '</p>' +
      (mine ? '<p class="call-line">바꾸거나 취소하실 때는 ‘나의 신청’에서 전화번호와 확인용 숫자 4자리를 넣으시면 됩니다.</p>' : '') +
      '<button type="button" class="btn-primary btn-block" data-close>확인</button>' +
      (mine ? '<a class="btn-secondary btn-block event-more" href="./my.html">나의 신청 보기</a>' : '')
    );
  }

  function openSend(text, failed) {
    openModal(
      '<h3>마지막으로 보내 주세요</h3>' +
      '<p class="modal-sub">' + (failed ? '저장하지 못했습니다. 대신 문자로 받겠습니다. ' : '') + '아직 접수되지 않았습니다. 아래 내용을 <strong>직접 보내야</strong> 신청이 끝납니다.</p>' +
      '<pre class="send-preview"></pre>' +
      '<div class="send-actions">' +
        (TEL ? '<a class="btn-primary btn-block" href="sms:' + TEL + '?&body=' + encodeURIComponent(text) + '">문자로 보내기</a>' : '') +
        (KAKAO_URL ? '<button type="button" class="btn-secondary btn-block" data-kakao>내용 복사하고 카카오톡 열기</button>' : '') +
        '<button type="button" class="btn-secondary btn-block" data-copy>내용만 복사하기</button>' +
      '</div>' +
      (TEL ? '<p class="send-note">컴퓨터에서는 내용을 복사해 ' + esc(PHONE) + ' 번으로 문자를 보내 주세요.</p>' : ''),
      (root) => {
        root.querySelector('.send-preview').textContent = text;
        root.querySelector('[data-copy]').addEventListener('click', async () => {
          toast(await copyText(text) ? '복사했습니다. 붙여넣어 보내 주세요.' : '복사하지 못했습니다. 내용을 길게 눌러 복사해 주세요.');
        });
        root.querySelector('[data-kakao]')?.addEventListener('click', () => {
          const copying = copyText(text);
          window.open(KAKAO_URL, '_blank', 'noopener');
          copying.then((ok) => toast(ok ? '복사했습니다. 채팅창에 붙여넣어 주세요.' : '내용을 직접 복사해 주세요.'));
        });
      }
    );
  }

  // ──────────────────────────────────────────────
  // 6) 모임 일정과 상세 (config.js → 화면)
  // ──────────────────────────────────────────────
  const factList = (rows) => '<dl class="event-facts">' +
    rows.filter((r) => r[1]).map((r) => '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>').join('') + '</dl>';
  const ageText = (ev) => {
    const a = ev.ages || [];
    return (a.length > 1 ? a[0].replace('대', '') + '~' + a[a.length - 1] : (a[0] || '')) + (ev.born ? ' (' + ev.born + ')' : '');
  };
  const badge = (ev) => '<span class="open-badge' + (ev.waiting ? ' is-waiting' : '') + '">' +
    (ev.closed || isFull(ev) ? '마감' : ev.waiting ? '희망자 접수 중' : '모집 중') + '</span>';
  const tagList = (ev) => '<p class="tag-list">' + badge(ev) + ev.tags.map((t) => '<span class="tag">' + esc(t) + '</span>').join('') + '</p>';

  // 모집 현황 막대: 신청이 적을 때는 막대와 숫자를 숨기고, 최소 인원이 입금해야 '확정'으로 나옵니다
  function seatBar(ev) {
    if (ev.waiting || ev.closed || !ev.seats) return '';
    const cap = seatCap(ev);
    const applied = seatSum(ev, '신청');
    const show = applied >= SHOW_FROM;
    const sure = seatOk(ev, '입금');
    const left = cap - applied;
    const need = Math.max(0, (ev.minPeople || 0) - applied);
    const msg = left <= 0 ? (sure ? '모임 확정! 모집을 마감했습니다' : '자리가 모두 찼습니다. ' + (ev.askTime || ev.askPlace ? '시간과 장소를 정하고 있습니다' : '입금 확인 중입니다'))
      : sure ? '모임 확정! 남은 자리 ' + left + '명'
      : !need ? '지금 ' + applied + '명 신청, ' + (ev.askTime || ev.askPlace ? '시간과 장소를 정하고 있습니다' : '입금 확인 중입니다')
      : show ? '지금 ' + applied + '명이 신청했습니다'
      : '모집을 시작했습니다';
    const tone = (i) => i === 0 ? 'is-m' : 'is-w';
    const filled = show ? seatList(ev).flatMap(([, s], i) => Array(s.신청).fill(tone(i))).slice(0, cap) : [];
    const cells = Array.from({ length: cap }, (_, n) => '<i class="' + (filled[n] || '') + '"></i>').join('');
    return '<div class="seat-box' + (sure ? ' is-sure' : '') + '">' +
      '<p class="seat-msg">' + msg + '</p>' +
      (show ? '<div class="seat-bar" aria-hidden="true">' + cells + '</div>' +
      '<p class="seat-legend">' + seatList(ev).map(([g, s], i) =>
        '<span><i class="' + tone(i) + '" aria-hidden="true"></i>' + g + ' <strong>' + s.신청 + '명</strong></span>').join('') +
        (left > 0 ? '<span><i aria-hidden="true"></i>빈자리 ' + left + '명</span>' : '') + '</p>' : '') +
      '<p class="seat-note">' + (ev.askTime ? '같은 시간에 ' : '') + ev.minPeople + '명 이상 모이면 열리고, ' + cap + '명까지 받습니다. 한쪽 성별은 ' + genderMax(ev) + '명까지입니다.' +
        (show && ev.seatsDate ? ' (' + esc(ev.seatsDate) + ' 기준)' : '') + '</p></div>';
  }
  const applyBtn = (ev) => ev.closed || isFull(ev)
    ? '<button type="button" class="btn-primary btn-block" disabled>모집 마감</button>'
    : ev.waiting
    ? '<button type="button" class="btn-primary btn-block" data-apply="interest" data-topic="' + esc(ev.key || ev.title) + '">열리면 연락받기</button>'
    : '<button type="button" class="btn-primary btn-block" data-apply="meet" data-topic="' + esc(ev.key || ev.title) + '">참가 신청하기</button>';

  // 첫 화면: 장소마다 좋은 점과 아쉬운 점
  const $places = document.getElementById('place-grid');
  if ($places) $places.innerHTML = PLACES.map((p) => '<article class="place-card"><h3>' + esc(p.emoji + ' ' + p.name) + '</h3><p>' + esc(p.desc) + '</p>' + points(p) + '</article>').join('');

  const linkTo = (ev) => './meeting.html?' + (ev.key ? 'm=' + encodeURIComponent(ev.key) : 'no=' + (EVENTS.indexOf(ev) + 1));

  function renderEvents() {
  // 첫 화면: 모집 중인 주제는 크게, 희망자를 받는 주제는 작게 보여 줍니다
  const moreLink = (ev, cls) => '<a class="' + cls + '" href="' + linkTo(ev) + '">자세히 보기</a>';
  const $events = document.getElementById('event-grid');
  if ($events) {
    const open = EVENTS.filter((ev) => !ev.waiting);
    $events.innerHTML = open.length ? open.map((ev) =>
      '<article class="event-card">' +
        '<div class="event-thumb t-music" aria-hidden="true">' + esc(ev.emoji) + '</div>' +
        '<div class="event-body">' +
          tagList(ev) +
          '<h3>' + esc(fullTitle(ev)) + '</h3>' +
          '<p class="desc">' + esc(ev.desc) + '</p>' +
          factList([['날짜', ev.date], ['시간', ev.time], ['지역', ev.waiting ? '희망자가 모인 곳부터 엽니다' : ev.area], ['연령대', ageText(ev)], ['인원', ev.people], ['참가비', ev.price], ['포함', ev.includes]]) +
          seatBar(ev) + applyBtn(ev) + moreLink(ev, 'btn-secondary btn-block event-more') +
        '</div>' +
      '</article>').join('') : '<p class="empty-note">다음 모임을 준비하고 있습니다. 아래에서 원하는 주제를 알려 주세요.</p>';
  }
  const $topics = document.getElementById('topic-grid');
  if ($topics) {
    $topics.innerHTML = EVENTS.filter((ev) => ev.waiting).map((ev) =>
      '<article class="topic-card"><span class="topic-emoji" aria-hidden="true">' + esc(ev.emoji) + '</span>' +
        '<h3>' + esc(ev.title) + '</h3><p class="topic-age">' + esc(ageText(ev)) + '</p><p>' + esc(ev.desc) + '</p>' +
        '<div class="topic-actions"><button type="button" class="btn-primary btn-sm" data-apply="interest" data-topic="' + esc(ev.key || ev.title) + '">열리면 연락받기</button>' +
        moreLink(ev, 'topic-more') + '</div></article>').join('') +
      '<article class="topic-card is-new"><span class="topic-emoji" aria-hidden="true">✏️</span><h3>다른 주제 제안하기</h3>' +
        '<p>나누고 싶은 이야기를 알려 주세요. 정당, 정치, 종교는 받지 않습니다.</p>' +
        '<div class="topic-actions"><button type="button" class="btn-secondary btn-sm" data-apply="suggest">주제 제안하기</button></div></article>';
  }

  const $detail = document.getElementById('meeting-detail');
  if ($detail) {
    const q = new URLSearchParams(location.search);
    const old = (CFG.events || [])[(parseInt(q.get('no'), 10) || 0) - 1];   // 예전 주소(?no=1)도 그대로 열립니다
    const ref = q.get('m') || (old && old.key);
    const ev = ref ? findEvent(ref) : EVENTS.find((e) => !e.waiting && !e.closed) || EVENTS[0];
    const place = (ev && ev.place) || '모임 장소';
    const steps = (ev && ev.steps) || [
      ['10분', '인사', '모임 약속을 안내하고, 제비뽑기로 자리를 정합니다. 반장도 정합니다.'],
      ['70분', '대화', '반장이 순서를 챙기고, 돌아가며 이야기합니다. 중간에 원하는 분만 병뚜껑 튕기기나 생수병 세우기 같은 가벼운 놀이를 할 수 있습니다.'],
      ['10분', '마무리', '한마디씩 나눕니다. 끝나면 여성분이 먼저, 남성분은 10분쯤 뒤에 나갑니다.']
    ];
    $detail.innerHTML = !ev ? '<h1 class="section-title">지금은 볼 수 없는 모임입니다</h1><p class="section-sub">끝났거나 잠시 내린 모임입니다.</p><a class="btn-primary" href="./index.html#meet">다른 모임 보기</a>' :
      tagList(ev) +
      '<h1 class="section-title">' + esc(fullTitle(ev)) + '</h1>' +
      '<p class="section-sub">' + esc(ev.desc) + '</p>' +
      '<div class="detail-card">' +
        factList([['연령대', ageText(ev)], ['날짜', ev.date], ['시간', ev.time], ['지역', ev.waiting ? '희망자가 모인 곳부터 엽니다' : ev.area],
          ['정확한 장소', '입금하신 분께 문자로 알려드립니다'], ['만나는 곳', ev.meetAt], ['주차', ev.parking],
          ['인원', ev.people], ['참가비', ev.price], ['포함', ev.includes]]) +
        seatBar(ev) + applyBtn(ev) +
        (TEL ? '<a class="btn-secondary btn-block event-more" href="sms:' + TEL + '">문자로 물어보기 ' + esc(PHONE) + '</a>' : '') +
      '</div>' +
      ((ev.notes || []).length ? '<h2 class="detail-h">이 모임에서 꼭 지킬 것</h2>' +
        '<ul class="plain-list">' + ev.notes.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' : '') +
      '<h2 class="detail-h">신청부터 모임까지</h2>' +
      '<ol class="plain-list">' +
        (ev.waiting
          ? '<li>‘열리면 연락받기’로 희망한다고 알려 주세요. 돈을 내지 않으며, 신청이 확정된 것도 아닙니다.</li>' +
            '<li>같은 지역과 시간에 희망하시는 분이 모이면 참가하실지 문자로 여쭙니다.</li>'
          : '<li>' + (DB ? '신청 창에 적어 보냅니다.' : '신청 문자를 보냅니다.') + ' 이때는 돈을 내지 않습니다.</li>') +
        (ev.askPlace ? '<li>같은 시간에 4명 이상 모이면 인원에 맞춰 장소를 정합니다. 4~5명은 카페, 6명은 많이 고르신 곳, 7명부터는 대관모임공간입니다.</li>' : '') +
        '<li>날짜와 장소가 정해지면 참석하실지 여쭙고 입금 계좌를 문자로 알려드립니다.' + (PHONE ? ' 계좌 문자는 <span class="nowrap">' + esc(PHONE) + '</span>에서만 보냅니다.' : '') + '</li>' +
        '<li>입금이 확인되면 ' + esc(place) + '의 정확한 이름과 주소를 문자로 보내드립니다.</li>' +
        '<li>당일 ' + (ev.meetAt ? esc(ev.meetAt) + '.' : '문자로 알려드린 곳에서 만납니다.') + '</li>' +
      '</ol>' +
      '<div class="refund-box"><h2>환불 안내</h2><ul class="plain-list">' +
        '<li><strong>' + esc(ev.minText || ev.minPeople + '명 이상 모이지 않으면') + '</strong> 모임을 열지 않고 전액 돌려드립니다.</li>' +
        '<li><strong>하루 전까지 취소하시면</strong> 전액 돌려드립니다.</li>' +
        '<li>돌려드릴 돈은 3영업일 안에 보내드립니다.</li>' +
        '<li><strong>당일에 취소하시거나 오지 않으시면</strong> 돌려드리지 않습니다. 예약과 준비가 끝난 뒤이기 때문입니다.</li>' +
        (ev.refundNotes || []).map((t) => '<li>' + esc(t) + '</li>').join('') +
        '<li>당일에 두 분만 오시면 모임을 열지 않고, 오신 분께 전액 돌려드립니다.</li>' +
        '<li>저희 사정으로 모임을 열지 못하면 당일이라도 전액 돌려드립니다.</li>' +
      '</ul></div>' +
      '<h2 class="detail-h">90분은 이렇게 보냅니다</h2>' +
      '<ol class="time-list">' + steps.map((s) =>
        '<li><span class="time-min">' + s[0] + '</span><div><strong>' + s[1] + '</strong><p>' + s[2] + '</p></div></li>').join('') + '</ol>' +
      ((ev.talk || []).length ? '<h2 class="detail-h">이런 이야기를 나눕니다</h2>' +
        '<div class="talk-grid">' + ev.talk.map((g) => '<div class="talk-card"><h3>' + esc(g.title) + '</h3><ul>' +
          g.items.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul></div>').join('') + '</div>' : '') +
      ((TALK.avoid || []).length ? '<div class="avoid-box"><h2>이런 이야기는 하지 않습니다</h2>' +
        '<ul class="avoid-list">' + TALK.avoid.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>' +
        '<p>살아온 이야기나 가족 이야기는 괜찮습니다. 자랑만 빼 주세요. 이야기가 그쪽으로 흐르면 반장이 웃으며 다음 분께 순서를 넘깁니다.</p></div>' : '') +
      '<h2 class="detail-h">미리 알아두세요</h2>' +
      '<ul class="plain-list">' +
        '<li>' + esc(ev.feeNote || '참가비는 남녀 모두 3만 원이며, 장소 이용료와 음료 한 잔이 들어 있습니다. 카페에서는 5천 원까지이며, 더 비싼 음료의 차액과 추가 주문은 각자 내십니다.') + '</li>' +
        '<li>남녀 비율은 맞추지 않습니다. 3명 이상 신청하면 지금 남녀가 몇 명인지 보여 드리고, 한쪽이 한 분뿐이면 입금하시기 전에 알려드립니다.</li>' +
        '<li>당일 입구에서 신분증의 출생연도만 눈으로 확인합니다. 신분증 사진은 받지 않습니다.</li>' +
        '<li>모임에서는 별명만 쓰고, 연락처를 묻거나 2차를 권하지 않습니다. 사진, 영상, 녹음도 하지 않습니다.</li>' +
        '<li>다른 번호에서 온 입금 요청에는 응하지 마세요.</li>' +
        '<li>정확한 장소는 안전을 위해 사이트에 공개하지 않습니다.</li>' +
        '<li>술은 마시지 않습니다. <a href="./rules.html">모임 약속 보기</a></li>' +
      '</ul>' +
      (EVENTS.length > 1 ? '<h2 class="detail-h">다른 주제도 있습니다</h2>' + EVENTS.map((o) => o === ev ? '' :
        '<a class="other-event" href="' + linkTo(o) + '"><span aria-hidden="true">' + esc(o.emoji) + '</span>' +
        '<span><strong>' + esc(fullTitle(o)) + '</strong>' + (o.waiting ? '희망자 접수 중' : o.closed ? '모집 마감' : esc(o.askTime ? '모집 중' : o.date + ' ' + o.time)) + '</span></a>').join('') : '');
  }

  }
  // 저장 기능을 켜면 개설한 모임을 먼저 불러오고, 이어서 운영자가 확인한 신청 인원을 불러옵니다
  let ready = Promise.resolve();
  if (!DB) renderEvents();
  else {
    const $spot = document.getElementById('event-grid') || document.getElementById('meeting-detail');
    if ($spot) $spot.innerHTML = '<p class="empty-note">모임을 불러오고 있습니다.</p>';
    EVENTS.forEach((ev) => { ev.seats = noSeats(); });
    let shown = false;
    const show = () => {
      renderEvents();
      if (!shown && $spot && location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
      shown = true;
    };
    const loading = rpc('list_meetings').then((list) => { EVENTS = build(list.map(fromDb)); }).catch(() => {});
    ready = Promise.race([loading, new Promise((ok) => setTimeout(ok, 5000))]);
    ready.then(show);
    if ($spot) loading.then(() => rpc('seat_counts')).then((rows) => {
      const d = new Date();
      rows.forEach((r) => {
        const ev = EVENTS.find((e) => e.key && e.key === r.event_key);
        if (!ev || !ev.seats[r.gender]) return;
        ev.seats[r.gender] = { 신청: r.applied, 입금: r.paid };
        ev.seatsDate = (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
      });
      show();
    }).catch(() => { /* 불러오지 못하면 인원을 보여 주지 않습니다 */ });
  }

  // 신청 버튼 전체 연결 (data-apply)
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-apply]');
    if (!el) return;
    e.preventDefault();
    ready.then(() => (el.dataset.apply === 'open' ? openHost() : openApply(el.dataset.apply, el.dataset.topic || '')));
  });

  // ──────────────────────────────────────────────
  // 7) 운영자 정보 (config.js → 푸터·개인정보처리방침)
  // ──────────────────────────────────────────────
  document.querySelectorAll('[data-biz]').forEach((el) => {
    const rows = [
      ['운영', BIZ.name], ['대표', BIZ.owner], ['주소', BIZ.address],
      ['사업자등록번호', BIZ.bizNo], ['통신판매업 신고', BIZ.mailOrder],
      ['이메일', BIZ.email], ['문자 문의', PHONE]
    ].filter((r) => r[1]);
    el.innerHTML = rows.length
      ? rows.map((r) => esc(r[0]) + ' <span class="nowrap">' + esc(r[1]) + '</span>').join('<br>')
      : '운영 모임마켓';
  });

  // 전화 링크: data-tel 에 글자가 있으면 그 글자를, 없으면 번호를 보여 줍니다
  document.querySelectorAll('[data-tel]').forEach((el) => {
    if (!TEL) { el.hidden = true; return; }
    el.href = 'tel:' + TEL;
    el.textContent = el.dataset.tel || PHONE;
  });

  // ──────────────────────────────────────────────
  // 휴대전화에 앱처럼 추가하기 (data-install)
  // ──────────────────────────────────────────────
  let installEvent = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
  window.addEventListener('appinstalled', () => { installEvent = null; toast('모임마켓을 추가했습니다.'); });
  const isApp = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const $install = document.querySelectorAll('[data-install]');
  if (isApp) {
    $install.forEach((b) => { b.hidden = true; });
    document.querySelectorAll('[data-install-box]').forEach((b) => { b.hidden = true; });
  }

  function installSteps() {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const inApp = /KAKAOTALK|NAVER|Daangn|Karrot|towneers|Instagram|FBAN|FBAV|Line\//i.test(ua);
    const own = ios ? '사파리' : '인터넷이나 크롬';
    if (inApp) return {
      sub: '지금 화면에서는 추가할 수 없습니다. ' + own + (ios ? '로' : '으로') + ' 다시 열어 주세요.',
      steps: ['아래 단추로 주소를 복사합니다.', '휴대전화의 ' + own + ' 앱을 엽니다.', '주소창에 붙여넣고 들어가서 이 단추를 다시 누릅니다.'],
      copy: true, kakao: /KAKAOTALK/i.test(ua)
    };
    if (ios) return { sub: '아이폰은 직접 눌러 추가합니다.', steps: ['공유 단추(네모에서 위로 나가는 화살표)를 누릅니다. 안 보이면 점 세 개를 먼저 누릅니다.', '목록을 위로 밀어 올려 아래쪽을 봅니다.', '<strong>홈 화면에 추가</strong>를 누르고 <strong>추가</strong>를 누릅니다.'] };
    if (/SamsungBrowser/i.test(ua)) return { sub: '삼성 인터넷에서 추가하는 순서입니다.', steps: ['화면 아래쪽 <strong>줄 세 개(≡)</strong>를 누릅니다.', '<strong>현재 페이지 추가</strong>를 누릅니다.', '<strong>홈 화면</strong>을 고르고 <strong>추가</strong>를 누릅니다.'] };
    if (/Android/i.test(ua)) return { sub: '크롬에서 추가하는 순서입니다.', steps: ['오른쪽 위 <strong>점 세 개</strong>를 누릅니다.', '<strong>홈 화면에 추가</strong> 또는 <strong>설치 및 바로가기 만들기</strong>를 누릅니다.', '<strong>설치</strong>나 <strong>추가</strong>를 누릅니다.'] };
    return { sub: '휴대전화에서 이용할 수 있습니다.', steps: ['휴대전화의 인터넷 앱에서 <strong>moimmarket.com</strong>을 엽니다.', '메뉴의 <strong>휴대전화에 추가하기</strong>를 누릅니다.'], copy: true };
  }
  async function install() {
    if (installEvent) {
      const ev = installEvent;
      installEvent = null;
      ev.prompt();
      return;
    }
    const s = installSteps();
    openModal(
      '<h3>휴대전화에 추가하기</h3><p class="modal-sub">바탕화면에 모임마켓 아이콘이 생겨 앱처럼 바로 열 수 있습니다. ' + s.sub + '</p>' +
      '<ol class="install-steps">' + s.steps.map((t) => '<li>' + t + '</li>').join('') + '</ol>' +
      (s.kakao ? '<a class="btn-primary btn-block" href="kakaotalk://web/openExternal?url=' + encodeURIComponent('https://www.moimmarket.com/') + '">다른 인터넷 앱으로 열기</a>' : '') +
      (s.copy ? '<button type="button" class="btn-secondary btn-block event-more" data-copy-url>주소 복사하기</button>' : '') +
      '<p class="send-note">어려우시면 ' + (PHONE ? '<a href="sms:' + TEL + '">' + esc(PHONE) + '</a>로 문자 주세요.' : '운영자에게 물어보세요.') + '</p>',
      (root) => root.querySelector('[data-copy-url]')?.addEventListener('click', async () => {
        toast(await copyText('https://www.moimmarket.com') ? '주소를 복사했습니다.' : 'moimmarket.com 을 직접 적어 주세요.');
      })
    );
  }
  $install.forEach((b) => b.addEventListener('click', () => { setMenu(false); install(); }));

  // ──────────────────────────────────────────────
  // 나의 신청 (my.html): 전화번호와 숫자 4자리로 본인 신청을 보고 바꿉니다. 화면을 닫으면 다시 넣어야 합니다
  // ──────────────────────────────────────────────
  const $my = document.getElementById('my-app');
  if ($my && DB) {
    const STATE = { 접수: '신청 접수됨', 확인: '운영자가 확인함', 입금: '입금 확인됨', 취소: '취소됨', 완료: '끝난 신청' };
    const FAIL = {
      wrong: '전화번호나 숫자 4자리가 맞지 않습니다.',
      locked: '여러 번 틀려 잠시 막았습니다. 30분 뒤에 다시 해 주세요.',
      closed: '지금은 바꿀 수 없는 신청입니다. 문자로 물어봐 주세요.'
    };
    let me = null;      // { p_phone, p_pin }
    let items = [];
    const ask = async (name, body) => {
      try { return await rpc(name, body); } catch (e) { return { status: 'net' }; }
    };
    const fail = (st) => toast(FAIL[st] || '연결하지 못했습니다. 잠시 뒤에 다시 해 주세요.');
    const askLine = TEL ? '<p class="ask-line">숫자 4자리를 잊으셨나요? 문자 문의 <a href="sms:' + TEL + '">' + esc(PHONE) + '</a></p>' : '';

    function drawLogin() {
      $my.innerHTML = '<form class="detail-card">' +
        field('phone', '신청할 때 적은 전화번호', '010-0000-0000', true, 'type="tel" maxlength="14" autocomplete="tel"') +
        field('pin', '확인용 숫자 4자리', '', true, 'type="text" inputmode="numeric" maxlength="4" autocomplete="off"') +
        '<button type="submit" class="btn-primary btn-block">나의 신청 보기</button>' + askLine + '</form>';
      $my.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const btn = e.target.querySelector('[type=submit]');
        me = { p_phone: digits(fd.get('phone')), p_pin: (fd.get('pin') || '').trim() };
        if (!/^0\d{8,10}$/.test(me.p_phone) || !/^\d{4}$/.test(me.p_pin)) return toast('전화번호와 숫자 4자리를 확인해 주세요.');
        btn.disabled = true;
        if (!await loadMine()) btn.disabled = false;
      });
    }
    async function loadMine() {
      const r = await ask('my_applications', me);
      if (r.status !== 'ok') { fail(r.status); return false; }
      items = r.items;
      drawMine();
      return true;
    }
    const refundAsked = (a) => a.status === '입금' && a.self_note === '환불 요청';
    // 끝났거나 취소한 신청, 이미 환불을 요청한 신청은 보기만 합니다
    const live = (a) => ['접수', '확인', '입금'].includes(a.status) && !refundAsked(a) && !(a.meet_date && a.meet_date < a.today);
    const canChange = (a) => {
      const ev = EVENTS.find((e) => e.key && e.key === a.event_key);
      return live(a) && a.status !== '입금' && !(ev && !ev.askTime && !ev.askPlace);
    };
    function drawMine() {
      $my.innerHTML = '<p class="my-hello"><strong>' + esc(items[0].name) + '</strong>님, 신청하신 내용입니다.</p>' +
        items.map((a, i) => '<article class="detail-card my-card' + (live(a) ? '' : ' is-off') + '">' +
          '<p class="tag-list"><span class="open-badge' + (live(a) ? '' : ' is-waiting') + '">' + (refundAsked(a) ? '취소·환불 요청함' : esc(STATE[a.status] || a.status)) + '</span></p>' +
          '<h2>' + esc(a.topic) + '</h2>' +
          factList([['신청한 날', a.applied_on], ['지역', a.region], ['고른 시간', a.slot], ['다른 시간', a.free_time], ['원하는 장소', a.place], ['모임 날짜', a.meet_date]]) +
          (refundAsked(a) ? '<p>운영자가 확인하고 환불을 도와드립니다. 문자로 연락드리겠습니다.</p>' : '') +
          (live(a) ? '<div class="my-actions">' +
            (canChange(a) ? '<button type="button" class="btn-secondary" data-change="' + i + '">시간·장소 바꾸기</button>' : '') +
            '<button type="button" class="btn-secondary is-danger" data-cancel="' + i + '">신청 취소하기</button></div>' : '') +
        '</article>').join('') +
        '<button type="button" class="btn-secondary btn-block" data-out>저장하고 나가기</button>' + (TEL ? '<p class="ask-line">문자 문의 <a href="sms:' + TEL + '">' + esc(PHONE) + '</a></p>' : '');
    }
    async function update(a, action, p, done) {
      const r = await ask('my_update', { ...me, p_id: a.id, p_action: action, p: p || {} });
      if (!done[r.status]) { fail(r.status); return false; }
      closeModal();
      await loadMine();
      toast(done[r.status]);
      return true;
    }
    function openChange(a) {
      openModal('<h3>시간·장소 바꾸기</h3><p class="modal-sub">' + esc(a.topic) + '</p><form id="my-form">' +
        pickMany('slot', '참석 가능한 시간 (여러 개 고를 수 있습니다)', TIMES) +
        field('when', '위에 없는 편한 시간', '예: 평일 저녁 7시', false) + placeBlock(a.place) +
        '<button type="submit" class="btn-primary btn-block">저장하기</button></form>', (root) => {
        const has = (v, t) => (v || '').split(', ').includes(t);
        root.querySelectorAll('[name=slot]').forEach((i) => { i.checked = has(a.slot, i.value); });
        root.querySelector('[name=when]').value = a.free_time || '';
        root.querySelector('form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const get = (n) => fd.getAll(n).map((v) => v.toString().trim()).filter(Boolean).join(', ');
          if (!checkPicks(root, get, true)) return;
          const btn = e.target.querySelector('[type=submit]');
          btn.disabled = true;
          if (!await update(a, 'change', { slot: get('slot'), when: get('when'), place: get('place') }, { changed: '저장했습니다.' })) btn.disabled = false;
        });
      });
    }
    function openCancel(a) {
      const today = a.status === '입금' && a.meet_date === a.today;
      openModal('<h3>신청을 취소할까요?</h3><p class="modal-sub">' + esc(a.topic) + '</p>' +
        '<p class="call-line">' + (today ? '<strong>오늘이 모임 날이라 참가비를 돌려드리지 않습니다.</strong> 그래도 못 오시면 취소해 주세요. 다른 분들이 기다리지 않습니다.'
          : a.status === '입금' ? '운영자가 확인하고 참가비를 전액 돌려드립니다. 환불받으실 계좌는 문자로 여쭙겠습니다.'
          : '아직 입금하지 않으셔서 바로 취소됩니다. 이유는 묻지 않습니다.') + '</p>' +
        '<button type="button" class="btn-primary btn-block" data-yes>네, 취소합니다</button>' +
        '<button type="button" class="btn-secondary btn-block event-more" data-close>아니요, 그대로 둡니다</button>', (root) => {
        root.querySelector('[data-yes]').addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          if (!await update(a, 'cancel', null, { cancelled: '취소했습니다.', refund: '취소와 환불을 요청했습니다.', noshow: '취소했습니다.' })) btn.disabled = false;
        });
      });
    }
    $my.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.change) openChange(items[b.dataset.change]);
      else if (b.dataset.cancel) openCancel(items[b.dataset.cancel]);
      else if ('out' in b.dataset) { me = null; items = []; location.href = './index.html'; }
    });
    drawLogin();
  }

  // ──────────────────────────────────────────────
  // 8) 생활 습관 (lifestyle.html): 답은 저장·전송하지 않음
  // ──────────────────────────────────────────────
  const $life = document.getElementById('life-form');
  if ($life) {
    const QS = [
      ['잠', '하루를 언제 시작하세요?', ['일찍 자고 일찍 일어나요', '늦게 자고 늦게 일어나요', '날마다 달라요'], '조용히 해야 할 시간을 몇 시부터 몇 시까지로 할지'],
      ['식사', '식사는 어떻게 하는 게 편하세요?', ['함께 먹는 게 좋아요', '각자 먹는 게 편해요', '가끔만 함께 먹어요'], '함께 먹는 횟수와 장보기·설거지 순서'],
      ['청소', '청소는 얼마나 자주 하세요?', ['거의 매일 해요', '일주일에 한두 번 해요', '눈에 띄면 해요'], '공용 공간을 누가, 무슨 요일에 청소할지'],
      ['담배', '담배에 대해서는요?', ['피우지 않고, 냄새도 싫어요', '피우지 않지만 밖에서는 괜찮아요', '피워요'], '집 안과 베란다에서 피워도 되는지'],
      ['술', '집에서 술 마시는 것은요?', ['마시지 않는 게 좋아요', '가끔은 괜찮아요', '즐기는 편이에요'], '집에서 마실 때 지킬 시간과 횟수'],
      ['반려동물', '반려동물과 지내는 것은요?', ['좋아요', '어려워요', '종류에 따라 달라요'], '키울 수 있는지, 돌봄과 비용은 누가 맡을지'],
      ['손님', '집에 손님이 오는 것은요?', ['언제든 좋아요', '미리 말하면 괜찮아요', '되도록 밖에서 만나요'], '손님 방문을 며칠 전에 알릴지, 자고 가도 되는지'],
      ['생활비', '생활비는 어떻게 나누는 게 편하세요?', ['똑같이 나눠요', '쓴 만큼 나눠요', '형편에 맞춰 나눠요'], '공과금과 식비를 나누는 기준과 내는 날짜'],
      ['혼자 시간', '혼자만의 시간이 필요하세요?', ['많이 필요해요', '조금 필요해요', '함께 있는 게 좋아요'], '방문을 두드리는 약속처럼 서로 지킬 거리']
    ];
    $life.querySelector('#life-questions').innerHTML = QS.map((q, i) =>
      '<fieldset class="life-q"><legend><span class="life-no">' + (i + 1) + '</span>' + q[1] + '</legend>' +
      q[2].map((o) => '<label class="life-opt"><input type="radio" name="q' + i + '" value="' + o + '" required><span>' + o + '</span></label>').join('') +
      '</fieldset>').join('');

    const $result = document.getElementById('life-result');
    let resultText = '';
    $life.addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData($life);
      const rows = QS.map((q, i) => [q[0], fd.get('q' + i), q[3]]);
      $result.querySelector('#life-rows').innerHTML = rows.map((r) =>
        '<div class="life-row"><strong>' + r[0] + '</strong><div><span>' + esc(r[1]) + '</span><em>함께 정할 것: ' + r[2] + '</em></div></div>').join('');
      resultText = '[나의 생활 카드]\n' + rows.map((r) => r[0] + ': ' + r[1] + '\n  함께 정할 것: ' + r[2]).join('\n');
      $result.hidden = false;
      $result.focus({ preventScroll: true });
      $result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    document.getElementById('life-copy').addEventListener('click', async () => {
      toast(await copyText(resultText) ? '생활 카드를 복사했습니다.' : '복사하지 못했습니다.');
    });
    document.getElementById('life-print').addEventListener('click', () => window.print());
    document.getElementById('life-reset').addEventListener('click', () => {
      $life.reset();
      $result.hidden = true;
      $life.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  // ──────────────────────────────────────────────
  // 9) 스크롤 등장 효과
  // ──────────────────────────────────────────────
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries, obs) => entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add('is-visible'); obs.unobserve(en.target); }
    }), { threshold: 0.08 });
    reveals.forEach((el) => observer.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('is-visible'));
  }
})();
