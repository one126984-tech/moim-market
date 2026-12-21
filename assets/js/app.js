/* ════════════════════════════════════════════════════════════════
 * 모임마켓 — 화면 동작
 * 글자 크기 / 모바일 메뉴 / 모임 일정 / 신청 창 / 생활 궁합 / 운영자 정보
 * 연락처와 일정은 config.js 에서 고칩니다.
 * ════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const CFG = window.MOIM_CONFIG || {};
  const CONTACT = CFG.contact || {};
  const EVENTS = CFG.events || [];
  const BIZ = CFG.business || {};

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
  const digits = (v) => String(v || '').replace(/[^0-9+]/g, '');
  const webUrl = (v) => (/^https?:\/\//i.test(v || '') ? v : '');

  const FORM_URL = webUrl(CONTACT.formUrl);
  const KAKAO_URL = webUrl(CONTACT.kakaoUrl);
  const SMS = digits(CONTACT.smsPhone);
  const TEL = digits(CONTACT.telPhone);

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
  // 5) 신청 창: 서버 없이 문자·카카오톡으로 전달
  // ──────────────────────────────────────────────
  const KINDS = {
    meet: { title: '모임 참가 신청', sub: '날짜와 장소가 정해지면 운영자가 연락드립니다.' },
    interest: { title: '관심 놀이 알려주기', sub: '관심 있는 분이 모이면 모임을 엽니다.' },
    host: { title: '호스트·노래방 문의', sub: '모임을 이끌고 싶은 분과 낮 시간 공간이 비는 사장님을 찾습니다.' }
  };

  function openApply(kind, preset) {
    const k = KINDS[kind] || KINDS.meet;
    const topic = preset || '';

    if (FORM_URL) {
      window.open(FORM_URL, '_blank', 'noopener');
      return;
    }
    if (!SMS && !KAKAO_URL) {
      openModal(
        '<h3>' + k.title + '</h3>' +
        '<p class="modal-sub">신청 접수를 준비하고 있습니다.<br>조금만 기다려 주세요.</p>' +
        (TEL ? '<a class="btn-primary btn-block" href="tel:' + TEL + '">전화로 문의하기</a>'
             : '<button type="button" class="btn-primary btn-block" data-close>확인</button>')
      );
      return;
    }

    const isHost = kind === 'host';
    openModal(
      '<h3>' + k.title + '</h3>' +
      '<p class="modal-sub">' + k.sub + '</p>' +
      '<form id="apply-form">' +
        '<div class="field-group"><label for="f-topic">신청 내용</label>' +
          '<input class="field" id="f-topic" name="topic" required maxlength="60" value="' + esc(topic) + '" placeholder="' + (isHost ? '예: 노래방 운영 중, 평일 낮 가능' : '예: 관심사 속풀이') + '"></div>' +
        '<div class="field-group"><label for="f-name">이름 또는 별명</label>' +
          '<input class="field" id="f-name" name="name" required maxlength="20" autocomplete="name"></div>' +
        '<div class="field-group"><label for="f-phone">연락받을 전화번호</label>' +
          '<input class="field" id="f-phone" name="phone" type="tel" required maxlength="14" autocomplete="tel" placeholder="010-0000-0000"></div>' +
        (isHost ? '' :
          '<div class="field-group"><label for="f-age">연령대</label>' +
            '<select class="field" id="f-age" name="age" required>' +
              '<option value="">선택해 주세요</option>' +
              '<option>20~30대</option><option>40대</option><option>50대</option><option>60대</option><option>70대 이상</option>' +
            '</select></div>') +
        '<div class="field-group"><label for="f-when">편한 요일과 시간</label>' +
          '<input class="field" id="f-when" name="when" maxlength="60" placeholder="예: 평일 오후 2시 이후"></div>' +
        '<div class="consent-box">' +
          '<strong>개인정보 수집 안내</strong>' +
          '<ul><li>항목: 이름(별명), 전화번호' + (isHost ? '' : ', 연령대') + ', 편한 시간</li>' +
          '<li>목적: 신청 확인과 일정 안내</li>' +
          '<li>보관: 모임 종료 또는 문의 처리 후 30일 안에 삭제</li>' +
          '<li>동의하지 않을 수 있으며, 이 경우 신청이 어렵습니다.</li></ul>' +
          '<a href="./privacy.html" target="_blank" rel="noopener">개인정보처리방침 보기</a>' +
        '</div>' +
        '<label class="check-row"><input type="checkbox" name="agree" required><span>[필수] 만 19세 이상이며, 개인정보 수집에 동의합니다.</span></label>' +
        '<button type="submit" class="btn-primary btn-block">다음</button>' +
      '</form>',
      (root) => root.querySelector('#apply-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const get = (n) => (fd.get(n) || '').toString().trim();
        if (!get('name') || !get('topic')) return toast('신청 내용과 이름을 적어 주세요.');
        const phone = digits(get('phone'));
        if (!/^0\d{8,10}$/.test(phone)) return toast('전화번호를 다시 확인해 주세요.');
        const lines = [
          '[모임마켓 ' + k.title + ']',
          '내용: ' + get('topic'),
          '이름: ' + get('name'),
          '전화: ' + get('phone'),
          isHost ? '' : '연령대: ' + get('age'),
          get('when') ? '편한 시간: ' + get('when') : '',
          '만 19세 이상, 개인정보 수집 동의함'
        ].filter(Boolean);
        openSend(lines.join('\n'));
      })
    );
  }

  function openSend(text) {
    openModal(
      '<h3>마지막으로 보내 주세요</h3>' +
      '<p class="modal-sub">아직 접수되지 않았습니다. 아래 내용을 <strong>직접 보내야</strong> 신청이 끝납니다.</p>' +
      '<pre class="send-preview"></pre>' +
      '<div class="send-actions">' +
        (SMS ? '<a class="btn-primary btn-block" href="sms:' + SMS + '?&body=' + encodeURIComponent(text) + '">문자로 보내기</a>' : '') +
        (KAKAO_URL ? '<button type="button" class="btn-secondary btn-block" data-kakao>내용 복사하고 카카오톡 열기</button>' : '') +
        '<button type="button" class="btn-secondary btn-block" data-copy>내용만 복사하기</button>' +
      '</div>' +
      (SMS ? '<p class="send-note">컴퓨터에서는 내용을 복사해 ' + esc(CONTACT.smsPhone) + ' 번으로 보내 주세요.</p>' : ''),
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
  // 6) 모임 일정 (config.js → 화면)
  // ──────────────────────────────────────────────
  const $events = document.getElementById('event-grid');
  if ($events) {
    $events.innerHTML = EVENTS.length ? EVENTS.map((ev) =>
      '<article class="event-card">' +
        '<div class="event-thumb t-music" aria-hidden="true">' + esc(ev.emoji) + '</div>' +
        '<div class="event-body">' +
          '<h3>' + esc(ev.title) + '</h3>' +
          '<p class="desc">' + esc(ev.desc) + '</p>' +
          '<dl class="event-facts">' +
            [['지역', ev.area], ['날짜', ev.date], ['시간', ev.time], ['인원', ev.people], ['참가비', ev.price]]
              .filter((r) => r[1]).map((r) => '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>').join('') +
          '</dl>' +
          (ev.closed
            ? '<button type="button" class="btn-primary btn-block" disabled>모집 마감</button>'
            : '<button type="button" class="btn-primary btn-block" data-apply="meet" data-topic="' + esc(ev.title) + '">참가 신청하기</button>') +
        '</div>' +
      '</article>').join('') : '<p class="empty-note">다음 모임을 준비하고 있습니다.</p>';
  }

  // 신청 버튼 전체 연결 (data-apply)
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-apply]');
    if (!el) return;
    e.preventDefault();
    openApply(el.dataset.apply, el.dataset.topic || '');
  });

  // ──────────────────────────────────────────────
  // 7) 운영자 정보 (config.js → 푸터·개인정보처리방침)
  // ──────────────────────────────────────────────
  document.querySelectorAll('[data-biz]').forEach((el) => {
    const rows = [
      ['상호', BIZ.name], ['대표', BIZ.owner], ['주소', BIZ.address],
      ['사업자등록번호', BIZ.bizNo], ['통신판매업 신고', BIZ.mailOrder],
      ['이메일', BIZ.email], ['전화', CONTACT.telPhone]
    ].filter((r) => r[1]);
    el.innerHTML = rows.length
      ? rows.map((r) => esc(r[0]) + ' ' + esc(r[1])).join('<br>')
      : '운영자 정보 등록 준비 중';
  });

  // ──────────────────────────────────────────────
  // 8) 생활 궁합 (lifestyle.html): 답은 저장·전송하지 않음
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
