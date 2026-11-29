/* =========================================================
   MIRA HUVE — app.js
   설정(아래 두 줄)만 채우면 예약/어드민이 작동합니다.
   ========================================================= */
const SUPABASE_URL = 'https://ilcgpjxzlaoeuzmezvft.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlsY2dwanh6bGFvZXV6bWV6dmZ0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ4MDg3OTYsImV4cCI6MjA5MDM4NDc5Nn0.f35B2aiyHD00qJgfFCGaqLHWSe4jMY8Gw2QtiEVWHOc'; // Supabase → Settings → API → anon public
/* 어드민 인증은 Supabase Auth(이메일 로그인) + RLS로 처리합니다. 클라이언트 평문 비밀번호는 제거되었습니다. */

/* ---- 결제 (PortOne V2) ----
   KG이니시스 실운영 채널 연동 — 실제 결제·청구가 발생합니다. */
const PAYMENT_ENABLED = true;
const PORTONE_STORE_ID = 'store-bd5de6ee-17d5-4b4d-a7c5-18c8fc1d54db';
const PORTONE_CHANNEL_KEY = 'channel-key-a3c2dc4b-f952-4c2b-a7e0-2af060cff408'; // KG이니시스 실운영 (카드)
const PORTONE_KAKAOPAY_CHANNEL_KEY = 'channel-key-9d32993f-9be7-48a7-9c36-3d47a2ee3293'; // 카카오페이 직연동 실운영
const PORTONE_TOSSPAY_CHANNEL_KEY = 'channel-key-467225be-7af3-445a-83ab-a125f9f45aed'; // 토스페이 직연동 실운영
const SUBMIT_LABEL = PAYMENT_ENABLED ? '결제하고 예약 신청하기' : '예약 신청하기';

function genPaymentId(){ return 'mh_' + Date.now() + '_' + Math.random().toString(36).slice(2,8); }

/* ---- 결제수단 선택 (세 신청 폼 공통) ----
   card: 이니시스 카드 결제창 · kakaopay/tosspay: 각 간편결제 직연동 채널(EASY_PAY) 호출
   KAKAOPAY_ENABLED를 false로 바꾸면 선택 UI가 숨겨지고 카드로만 결제한다. */
const KAKAOPAY_ENABLED = true;
let selectedPayMethod = 'card';
function initPayMethodPick(){
  if(!KAKAOPAY_ENABLED){
    const field = $('#payMethodPick')?.closest('.field');
    if(field) field.hidden = true;
    selectedPayMethod = 'card';
    return;
  }
  $$('#payMethodPick .pick').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      selectedPayMethod = btn.dataset.paymethod;
      $$('#payMethodPick .pick').forEach(b=> b.classList.toggle('active', b===btn));
    });
  });
}

/* ---- 결제 리다이렉트 복귀 처리 ----
   모바일에서는 결제창이 페이지 전체를 PG로 이동시켰다가 redirectUrl로 돌아온다.
   돌아오면 JS 상태가 초기화되므로, 결제 직전 주문 내용을 sessionStorage에 보관해 두고
   복귀 시 paymentId/code 파라미터를 읽어 저장을 마저 완료한다. */
const PENDING_ORDER_KEY = 'mh_pending_order';
function stashPendingOrder(kind, row){ try{ sessionStorage.setItem(PENDING_ORDER_KEY, JSON.stringify({ kind, row })); }catch(e){} }
function readPendingOrder(){ try{ return JSON.parse(sessionStorage.getItem(PENDING_ORDER_KEY)||'null'); }catch(e){ return null; } }
function clearPendingOrder(){ try{ sessionStorage.removeItem(PENDING_ORDER_KEY); }catch(e){} }

/* ---- 고강해 → 리포트 연결 ----
   사연 접수 직후 리포트를 제안하고, 신청 페이지로 넘어갈 때 다시 입력·업로드하지 않도록
   필요한 값만 sessionStorage 로 넘긴다(같은 탭·같은 출처에서만 읽힌다).
     { entry, email, name?, phone?, report_path?(has_report), story_payment_id?(paid) } */
const STORY_HANDOFF_KEY = 'mh_story_handoff';
function stashStoryHandoff(h){ try{ sessionStorage.setItem(STORY_HANDOFF_KEY, JSON.stringify(h)); }catch(e){} }
function readStoryHandoff(){ try{ return JSON.parse(sessionStorage.getItem(STORY_HANDOFF_KEY)||'null'); }catch(e){ return null; } }
function clearStoryHandoff(){ try{ sessionStorage.removeItem(STORY_HANDOFF_KEY); }catch(e){} }

/* 리포트 접수 완료 안내 — 고강해 연계 주문이면 코드는 사연 쪽에서 이미 나가므로 문구가 다르다 */
function reportOkText(row){
  if(row.story_payment_id)
    return '결제가 완료되어 리포트가 추가되었습니다. 고강해로 보내드리는 진단 코드로 진단을 마치고 결과지를 올려주시면, 다음날 리포트를 보내드릴게요. 감사합니다.';
  if(row.has_report)
    return '리포트 신청이 접수되었습니다. 업로드해 주신 결과지를 바탕으로 다음날 리포트를 보내드릴게요. 감사합니다.';
  return PAYMENT_ENABLED
    ? '결제가 완료되어 리포트 신청이 접수되었습니다. 강점 진단 테스트 코드를 곧 보내드릴게요. 감사합니다.'
    : '리포트 신청이 접수되었습니다. 강점 진단 테스트 코드를 곧 보내드릴게요. 감사합니다.';
}

async function handlePaymentRedirect(){
  const params = new URLSearchParams(location.search);
  const paymentId = params.get('paymentId');
  if(!paymentId && !params.get('transactionType')) return;   // 결제 복귀가 아님
  const code = params.get('code');                            // 있으면 실패/취소
  history.replaceState(null, '', location.pathname + location.hash); // 새로고침 시 중복 저장 방지
  const pending = readPendingOrder();
  if(!pending || !pending.row) return;
  const msg = $({ booking:'#formMsg', report:'#reportFormMsg', pair:'#pairFormMsg', story:'#storyFormMsg' }[pending.kind] || '#formMsg');
  if(code != null){
    clearPendingOrder();
    if(msg) fail(msg,'결제가 취소되었거나 완료되지 않았습니다. 다시 시도해 주세요.');
    return;
  }
  const row = pending.row;
  row.payment_id = paymentId;
  try{
    await verifyAndSave(pending.kind, row);   // 서버가 포트원 결제 확인 후 저장
    if(pending.kind==='booking') slotCache.delete(row.booking_date);
    clearPendingOrder();
    if(pending.kind==='report') clearStoryLink();
    const okText = pending.kind==='story'
      ? storyStatusText('paid')
      : pending.kind==='booking'
      ? '결제가 완료되어 예약이 접수되었습니다. 확정 안내 메일을 곧 보내드릴게요. 감사합니다.'
      : pending.kind==='report'
        ? reportOkText(row)
        : '결제가 완료되어 관계 리포트 신청이 접수되었습니다. 필요한 분께는 강점 진단 테스트 코드를 곧 보내드릴게요. 감사합니다.';
    if(msg){
      msg.className='form-msg ok';
      msg.textContent = okText;
      msg.scrollIntoView({ block:'center' });
    }
    if(pending.kind==='story') showStoryOffer('paid', storyHandoffFrom('paid', row));
    else showNotice(okText);
  }catch(err){
    console.error(err);
    if(msg){
      fail(msg,'결제는 완료되었지만 접수 저장 중 오류가 발생했습니다. 010-5205-5870 또는 mira@mirahuve.com으로 연락 주시면 바로 도와드리겠습니다.');
      msg.scrollIntoView({ block:'center' });
    }
  }
}

/* 결제창 호출 (성공 시 {paymentId} 반환, 실패/취소 시 throw) */
async function requestPortonePayment({ amount, orderName, customer }){
  if(!window.PortOne) throw new Error('PORTONE_SDK_MISSING');
  if(!PORTONE_CHANNEL_KEY || PORTONE_CHANNEL_KEY.includes('여기에')) throw new Error('CHANNEL_NOT_SET');
  const paymentId = genPaymentId();
  const EASYPAY_CHANNELS = { kakaopay: PORTONE_KAKAOPAY_CHANNEL_KEY, tosspay: PORTONE_TOSSPAY_CHANNEL_KEY };
  const easyChannel = EASYPAY_CHANNELS[selectedPayMethod];
  const req = {
    storeId: PORTONE_STORE_ID,
    channelKey: easyChannel || PORTONE_CHANNEL_KEY,
    paymentId,
    orderName,
    totalAmount: amount,
    currency: 'CURRENCY_KRW',
    payMethod: easyChannel ? 'EASY_PAY' : 'CARD',
    customer: { fullName: customer.name, phoneNumber: customer.phone, email: customer.email },
    redirectUrl: location.origin + location.pathname
  };
  const res = await window.PortOne.requestPayment(req);
  if(res && res.code != null) throw new Error(res.message || 'PAY_CANCELLED'); // 취소/실패
  return { paymentId: (res && res.paymentId) || paymentId };
}

/* 결제 완료 후 서버 검증·저장 — verify-payment Edge Function이
   포트원에서 결제 사실·금액을 확인한 뒤에만 접수를 저장한다. */
async function verifyAndSave(kind, row){
  const { data, error } = await sbAnon.functions.invoke('verify-payment', { body: { kind, row } });
  if(error || !data || !data.ok){
    console.error('verify-payment', error || data);
    throw new Error('VERIFY_FAILED' + (data && data.reason ? ':' + data.reason : ''));
  }
  return true;
}

/* ---- 적립금 코드 (2026-11-29) ----
   회원가입 없이 운영한다. 사람마다 무작위 코드(MH-XXXX-XXXX)를 발급하고, 신청서의 '적립금 코드' 칸에 넣어 쓴다.
   1회 전액 사용 · 유효기간 1년 · 결제 금액이 적립금보다 큰 주문에만. 최종 판정은 verify-payment 가 다시 한다. */
const creditState = { booking:null, report:null, pair:null };   // kind -> { code, amount, expires_at }
const normCreditCode = v => String(v||'').trim().toUpperCase().replace(/\s+/g,'');
function creditOff(kind){ return creditState[kind]?.amount || 0; }

function mountCreditField(kind, anchorSel, onChange){
  const anchor = $(anchorSel);
  if(!anchor || $(`#credit_${kind}`)) return;
  const wrap = document.createElement('div');
  wrap.className = 'field credit-field';
  wrap.innerHTML = `<label for="credit_${kind}">적립금 코드 <span class="credit-opt">(받으신 분만)</span></label>
    <div class="credit-row">
      <input id="credit_${kind}" type="text" placeholder="예: MH-7KQ2-X9PD" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false">
      <button type="button" class="credit-apply">적용</button>
    </div>
    <p class="credit-msg" aria-live="polite"></p>`;
  anchor.before(wrap);
  const input = wrap.querySelector('input'), btn = wrap.querySelector('.credit-apply'), msg = wrap.querySelector('.credit-msg');
  const setMsg = (t, ok) => { msg.textContent = t; msg.className = 'credit-msg' + (ok===true ? ' ok' : ok===false ? ' err' : ''); };
  const apply = async ()=>{
    const code = normCreditCode(input.value);
    creditState[kind] = null; onChange();
    if(!code){ setMsg(''); return; }
    if(!CONFIGURED || !sbAnon){ setMsg('지금은 적립금을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.', false); return; }
    btn.disabled = true; setMsg('확인 중…');
    try{
      const { data, error } = await sbAnon.rpc('credit_check', { p_code: code });
      if(error) throw error;
      const c = data && data[0];
      if(!c){ setMsg('쓸 수 없는 코드예요. 코드를 다시 확인해 주세요. (이미 쓰였거나 기간이 지난 코드일 수 있어요)', false); return; }
      input.value = code;
      creditState[kind] = { code, amount: c.amount, expires_at: c.expires_at };
      setMsg(`${won(c.amount)} 적립금이 적용됐어요. (사용기한 ${String(c.expires_at).slice(0,10)})`, true);
    }catch(e){ console.error(e); setMsg('확인 중 오류가 났어요. 잠시 후 다시 시도해 주세요.', false); }
    finally{ btn.disabled = false; onChange(); }
  };
  btn.addEventListener('click', apply);
  input.addEventListener('keydown', e=>{ if(e.key==='Enter'){ e.preventDefault(); apply(); } });
  input.addEventListener('input', ()=>{ if(creditState[kind]){ creditState[kind] = null; setMsg(''); onChange(); } });
}

/* 미리보기 아래에 붙는 한 줄 — total 은 적립금 빼기 전 금액 */
function creditPreviewHtml(kind, total){
  const c = creditState[kind];
  if(!c) return '';
  if(total <= c.amount) return `<span class="save-hint">적립금은 결제 금액이 ${won(c.amount)}보다 큰 신청에 쓸 수 있어요.</span>`;
  return `<span class="credit-line">적립금 −${won(c.amount)} → 결제 금액 <strong>${won(total - c.amount)}</strong></span>`;
}

/* 제출 직전 — 쓸 수 있으면 row 에 코드를 담고 실제 결제 금액을 돌려준다. 못 쓰면 오류 문구를 던진다 */
function applyCreditToRow(kind, row, total){
  const c = creditState[kind];
  if(!c) return total;
  if(total <= c.amount) throw new Error('CREDIT_TOO_BIG');
  row.credit_code = c.code;
  row.credit_amount = c.amount;
  return total - c.amount;
}

function resetCreditField(kind){
  creditState[kind] = null;
  const i = $(`#credit_${kind}`); if(i) i.value = '';
  const m = i?.closest('.credit-field')?.querySelector('.credit-msg'); if(m){ m.textContent=''; m.className='credit-msg'; }
}

/* ---- Supabase 연결 ----
   sbClient : 관리자용 — 로그인 세션을 저장·복원한다.
   sbAnon   : 공개 신청 폼용 — 세션을 물려받지 않고 항상 익명(anon)으로 요청한다.
              관리자로 로그인된 브라우저에서 신청 폼을 쓰면 요청이 authenticated 역할로 나가
              anon 전용 RLS 정책(특히 Storage 업로드)에 걸려 실패하므로 반드시 분리해야 한다. */
const CONFIGURED = !SUPABASE_ANON_KEY.includes('붙여넣으세요');
let sbClient = null, sbAnon = null;
if (CONFIGURED && window.supabase) {
  sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  sbAnon = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false, storageKey:'sb-mh-public' }
  });
}

/* ---- 서비스·슬롯 규칙 ---- */
const SERVICES = {
  individual: { key:'individual', label:'개인 상담', dur:60,  price:150000, weekendOnly:false,
    slots:['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00'] },
  youth:      { key:'youth',      label:'청소년·학부모 상담', dur:90, price:280000, weekendOnly:false,
    slots:['09:00','10:30','12:00','13:30','15:00','16:30','18:00','20:00'] },
  team:       { key:'team',       label:'팀 워크숍', dur:120, price:1000000, weekendOnly:false, noReportDiscount:true,
    slots:['09:00','11:00','13:00','15:00'] },
  couple:     { key:'couple',     label:'연인·부부 상담', dur:90, price:250000, weekendOnly:false,
    slots:['09:00','10:30','12:00','13:30','15:00','16:30','18:00','20:00'] }
};
const REPORT_DISCOUNT = 40; // 결과지 업로드 시 할인율(%)

/* ---- 강점 리포트 신청(추가 옵션 결제) ---- */
const REPORT_BASE_PRICE = 80000;       // 기본 리포트(강점총평+커리어+관계+팀·리더십+의사결정) 정상가 100,000원 → 할인
const REPORT_BASE_PRICE_ORIG = 100000;
const REPORT_BASE_PRICE_WITH_REPORT = 40000; // 기존 강점(34개) 결과지 업로드 시 기본 리포트 가격 — 추가 옵션 가격은 동일
const REPORT_STORY_UPGRADE_PRICE = 30000;    // 고강해에서 진단 코드(50,000원)를 산 사람이 리포트를 더할 때 — 80,000 − 50,000. verify-payment 와 같아야 한다
/* 추가 옵션(페르소나) 가격 — 선택한 총 개수에 따라 개당 단가가 정해진다(전체 개수에 동일 단가 적용).
   1개 선택: 개당 10,000원 · 2개: 개당 7,000원 · 3개: 개당 6,000원 · 4개 이상: 개당 5,000원. */
const REPORT_OPTION_NOMINAL_PRICE = 10000;          // 정가 비교용(할인 전 기준가), 개당

function reportOptionUnitPrice(n){
  if(n <= 1) return 10000;
  if(n === 2) return 7000;
  if(n === 3) return 6000;
  return 5000;
}

function reportOptionsTotal(n){
  return n * reportOptionUnitPrice(n);
}
const PERSONAS = {
  parent:    { label:'부모로서의 나는?' },
  child:     { label:'자식으로서의 나는?' },
  lover:     { label:'애인으로서의 나는?' },
  founder:   { label:'스타트업대표로서의 나는?' },
  teamlead:  { label:'조직의 팀장으로서 나는?' },
  colleague: { label:'조직의 동료로서의 나는?' },
  aibuilder: { label:'AI Builder로서의 나는?' },
  custom:    { label:'기타 (직접 입력)' }
};
const REPORT_SUBMIT_LABEL = PAYMENT_ENABLED ? '결제하고 리포트 신청하기' : '리포트 신청하기';

/* ---- 관계 리포트(두 사람) 신청 ---- */
const PAIR_REPORT_PRICE_ORIG = 200000;
/* 강점 진단 결과지를 이미 가진 인원 수에 따른 할인 — 0명 150,000원 · 1명 130,000원 · 2명 100,000원 */
const PAIR_REPORT_PRICE_BY_REPORT_COUNT = [150000, 130000, 100000];
function pairReportPrice(p1HasReport, p2HasReport){
  const n = (p1HasReport?1:0) + (p2HasReport?1:0);
  return PAIR_REPORT_PRICE_BY_REPORT_COUNT[n];
}
/* 관계 유형 — roles가 있으면 비대칭 관계(두 사람에게 서로 다른 역할을 배정해야 함), null이면 대칭 관계 */
const RELATIONSHIPS = {
  lover:   { label:'애인',      roles:null },
  couple:  { label:'부부',      roles:null },
  friend:  { label:'친구',      roles:null },
  family:  { label:'부모자식',   roles:['부모','자식'] },
  sibling: { label:'형제자매',   roles:['형·언니·오빠','동생'] },
  org_peer:{ label:'동료 · 동료', roles:null },
  org_lead:{ label:'팀장 · 팀원', roles:['팀장','팀원'] },
  org_ceo: { label:'대표 · 직원', roles:['대표','직원'] }
};
/* 대칭 관계(roles:null)의 사람1/사람2 헤더 라벨 — "나"를 신청자 기준으로 표시 */
const SYMMETRIC_PERSON_LABELS = {
  lover:    ['나','나의 연인'],
  couple:   ['나','나의 배우자'],
  friend:   ['나','나의 친구'],
  org_peer: ['나','나의 동료']
};
const PAIR_SUBMIT_LABEL = PAYMENT_ENABLED ? '결제하고 신청하기' : '신청하기';
/* 예약 가능기간 — 오늘부터 MIN_LEAD_DAYS 뒤 ~ WINDOW_DAYS 이내에서만 예약 가능 */
const BOOKING_MIN_LEAD_DAYS = 2;   // 상담 24h 전 테스트 완료 필요 → 최소 2일 뒤부터
const BOOKING_WINDOW_DAYS   = 90;  // 이니시스 계약조건 기준 90일 이내
const DOW = ['일','월','화','수','목','금','토'];
const STATUS_LABEL = { pending:'대기', confirmed:'확정', completed:'완료', cancelled:'취소' };

/* ---- 유틸 ---- */
const $ = (s, r=document) => r.querySelector(s);
const $$ = (s, r=document) => [...r.querySelectorAll(s)];
const toMin = t => { const [h,m]=t.split(':').map(Number); return h*60+m; };
const parseDate = s => { const [y,m,d]=s.split('-').map(Number); return new Date(y,m-1,d); };
const isWeekend = s => { const d=parseDate(s).getDay(); return d===0||d===6; };
const overlap = (s1,e1,s2,e2) => s1 < e2 && s2 < e1;
const todayStr = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const won = n => (Number(n)||0).toLocaleString('ko-KR') + '원';
const dateStr = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const timeStr = d => `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
/* 오늘 기준 N일 뒤 날짜 문자열(YYYY-MM-DD) */
const offsetDateStr = days => { const d=new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate()+days); return dateStr(d); };
const minBookDate = () => offsetDateStr(BOOKING_MIN_LEAD_DAYS);
const maxBookDate = () => offsetDateStr(BOOKING_WINDOW_DAYS);

/* 취소 마감(상담-24h) & 자동취소 */
const CANCEL_LEAD_MS = 24*3600*1000;
function bookingDateTime(b){
  const [y,m,d]=b.booking_date.split('-').map(Number);
  const [hh,mm]=(b.booking_time||'00:00').split(':').map(Number);
  return new Date(y,m-1,d,hh,mm);
}
const deadlineMs = b => bookingDateTime(b).getTime() - CANCEL_LEAD_MS;
function fmtDateTime(ms){ const d=new Date(ms); return `${dateStr(d)} (${DOW[d.getDay()]}) ${timeStr(d)}`; }
function relText(ms){ const diff=ms-Date.now(); if(diff<=0) return '(지남)'; const h=diff/3600000; return h<48?`(약 ${Math.round(h)}시간 남음)`:`(${Math.ceil(h/24)}일 남음)`; }

/* 결과지(업로드) 적용 시 가격 계산 — 팀 워크숍은 할인 대상 아님 */
function priceFor(serviceKey, hasReport){
  const svc = SERVICES[serviceKey] || {};
  const base = svc.price || 0;
  const rate = (hasReport && !svc.noReportDiscount) ? REPORT_DISCOUNT : 0;
  const final = Math.round(base * (100 - rate) / 100);
  return { base, rate, final };
}

/* =========================================================
   데이터 계층 (나중에 백엔드 교체 시 이 부분만 수정)
   ========================================================= */
const db = {
  async uploadReport(file){
    if(!CONFIGURED) throw new Error('NOT_CONFIGURED');
    const ext = (file.name.split('.').pop()||'dat').replace(/[^a-zA-Z0-9]/g,'').toLowerCase();
    const safe = `report.${ext}`;
    const path = `${Date.now()}_${safe}`;
    const { error } = await sbAnon.storage.from('reports').upload(path, file, { upsert:false });
    if(error) throw error;
    return path;
  },
  async reportSignedUrl(path){
    const { data, error } = await sbClient.storage.from('reports').createSignedUrl(path, 3600);
    if(error) throw error;
    return data.signedUrl;
  },
  async createBooking(row){
    if(!CONFIGURED) throw new Error('NOT_CONFIGURED');
    // .select() 없이 INSERT만 — 익명(anon)은 bookings 읽기 권한이 없으므로 반환 표현을 요구하지 않는다
    const { error } = await sbAnon.from('bookings').insert([row]);
    if(error) throw error;
    return true;
  },
  async listBookings(){
    if(!CONFIGURED) return [];
    const { data, error } = await sbClient.from('bookings').select('*').order('created_at',{ascending:false});
    if(error) throw error;
    return data||[];
  },
  async bookingsOnDate(date){
    if(!CONFIGURED) return [];
    // 개인정보 없이 '해당 날짜의 예약된 시간대'만 반환하는 함수(RPC). anon도 실행 가능하나 고객 정보는 노출되지 않는다.
    const { data } = await sbAnon.rpc('slots_on_date', { d: date });
    return data||[];
  },
  async customerHistory(email){
    if(!CONFIGURED) return [];
    const { data } = await sbClient.from('bookings').select('*')
      .eq('customer_email',email).order('booking_date',{ascending:false});
    return data||[];
  },
  async updateBooking(id, patch){
    patch.updated_at = new Date().toISOString();
    const { error } = await sbClient.from('bookings').update(patch).eq('id',id);
    if(error) throw error;
  },
  async listBlocks(){
    if(!CONFIGURED) return [];
    const { data } = await sbClient.from('blocked_slots').select('*').order('block_date',{ascending:true});
    return data||[];
  },
  async blocksOnDate(date){
    if(!CONFIGURED) return [];
    const { data } = await sbAnon.from('blocked_slots').select('block_time').eq('block_date',date);
    return data||[];
  },
  async addBlock(row){
    const { error } = await sbClient.from('blocked_slots').insert([row]);
    if(error) throw error;
  },
  async removeBlock(id){
    const { error } = await sbClient.from('blocked_slots').delete().eq('id',id);
    if(error) throw error;
  },
  async createReportOrder(row){
    if(!CONFIGURED) throw new Error('NOT_CONFIGURED');
    const { error } = await sbAnon.from('report_orders').insert([row]);
    if(error) throw error;
    return true;
  },
  async listReportOrders(){
    if(!CONFIGURED) return [];
    const { data, error } = await sbClient.from('report_orders').select('*').order('created_at',{ascending:false});
    if(error) throw error;
    return data||[];
  },
  async updateReportOrder(id, patch){
    patch.updated_at = new Date().toISOString();
    const { error } = await sbClient.from('report_orders').update(patch).eq('id',id);
    if(error) throw error;
  },
  async createPairReportOrder(row){
    if(!CONFIGURED) throw new Error('NOT_CONFIGURED');
    const { error } = await sbAnon.from('pair_report_orders').insert([row]);
    if(error) throw error;
    return true;
  },
  async listPairReportOrders(){
    if(!CONFIGURED) return [];
    const { data, error } = await sbClient.from('pair_report_orders').select('*').order('created_at',{ascending:false});
    if(error) throw error;
    return data||[];
  },
  async updatePairReportOrder(id, patch){
    patch.updated_at = new Date().toISOString();
    const { error } = await sbClient.from('pair_report_orders').update(patch).eq('id',id);
    if(error) throw error;
  },
  async createStorySubmission(row){
    if(!CONFIGURED) throw new Error('NOT_CONFIGURED');
    // 사연 본문은 민감하다 — 익명(anon)은 INSERT만 가능하므로 .select()로 반환을 요구하지 않는다
    const { error } = await sbAnon.from('story_submissions').insert([row]);
    if(error) throw error;
    return true;
  },
  async listStorySubmissions(){
    if(!CONFIGURED) return [];
    const { data, error } = await sbClient.from('story_submissions').select('*').order('created_at',{ascending:false});
    if(error) throw error;
    return data||[];
  },
  async updateStorySubmission(id, patch){
    patch.updated_at = new Date().toISOString();
    const { error } = await sbClient.from('story_submissions').update(patch).eq('id',id);
    if(error) throw error;
    },
  async listCredits(){
    if(!CONFIGURED) return [];
    const { data, error } = await sbClient.from('credits').select('*').order('issued_at',{ascending:false});
    if(error) throw error;
    return data||[];
  },
  async createCredit(row){
    const { data, error } = await sbClient.from('credits').insert([row]).select('*');
    if(error) throw error;
    return data[0];
  },
  // 고강해 당첨자가 이미 리포트를 샀는지 보려고 — 결제완료 주문의 이메일만 가져온다
  async paidOrderEmails(){
    if(!CONFIGURED) return new Set();
    const [r, p] = await Promise.all([
      sbClient.from('report_orders').select('customer_email').eq('payment_status','paid'),
      sbClient.from('pair_report_orders').select('person1_email,person2_email').eq('payment_status','paid')
    ]);
    const set = new Set();
    (r.data||[]).forEach(o=> o.customer_email && set.add(o.customer_email.trim().toLowerCase()));
    (p.data||[]).forEach(o=> [o.person1_email,o.person2_email].forEach(e=> e && set.add(e.trim().toLowerCase())));
    return set;
  },
  // 재업로드 링크 화면용 — 호칭·단계만 돌려주는 security definer 함수
  async storyByToken(token){
    if(!CONFIGURED) return null;
    const { data, error } = await sbAnon.rpc('story_by_token', { p_token: token });
    if(error) throw error;
    return (data && data[0]) || null;
  },
  // 토큰이 가리키는 사연에 결과지를 붙인다
  async attachStoryReport(token, path){
    if(!CONFIGURED) throw new Error('NOT_CONFIGURED');
    const { data, error } = await sbAnon.rpc('attach_story_report', { p_token: token, p_path: path });
    if(error) throw error;
    return data === true;
  }
};

/* =========================================================
   네비게이션 / 스크롤 리빌
   ========================================================= */
/* 강점 4대 영역 카드 — 호버 시 뒤집혀 개별 강점 테마를 보여줌. 터치·키보드 사용자를 위해 탭/Enter로도 토글 */
function initDomainFlip(){
  $$('.domain-card').forEach(card=>{
    card.setAttribute('tabindex','0');
    card.addEventListener('click', ()=> card.classList.toggle('flipped'));
    card.addEventListener('keydown', e=>{
      if(e.key==='Enter' || e.key===' '){ e.preventDefault(); card.classList.toggle('flipped'); }
    });
  });
}

function initNav(){
  const toggle = $('#navToggle'), links = $('#navLinks');
  toggle?.setAttribute('aria-expanded','false');
  toggle?.addEventListener('click', ()=>{
    links.classList.toggle('open');
    toggle.setAttribute('aria-expanded', links.classList.contains('open') ? 'true' : 'false');
  });
  $$('#navLinks a').forEach(a=> a.addEventListener('click', ()=>{
    links.classList.remove('open');
    toggle?.setAttribute('aria-expanded','false');
  }));

  // 스크롤하면 헤더 배경을 진하게 — 밝은 본문 위에서도 메뉴가 또렷하게 보이도록
  const nav = $('#nav');
  if(nav){
    const onScroll = ()=> nav.classList.toggle('scrolled', window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive:true });
  }

  // 지금 보고 있는 섹션을 상단 메뉴에 표시
  const anchors = $$('#navLinks a[href^="#"]');
  const targets = anchors.map(a=> document.querySelector(a.getAttribute('href'))).filter(Boolean);
  if(targets.length){
    const navIo = new IntersectionObserver(entries=>{
      entries.forEach(e=>{
        if(!e.isIntersecting) return;
        anchors.forEach(a=> a.classList.toggle('active', a.getAttribute('href') === '#' + e.target.id));
      });
    }, { rootMargin:'-45% 0px -50% 0px' });
    targets.forEach(t=> navIo.observe(t));
  }

  const io = new IntersectionObserver(entries=>{
    entries.forEach(e=>{ if(e.isIntersecting){ e.target.classList.add('visible'); io.unobserve(e.target); } });
  }, { threshold:0.12 });
  $$('.reveal').forEach(el=> io.observe(el));
}

/* =========================================================
   예약 폼
   ========================================================= */
const state = { service:null, date:null, time:null };

function initBooking(){
  const dateInput = $('#bDate');
  dateInput.min = minBookDate();
  dateInput.max = maxBookDate();

  // 폼 안 서비스 선택
  $$('#servicePick .pick').forEach(btn=>{
    btn.addEventListener('click', ()=> selectService(btn.dataset.service));
  });

  // 홈페이지 서비스 카드에서 ?service=키 로 넘어온 경우 해당 서비스를 미리 선택해 둔다
  const preselect = new URLSearchParams(location.search).get('service');
  if(preselect && SERVICES[preselect]) selectService(preselect);

  dateInput.addEventListener('change', ()=>{ state.date = dateInput.value; state.time=null; renderSlots(); });

  // 결과지 보유 체크 → 업로드 필드 표시
  $('#bReport').addEventListener('change', e=>{
    $('#reportUploadWrap').hidden = !e.target.checked;
    if(!e.target.checked) $('#bReportFile').value = '';
    updatePricePreview();
  });
  $('#bReportFile').addEventListener('change', updatePricePreview);

  mountCreditField('booking', '#pricePreview', updatePricePreview);
  $('#bookingForm').addEventListener('submit', submitBooking);

  // 결제 활성화 시 버튼 문구 변경 (이니시스 결제창 안에서 카드 선택)
  if(PAYMENT_ENABLED){
    const sb=$('#submitBtn'); if(sb) sb.textContent=SUBMIT_LABEL;
  }
}

/* 선택된 서비스·결과지 여부에 따른 금액 미리보기 */
function updatePricePreview(){
  const box = $('#pricePreview');
  if(!state.service){ box.hidden = true; box.innerHTML = ''; return; }
  const svc = SERVICES[state.service];
  const checked = $('#bReport').checked;
  const hasFile = checked && $('#bReportFile').files.length > 0;
  const { base, rate, final } = priceFor(state.service, hasFile);
  box.hidden = false;

  if(svc.noReportDiscount){
    box.innerHTML = `상담비 <strong>${won(base)}</strong>`
      + (checked ? `<span class="save-hint">팀 워크숍은 결과지 할인 대상이 아닙니다.</span>` : '');
  } else if(rate > 0){
    box.innerHTML = `<s>${won(base)}</s> <strong>${won(final)}</strong> <em>(40% 할인 적용)</em>`;
  } else if(checked){
    box.innerHTML = `상담비 <strong>${won(base)}</strong>`
      + `<span class="save-hint">결과지를 업로드하면 ${won(priceFor(state.service,true).final)} (40% 할인)</span>`;
  } else {
    box.innerHTML = `상담비 <strong>${won(base)}</strong>`;
  }
  box.innerHTML += creditPreviewHtml('booking', final);
}

function selectService(key){
  state.service = key; state.time = null;
  $$('#servicePick .pick').forEach(p=> p.classList.toggle('active', p.dataset.service===key));
  const svc = SERVICES[key];
  $('#dateHint').textContent = svc.weekendOnly
    ? `주말(토·일) · 예약일로부터 ${BOOKING_WINDOW_DAYS}일 이내에서 선택해 주세요.`
    : `오늘로부터 ${BOOKING_MIN_LEAD_DAYS}일 뒤 ~ ${BOOKING_WINDOW_DAYS}일 이내에서 선택해 주세요.`;
  if(state.date) renderSlots();
  updatePricePreview();
}

/* 날짜별 예약·차단 현황 캐시 (짧은 TTL — 재선택 시 즉시 표시) */
const slotCache = new Map();       // date -> { at, bookings, blocks }
const SLOT_CACHE_TTL = 30000;      // 30초
async function fetchAvailability(date){
  const hit = slotCache.get(date);
  if(hit && (Date.now() - hit.at) < SLOT_CACHE_TTL) return hit;
  // 예약 조회·차단 조회를 병렬로 실행 (순차 왕복 → 1회 왕복)
  const [bookings, blocks] = await Promise.all([
    db.bookingsOnDate(date).catch(()=>[]),
    db.blocksOnDate(date).catch(()=>[])
  ]);
  const entry = { at: Date.now(), bookings, blocks };
  slotCache.set(date, entry);
  return entry;
}

/* 슬롯 버튼 그리기. loading=true면 아직 가용성 미확정(전부 클릭 가능하게 낙관적 표시) */
function paintSlots(grid, svc, data, loading){
  const bookings = data.bookings || [], blocks = data.blocks || [];
  const fullDay = blocks.some(b=> !b.block_time);
  grid.innerHTML = '';
  svc.slots.forEach(slot=>{
    const s = toMin(slot), e = s + svc.dur;
    let taken = fullDay;
    if(!taken) taken = bookings.some(bk=> overlap(s, e, toMin(bk.booking_time), toMin(bk.booking_time)+(bk.duration_min||60)));
    if(!taken) taken = blocks.some(b=> b.block_time && toMin(b.block_time) >= s && toMin(b.block_time) < e);

    const btn = document.createElement('button');
    btn.type='button';
    btn.className = 'slot' + (taken?' taken':'') + (state.time===slot?' active':'');
    btn.textContent = slot;
    if(taken){
      btn.disabled = true;
      if(state.time===slot) state.time = null;   // 조회 결과 예약 마감된 슬롯을 골랐다면 해제
    } else {
      btn.addEventListener('click', ()=>{
        state.time = slot;
        $$('.slot',grid).forEach(x=> x.classList.remove('active'));
        btn.classList.add('active');
      });
    }
    grid.appendChild(btn);
  });
  if(loading){
    const tag = document.createElement('span');
    tag.className = 'slot-empty loading';
    tag.textContent = '예약 가능 여부 확인 중…';
    grid.appendChild(tag);
  }
}

async function renderSlots(){
  const grid = $('#slotGrid');
  const svc = state.service && SERVICES[state.service];
  if(!svc){ grid.innerHTML = '<span class="slot-empty">서비스를 먼저 선택해 주세요.</span>'; return; }
  if(!state.date){ grid.innerHTML = '<span class="slot-empty">날짜를 선택하면 가능한 시간이 표시됩니다.</span>'; return; }
  if(state.date < minBookDate() || state.date > maxBookDate()){
    state.time = null;
    grid.innerHTML = `<span class="slot-empty">예약은 오늘로부터 ${BOOKING_MIN_LEAD_DAYS}일 뒤 ~ ${BOOKING_WINDOW_DAYS}일 이내에서만 가능합니다.</span>`; return;
  }
  if(svc.weekendOnly && !isWeekend(state.date)){
    grid.innerHTML = '<span class="slot-empty">이 서비스는 주말(토·일)만 예약 가능합니다.</span>'; return;
  }

  const reqDate = state.date, reqSvc = svc.key;
  const cached = slotCache.get(reqDate);
  const fresh = cached && (Date.now() - cached.at) < SLOT_CACHE_TTL;

  // 1) 캐시가 있으면 그대로, 없으면 즉시 낙관적 렌더 → 화면이 바로 뜬다
  paintSlots(grid, svc, fresh ? cached : { bookings:[], blocks:[] }, !fresh);
  if(fresh) return;

  // 2) 가용성 데이터 도착 후 예약/차단된 시간만 비활성화
  let data;
  try { data = await fetchAvailability(reqDate); }
  catch(e){ data = { bookings:[], blocks:[] }; }
  if(state.date !== reqDate || state.service !== reqSvc) return;  // 그 사이 선택이 바뀌면 무시
  paintSlots(grid, svc, data, false);
}

async function submitBooking(ev){
  ev.preventDefault();
  const msg = $('#formMsg'); msg.className='form-msg'; msg.textContent='';
  if(!state.service){ return fail(msg,'서비스를 선택해 주세요.'); }
  if(!state.date){ return fail(msg,'날짜를 선택해 주세요.'); }
  if(state.date < minBookDate() || state.date > maxBookDate()){
    return fail(msg,`예약은 오늘로부터 ${BOOKING_MIN_LEAD_DAYS}일 뒤 ~ ${BOOKING_WINDOW_DAYS}일 이내에서만 가능합니다.`);
  }
  if(!state.time){ return fail(msg,'시간을 선택해 주세요.'); }

  const svc = SERVICES[state.service];
  const wantReport = $('#bReport').checked;
  const file = $('#bReportFile').files[0] || null;
  if(wantReport && !file){
    return fail(msg,'할인 적용을 위해 강점 진단 결과지 파일을 업로드해 주세요.');
  }

  const hasReport = !!(wantReport && file && !svc.noReportDiscount);
  const { base, rate, final } = priceFor(state.service, hasReport);

  const row = {
    service_key: svc.key,
    service_label: svc.label,
    duration_min: svc.dur,
    booking_date: state.date,
    booking_time: state.time,
    customer_name: $('#bName').value.trim(),
    customer_phone: $('#bPhone').value.trim(),
    customer_email: $('#bEmail').value.trim(),
    purpose: $('#bPurpose').value,
    purpose_detail: $('#bDetail').value.trim(),
    has_report: hasReport,
    base_price: base,
    final_price: final,
    discount_rate: rate,
    status: 'pending'
  };
  if(!row.customer_name || !row.customer_phone || !row.customer_email){
    return fail(msg,'이름·연락처·이메일을 모두 입력해 주세요.');
  }
  let payAmount;
  try{ payAmount = applyCreditToRow('booking', row, final); }
  catch(e){ return fail(msg,`적립금은 결제 금액이 ${won(creditOff('booking'))}보다 큰 신청에 쓸 수 있어요. 적립금 코드를 지우고 신청해 주세요.`); }

  const btn = $('#submitBtn'); btn.disabled=true; btn.textContent='접수 중…';
  try{
    // 1) 결과지 업로드 — 결제 전에 먼저. 모바일 결제는 페이지가 PG로 이동했다가 돌아오므로
    //    File 객체가 유지되지 않는다. 업로드 경로만 row에 담아 sessionStorage로 보관한다.
    if(wantReport && file){
      btn.textContent='결과지 업로드 중…';
      row.report_path = await db.uploadReport(file);
    }
    // 2) 결제 (활성화된 경우에만)
    if(PAYMENT_ENABLED){
      btn.textContent='결제 진행 중…';
      row.pay_method = selectedPayMethod;
      stashPendingOrder('booking', row);   // 모바일 리다이렉트 복귀용
      try{
        const pay = await requestPortonePayment({
          amount: payAmount, orderName: svc.label,
          customer: { name: row.customer_name, phone: row.customer_phone, email: row.customer_email }
        });
        row.payment_id = pay.paymentId;
      }catch(pe){
        clearPendingOrder();
        btn.disabled=false; btn.textContent=SUBMIT_LABEL;
        if(pe.message==='CHANNEL_NOT_SET' || pe.message==='PORTONE_SDK_MISSING'){
          return fail(msg,'결제 설정이 아직 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
        }
        return fail(msg,'결제가 취소되었거나 완료되지 않았습니다. 다시 시도해 주세요.');
      }
    }
    // 3) 저장 — 결제한 경우 서버(Edge Function)가 포트원에서 결제를 검증한 뒤 저장한다
    if(PAYMENT_ENABLED){
      btn.textContent='결제 확인 중…';
      await verifyAndSave('booking', row);
    } else {
      await db.createBooking(row);
    }
    clearPendingOrder();
    slotCache.delete(row.booking_date);   // 방금 예약한 날짜 캐시 무효화 → 즉시 마감 반영
    msg.className='form-msg ok';
    msg.textContent = PAYMENT_ENABLED
      ? `결제가 완료되어 예약이 접수되었습니다. 확정 안내 메일을 곧 보내드릴게요. 감사합니다.`
      : (rate > 0
        ? `예약이 접수되었습니다. 결과지 확인 후 40% 할인된 ${won(final)}으로 안내드릴게요. 감사합니다.`
        : '예약이 접수되었습니다. 확정 안내 메일을 곧 보내드릴게요. 감사합니다.');
    showNotice(msg.textContent);
    $('#bookingForm').reset();
    resetCreditField('booking');
    $('#reportUploadWrap').hidden = true;
    $('#pricePreview').hidden = true;
    state.service=state.date=state.time=null;
    $$('#servicePick .pick').forEach(p=>p.classList.remove('active'));
    $('#slotGrid').innerHTML='<span class="slot-empty">날짜를 선택하면 가능한 시간이 표시됩니다.</span>';
  }catch(err){
    if(err.message && err.message.indexOf('VERIFY')===0){
      fail(msg,'결제는 완료되었지만 접수 저장 중 오류가 발생했습니다. 010-5205-5870 또는 mira@mirahuve.com으로 연락 주시면 바로 도와드리겠습니다.');
      console.error(err);
    } else if(err.message==='NOT_CONFIGURED'){
      fail(msg,'예약 시스템이 아직 연결되지 않았습니다. (Supabase 키 입력 필요)');
    } else if(wantReport && file && !row.report_path){
      fail(msg, uploadErrText(err));
      console.error(err);
    } else {
      fail(msg,'접수 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      console.error(err);
    }
  }finally{ btn.disabled=false; btn.textContent=SUBMIT_LABEL; }
}
function fail(el,t){ el.className='form-msg err'; el.textContent=t; }

/* 결과지 업로드 실패 원인을 사용자 안내 문구로 변환 — 흔한 원인(네트워크·용량)은 해결 방법을,
   그 외에는 실제 오류 내용을 그대로 보여줘 문의·재발 시 원인을 바로 파악할 수 있게 한다 */
function uploadErrText(err){
  const m = (err && (err.message || err.error_description)) || String(err) || '알 수 없는 오류';
  if(/Failed to fetch|NetworkError|Load failed|network/i.test(m))
    return '네트워크 연결이 불안정해 결과지 업로드에 실패했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.';
  if(/exceeded|too large|maximum allowed|payload/i.test(m))
    return '결과지 파일이 너무 커서 업로드에 실패했습니다(최대 50MB). 파일 크기를 줄여 다시 시도해 주세요.';
  return `결과지 업로드에 실패했습니다. 잠시 후 다시 시도해 주세요. (오류: ${m})`;
}

/* 접수 완료 안내 팝업 — [확인]을 누르면 닫히고 메인페이지로 이동한다. 세 신청 폼이 공유한다. */
function showNotice(text){
  let m = $('#noticeModal');
  if(!m){
    m = document.createElement('div');
    m.className = 'modal';
    m.id = 'noticeModal';
    m.innerHTML = `<div class="modal-box notice-box"><p id="noticeText"></p><button type="button" class="btn-primary" id="noticeOk">확인</button></div>`;
    document.body.appendChild(m);
    const done = ()=>{ m.hidden = true; location.href = 'index.html'; };
    m.querySelector('#noticeOk').addEventListener('click', done);
    m.addEventListener('click', e=>{ if(e.target === m) done(); });
  }
  m.querySelector('#noticeText').textContent = text;
  m.hidden = false;
  m.querySelector('#noticeOk').focus();
}

/* =========================================================
   강점 리포트 신청 폼
   ========================================================= */
const reportState = { personas: new Set(), customList: [] };

function initReportOrder(){
  $$('#personaPick .persona').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const key = btn.dataset.persona;
      if(key === 'custom'){
        const wrap = $('#customPersonaWrap');
        wrap.hidden = !wrap.hidden;
        btn.classList.toggle('active', !wrap.hidden);
        if(!wrap.hidden){ $('#rCustomPersona').focus(); }
        else {
          // 닫으면 선택 해제로 간주 — 추가해 둔 직접입력 옵션도 비워 가격에서 제외한다
          reportState.customList = [];
          $('#rCustomPersona').value = '';
          renderCustomPersonaList();
          updateReportPricePreview();
        }
        return;
      }
      if(reportState.personas.has(key)){ reportState.personas.delete(key); btn.classList.remove('active'); }
      else { reportState.personas.add(key); btn.classList.add('active'); }
      updateReportPricePreview();
    });
  });

  $('#rCustomPersonaAdd').addEventListener('click', addCustomPersona);
  $('#rCustomPersona').addEventListener('keydown', e=>{
    if(e.key==='Enter'){ e.preventDefault(); addCustomPersona(); }
  });

  $('#rHasReport').addEventListener('change', e=>{
    $('#rReportUploadWrap').hidden = !e.target.checked;
    if(!e.target.checked) $('#rReportFile').value = '';
    updateReportPricePreview();
  });

  applyStoryHandoff();
  mountCreditField('report', '#reportPricePreview', updateReportPricePreview);
  updateReportPricePreview();
  $('#reportOrderForm').addEventListener('submit', submitReportOrder);
  const sb = $('#reportSubmitBtn'); if(sb) sb.textContent = REPORT_SUBMIT_LABEL;
}

function addCustomPersona(){
  const input = $('#rCustomPersona');
  const text = input.value.trim();
  if(!text) return;
  reportState.customList.push(text);
  input.value = '';
  input.focus();
  renderCustomPersonaList();
  updateReportPricePreview();
}

function renderCustomPersonaList(){
  const box = $('#customPersonaList');
  box.innerHTML = '';
  reportState.customList.forEach((text, idx)=>{
    const chip = document.createElement('span');
    chip.className = 'custom-chip';
    chip.innerHTML = `${esc(text)} <button type="button" aria-label="삭제">×</button>`;
    chip.querySelector('button').addEventListener('click', ()=>{
      reportState.customList.splice(idx, 1);
      renderCustomPersonaList();
      updateReportPricePreview();
    });
    box.appendChild(chip);
  });
}

function reportPersonaCount(){ return reportState.personas.size + reportState.customList.length; }

/* 고강해에서 넘어온 신청 — has_report 면 사연에 올린 결과지를 그대로 쓰고,
   paid 면 이미 결제한 진단 코드 값을 빼 준다(서버가 사연 결제를 다시 확인한다). */
let reportStoryLink = null;

function applyStoryHandoff(){
  if(new URLSearchParams(location.search).get('from') !== 'story') return;
  const h = readStoryHandoff();
  if(!h) return;
  if(h.entry === 'has_report' && !h.report_path) return;
  if(h.entry === 'paid' && !h.story_payment_id) return;
  reportStoryLink = h;
  if(h.email) $('#rEmail').value = h.email;
  if(h.name)  $('#rName').value  = h.name;
  if(h.phone) $('#rPhone').value = h.phone;

  const banner = document.createElement('div');
  banner.className = 'story-link-banner';
  banner.id = 'storyLinkBanner';
  banner.innerHTML = h.entry === 'has_report'
    ? `<b>고강해에 올려주신 결과지로 진행합니다.</b> 파일을 다시 올리실 필요 없이, 다음날 리포트를 보내드려요.`
    : h.entry === 'paid'
    ? `<b>진단 코드를 이미 결제하셨어요.</b> 코드 값을 빼고 리포트만 <b>${won(REPORT_STORY_UPGRADE_PRICE)}</b>에 더해 드립니다. 코드는 고강해 안내 메일로 갑니다.`
    : `<b>고강해 이야기는 그대로 접수되어 있어요.</b> 추첨과 영상 선정 대상에서 빠지지 않습니다.`;
  // 맨 위(제목 아래)에 둔다 — 일반 안내('코드를 보내드립니다')보다 먼저 읽혀야 한다
  $('#reportApply .section-title').after(banner);
  if(h.entry === 'has_report' || h.entry === 'paid'){
    $$('#reportApply > .booking-note').forEach(n=> n.hidden = true);   // 코드 발송 안내는 이 경로에 맞지 않는다
    if(h.entry === 'has_report'){ const rp = $('#reportApply .report-process'); if(rp) rp.hidden = true; }   // 코드·테스트 단계가 없다
    const pkg = $('#reportApply .report-package');
    if(pkg) pkg.innerHTML = h.entry === 'paid'
      ? `<s>${won(REPORT_BASE_PRICE)}</s> <strong>${won(REPORT_STORY_UPGRADE_PRICE)}</strong>`
      : `<s>${won(REPORT_BASE_PRICE_ORIG)}</s> <strong>${won(REPORT_BASE_PRICE_WITH_REPORT)}</strong>`;
  }

  // 결과지 여부는 이미 정해졌으므로 직접 고르는 칸을 숨긴다
  if(h.entry === 'has_report' || h.entry === 'paid'){
    $('#rHasReport').checked = false;
    $('#rHasReport').closest('.field').hidden = true;
    $('#rReportUploadWrap').hidden = true;
  }
}

function clearStoryLink(){
  clearStoryHandoff();
  if(!reportStoryLink) return;
  reportStoryLink = null;
  $('#storyLinkBanner')?.remove();
  const f = $('#rHasReport')?.closest('.field'); if(f) f.hidden = false;
}

function reportHasReport(){ return reportStoryLink?.entry === 'has_report' || $('#rHasReport').checked; }
function reportBasePrice(){
  if(reportStoryLink?.entry === 'paid') return REPORT_STORY_UPGRADE_PRICE;
  return reportHasReport() ? REPORT_BASE_PRICE_WITH_REPORT : REPORT_BASE_PRICE;
}

function updateReportPricePreview(){
  const box = $('#reportPricePreview');
  const n = reportPersonaCount();
  const total = reportBasePrice() + reportOptionsTotal(n);
  const origBase = reportStoryLink?.entry === 'paid' ? REPORT_BASE_PRICE : REPORT_BASE_PRICE_ORIG;   // 코드 연계는 '정가 대비'가 아니라 '80,000원 대비' 차감이다
  const totalOrig = origBase + n * REPORT_OPTION_NOMINAL_PRICE;
  box.innerHTML = `<s>${won(totalOrig)}</s> <strong>${won(total)}</strong>`
    + (n > 0 ? ` <em>(기본 리포트 + 추가 옵션 ${n}개)</em>` : ` <em>(기본 리포트)</em>`)
    + (reportStoryLink?.entry === 'paid' ? ` <em>· 진단 코드 결제분 차감</em>`
      : reportHasReport() ? ` <em>· 결과지 보유 할인 적용</em>` : '')
    + creditPreviewHtml('report', total);
}

async function submitReportOrder(ev){
  ev.preventDefault();
  const msg = $('#reportFormMsg'); msg.className='form-msg'; msg.textContent='';

  const name = $('#rName').value.trim();
  const phone = $('#rPhone').value.trim();
  const email = $('#rEmail').value.trim();
  if(!name || !phone || !email){ return fail(msg,'이름·연락처·이메일을 모두 입력해 주세요.'); }

  // 입력창에 남아있지만 아직 '추가'를 안 누른 직접입력 옵션은 제출 시 자동으로 포함시킨다
  const leftover = $('#rCustomPersona').value.trim();
  if(leftover){ reportState.customList.push(leftover); $('#rCustomPersona').value=''; renderCustomPersonaList(); }

  const link = reportStoryLink;
  const linkedReport = link?.entry === 'has_report';   // 사연에 올린 결과지를 그대로 쓴다 — 업로드 생략
  const wantReport = $('#rHasReport').checked;
  const file = $('#rReportFile').files[0] || null;
  if(!linkedReport && wantReport && !file){
    return fail(msg,'강점 진단 결과지 파일을 업로드해 주세요.');
  }

  const personaList = [...reportState.personas].map(k=> PERSONAS[k].label).concat(reportState.customList);
  const n = reportPersonaCount();
  const hasReport = linkedReport || !!(wantReport && file);
  const basePrice = reportBasePrice();
  const addonPrice = reportOptionsTotal(n);
  const total = basePrice + addonPrice;

  const row = {
    customer_name: name,
    customer_phone: phone,
    customer_email: email,
    personas: personaList,
    persona_count: n,
    base_price: basePrice,
    addon_price: addonPrice,
    total_price: total,
    has_report: hasReport,
    status: 'pending'
  };
  if(linkedReport) row.report_path = link.report_path;
  if(link?.entry === 'paid') row.story_payment_id = link.story_payment_id;
  let payAmount;
  try{ payAmount = applyCreditToRow('report', row, total); }
  catch(e){ return fail(msg,`적립금은 결제 금액이 ${won(creditOff('report'))}보다 큰 신청에 쓸 수 있어요. 적립금 코드를 지우고 신청해 주세요.`); }

  const btn = $('#reportSubmitBtn'); btn.disabled=true; btn.textContent='접수 중…';
  try{
    // 결과지 업로드를 결제보다 먼저 — 모바일 리다이렉트 복귀 시 File 객체가 유실되기 때문
    if(hasReport && !row.report_path){
      btn.textContent='결과지 업로드 중…';
      row.report_path = await db.uploadReport(file);
    }
    if(PAYMENT_ENABLED){
      btn.textContent='결제 진행 중…';
      row.pay_method = selectedPayMethod;
      stashPendingOrder('report', row);   // 모바일 리다이렉트 복귀용
      try{
        const pay = await requestPortonePayment({
          amount: payAmount, orderName: '미라휴브 강점 리포트',
          customer: { name, phone, email }
        });
        row.payment_id = pay.paymentId;
      }catch(pe){
        clearPendingOrder();
        btn.disabled=false; btn.textContent=REPORT_SUBMIT_LABEL;
        if(pe.message==='CHANNEL_NOT_SET' || pe.message==='PORTONE_SDK_MISSING'){
          return fail(msg,'결제 설정이 아직 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
        }
        return fail(msg,'결제가 취소되었거나 완료되지 않았습니다. 다시 시도해 주세요.');
      }
    }
    if(PAYMENT_ENABLED){
      btn.textContent='결제 확인 중…';
      await verifyAndSave('report', row);
    } else {
      await db.createReportOrder(row);
    }
    clearPendingOrder();
    clearStoryLink();
    msg.className='form-msg ok';
    msg.textContent = reportOkText(row);
    showNotice(msg.textContent);
    $('#reportOrderForm').reset();
    resetCreditField('report');
    reportState.personas.clear();
    reportState.customList = [];
    $$('#personaPick .persona').forEach(p=> p.classList.remove('active'));
    $('#customPersonaWrap').hidden = true;
    $('#rReportUploadWrap').hidden = true;
    renderCustomPersonaList();
    updateReportPricePreview();
  }catch(err){
    if(err.message && err.message.indexOf('VERIFY')===0){
      fail(msg,'결제는 완료되었지만 접수 저장 중 오류가 발생했습니다. 010-5205-5870 또는 mira@mirahuve.com으로 연락 주시면 바로 도와드리겠습니다.');
      console.error(err);
    } else if(err.message==='NOT_CONFIGURED'){
      fail(msg,'신청 시스템이 아직 연결되지 않았습니다. (Supabase 키 입력 필요)');
    } else if(hasReport && !row.report_path){
      fail(msg, uploadErrText(err));
      console.error(err);
    } else {
      fail(msg,'접수 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      console.error(err);
    }
  }finally{ btn.disabled=false; btn.textContent=REPORT_SUBMIT_LABEL; }
}

/* =========================================================
   관계 리포트(두 사람) 신청 폼
   ========================================================= */
const pairState = { rel:null, org:null };

function pairResolvedRelKey(){
  return pairState.rel === 'org' ? (pairState.org ? `org_${pairState.org}` : null) : pairState.rel;
}

function initPairReportOrder(){
  $$('#relPick .rel').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      pairState.rel = btn.dataset.rel;
      pairState.org = null;
      $$('#relPick .rel').forEach(b=> b.classList.toggle('active', b===btn));
      $('#orgSubPick').hidden = (pairState.rel !== 'org');
      $$('#orgSubPick .org').forEach(b=> b.classList.remove('active'));
      updatePairPersonLabels();
    });
  });
  $$('#orgSubPick .org').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      pairState.org = btn.dataset.org;
      $$('#orgSubPick .org').forEach(b=> b.classList.toggle('active', b===btn));
      updatePairPersonLabels();
    });
  });

  $('#p1HasReport').addEventListener('change', e=>{
    $('#p1ReportUploadWrap').hidden = !e.target.checked;
    if(!e.target.checked) $('#p1ReportFile').value='';
    updatePairPricePreview();
  });
  $('#p2HasReport').addEventListener('change', e=>{
    $('#p2ReportUploadWrap').hidden = !e.target.checked;
    if(!e.target.checked) $('#p2ReportFile').value='';
    updatePairPricePreview();
  });

  updatePairPersonLabels();
  mountCreditField('pair', '#pairPricePreview', updatePairPricePreview);
  updatePairPricePreview();
  $('#pairOrderForm').addEventListener('submit', submitPairReportOrder);
  const sb=$('#pairSubmitBtn'); if(sb) sb.textContent = PAIR_SUBMIT_LABEL;
}

/* 선택한 관계에 맞춰 "사람 1"/"사람 2" 헤더를 실제 역할 이름으로 바꿔 보여준다. */
function updatePairPersonLabels(){
  const key = pairResolvedRelKey();
  const rel = key && RELATIONSHIPS[key];
  const [a, b] = (rel && rel.roles) || SYMMETRIC_PERSON_LABELS[key] || ['사람 1','사람 2'];
  $('#p1Title').textContent = a;
  $('#p2Title').textContent = b;
}

function updatePairPricePreview(){
  const p1 = $('#p1HasReport').checked, p2 = $('#p2HasReport').checked;
  const total = pairReportPrice(p1, p2);
  const box = $('#pairPricePreview');
  box.innerHTML = `<s>${won(PAIR_REPORT_PRICE_ORIG)}</s> <strong>${won(total)}</strong>`
    + (p1 || p2 ? ` <em>· 결과지 보유 할인 적용</em>` : '')
    + creditPreviewHtml('pair', total);
}

async function submitPairReportOrder(ev){
  ev.preventDefault();
  const msg = $('#pairFormMsg'); msg.className='form-msg'; msg.textContent='';

  const relKey = pairResolvedRelKey();
  if(!relKey){ return fail(msg, pairState.rel==='org' ? '조직 내 관계를 선택해 주세요.' : '두 분의 관계를 선택해 주세요.'); }
  const rel = RELATIONSHIPS[relKey];

  const relationshipLabel = rel.label;   // 역할은 person1_role/person2_role에 별도 저장되므로 라벨엔 붙이지 않는다
  let p1Role = null, p2Role = null;
  if(rel.roles){
    [p1Role, p2Role] = rel.roles;
  }

  const p1Name=$('#p1Name').value.trim(), p1Phone=$('#p1Phone').value.trim(), p1Email=$('#p1Email').value.trim();
  const p2Name=$('#p2Name').value.trim(), p2Phone=$('#p2Phone').value.trim(), p2Email=$('#p2Email').value.trim();
  if(!p1Name||!p1Phone||!p1Email||!p2Name||!p2Phone||!p2Email){
    return fail(msg,'두 분의 이름·연락처·이메일을 모두 입력해 주세요.');
  }

  const p1Want = $('#p1HasReport').checked, p1File = $('#p1ReportFile').files[0]||null;
  const p2Want = $('#p2HasReport').checked, p2File = $('#p2ReportFile').files[0]||null;
  if(p1Want && !p1File){ return fail(msg,'사람 1의 강점 진단 결과지를 업로드해 주세요.'); }
  if(p2Want && !p2File){ return fail(msg,'사람 2의 강점 진단 결과지를 업로드해 주세요.'); }
  const p1HasReport = !!(p1Want && p1File);
  const p2HasReport = !!(p2Want && p2File);

  const total = pairReportPrice(p1HasReport, p2HasReport);

  const row = {
    relationship_key: relKey,
    relationship_label: relationshipLabel,
    person1_name: p1Name, person1_phone: p1Phone, person1_email: p1Email,
    person1_role: p1Role, person1_has_report: p1HasReport,
    person2_name: p2Name, person2_phone: p2Phone, person2_email: p2Email,
    person2_role: p2Role, person2_has_report: p2HasReport,
    base_price: total,
    total_price: total,
    status: 'pending'
  };
  let payAmount;
  try{ payAmount = applyCreditToRow('pair', row, total); }
  catch(e){ return fail(msg,`적립금은 결제 금액이 ${won(creditOff('pair'))}보다 큰 신청에 쓸 수 있어요. 적립금 코드를 지우고 신청해 주세요.`); }

  const btn=$('#pairSubmitBtn'); btn.disabled=true; btn.textContent='접수 중…';
  try{
    // 결과지 업로드를 결제보다 먼저 — 모바일 리다이렉트 복귀 시 File 객체가 유실되기 때문
    if(p1HasReport){ btn.textContent='사람 1 결과지 업로드 중…'; row.person1_report_path = await db.uploadReport(p1File); }
    if(p2HasReport){ btn.textContent='사람 2 결과지 업로드 중…'; row.person2_report_path = await db.uploadReport(p2File); }

    if(PAYMENT_ENABLED){
      btn.textContent='결제 진행 중…';
      row.pay_method = selectedPayMethod;
      stashPendingOrder('pair', row);   // 모바일 리다이렉트 복귀용
      try{
        const pay = await requestPortonePayment({
          amount: payAmount, orderName: '미라휴브 관계 리포트',
          customer: { name:p1Name, phone:p1Phone, email:p1Email }
        });
        row.payment_id = pay.paymentId;
      }catch(pe){
        clearPendingOrder();
        btn.disabled=false; btn.textContent=PAIR_SUBMIT_LABEL;
        if(pe.message==='CHANNEL_NOT_SET' || pe.message==='PORTONE_SDK_MISSING'){
          return fail(msg,'결제 설정이 아직 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
        }
        return fail(msg,'결제가 취소되었거나 완료되지 않았습니다. 다시 시도해 주세요.');
      }
    }
    if(PAYMENT_ENABLED){
      btn.textContent='결제 확인 중…';
      await verifyAndSave('pair', row);
    } else {
      await db.createPairReportOrder(row);
    }
    clearPendingOrder();
    msg.className='form-msg ok';
    msg.textContent = PAYMENT_ENABLED
      ? '결제가 완료되어 관계 리포트 신청이 접수되었습니다. 필요한 분께는 강점 진단 테스트 코드를 곧 보내드릴게요. 감사합니다.'
      : '관계 리포트 신청이 접수되었습니다. 필요한 분께는 강점 진단 테스트 코드를 곧 보내드릴게요. 감사합니다.';
    showNotice(msg.textContent);
    $('#pairOrderForm').reset();
    resetCreditField('pair');
    pairState.rel=null; pairState.org=null;
    $$('#relPick .rel,#orgSubPick .org').forEach(b=> b.classList.remove('active'));
    $('#orgSubPick').hidden = true;
    updatePairPersonLabels();
    $('#p1ReportUploadWrap').hidden = true;
    $('#p2ReportUploadWrap').hidden = true;
    updatePairPricePreview();
  }catch(err){
    if(err.message && err.message.indexOf('VERIFY')===0){
      fail(msg,'결제는 완료되었지만 접수 저장 중 오류가 발생했습니다. 010-5205-5870 또는 mira@mirahuve.com으로 연락 주시면 바로 도와드리겠습니다.');
      console.error(err);
    } else if(err.message==='NOT_CONFIGURED'){
      fail(msg,'신청 시스템이 아직 연결되지 않았습니다. (Supabase 키 입력 필요)');
    } else if((p1HasReport && !row.person1_report_path) || (p2HasReport && !row.person2_report_path)){
      fail(msg, uploadErrText(err));
      console.error(err);
    } else {
      fail(msg,'접수 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.');
      console.error(err);
    }
  }finally{ btn.disabled=false; btn.textContent=PAIR_SUBMIT_LABEL; }
}

/* =========================================================
   어드민
   ========================================================= */
let adminAuthed = false;
let currentFilter = 'all';
let currentReportFilter = 'all';
let currentPairReportFilter = 'all';

function initAdmin(){
  window.addEventListener('hashchange', handleHash);
  handleHash();
  $('#adminClose').addEventListener('click', ()=>{ location.hash=''; });
  $('#adminLoginBtn').addEventListener('click', adminLogin);
  $('#adminPw').addEventListener('keydown', e=>{ if(e.key==='Enter') adminLogin(); });
  $('#adminLogout')?.addEventListener('click', async ()=>{ await sbClient?.auth.signOut(); });

  // 세션 복원 + 로그인 상태 변화 반영 (Supabase Auth)
  if(CONFIGURED && sbClient){
    sbClient.auth.getSession().then(({data})=> applyAuth(data.session));
    sbClient.auth.onAuthStateChange((_ev, session)=> applyAuth(session));
  }

  $$('.atab').forEach(t=> t.addEventListener('click', ()=>{
    $$('.atab').forEach(x=>x.classList.remove('active')); t.classList.add('active');
    const tab=t.dataset.tab;
    $('#panelBookings').hidden = tab!=='bookings';
    $('#panelReports').hidden = tab!=='reports';
    $('#panelPairReports').hidden = tab!=='pairReports';
    $('#panelStories').hidden = tab!=='stories';
    $('#panelBlocks').hidden = tab!=='blocks';
    $('#panelCredits').hidden = tab!=='credits';
    if(tab==='credits') loadCredits();
    if(tab==='bookings') loadBookings();
    if(tab==='blocks') loadBlocks();
    if(tab==='reports') loadReportOrders();
    if(tab==='pairReports') loadPairReportOrders();
    if(tab==='stories') loadStorySubmissions();
  }));
  $$('#statusFilter .fbtn').forEach(b=> b.addEventListener('click', ()=>{
    $$('#statusFilter .fbtn').forEach(x=>x.classList.remove('active')); b.classList.add('active');
    currentFilter=b.dataset.status; renderBookings();
  }));
  $$('#reportStatusFilter .fbtn').forEach(b=> b.addEventListener('click', ()=>{
    $$('#reportStatusFilter .fbtn').forEach(x=>x.classList.remove('active')); b.classList.add('active');
    currentReportFilter=b.dataset.status; renderReportOrders();
  }));
  $$('#pairReportStatusFilter .fbtn').forEach(b=> b.addEventListener('click', ()=>{
    $$('#pairReportStatusFilter .fbtn').forEach(x=>x.classList.remove('active')); b.classList.add('active');
    currentPairReportFilter=b.dataset.status; renderPairReportOrders();
  }));
  $$('#storyStatusFilter .fbtn').forEach(b=> b.addEventListener('click', ()=>{
    $$('#storyStatusFilter .fbtn').forEach(x=>x.classList.remove('active')); b.classList.add('active');
    currentStoryFilter=b.dataset.status; renderStorySubmissions();
  }));
  $('#calPrev').addEventListener('click', ()=> shiftMonth(-1));
  $('#calNext').addEventListener('click', ()=> shiftMonth(1));
  $('#fullDayBtn').addEventListener('click', toggleFullDay);
  $('#historyClose').addEventListener('click', ()=> $('#historyModal').hidden=true);
  $('#ciIssue')?.addEventListener('click', issueCreditFromForm);
}

function handleHash(){
  const open = location.hash === '#admin';
  $('#adminScreen').hidden = !open;
  document.body.style.overflow = open ? 'hidden' : '';
  if(open && adminAuthed) loadBookings();
}

/* 로그인 세션 유무에 따라 로그인/대시보드 화면 전환 */
function applyAuth(session){
  adminAuthed = !!session;
  $('#adminLogin').hidden = adminAuthed;
  $('#adminDash').hidden = !adminAuthed;
  $('#adminLogout')?.toggleAttribute('hidden', !adminAuthed);
  const msg = $('#adminLoginMsg'); if(msg && adminAuthed) msg.textContent = '';
  if(adminAuthed && location.hash === '#admin') loadBookings();
}

async function adminLogin(){
  const msg=$('#adminLoginMsg'); msg.className='form-msg';
  if(!CONFIGURED || !sbClient){ msg.className='form-msg err'; msg.textContent='Supabase 설정이 필요합니다.'; return; }
  const email = ($('#adminEmail')?.value || '').trim();
  const password = $('#adminPw').value;
  if(!email || !password){ msg.className='form-msg err'; msg.textContent='이메일과 비밀번호를 입력해 주세요.'; return; }
  msg.textContent = '로그인 중…';
  const { error } = await sbClient.auth.signInWithPassword({ email, password });
  if(error){ msg.className='form-msg err'; msg.textContent='이메일 또는 비밀번호가 올바르지 않습니다.'; return; }
  // 성공 시 onAuthStateChange → applyAuth가 대시보드로 전환
}

let allBookings = [];
async function loadBookings(){
  const list=$('#bookingList'); list.innerHTML='<p class="muted">불러오는 중…</p>';
  if(!CONFIGURED){ list.innerHTML='<p class="muted">Supabase 키 입력 후 이용할 수 있습니다.</p>'; return; }
  try{
    allBookings = await db.listBookings();
    const cancelled = await sweepAutoCancel();   // 코드포함(테스트) 미완료 + 마감 지남 → 자동취소
    if(cancelled>0) allBookings = await db.listBookings();
    renderBookings();
    const note=$('#sweepNote');
    if(note){ note.hidden = !(cancelled>0); if(cancelled>0) note.textContent=`⚠ 테스트 미완료로 자동 취소된 예약 ${cancelled}건이 있습니다.`; }
  }
  catch(e){ list.innerHTML='<p class="muted">불러오기 실패. 테이블/키 설정을 확인해 주세요.</p>'; console.error(e); }
}

/* 코드포함(테스트)만 24시간 자동취소. 코드별도는 예약 시 결과지 업로드 완료라 제외. */
async function sweepAutoCancel(){
  const due = allBookings.filter(b =>
    (b.status==='pending'||b.status==='confirmed') && !b.has_report && !b.prep_done && Date.now()>=deadlineMs(b)
  );
  for(const b of due){
    try{ await db.updateBooking(b.id, { status:'cancelled', cancel_reason:'자동 취소 · 상담 24시간 전까지 테스트 미완료' }); }
    catch(e){ console.error(e); }
  }
  return due.length;
}

function renderBookings(){
  const list=$('#bookingList');
  const rows = currentFilter==='all' ? allBookings : allBookings.filter(b=>b.status===currentFilter);
  if(!rows.length){ list.innerHTML='<p class="muted">예약이 없습니다.</p>'; return; }
  list.innerHTML='';
  rows.forEach(b=> list.appendChild(bookingCard(b)));
}

/* 신청일시 한 줄 — created_at(UTC)을 관리자 로컬 시각으로 표시 */
function appliedAtHtml(row){
  if(!row.created_at) return '';
  return `<div class="bk-applied">🕓 신청 · ${fmtDateTime(new Date(row.created_at).getTime())}</div>`;
}

function bookingCard(b){
  const dow = DOW[parseDate(b.booking_date).getDay()];
  const active = (b.status==='pending'||b.status==='confirmed');

  // 준비물 상태 (대기·확정에만)
  let prepHtml='';
  if(active){
    if(b.has_report){
      prepHtml = `<div class="bk-prep ok">📎 코드 별도 결제 · 예약 시 결과지 업로드 완료</div>`;
    } else {
      prepHtml = b.prep_done
        ? `<div class="bk-prep ok">✓ 코드 포함 결제 · 테스트 완료 확인됨</div>`
        : `<div class="bk-prep wait">· 코드 포함 결제 · 테스트 완료 대기 중</div>`;
      const dl=deadlineMs(b), over=Date.now()>=dl;
      prepHtml += `<div class="bk-deadline${over?' over':''}">취소 마감 · ${fmtDateTime(dl)} ${relText(dl)}</div>`;
    }
  }
  const reasonHtml = (b.status==='cancelled' && b.cancel_reason)
    ? `<div class="bk-cancelreason">⚠ ${esc(b.cancel_reason)}</div>` : '';
  const prepBtn = (active && !b.has_report)
    ? `<button class="mini-btn ghost act-prep">${b.prep_done?'확인 취소':'테스트 완료 표시'}</button>` : '';

  const el=document.createElement('div');
  el.className=`bk-card s-${b.status}`;
  el.innerHTML = `
    <div class="bk-top">
      <div>
        <div class="bk-name">${esc(b.customer_name)}</div>
        <div class="bk-svc">${esc(b.service_label)} · ${b.duration_min}분</div>
      </div>
      <span class="bk-badge">${STATUS_LABEL[b.status]||b.status}</span>
    </div>
    <div class="bk-when">📅 ${b.booking_date} (${dow}) ${b.booking_time}</div>
    ${appliedAtHtml(b)}
    <div class="bk-contact">${esc(b.customer_phone)} · ${esc(b.customer_email)}</div>
    ${priceRow(b)}
    ${prepHtml}
    ${reasonHtml}
    <div class="bk-purpose"><strong>${esc(b.purpose||'')}</strong>${b.purpose_detail?' — '+esc(b.purpose_detail):''}</div>
    <div class="bk-actions">
      <select class="st-sel">
        ${['pending','confirmed','completed','cancelled'].map(s=>`<option value="${s}" ${s===b.status?'selected':''}>${STATUS_LABEL[s]}</option>`).join('')}
      </select>
      ${prepBtn}
      <button class="mini-btn act-mail">접수/확정 메일</button>
      <button class="mini-btn ghost act-hist">고객 이력</button>
      ${b.report_path?'<button class="mini-btn ghost act-report">결과지 보기</button>':''}
    </div>
    <div class="bk-memo">
      <textarea rows="2" placeholder="고객 메모…">${esc(b.memo||'')}</textarea>
      <button class="mini-btn ghost act-memo" style="margin-top:6px;">메모 저장</button>
    </div>`;

  el.querySelector('.st-sel').addEventListener('change', async e=>{
    const ns=e.target.value;
    try{
      await db.updateBooking(b.id,{status:ns}); b.status=ns;
      el.className=`bk-card s-${b.status}`; el.querySelector('.bk-badge').textContent=STATUS_LABEL[b.status];
      if(ns==='confirmed') openMail(b,'confirmed');   // 확정 시 안내메일 자동 작성
      renderBookings();
    }catch(err){ alert('상태 변경 실패'); console.error(err); }
  });
  const prepEl=el.querySelector('.act-prep');
  if(prepEl) prepEl.addEventListener('click', async ()=>{
    const nv=!b.prep_done;
    try{ await db.updateBooking(b.id,{prep_done:nv}); b.prep_done=nv; renderBookings(); }
    catch(err){ alert('준비 상태 변경 실패'); console.error(err); }
  });
  el.querySelector('.act-memo').addEventListener('click', async ()=>{
    const v=el.querySelector('textarea').value;
    try{ await db.updateBooking(b.id,{memo:v}); b.memo=v; flash(el.querySelector('.act-memo'),'저장됨'); }
    catch(err){ alert('메모 저장 실패'); console.error(err); }
  });
  el.querySelector('.act-mail').addEventListener('click', ()=> openMail(b, mailType(b.status)));
  el.querySelector('.act-hist').addEventListener('click', ()=> showHistory(b.customer_email, b.customer_name));
  const repBtn = el.querySelector('.act-report');
  if(repBtn){
    repBtn.addEventListener('click', async ()=>{
      repBtn.disabled=true; const o=repBtn.textContent; repBtn.textContent='여는 중…';
      try{ const url = await db.reportSignedUrl(b.report_path); window.open(url,'_blank'); }
      catch(e){ alert('결과지를 열 수 없습니다. Storage 설정을 확인해 주세요.'); console.error(e); }
      finally{ repBtn.disabled=false; repBtn.textContent=o; }
    });
  }
  return el;
}

/* 결제 금액 줄 (어드민) */
/* 적립금을 쓴 주문이면 가격 줄 뒤에 붙는다 — 실제 결제액 = 금액 − 적립금 */
function creditNote(o, amount){
  if(!(o.credit_amount > 0)) return '';
  return ` · 🎟 적립금 −${won(o.credit_amount)} (${esc(o.credit_code||'')}) → 실결제 <strong>${won((amount||0) - o.credit_amount)}</strong>`;
}

function priceRow(b){
  if(b.final_price == null && b.base_price == null) return '';
  const paidTag = b.payment_status==='paid'
    ? ` · <span style="color:#1a7a4a;font-weight:600;">결제완료${b.pay_method?'('+({card:'카드',kakaopay:'카카오페이',naverpay:'네이버페이'}[b.pay_method]||b.pay_method)+')':''}</span>`
    : '';
  if(b.discount_rate > 0){
    return `<div class="bk-price">💳 <strong>${won(b.final_price)}</strong> <span class="bk-strike">${won(b.base_price)}</span> · 결과지 40% 할인${b.report_path?' · 결과지 첨부됨':''}${creditNote(b, b.final_price)}${paidTag}</div>`;
  }
  return `<div class="bk-price">💳 ${won(b.final_price!=null?b.final_price:b.base_price)}${creditNote(b, b.final_price!=null?b.final_price:b.base_price)}${paidTag}</div>`;
}

function flash(btn,t){ const o=btn.textContent; btn.textContent=t; setTimeout(()=>btn.textContent=o,1200); }

/* =========================================================
   리포트 주문 (어드민)
   ========================================================= */
let allReportOrders = [];
async function loadReportOrders(){
  const list=$('#reportOrderList'); list.innerHTML='<p class="muted">불러오는 중…</p>';
  if(!CONFIGURED){ list.innerHTML='<p class="muted">Supabase 키 입력 후 이용할 수 있습니다.</p>'; return; }
  try{ allReportOrders = await db.listReportOrders(); renderReportOrders(); }
  catch(e){ list.innerHTML='<p class="muted">불러오기 실패. 테이블/키 설정을 확인해 주세요.</p>'; console.error(e); }
}

function renderReportOrders(){
  const list=$('#reportOrderList');
  const rows = currentReportFilter==='all' ? allReportOrders : allReportOrders.filter(o=>o.status===currentReportFilter);
  if(!rows.length){ list.innerHTML='<p class="muted">리포트 신청이 없습니다.</p>'; return; }
  list.innerHTML='';
  rows.forEach(o=> list.appendChild(reportOrderCard(o)));
}

function reportOrderCard(o){
  const active = (o.status==='pending'||o.status==='confirmed');
  const personas = (o.personas||[]).length ? (o.personas||[]).join(', ') : '없음';
  const paidTag = o.payment_status==='paid'
    ? ` · <span style="color:#1a7a4a;font-weight:600;">결제완료</span>` : '';
  const prepHtml = o.story_payment_id
    ? `<div class="bk-prep ok">🔗 고강해 진단코드 결제 연계 · 코드는 사연 쪽에서 발송 — 결과지는 사연 업로드로 도착</div>`
    : o.has_report
    ? `<div class="bk-prep ok">📎 결과지 업로드 완료 · 테스트코드 발송·테스트완료 단계 생략</div>`
    : (active
      ? (o.prep_done
          ? `<div class="bk-prep ok">✓ 테스트 완료 확인됨</div>`
          : `<div class="bk-prep wait">· 테스트 완료 대기 중</div>`)
      : '');
  const prepBtn = (active && !o.has_report && !o.story_payment_id)
    ? `<button class="mini-btn ghost act-prep">${o.prep_done?'확인 취소':'테스트 완료 표시'}</button>` : '';
  const reportBtn = o.report_path ? `<button class="mini-btn ghost act-report">결과지 보기</button>` : '';

  const el=document.createElement('div');
  el.className=`bk-card s-${o.status}`;
  el.innerHTML = `
    <div class="bk-top">
      <div>
        <div class="bk-name">${esc(o.customer_name)}</div>
        <div class="bk-svc">강점 리포트 · 추가 옵션 ${o.persona_count||0}개</div>
      </div>
      <span class="bk-badge">${STATUS_LABEL[o.status]||o.status}</span>
    </div>
    ${appliedAtHtml(o)}
    <div class="bk-contact">${esc(o.customer_phone)} · ${esc(o.customer_email)}</div>
    <div class="bk-price">💳 <strong>${won(o.total_price)}</strong>${creditNote(o, o.total_price)}${paidTag}</div>
    <div class="bk-purpose"><strong>추가 옵션</strong> — ${esc(personas)}</div>
    ${prepHtml}
    <div class="bk-actions">
      <select class="st-sel">
        ${['pending','confirmed','completed','cancelled'].map(s=>`<option value="${s}" ${s===o.status?'selected':''}>${STATUS_LABEL[s]}</option>`).join('')}
      </select>
      ${prepBtn}
      <button class="mini-btn act-mail">접수/확정 메일</button>
      <button class="mini-btn act-mail-deliver">리포트 발송 메일</button>
      ${reportBtn}
    </div>
    <div class="bk-memo">
      <textarea rows="2" placeholder="고객 메모…">${esc(o.memo||'')}</textarea>
      <button class="mini-btn ghost act-memo" style="margin-top:6px;">메모 저장</button>
    </div>`;

  el.querySelector('.st-sel').addEventListener('change', async e=>{
    const ns=e.target.value;
    try{
      await db.updateReportOrder(o.id,{status:ns}); o.status=ns;
      el.className=`bk-card s-${o.status}`; el.querySelector('.bk-badge').textContent=STATUS_LABEL[o.status];
      if(ns==='confirmed'){                             // 확정 시 확정 안내메일 자동 작성
        const w = window.open(buildReportMail(o,'confirmed'), '_blank');
        if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 확정 안내 메일 작성창이 열립니다.');
      }
      renderReportOrders();
    }catch(err){ alert('상태 변경 실패'); console.error(err); }
  });
  const prepEl=el.querySelector('.act-prep');
  if(prepEl) prepEl.addEventListener('click', async ()=>{
    const nv=!o.prep_done;
    try{ await db.updateReportOrder(o.id,{prep_done:nv}); o.prep_done=nv; renderReportOrders(); }
    catch(err){ alert('상태 변경 실패'); console.error(err); }
  });
  el.querySelector('.act-memo').addEventListener('click', async ()=>{
    const v=el.querySelector('textarea').value;
    try{ await db.updateReportOrder(o.id,{memo:v}); o.memo=v; flash(el.querySelector('.act-memo'),'저장됨'); }
    catch(err){ alert('메모 저장 실패'); console.error(err); }
  });
  el.querySelector('.act-mail').addEventListener('click', ()=>{
    const w = window.open(buildReportMail(o), '_blank');
    if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
  });
  el.querySelector('.act-mail-deliver').addEventListener('click', ()=>{
    const w = window.open(buildReportMail(o,'delivery'), '_blank');
    if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
  });
  const repBtn = el.querySelector('.act-report');
  if(repBtn){
    repBtn.addEventListener('click', async ()=>{
      repBtn.disabled=true; const o2=repBtn.textContent; repBtn.textContent='여는 중…';
      try{ const url = await db.reportSignedUrl(o.report_path); window.open(url,'_blank'); }
      catch(e){ alert('결과지를 열 수 없습니다. Storage 설정을 확인해 주세요.'); console.error(e); }
      finally{ repBtn.disabled=false; repBtn.textContent=o2; }
    });
  }
  return el;
}

/* 리포트 신청 접수 메일(Gmail compose) */
function buildReportMail(o, type='received'){
  const confirmed = type==='confirmed';
  const personas = (o.personas||[]).length ? (o.personas||[]).join(', ') : '베이직리포트';
  if(type==='delivery'){                                // 완성된 리포트 발송 안내 메일
    const dLines = [
      `안녕하세요, ${o.customer_name} 님.`,
      `신청하신 강점 리포트가 완성되어 보내드립니다. 첨부된 파일을 확인해 주세요.`,
      ``,
      `추가 옵션 · ${personas}`,
      ``,
      `리포트를 읽다가 궁금한 점이 있으면 이 메일로 편하게 회신해 주세요.`,
      ``,
      `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
      `MIRA HUVE`
    ];
    return 'https://mail.google.com/mail/?view=cm&fs=1'
      + '&to=' + encodeURIComponent(o.customer_email)
      + '&su=' + encodeURIComponent(`[MIRA HUVE] 강점 리포트가 완성되었습니다`)
      + '&body=' + encodeURIComponent(dLines.join('\n'));
  }
  const subject = confirmed
    ? `[MIRA HUVE] 강점 리포트 신청이 확정되었습니다`
    : `[MIRA HUVE] 강점 리포트 신청이 접수되었습니다`;
  const intro = confirmed
    ? `강점 리포트 신청이 확정되었습니다. 아래 내용을 확인해 주세요.`
    : `강점 리포트 신청이 접수되었습니다. 아래 내용을 확인해 주세요.`;
  const guide = o.story_payment_id
    ? [ `고강해 사연으로 보내드리는 강점 진단 코드로 진단을 마치신 뒤, 함께 받으신 업로드 링크로 결과지를 올려주세요.`,
        `결과지가 도착하면 다음날 리포트를 만들어 보내드립니다.` ]
    : o.has_report
    ? [ `보내주신 강점 진단(갤럽 CliftonStrengths 34개 전체) 결과지를 잘 받았습니다.`,
        `별도의 테스트 코드 발송·진단 없이, 보내주신 결과를 바탕으로 다음날 리포트를 만들어 보내드립니다.` ]
    : [ `리포트 생성을 위해 갤럽에서 강점 진단(CliftonStrengths) 테스트 코드를 발급해 드렸습니다.`,
        `아래 갤럽 강점 사이트에 접속하신 뒤, 발급받으신 코드를 입력해 진단을 진행해 주세요.`,
        ``,
        `갤럽 강점 사이트 · https://my.gallup.com`,
        `액세스 코드 · {발급받은 코드 입력}`,
        ``,
        `진단을 완료하시면, 그 결과를 바탕으로 리포트를 만들어 보내드립니다.` ];
  const lines = [
    `안녕하세요, ${o.customer_name} 님.`,
    intro,
    ``,
    `추가 옵션 · ${personas}`,
    o.credit_amount > 0
      ? `결제 금액 · ${won(o.total_price - o.credit_amount)} (적립금 ${won(o.credit_amount)} 사용)`
      : `결제 금액 · ${won(o.total_price)}`,
    ``,
    ...guide,
    ``,
    `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
    `MIRA HUVE`
  ];
  return 'https://mail.google.com/mail/?view=cm&fs=1'
    + '&to=' + encodeURIComponent(o.customer_email)
    + '&su=' + encodeURIComponent(subject)
    + '&body=' + encodeURIComponent(lines.join('\n'));
}

/* =========================================================
   관계 리포트 주문 (어드민)
   ========================================================= */
let allPairReportOrders = [];
async function loadPairReportOrders(){
  const list=$('#pairReportOrderList'); list.innerHTML='<p class="muted">불러오는 중…</p>';
  if(!CONFIGURED){ list.innerHTML='<p class="muted">Supabase 키 입력 후 이용할 수 있습니다.</p>'; return; }
  try{ allPairReportOrders = await db.listPairReportOrders(); renderPairReportOrders(); }
  catch(e){ list.innerHTML='<p class="muted">불러오기 실패. 테이블/키 설정을 확인해 주세요.</p>'; console.error(e); }
}

function renderPairReportOrders(){
  const list=$('#pairReportOrderList');
  const rows = currentPairReportFilter==='all' ? allPairReportOrders : allPairReportOrders.filter(o=>o.status===currentPairReportFilter);
  if(!rows.length){ list.innerHTML='<p class="muted">관계 리포트 신청이 없습니다.</p>'; return; }
  list.innerHTML='';
  rows.forEach(o=> list.appendChild(pairReportOrderCard(o)));
}

/* 관계 라벨에서 과거에 저장된 "(사람1=… · 사람2=…)" 접미사를 떼어낸다(구 데이터 호환) */
function cleanRelLabel(label){ return String(label||'').replace(/\s*\(사람1=.*$/, ''); }
/* 연락처 앞에 붙일 "역할 이름"(역할 없으면 이름만) */
function personTag(role, name){ return (role ? role + ' ' : '') + (name || ''); }
/* 종성(받침) 유무 — 조사 '와/과' 선택용 */
function hasBatchim(w){
  if(!w) return false;
  const s = String(w); const code = s.charCodeAt(s.length-1);
  if(code < 0xAC00 || code > 0xD7A3) return false;
  return (code - 0xAC00) % 28 !== 0;
}
function joinWaGwa(a, b){ return `${a}${hasBatchim(a) ? '과' : '와'} ${b}`; }
/* 관계 표기 — 역할이 둘 다 있으면 '대표와 직원', 대칭 관계는 라벨 그대로('동료 · 동료'→'동료와 동료') */
function relText(o){
  if(o.person1_role && o.person2_role) return joinWaGwa(o.person1_role, o.person2_role);
  const label = cleanRelLabel(o.relationship_label);
  const parts = label.split(' · ');
  return parts.length === 2 ? joinWaGwa(parts[0], parts[1]) : label;
}
/* 메일 본문의 '관계 : …' / '역할 : …' 두 줄 */
function relRoleLines(o, role){
  const arr = [`관계 : ${relText(o)}`];
  if(role) arr.push(`역할 : ${role}`);
  return arr;
}

function personPrepLine(name, role, hasReport){
  const roleTag = role ? ` (${esc(role)})` : '';
  return hasReport
    ? `<div class="bk-prep ok">📎 ${esc(name)}${roleTag} · 결과지 업로드 완료</div>`
    : `<div class="bk-prep wait">· ${esc(name)}${roleTag} · 테스트 코드 발송 대상</div>`;
}

function pairReportOrderCard(o){
  const paidTag = o.payment_status==='paid'
    ? ` · <span style="color:#1a7a4a;font-weight:600;">결제완료</span>` : '';
  const rep1Btn = o.person1_report_path ? `<button class="mini-btn ghost act-report1">사람1 결과지</button>` : '';
  const rep2Btn = o.person2_report_path ? `<button class="mini-btn ghost act-report2">사람2 결과지</button>` : '';

  const el=document.createElement('div');
  el.className=`bk-card s-${o.status}`;
  el.innerHTML = `
    <div class="bk-top">
      <div>
        <div class="bk-name">${esc(o.person1_name)} · ${esc(o.person2_name)}</div>
        <div class="bk-svc">관계 리포트 · ${esc(cleanRelLabel(o.relationship_label))}</div>
      </div>
      <span class="bk-badge">${STATUS_LABEL[o.status]||o.status}</span>
    </div>
    ${appliedAtHtml(o)}
    <div class="bk-contact">${esc(personTag(o.person1_role, o.person1_name))} · ${esc(o.person1_phone)} · ${esc(o.person1_email)}</div>
    <div class="bk-contact">${esc(personTag(o.person2_role, o.person2_name))} · ${esc(o.person2_phone)} · ${esc(o.person2_email)}</div>
    <div class="bk-price">💳 <strong>${won(o.total_price)}</strong>${creditNote(o, o.total_price)}${paidTag}</div>
    ${personPrepLine(o.person1_name, o.person1_role, o.person1_has_report)}
    ${personPrepLine(o.person2_name, o.person2_role, o.person2_has_report)}
    <div class="bk-actions">
      <select class="st-sel">
        ${['pending','confirmed','completed','cancelled'].map(s=>`<option value="${s}" ${s===o.status?'selected':''}>${STATUS_LABEL[s]}</option>`).join('')}
      </select>
      <button class="mini-btn act-mail1">사람1 메일</button>
      <button class="mini-btn act-mail2">사람2 메일</button>
      <button class="mini-btn act-mail-deliver">리포트 발송 메일</button>
      ${rep1Btn}
      ${rep2Btn}
    </div>
    <div class="bk-memo">
      <textarea rows="2" placeholder="고객 메모…">${esc(o.memo||'')}</textarea>
      <button class="mini-btn ghost act-memo" style="margin-top:6px;">메모 저장</button>
    </div>`;

  el.querySelector('.st-sel').addEventListener('change', async e=>{
    const ns=e.target.value;
    try{
      await db.updatePairReportOrder(o.id,{status:ns}); o.status=ns;
      el.className=`bk-card s-${o.status}`; el.querySelector('.bk-badge').textContent=STATUS_LABEL[o.status];
      if(ns==='confirmed'){                             // 확정 시 두 사람에게 확정 안내메일 자동 작성
        const w1 = window.open(buildPairReportMail(o,1,'confirmed'), '_blank');
        const w2 = window.open(buildPairReportMail(o,2,'confirmed'), '_blank');
        if(!w1 || !w2) alert('확정 안내 메일 작성창 일부가 팝업 차단되었습니다. 팝업을 허용한 뒤 "사람1 메일"·"사람2 메일" 버튼으로 각각 다시 열 수 있습니다.');
      }
      renderPairReportOrders();
    }catch(err){ alert('상태 변경 실패'); console.error(err); }
  });
  el.querySelector('.act-memo').addEventListener('click', async ()=>{
    const v=el.querySelector('textarea').value;
    try{ await db.updatePairReportOrder(o.id,{memo:v}); o.memo=v; flash(el.querySelector('.act-memo'),'저장됨'); }
    catch(err){ alert('메모 저장 실패'); console.error(err); }
  });
  el.querySelector('.act-mail1').addEventListener('click', ()=>{
    const w = window.open(buildPairReportMail(o,1), '_blank');
    if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
  });
  el.querySelector('.act-mail2').addEventListener('click', ()=>{
    const w = window.open(buildPairReportMail(o,2), '_blank');
    if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
  });
  el.querySelector('.act-mail-deliver').addEventListener('click', ()=>{
    const w1 = window.open(buildPairReportMail(o,1,'delivery'), '_blank');
    const w2 = window.open(buildPairReportMail(o,2,'delivery'), '_blank');
    if(!w1 || !w2) alert('리포트 발송 메일 작성창 일부가 팝업 차단되었습니다. 팝업을 허용한 뒤 다시 눌러 주세요.');
  });
  const rep1El = el.querySelector('.act-report1');
  if(rep1El) rep1El.addEventListener('click', async ()=>{
    rep1El.disabled=true; const t=rep1El.textContent; rep1El.textContent='여는 중…';
    try{ const url = await db.reportSignedUrl(o.person1_report_path); window.open(url,'_blank'); }
    catch(e){ alert('결과지를 열 수 없습니다. Storage 설정을 확인해 주세요.'); console.error(e); }
    finally{ rep1El.disabled=false; rep1El.textContent=t; }
  });
  const rep2El = el.querySelector('.act-report2');
  if(rep2El) rep2El.addEventListener('click', async ()=>{
    rep2El.disabled=true; const t=rep2El.textContent; rep2El.textContent='여는 중…';
    try{ const url = await db.reportSignedUrl(o.person2_report_path); window.open(url,'_blank'); }
    catch(e){ alert('결과지를 열 수 없습니다. Storage 설정을 확인해 주세요.'); console.error(e); }
    finally{ rep2El.disabled=false; rep2El.textContent=t; }
  });
  return el;
}

/* 관계 리포트 접수 메일(Gmail compose) — 두 사람에게 각각 보낸다 */
function buildPairReportMail(o, personNum, type='received'){
  const confirmed = type==='confirmed';
  const isP1 = personNum===1;
  const name = isP1 ? o.person1_name : o.person2_name;
  const email = isP1 ? o.person1_email : o.person2_email;
  const role = isP1 ? o.person1_role : o.person2_role;
  const hasReport = isP1 ? o.person1_has_report : o.person2_has_report;
  const otherName = isP1 ? o.person2_name : o.person1_name;
  if(type==='delivery'){                                // 완성된 관계 리포트 발송 안내 메일
    const dLines = [
      `안녕하세요, ${name} 님.`,
      `${otherName} 님과 함께 신청하신 관계 리포트가 완성되어 보내드립니다. 첨부된 파일을 확인해 주세요.`,
      ``,
      ...relRoleLines(o, role),
      ``,
      `두 분의 강점이 서로 어떻게 부딪히고 보완되는지 담았습니다. 읽다가 궁금한 점이 있으면 이 메일로 편하게 회신해 주세요.`,
      ``,
      `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
      `MIRA HUVE`
    ];
    return 'https://mail.google.com/mail/?view=cm&fs=1'
      + '&to=' + encodeURIComponent(email)
      + '&su=' + encodeURIComponent(`[MIRA HUVE] 관계 리포트가 완성되었습니다`)
      + '&body=' + encodeURIComponent(dLines.join('\n'));
  }
  const subject = confirmed
    ? `[MIRA HUVE] 관계 리포트 신청이 확정되었습니다`
    : `[MIRA HUVE] 관계 리포트 신청이 접수되었습니다`;
  const secondLine = confirmed
    ? `${otherName} 님과 함께 신청하신 관계 리포트가 확정되었습니다.`
    : `${otherName} 님과 함께 신청하신 관계 리포트가 접수되었습니다.`;
  const guide = hasReport
    ? [ `보내주신 강점 진단(갤럽 CliftonStrengths 34개 전체) 결과지를 잘 받았습니다.` ]
    : [ `리포트 생성을 위해 갤럽에서 강점 진단(CliftonStrengths) 테스트 코드를 발급해 드렸습니다.`,
        `아래 갤럽 강점 사이트에 접속하신 뒤, 발급받으신 코드를 입력해 진단을 진행해 주세요.`,
        ``,
        `갤럽 강점 사이트 · https://my.gallup.com`,
        `액세스 코드 · {발급받은 코드 입력}`,
        `` ];
  const lines = [
    `안녕하세요, ${name} 님.`,
    secondLine,
    ``,
    ...relRoleLines(o, role),
    ``,
    ...guide,
    `두 분의 결과가 모두 준비되면, 강점이 서로 어떻게 부딪히고 보완되는지 담은 리포트를 만들어 보내드립니다.`,
    ``,
    `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
    `MIRA HUVE`
  ];
  return 'https://mail.google.com/mail/?view=cm&fs=1'
    + '&to=' + encodeURIComponent(email)
    + '&su=' + encodeURIComponent(subject)
    + '&body=' + encodeURIComponent(lines.join('\n'));
}

/* 고객 이력 */
async function showHistory(email,name){
  $('#historyTitle').textContent = `${name} 님의 예약 이력`;
  const body=$('#historyBody'); body.innerHTML='<p class="muted">불러오는 중…</p>';
  $('#historyModal').hidden=false;
  try{
    const rows = await db.customerHistory(email);
    if(!rows.length){ body.innerHTML='<p class="muted">이력이 없습니다.</p>'; return; }
    body.innerHTML = rows.map(r=>{
      const dow=DOW[parseDate(r.booking_date).getDay()];
      return `<div class="hist-item">
        <div class="hist-when">${r.booking_date} (${dow}) ${r.booking_time} · ${STATUS_LABEL[r.status]||r.status}</div>
        <div class="hist-meta">${esc(r.service_label)} · ${r.duration_min}분${r.purpose?' · '+esc(r.purpose):''}</div>
      </div>`;
    }).join('');
  }catch(e){ body.innerHTML='<p class="muted">불러오기 실패.</p>'; console.error(e); }
}

/* =========================================================
   시간 차단 — 달력 → 날짜 선택 → 시간 선택
   ========================================================= */
const BLOCK_TIMES = (()=>{ const a=[]; for(let h=9;h<=20;h++){ a.push(`${String(h).padStart(2,'0')}:00`); if(h<20) a.push(`${String(h).padStart(2,'0')}:30`); } return a; })();
let calY, calM, selDate=null, allBlocks=[];

function shiftMonth(d){ calM+=d; if(calM<0){calM=11;calY--;} else if(calM>11){calM=0;calY++;} renderCalendar(); }

async function loadBlocks(){
  const list=$('#blockList');
  if(!CONFIGURED){ list.innerHTML='<p class="muted">Supabase 키 입력 후 이용할 수 있습니다.</p>'; $('#calGrid').innerHTML=''; return; }
  if(calY===undefined){ const n=new Date(); calY=n.getFullYear(); calM=n.getMonth(); }
  try{ allBlocks = await db.listBlocks(); }catch(e){ allBlocks=[]; console.error(e); }
  renderCalendar();
  if(selDate) renderDayPanel();
  renderBlockList();
}

const blocksForDate = date => allBlocks.filter(b=> b.block_date===date);
const isFullDay = date => blocksForDate(date).some(b=> !b.block_time);

function renderCalendar(){
  $('#calLabel').textContent = `${calY}년 ${calM+1}월`;
  const grid=$('#calGrid'); grid.innerHTML='';
  ['일','월','화','수','목','금','토'].forEach(d=>{ const h=document.createElement('div'); h.className='cal-dow'; h.textContent=d; grid.appendChild(h); });
  const first=new Date(calY,calM,1).getDay(), days=new Date(calY,calM+1,0).getDate();
  const today=new Date(); today.setHours(0,0,0,0);
  for(let i=0;i<first;i++){ const e=document.createElement('div'); e.className='cal-cell empty'; grid.appendChild(e); }
  for(let d=1;d<=days;d++){
    const dt=new Date(calY,calM,d), ds=dateStr(dt), dow=dt.getDay();
    const cell=document.createElement('div');
    cell.className='cal-cell'+(dow===0?' sun':dow===6?' sat':'');
    if(dt<today) cell.classList.add('past');
    if(dt.getTime()===today.getTime()) cell.classList.add('today');
    if(ds===selDate) cell.classList.add('sel');
    if(isFullDay(ds)) cell.classList.add('fullblock');
    cell.innerHTML=`${d}`+(blocksForDate(ds).length?'<span class="cal-dot"></span>':'');
    if(dt>=today) cell.addEventListener('click', ()=> selectDay(ds));
    grid.appendChild(cell);
  }
}

function selectDay(ds){ selDate=ds; renderCalendar(); renderDayPanel(); }

async function renderDayPanel(){
  const panel=$('#blockDay'); panel.hidden=false;
  const dt=parseDate(selDate);
  $('#blockDayLabel').textContent = `${selDate} (${DOW[dt.getDay()]}) 차단 설정`;
  const full=isFullDay(selDate);
  const fbtn=$('#fullDayBtn'); fbtn.textContent= full?'종일 차단 해제':'종일 차단'; fbtn.classList.toggle('on', full);

  const grid=$('#timeGrid'); grid.innerHTML='<span class="muted" style="font-size:13px;">시간 불러오는 중…</span>';
  let booked=[]; try{ booked=await db.bookingsOnDate(selDate); }catch(e){}
  const blockedTimes=new Set(blocksForDate(selDate).filter(b=>b.block_time).map(b=>b.block_time));
  grid.innerHTML=''; grid.classList.toggle('disabled', full);
  BLOCK_TIMES.forEach(t=>{
    const m=toMin(t);
    const isBooked=booked.some(bk=>{ const s=toMin(bk.booking_time); return m>=s && m<s+(bk.duration_min||60); });
    const isBlocked=blockedTimes.has(t);
    const chip=document.createElement('button'); chip.type='button';
    chip.className='tchip'+(isBlocked?' blocked':'')+(isBooked&&!isBlocked?' booked':'');
    chip.textContent=t;
    if(isBooked && !isBlocked){ chip.disabled=true; chip.title='예약 있음'; }
    else chip.addEventListener('click', ()=> toggleTime(selDate,t,isBlocked));
    grid.appendChild(chip);
  });
}

async function toggleTime(date,time,isBlocked){
  try{
    if(isBlocked){ const row=blocksForDate(date).find(b=>b.block_time===time); if(row) await db.removeBlock(row.id); }
    else { await db.addBlock({ block_date:date, block_time:time, reason:$('#blkReason').value.trim()||null }); }
    await loadBlocks();
  }catch(e){ alert('차단 변경 실패'); console.error(e); }
}

async function toggleFullDay(){
  if(!selDate){ alert('날짜를 먼저 선택해 주세요.'); return; }
  try{
    if(isFullDay(selDate)){ const row=blocksForDate(selDate).find(b=>!b.block_time); if(row) await db.removeBlock(row.id); }
    else { await db.addBlock({ block_date:selDate, block_time:null, reason:$('#blkReason').value.trim()||null }); }
    await loadBlocks();
  }catch(e){ alert('종일 차단 변경 실패'); console.error(e); }
}

function renderBlockList(){
  const list=$('#blockList');
  if(!allBlocks.length){ list.innerHTML='<p class="muted">차단된 시간이 없습니다.</p>'; return; }
  list.innerHTML='<p class="muted" style="margin-bottom:8px;">전체 차단 목록</p>';
  allBlocks.forEach(r=>{
    const el=document.createElement('div'); el.className='blk-card';
    el.innerHTML=`<div><strong>${r.block_date}</strong> ${r.block_time?r.block_time:'(종일)'} ${r.reason?'· '+esc(r.reason):''}</div>
      <button class="mini-btn ghost">삭제</button>`;
    el.querySelector('button').addEventListener('click', async ()=>{
      if(!confirm('이 차단을 삭제할까요?')) return;
      try{ await db.removeBlock(r.id); await loadBlocks(); }catch(e){ alert('삭제 실패'); }
    });
    list.appendChild(el);
  });
}

/* 메일 종류: 확정이면 확정메일, 그 외엔 접수메일 */
function mailType(status){ return status==='confirmed' ? 'confirmed' : 'received'; }
function openMail(b, type){
  const w = window.open(buildMail(b, type), '_blank');
  if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
}

/* 접수/확정 메일(Gmail compose) */
function buildMail(b, type='received'){
  const dow = DOW[parseDate(b.booking_date).getDay()];
  const confirmed = type==='confirmed';
  const subject = confirmed
    ? `[MIRA HUVE] 예약이 확정되었습니다 · ${b.service_label}`
    : `[MIRA HUVE] 예약이 접수되었습니다 · ${b.service_label}`;
  const intro = confirmed
    ? `요청하신 일정으로 상담 예약이 확정되었습니다. 아래 내용을 확인해 주세요.`
    : `아래 내용으로 예약이 접수되었으며, 확정 안내는 곧 다시 메일로 전해드립니다.`;
  let guide;
  if(b.has_report){
    guide = [ `보내주신 강점 진단 결과지를 잘 받았습니다. 이 결과를 바탕으로 상담을 준비합니다.`,
              `결과지 제출 혜택으로 상담비 40% 할인이 적용되었습니다.` ];
  } else {
    guide = confirmed
      ? [ `상담 전까지 강점 진단(갤럽 CliftonStrengths)을 완료해 주세요.`,
          `갤럽에서 발급한 테스트 코드를 아래 사이트에 입력해 진단을 진행하시면 됩니다.`,
          ``,
          `갤럽 강점 사이트 · https://my.gallup.com`,
          `액세스 코드 · {발급받은 코드 입력}`,
          ``,
          `테스트는 30~40분 방해받지 않는 시간이 필요합니다. 결과 리포트를 바탕으로 상담을 준비합니다.` ]
      : [ `상담 진행을 위해 갤럽에서 강점 진단(CliftonStrengths) 테스트 코드를 발급해 드렸습니다.`,
          `아래 갤럽 강점 사이트에 접속하신 뒤, 발급받으신 코드를 입력해 진단을 진행해 주세요.`,
          ``,
          `갤럽 강점 사이트 · https://my.gallup.com`,
          `액세스 코드 · {발급받은 코드 입력}`,
          ``,
          `테스트는 30~40분 방해받지 않는 시간이 필요합니다. 결과 리포트를 바탕으로 상담을 준비합니다.` ];
  }
  const costLine = (b.discount_rate > 0)
    ? `비용 · ${won(b.final_price)} (정가 ${won(b.base_price)}에서 40% 할인 적용)`
    : `비용 · ${b.final_price!=null||b.base_price!=null ? won(b.final_price!=null?b.final_price:b.base_price) : '상담 후 안내'}`
    + (b.credit_amount > 0 ? ` · 적립금 ${won(b.credit_amount)} 사용 → 결제 ${won((b.final_price||0) - b.credit_amount)}` : '');
  // 코드포함(테스트) 고객에게만 24시간 전 테스트 미완료 자동취소 안내
  const cancelNote = b.has_report
    ? `변경 또는 취소는 상담 24시간 전까지 가능합니다.`
    : `상담 24시간 전까지 테스트를 마치지 않으면 상담은 취소됩니다. 변경 또는 취소도 상담 24시간 전까지 가능합니다.`;
  const lines = [
    `안녕하세요, ${b.customer_name} 님.`,
    intro,
    ``,
    `예약 서비스 · ${b.service_label} (${b.duration_min}분)`,
    `예약 일시 · ${b.booking_date} (${dow}) ${b.booking_time}`,
    `진행 장소 · {대면 주소 또는 화상 링크}`,
    costLine,
    ``,
    ...guide,
    cancelNote,
    ``,
    `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
    `MIRA HUVE`
  ];
  return 'https://mail.google.com/mail/?view=cm&fs=1'
    + '&to=' + encodeURIComponent(b.customer_email)
    + '&su=' + encodeURIComponent(subject)
    + '&body=' + encodeURIComponent(lines.join('\n'));
}


/* =========================================================
   고강해 · 이야기 접수 폼 (story-apply.html)

   강점 결과지 확보 경로가 셋이고, 그에 따라 저장 방식이 갈린다.
     has_report : 파일을 올리고 anon 이 바로 INSERT           (결제 없음)
     paid       : 50,000원 결제 후 verify-payment 가 INSERT   (RLS가 anon의 'paid' 저장을 막는다)
     free_draw  : 결과지 없이 anon 이 바로 INSERT            (매달 2명 무료 추첨 대상)
   ========================================================= */
const STORY_SUBMIT_LABEL_FREE = '이야기 보내기';
const STORY_SUBMIT_LABEL_PAID = '결제하고 보내기';
const STORY_MIN_LEN = 100;                 // 강점으로 읽어내려면 최소한의 서술이 필요하다
const STORY_CODE_PRICE = 50000;            // 강점 진단 코드 — verify-payment 의 STORY_CODE_PRICE 와 같아야 한다
const SITE_BASE = 'https://mirahuve.com';  // 메일에 담는 업로드 링크는 항상 실제 도메인으로
let storyEntry = null;                     // has_report | paid | free_draw

function storySubmitLabel(){ return storyEntry === 'paid' ? STORY_SUBMIT_LABEL_PAID : STORY_SUBMIT_LABEL_FREE; }

function initStoryForm(){
  $$('#strengthPick .spick').forEach(b=> b.addEventListener('click', ()=>{
    $$('#strengthPick .spick').forEach(x=>x.classList.remove('active'));
    b.classList.add('active');
    storyEntry = b.dataset.entry;
    $('#stReportWrap').hidden = storyEntry !== 'has_report';
    $('#stPaidWrap').hidden   = storyEntry !== 'paid';
    $('#stDrawWrap').hidden   = storyEntry !== 'free_draw';
    if(storyEntry !== 'has_report') $('#stReportFile').value = '';
    $('#storySubmitBtn').textContent = storySubmitLabel();
  }));

  const ta = $('#stStory'), cnt = $('#storyCount');
  const syncCount = ()=> cnt.textContent = `${ta.value.length} / 3000자`;
  ta.addEventListener('input', syncCount); syncCount();

  // 이야기 철회 안내 메일 — 주소를 평문으로 두지 않는다(다른 화면과 동일한 방식)
  const wd = $('#withdrawMail');
  if(wd) wd.href = 'mailto:mira@mirahuve.com?subject=' + encodeURIComponent('[고강해] 사연 삭제 요청');

  $('#storyForm').addEventListener('submit', submitStory);
  $('#storySubmitBtn').textContent = storySubmitLabel();
}

async function submitStory(ev){
  ev.preventDefault();
  const msg = $('#storyFormMsg'); msg.className='form-msg'; msg.textContent='';

  const nickname = $('#stNickname').value.trim();
  const email    = $('#stEmail').value.trim();
  const story    = $('#stStory').value.trim();
  const question = $('#stQuestion').value.trim();

  if(story.length < STORY_MIN_LEN)
    return fail(msg,`이야기를 조금만 더 적어주세요. ${STORY_MIN_LEN}자 이상이면 강점으로 읽어드리기 좋습니다. (현재 ${story.length}자)`);
  if(!question)           return fail(msg,'가장 듣고 싶은 질문 한 가지를 적어주세요.');
  if(!nickname || !email) return fail(msg,'영상에서 불릴 호칭과 이메일을 입력해 주세요.');
  if(!storyEntry)         return fail(msg,'강점 결과지 여부를 골라주세요.');
  if(!$('#stConsentBroadcast').checked)
    return fail(msg,'이야기를 가명으로 소개하는 데 동의해 주셔야 접수할 수 있습니다.');
  if(!$('#stConsentPrivacy').checked)
    return fail(msg,'개인정보 수집·이용에 동의해 주셔야 접수할 수 있습니다.');

  const file = $('#stReportFile').files[0] || null;
  if(storyEntry === 'has_report' && !file)
    return fail(msg,'강점 진단 결과지를 올려주세요.');

  const payName  = $('#stName').value.trim();
  const payPhone = $('#stPhone').value.trim();
  if(storyEntry === 'paid' && (!payName || !payPhone))
    return fail(msg,'결제를 위해 이름과 연락처를 입력해 주세요.');

  const row = {
    nickname,
    contact_email: email,
    story,
    question,
    age_band: $('#stAge').value || null,
    job_band: $('#stJob').value.trim() || null,
    entry_type: storyEntry,
    has_report: storyEntry === 'has_report',
    report_stage: storyEntry === 'has_report' ? 'ready' : 'none',
    consent_broadcast: true,
    consent_privacy: true,
    consent_research: $('#stConsentResearch').checked,
    consent_marketing: $('#stConsentMarketing').checked,
    status: 'received'
  };

  const btn = $('#storySubmitBtn'); btn.disabled = true; btn.textContent = '접수 중…';
  try{
    if(storyEntry === 'has_report'){
      btn.textContent = '결과지 업로드 중…';
      try{ row.report_path = await db.uploadReport(file); }
      catch(ue){ btn.disabled=false; btn.textContent=storySubmitLabel(); return fail(msg, uploadErrText(ue)); }
      row.report_uploaded_at = new Date().toISOString();
      btn.textContent = '접수 중…';
      await db.createStorySubmission(row);
    }
    else if(storyEntry === 'paid'){
      row.applicant_name  = payName;
      row.applicant_phone = payPhone;
      row.pay_method = selectedPayMethod;
      btn.textContent = '결제 진행 중…';
      stashPendingOrder('story', row);          // 모바일 리다이렉트 복귀용
      try{
        const pay = await requestPortonePayment({
          amount: STORY_CODE_PRICE, orderName: '미라휴브 강점 진단 코드',
          customer: { name: payName, phone: payPhone, email }
        });
        row.payment_id = pay.paymentId;
      }catch(pe){
        clearPendingOrder();
        btn.disabled=false; btn.textContent=storySubmitLabel();
        if(pe.message==='CHANNEL_NOT_SET' || pe.message==='PORTONE_SDK_MISSING')
          return fail(msg,'결제 설정이 아직 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
        return fail(msg,'결제가 취소되었거나 완료되지 않았습니다. 다시 시도해 주세요.');
      }
      btn.textContent = '결제 확인 중…';
      await verifyAndSave('story', row);
      clearPendingOrder();
    }
    else {
      await db.createStorySubmission(row);      // free_draw
    }

    const entry = storyEntry;
    const okText = storyStatusText(entry);
    msg.className='form-msg ok';
    msg.textContent = okText;
    showStoryOffer(entry, storyHandoffFrom(entry, row));
    resetStoryForm();
  }catch(err){
    if(err && err.message==='NOT_CONFIGURED') fail(msg,'접수 설정이 아직 완료되지 않았습니다. 잠시 후 다시 시도해 주세요.');
    else if(storyEntry==='paid') fail(msg,'결제는 완료되었지만 접수 저장 중 오류가 발생했습니다. 010-5205-5870 또는 mira@mirahuve.com으로 연락 주시면 바로 도와드리겠습니다.');
    else { fail(msg,'접수 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.'); console.error(err); }
    console.error(err);
  }finally{ btn.disabled=false; btn.textContent=storySubmitLabel(); }
}

/* 접수 경로별 완료 안내 — 다음에 무엇이 일어나는지를 알려준다 */
function storyStatusText(entry){
  if(entry === 'has_report')
    return '이야기와 결과지를 잘 받았습니다. 읽어보고 영상으로 다루게 되면 이메일로 먼저 연락드릴게요. 고맙습니다.';
  if(entry === 'paid')
    return '결제가 완료되었습니다. 강점 진단 코드와 결과지 업로드 링크를 이메일로 곧 보내드릴게요. 고맙습니다.';
  return '이야기를 잘 받았습니다. 매달 두 분께 무료 진단을 보내드리는데, 뽑히시면 이메일로 연락드릴게요. 고맙습니다.';
}

/* 접수 직후 리포트 제안 — 사연이 '내 강점이 궁금하다'는 가장 뜨거운 순간이라 여기서 다리를 놓는다.
   화면 안내일 뿐 광고 전송이 아니므로 수신 동의와 무관하다. 경로마다 제안이 다르다.
     has_report : 올린 결과지로 바로 — 40,000원(결과지 보유가)
     paid       : 코드 값을 빼고 리포트만 — 30,000원
     free_draw  : 추첨을 기다리지 않고 코드+리포트 — 80,000원 */
const STORY_OFFERS = {
  has_report: { title:'선정과 별개로, 지금 바로 읽어드릴 수 있어요',
    body:'올려주신 결과지로 나만의 강점 리포트를 만들어 드립니다. 파일을 다시 올리실 필요 없이, 결과지 보유 할인가로 받아보세요.',
    orig: REPORT_BASE_PRICE_ORIG, price: REPORT_BASE_PRICE_WITH_REPORT },
  paid:       { title:'진단을 마치면, 리포트까지 받아보세요',
    body:'방금 결제하신 진단 코드 값을 빼고 리포트만 더하실 수 있어요. 진단 결과지를 올려주시면 다음날 리포트를 보내드립니다.',
    orig: REPORT_BASE_PRICE, price: REPORT_STORY_UPGRADE_PRICE },
  free_draw:  { title:'추첨을 기다리지 않고 바로 알아보기',
    body:'진단 코드와 강점 리포트를 함께 받아보세요. 남겨주신 이야기는 추첨과 영상 선정 대상에 그대로 남아 있고, 나중에 추첨에 뽑히시면 진단 코드 값 50,000원을 적립금으로 드려요.',
    orig: REPORT_BASE_PRICE_ORIG, price: REPORT_BASE_PRICE }
};

function storyHandoffFrom(entry, row){
  return {
    entry,
    email: row.contact_email,
    name:  row.applicant_name  || '',
    phone: row.applicant_phone || '',
    report_path: entry === 'has_report' ? row.report_path : undefined,
    story_payment_id: entry === 'paid' ? row.payment_id : undefined
  };
}

function showStoryOffer(entry, handoff){
  const o = STORY_OFFERS[entry];
  if(!o){ showNotice(storyStatusText(entry)); return; }
  stashStoryHandoff(handoff);
  let m = $('#storyOfferModal');
  if(!m){
    m = document.createElement('div');
    m.className = 'modal';
    m.id = 'storyOfferModal';
    m.innerHTML = `<div class="modal-box notice-box offer-box" role="dialog" aria-modal="true" aria-labelledby="offerTitle">
        <p class="offer-thanks" id="offerThanks"></p>
        <div class="offer-card">
          <div class="offer-eyebrow">MIRA HUVE STRENGTH REPORT</div>
          <h3 id="offerTitle"></h3>
          <p id="offerBody"></p>
          <div class="offer-price"><s id="offerOrig"></s> <strong id="offerPrice"></strong></div>
          <a class="btn-primary full" id="offerGo" href="report-apply.html?from=story">내 강점 리포트 받기</a>
        </div>
        <button type="button" class="offer-skip" id="offerSkip">괜찮아요, 다음에 할게요</button>
      </div>`;
    document.body.appendChild(m);
    const skip = ()=>{ clearStoryHandoff(); m.hidden = true; location.href = 'index.html'; };
    m.querySelector('#offerSkip').addEventListener('click', skip);
    m.addEventListener('click', e=>{ if(e.target === m) skip(); });
  }
  m.querySelector('#offerThanks').textContent = storyStatusText(entry);
  m.querySelector('#offerTitle').textContent  = o.title;
  m.querySelector('#offerBody').textContent   = o.body;
  m.querySelector('#offerOrig').textContent   = won(o.orig);
  m.querySelector('#offerPrice').textContent  = won(o.price);
  m.hidden = false;
  m.querySelector('#offerGo').focus({ focusVisible:false });
}

function resetStoryForm(){
  $('#storyForm').reset();
  storyEntry = null;
  $$('#strengthPick .spick').forEach(x=>x.classList.remove('active'));
  $('#stReportWrap').hidden = true;
  $('#stPaidWrap').hidden   = true;
  $('#stDrawWrap').hidden   = true;
  $('#storyCount').textContent = '0 / 3000자';
  $('#storySubmitBtn').textContent = storySubmitLabel();
}

/* =========================================================
   고강해 · 결과지 재업로드 (story-upload.html)
   진단 코드를 받아 테스트를 마친 뒤, 메일의 개인 링크로 돌아와 파일만 올린다.
   anon 은 story_submissions 를 읽지도 수정하지도 못하므로 토큰 RPC 두 개로만 동작한다.
   ========================================================= */
let uploadToken = null;

async function initStoryUpload(){
  const hm = $('#helpMail');
  if(hm) hm.href = 'mailto:mira@mirahuve.com?subject=' + encodeURIComponent('[고강해] 결과지 업로드 링크 문의');

  uploadToken = new URLSearchParams(location.search).get('t');
  const show = id => { ['upLoading','upInvalid','upAlready','upSuccess'].forEach(x=> $('#'+x).hidden = true); if(id) $('#'+id).hidden = false; };

  if(!uploadToken || !CONFIGURED){ show('upInvalid'); return; }
  try{
    const info = await db.storyByToken(uploadToken);
    if(!info){ show('upInvalid'); return; }
    show(info.report_stage === 'ready' ? 'upAlready' : null);
    $('#upGreeting').textContent = `${info.nickname} 님, 강점 진단을 마치셨군요. 결과지 파일을 올려주세요.`;
    $('#uploadForm').hidden = false;
    $('#uploadForm').addEventListener('submit', submitStoryUpload);
  }catch(e){ console.error(e); show('upInvalid'); }
}

async function submitStoryUpload(ev){
  ev.preventDefault();
  const msg = $('#upFormMsg'); msg.className='form-msg'; msg.textContent='';
  const file = $('#upFile').files[0] || null;
  if(!file) return fail(msg,'결과지 파일을 선택해 주세요.');

  const btn = $('#upSubmitBtn'); btn.disabled = true; btn.textContent='올리는 중…';
  try{
    const path = await db.uploadReport(file);
    const ok = await db.attachStoryReport(uploadToken, path);
    if(!ok){ btn.disabled=false; btn.textContent='결과지 올리기'; return fail(msg,'링크가 올바르지 않습니다. 메일로 보내드린 주소를 다시 확인해 주세요.'); }
    $('#uploadForm').hidden = true;
    $('#upAlready').hidden = true;
    $('#upSuccess').hidden = false;
    $('#upSuccess').scrollIntoView({ block:'center' });
  }catch(e){
    fail(msg, uploadErrText(e));
    btn.disabled=false; btn.textContent='결과지 올리기';
  }
}

/* =========================================================
   고강해 · 사연 관리 (어드민)
   ========================================================= */
const STORY_STATUS_LABEL = { received:'접수', shortlisted:'후보', selected:'채택', aired:'공개완료', declined:'반려' };
const STORY_STAGE_LABEL  = { none:'결과지 없음', paid:'결제완료 · 코드 대기', code_sent:'코드 발송함', ready:'결과지 도착' };
const STORY_ENTRY_LABEL  = { has_report:'결과지 보유', paid:'진단 구매', free_draw:'무료 추첨 대기' };
let allStorySubmissions = [];
let storyPaidEmails = new Set();
let allCredits = [];
let currentStoryFilter = 'all';

/* SC 번호 — 접수 순서가 아니라 '채택 순서' 연번이다. 이미 쓰인 번호의 최대값+1을 제안한다. */
function parseEpisodeNo(v){
  const m = String(v||'').trim().match(/^SC\s*0*(\d{1,3})$/i);
  return m ? parseInt(m[1],10) : null;
}
function normalizeEpisodeNo(v){                            // "3" · "sc3" · "SC03" 을 모두 SC03 으로
  const raw = String(v||'').trim();
  if(!raw) return null;
  const m = raw.match(/^(?:SC)?\s*0*(\d{1,3})$/i);
  return m ? 'SC'+String(parseInt(m[1],10)).padStart(2,'0') : raw;
}
function nextStoryEpisodeNo(){
  const max = allStorySubmissions.reduce((m,s)=> Math.max(m, parseEpisodeNo(s.episode_no)||0), 0);
  return 'SC'+String(max+1).padStart(2,'0');
}
function episodeNoOwner(no, exceptId){                     // 같은 번호를 이미 쓰고 있는 다른 사연
  return allStorySubmissions.find(s=> s.id!==exceptId && normalizeEpisodeNo(s.episode_no)===no);
}

async function loadStorySubmissions(){
  const list=$('#storyList'); list.innerHTML='<p class="muted">불러오는 중…</p>';
  if(!CONFIGURED){ list.innerHTML='<p class="muted">Supabase 키 입력 후 이용할 수 있습니다.</p>'; return; }
  try{
    [allStorySubmissions, storyPaidEmails, allCredits] = await Promise.all([
      db.listStorySubmissions(),
      db.paidOrderEmails().catch(()=> new Set()),
      db.listCredits().catch(()=> [])
    ]);
    renderStorySubmissions();
  }
  catch(e){ list.innerHTML='<p class="muted">불러오기 실패. 테이블/키 설정을 확인해 주세요.</p>'; console.error(e); }
}

function renderStorySubmissions(){
  const list=$('#storyList');
  let rows = allStorySubmissions;
  if(currentStoryFilter === 'draw')                       // 이번 달 무료 추첨 후보
    rows = rows.filter(s=> s.entry_type==='free_draw' && !s.draw_won_at && s.report_stage==='none' && s.status!=='declined');
  else if(currentStoryFilter !== 'all')
    rows = rows.filter(s=> s.status===currentStoryFilter);
  if(!rows.length){ list.innerHTML='<p class="muted">해당하는 사연이 없습니다.</p>'; return; }
  list.innerHTML='';
  rows.forEach(s=> list.appendChild(storySubmissionCard(s)));
}

/* 사연 한 건을 브레인 세션에 붙여넣기 좋은 평문으로 만든다 — 신원 정보는 넣지 않는다 */
function storyPlainText(s){
  return [
    `[고강해 사연]`,
    `호칭 : ${s.nickname||''}`,
    `맥락 : ${[s.age_band, s.job_band].filter(Boolean).join(' · ') || '미기재'}`,
    `결과지 : ${s.report_stage==='ready' ? '있음' : STORY_STAGE_LABEL[s.report_stage]||s.report_stage}`,
    `연구 축적 동의 : ${s.consent_research ? '예' : '아니오'}`,
    `광고 수신 동의 : ${s.consent_marketing ? '예' : '아니오'}`,
    ``,
    `듣고 싶은 질문 : ${s.question||''}`,
    ``,
    `이야기 :`,
    s.story||''
  ].join('\n');
}

function storyUploadLink(s){ return `${SITE_BASE}/story-upload.html?t=${s.upload_token}`; }

function storySubmissionCard(s){
  const ctx = [s.age_band, s.job_band].filter(Boolean).join(' · ');
  const stage = s.report_stage || 'none';
  const stageLine = stage==='ready'
    ? `<div class="bk-prep ok">📎 결과지 도착</div>`
    : `<div class="bk-prep wait">· ${STORY_STAGE_LABEL[stage]||stage}</div>`;
  const researchLine = s.consent_research
    ? `<div class="bk-prep ok">🗄 연구 축적 동의 — 위키 인제스트 가능</div>`
    : `<div class="bk-prep wait">🗄 연구 축적 미동의 — 위키에 넣지 않는다</div>`;
  const marketingLine = s.consent_marketing
    ? `<div class="bk-prep ok">📮 광고성 정보 수신 동의 — 리포트 안내 메일 가능</div>` : '';
  const paidLine = s.payment_status==='paid'
    ? `<div class="bk-price">💳 <strong>${won(s.price||STORY_CODE_PRICE)}</strong> · <span style="color:#1a7a4a;font-weight:600;">결제완료</span>${s.applicant_name ? ' · '+esc(s.applicant_name)+(s.applicant_phone ? ' · '+esc(s.applicant_phone) : '') : ''}</div>`
    : '';
  const drawLine = s.draw_won_at ? `<div class="bk-prep ok">🎁 무료 추첨 당첨</div>` : '';
  // 무료 추첨 신청자가 기다리지 않고 리포트를 산 경우 — 당첨되면 코드 대신 적립금을 준다
  const bought = s.entry_type==='free_draw' && storyPaidEmails.has(String(s.contact_email||'').trim().toLowerCase());
  const storyCredit = allCredits.find(c=> c.story_id === s.id);
  const boughtLine = !bought ? '' : storyCredit
    ? `<div class="bk-prep ok">🎟 적립금 발급됨 · ${esc(storyCredit.code)} · ${won(storyCredit.amount)}${storyCredit.used_at ? ' · 사용함' : ''}</div>`
    : `<div class="bk-prep wait">🧾 이 이메일로 리포트를 이미 샀어요 — 당첨되면 코드 대신 적립금 ${won(STORY_CODE_PRICE)}을 드려요</div>`;
  const creditBtn = (bought && s.draw_won_at && !storyCredit) ? `<button class="mini-btn act-credit">적립금 ${won(STORY_CODE_PRICE)} 발급</button>` : '';
  const repBtn  = s.report_path ? `<button class="mini-btn ghost act-report">결과지 열기</button>` : '';
  const drawBtn = (s.entry_type==='free_draw' && !s.draw_won_at) ? `<button class="mini-btn act-draw">무료 추첨 당첨 처리</button>` : '';

  const el=document.createElement('div');
  el.className=`bk-card s-${s.status}`;
  el.innerHTML = `
    <div class="bk-top">
      <div>
        <div class="bk-name">${esc(s.nickname)}</div>
        <div class="bk-svc">고강해 · ${STORY_ENTRY_LABEL[s.entry_type]||s.entry_type||'—'}${s.episode_no ? ' · '+esc(s.episode_no) : ''}</div>
      </div>
      <span class="bk-badge">${STORY_STATUS_LABEL[s.status]||s.status}</span>
    </div>
    ${appliedAtHtml(s)}
    <div class="bk-contact">${esc(s.contact_email)}${ctx ? ' · '+esc(ctx) : ''}</div>
    <div class="bk-question">❝ ${esc(s.question)} ❞</div>
    <div class="bk-story">${esc(s.story).replace(/\n/g,'<br>')}</div>
    ${paidLine}
    ${stageLine}
    ${drawLine}
    ${boughtLine}
    ${researchLine}
    ${marketingLine}
    <div class="bk-actions">
      <select class="st-sel" title="제작 단계">
        ${['received','shortlisted','selected','aired','declined'].map(v=>`<option value="${v}" ${v===s.status?'selected':''}>${STORY_STATUS_LABEL[v]}</option>`).join('')}
      </select>
      <select class="stage-sel" title="결과지 단계">
        ${['none','paid','code_sent','ready'].map(v=>`<option value="${v}" ${v===stage?'selected':''}>${STORY_STAGE_LABEL[v]}</option>`).join('')}
      </select>
      <button class="mini-btn act-copy">사연 복사</button>
      <button class="mini-btn act-mail-code">코드 발송 메일</button>
      <button class="mini-btn ghost act-mail-select">선정 안내 메일</button>
      <button class="mini-btn ghost act-mail-thanks">접수 확인 메일</button>
      ${drawBtn}
      ${creditBtn}
      ${repBtn}
    </div>
    <div class="bk-memo">
      <input type="text" class="st-ep" placeholder="SC 번호 — 다음은 ${esc(nextStoryEpisodeNo())} (클릭하면 채워짐)" value="${esc(s.episode_no||'')}">
      <textarea rows="2" placeholder="제작 메모…">${esc(s.memo||'')}</textarea>
      <button class="mini-btn ghost act-memo" style="margin-top:6px;">메모 · 번호 저장</button>
    </div>`;

  const epEl = el.querySelector('.st-ep');
  epEl.addEventListener('focus', ()=>{                       // 빈 칸을 클릭하면 다음 번호를 채워 넣는다(저장은 버튼으로)
    if(!epEl.value.trim()){ epEl.value = nextStoryEpisodeNo(); epEl.select(); }
  });

  el.querySelector('.st-sel').addEventListener('change', async e=>{
    const ns=e.target.value;
    const patch={status:ns};
    if(ns==='selected' && !String(s.episode_no||'').trim())   // 채택하는 순간 다음 연번을 붙인다 — 비어 있을 때만, 메모칸에서 고칠 수 있다
      patch.episode_no = nextStoryEpisodeNo();
    try{
      await db.updateStorySubmission(s.id,patch); Object.assign(s,patch);
      el.className=`bk-card s-${s.status}`;
      el.querySelector('.bk-badge').textContent=STORY_STATUS_LABEL[s.status];
      if(ns==='selected'){                                   // 채택 시 선정 안내 메일 작성창을 바로 연다
        const w = window.open(buildStoryMail(s,'selected'), '_blank');
        if(!w) alert('선정 안내 메일 작성창이 팝업 차단되었습니다. 팝업을 허용한 뒤 "선정 안내 메일" 버튼으로 다시 열 수 있습니다.');
      }
      renderStorySubmissions();
    }catch(err){ alert('상태 변경 실패'); console.error(err); }
  });

  el.querySelector('.stage-sel').addEventListener('change', async e=>{
    const ns=e.target.value;
    const patch = { report_stage: ns };
    if(ns==='code_sent' && !s.code_sent_at) patch.code_sent_at = new Date().toISOString();
    try{
      await db.updateStorySubmission(s.id, patch);
      Object.assign(s, patch);
      renderStorySubmissions();
    }catch(err){ alert('결과지 단계 변경 실패'); console.error(err); }
  });

  el.querySelector('.act-copy').addEventListener('click', async ()=>{
    const btn = el.querySelector('.act-copy');
    try{ await navigator.clipboard.writeText(storyPlainText(s)); flash(btn,'복사됨'); }
    catch(e){ alert('복사에 실패했습니다. 사연 내용을 직접 선택해 복사해 주세요.'); console.error(e); }
  });

  el.querySelector('.act-memo').addEventListener('click', async ()=>{
    const memo = el.querySelector('textarea').value;
    const ep   = normalizeEpisodeNo(epEl.value);
    if(ep){
      const dup = episodeNoOwner(ep, s.id);                   // 같은 번호를 두 사연에 붙이는 사고를 막는다
      if(dup && !confirm(`${ep} 은 이미 "${dup.nickname}" 사연에 붙어 있습니다.\n그래도 같은 번호를 쓸까요?`)) return;
    }
    try{
      await db.updateStorySubmission(s.id,{memo, episode_no:ep});
      s.memo=memo; s.episode_no=ep;
      epEl.value = ep || '';
      el.querySelector('.bk-svc').textContent =
        `고강해 · ${STORY_ENTRY_LABEL[s.entry_type]||s.entry_type||'—'}${s.episode_no ? ' · '+s.episode_no : ''}`;
      flash(el.querySelector('.act-memo'),'저장됨');
    }catch(err){ alert('저장 실패'); console.error(err); }
  });

  el.querySelector('.act-mail-code').addEventListener('click', ()=>{
    const w = window.open(buildStoryMail(s,'code'), '_blank');
    if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
  });
  el.querySelector('.act-mail-select').addEventListener('click', ()=>{
    const w = window.open(buildStoryMail(s,'selected'), '_blank');
    if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
  });
  el.querySelector('.act-mail-thanks').addEventListener('click', ()=>{
    const w = window.open(buildStoryMail(s,'received'), '_blank');
    if(!w) alert('팝업이 차단되었습니다. 브라우저에서 이 사이트의 팝업을 허용하면 메일 작성창이 열립니다.');
  });

  const drawEl = el.querySelector('.act-draw');
  if(drawEl) drawEl.addEventListener('click', async ()=>{
    const boughtNow = storyPaidEmails.has(String(s.contact_email||'').trim().toLowerCase());
    if(!confirm(boughtNow
      ? `${s.nickname} 님을 이번 달 무료 진단 당첨자로 처리할까요?\n이 분은 이미 리포트를 사서 진단 코드가 필요 없어요. 처리 후 "적립금 발급" 버튼으로 ${won(STORY_CODE_PRICE)} 적립금을 보내주세요.`
      : `${s.nickname} 님을 이번 달 무료 진단 당첨자로 처리할까요?\n처리 후 "코드 발송 메일"로 코드와 업로드 링크를 보내주세요.`)) return;
    const patch = { draw_won_at: new Date().toISOString() };
    try{ await db.updateStorySubmission(s.id, patch); Object.assign(s, patch); renderStorySubmissions(); }
    catch(err){ alert('당첨 처리 실패'); console.error(err); }
  });

  const creditEl = el.querySelector('.act-credit');
  if(creditEl) creditEl.addEventListener('click', async ()=>{
    const name = s.applicant_name || s.nickname || '';
    if(!confirm(`${name} 님(${s.contact_email})께 적립금 ${won(STORY_CODE_PRICE)} 코드를 발급하고 안내 메일을 쓸까요?`)) return;
    creditEl.disabled = true;
    try{
      const c = await issueCredit({ recipient_name: name, recipient_email: s.contact_email, amount: STORY_CODE_PRICE,
        reason: '고강해 무료 추첨 당첨 — 이미 리포트를 구매해 진단 코드 대신 적립금', story_id: s.id });
      allCredits.unshift(c); renderStorySubmissions();
    }catch(err){ alert('적립금 발급 실패 — DB 설정(2026-11-29 SQL)을 확인해 주세요.'); console.error(err); creditEl.disabled = false; }
  });

  const repEl = el.querySelector('.act-report');
  if(repEl) repEl.addEventListener('click', async ()=>{
    repEl.disabled=true; const t=repEl.textContent; repEl.textContent='여는 중…';
    try{ const url = await db.reportSignedUrl(s.report_path); window.open(url,'_blank'); }
    catch(e){ alert('결과지를 열 수 없습니다. Storage 설정을 확인해 주세요.'); console.error(e); }
    finally{ repEl.disabled=false; repEl.textContent=t; }
  });

  return el;
}

/* 사연자 안내 메일(Gmail compose) — 접수 확인 / 코드 발송 / 선정 안내 */
function buildStoryMail(s, type='received'){
  const name = s.nickname || '';
  let subject, lines;

  if(type==='code'){                       // 진단 코드 + 결과지 업로드 링크
    const why = s.draw_won_at
      ? `보내주신 이야기가 이번 달 무료 강점 진단에 당첨되셨습니다. 축하드립니다!`
      : `신청해 주신 갤럽 강점 진단(CliftonStrengths) 코드를 보내드립니다.`;
    subject = '[MIRA HUVE] 강점 진단 코드와 결과지 업로드 링크입니다';
    lines = [
      `안녕하세요, ${name} 님.`,
      why,
      ``,
      `① 아래 사이트에서 코드를 입력해 진단을 진행해 주세요.`,
      `   갤럽 강점 사이트 · https://my.gallup.com`,
      `   액세스 코드 · {발급받은 코드 입력}`,
      `   (30~40분 정도 방해받지 않는 시간이 필요합니다.)`,
      ``,
      `② 진단을 마치신 뒤, 34개 전체 결과지를 아래 링크에서 올려주세요.`,
      `   ${storyUploadLink(s)}`,
      `   이야기를 다시 쓰실 필요는 없습니다 — 결과지만 올려주시면 됩니다.`,
      ``,
      `결과지가 도착하면 보내주신 이야기를 강점으로 읽어보고, 영상으로 다루게 되면 미리 연락드릴게요.`,
      ``,
      `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
      `MIRA HUVE`
    ];
  }
  else if(type==='selected'){
    subject = '[MIRA HUVE] 고강해에서 이야기를 다루게 되었습니다';
    lines = [
      `안녕하세요, ${name} 님.`,
      `보내주신 이야기를 고강해에서 다루게 되었습니다.`,
      ``,
      `영상에서는 적어주신 호칭을 가명으로 쓰고, 회사·학교·지역처럼 신원이 드러날 수 있는 내용은 바꾸거나 지웁니다.`,
      `공개 전에 소개할 내용을 미리 보여드릴 수 있으니, 원하시면 이 메일로 알려주세요.`,
      ``,
      `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
      `MIRA HUVE`
    ];
  }
  else {
    subject = '[MIRA HUVE] 고강해에 보내주신 이야기를 받았습니다';
    lines = [
      `안녕하세요, ${name} 님.`,
      `고강해에 보내주신 이야기를 잘 받았습니다.`,
      ``,
      `보내주신 이야기는 하나하나 읽고 있습니다. 다만 모든 이야기를 영상으로 만들지는 못해,`,
      `다루게 되는 경우에만 제작 전에 이 메일로 먼저 연락드립니다.`,
      ``,
      `용기 내어 이야기를 보내주셔서 고맙습니다.`,
      ``,
      `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
      `MIRA HUVE`
    ];
  }

  return 'https://mail.google.com/mail/?view=cm&fs=1'
    + '&to=' + encodeURIComponent(s.contact_email)
    + '&su=' + encodeURIComponent(subject)
    + '&body=' + encodeURIComponent(lines.join('\n'));
}

/* =========================================================
   어드민 · 적립금
   ========================================================= */
const CREDIT_CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';   // 헷갈리는 0·O·1·I 제외
function genCreditCode(){
  const b = crypto.getRandomValues(new Uint8Array(8));
  const ch = [...b].map(x=> CREDIT_CODE_CHARS[x % CREDIT_CODE_CHARS.length]).join('');
  return `MH-${ch.slice(0,4)}-${ch.slice(4)}`;
}

/* 발급 + 안내 메일 작성창 열기. 코드가 겹치면(극히 드묾) 한 번 더 만든다 */
async function issueCredit({ recipient_name, recipient_email, amount, reason, story_id }){
  let c, lastErr;
  for(let i=0; i<3 && !c; i++){
    try{ c = await db.createCredit({ code: genCreditCode(), amount, recipient_name, recipient_email, reason, story_id: story_id || null }); }
    catch(e){ lastErr = e; if(!String(e?.code||'').startsWith('23505')) break; }
  }
  if(!c) throw lastErr;
  const w = window.open(buildCreditMail(c), '_blank');
  if(!w) alert(`적립금 코드: ${c.code}\n팝업이 차단되어 메일 작성창을 열지 못했어요. 코드를 직접 안내해 주세요.`);
  return c;
}

async function issueCreditFromForm(){
  const msg = $('#ciMsg');
  const name = $('#ciName').value.trim(), email = $('#ciEmail').value.trim();
  const amount = parseInt($('#ciAmount').value, 10), reason = $('#ciReason').value.trim();
  if(!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){ msg.textContent = '이메일을 확인해 주세요.'; return; }
  if(!(amount >= 1000)){ msg.textContent = '금액은 1,000원 이상이어야 해요.'; return; }
  if(!confirm(`${name||email} 님께 적립금 ${won(amount)} 코드를 발급할까요?`)) return;
  const btn = $('#ciIssue'); btn.disabled = true; msg.textContent = '발급 중…';
  try{
    const c = await issueCredit({ recipient_name: name, recipient_email: email, amount, reason });
    msg.textContent = `발급했어요: ${c.code}`;
    ['#ciName','#ciEmail','#ciReason'].forEach(s=> $(s).value=''); $('#ciAmount').value = 50000;
    loadCredits();
  }catch(e){ console.error(e); msg.textContent = '발급 실패 — DB 설정(2026-11-29 SQL)을 확인해 주세요.'; }
  finally{ btn.disabled = false; }
}

async function loadCredits(){
  const list = $('#creditList'); list.innerHTML = '<p class="muted">불러오는 중…</p>';
  try{ allCredits = await db.listCredits(); }
  catch(e){ list.innerHTML = '<p class="muted">불러오기 실패 — DB 설정(2026-11-29 SQL)을 확인해 주세요.</p>'; console.error(e); return; }
  if(!allCredits.length){ list.innerHTML = '<p class="muted">발급한 적립금이 없습니다.</p>'; return; }
  list.innerHTML = '';
  allCredits.forEach(c=> list.appendChild(creditCard(c)));
}

function creditStatus(c){
  if(c.used_at) return { label:'사용함', cls:'completed' };
  if(new Date(c.expires_at).getTime() <= Date.now()) return { label:'만료', cls:'cancelled' };
  return { label:'미사용', cls:'confirmed' };
}

function creditCard(c){
  const st = creditStatus(c);
  const el = document.createElement('div');
  el.className = `bk-card s-${st.cls}`;
  el.innerHTML = `
    <div class="bk-top">
      <div>
        <div class="bk-name">${esc(c.code)}</div>
        <div class="bk-svc">${won(c.amount)} · ${esc(c.recipient_name||'')} ${esc(c.recipient_email||'')}</div>
      </div>
      <span class="bk-badge">${st.label}</span>
    </div>
    <div class="bk-contact">발급 ${String(c.issued_at).slice(0,10)} · 사용기한 ${String(c.expires_at).slice(0,10)}${c.used_at ? ' · 사용 '+String(c.used_at).slice(0,10)+' ('+esc(c.used_kind||'')+')' : ''}</div>
    ${c.reason ? `<div class="bk-question">${esc(c.reason)}</div>` : ''}
    <div class="bk-actions">
      <button class="mini-btn ghost act-copy">코드 복사</button>
      ${c.used_at ? '' : '<button class="mini-btn ghost act-mail">안내 메일 다시 쓰기</button>'}
    </div>`;
  el.querySelector('.act-copy').addEventListener('click', e=>{ navigator.clipboard?.writeText(c.code); flash(e.target,'복사됨'); });
  el.querySelector('.act-mail')?.addEventListener('click', ()=>{ window.open(buildCreditMail(c), '_blank'); });
  return el;
}

function buildCreditMail(c){
  const name = c.recipient_name || '';
  const fromStory = !!c.story_id;
  const subject = fromStory
    ? '[MIRA HUVE] 고강해 무료 추첨에 당첨되셨어요 — 적립금을 보내드립니다'
    : '[MIRA HUVE] 적립금 코드를 보내드립니다';
  const lines = [
    `안녕하세요, ${name} 님.`,
    fromStory
      ? `보내주신 이야기가 이번 달 고강해 무료 강점 진단에 당첨되셨습니다. 축하드립니다!`
      : `미라휴브 적립금 코드를 보내드립니다.`,
    fromStory
      ? `이미 리포트를 신청하시면서 강점 진단을 마치셨기에, 진단 코드 대신 그 값 ${won(c.amount)}을 적립금으로 드립니다.`
      : '',
    ``,
    `■ 적립금 코드 : ${c.code}`,
    `■ 금액 : ${won(c.amount)}`,
    `■ 사용기한 : ${String(c.expires_at).slice(0,10)}까지`,
    ``,
    `쓰는 방법`,
    `· mirahuve.com 에서 상담 예약, 강점 리포트, 관계 리포트를 신청하실 때 '적립금 코드' 칸에 넣고 [적용]을 눌러 주세요.`,
    `· 한 번에 전액 사용하며, 결제 금액이 ${won(c.amount)}보다 큰 신청에 쓸 수 있어요.`,
    `· 현금으로 바꿔 드리지는 않아요. 가족·친구에게 코드를 선물하셔도 괜찮습니다.`,
    ``,
    `세상은 바꿀 수 없지만, 당신의 세상은 바꿀 수 있습니다.`,
    `MIRA HUVE`
  ].filter((l,i,a)=> !(l==='' && a[i-1]===''));
  return 'https://mail.google.com/mail/?view=cm&fs=1'
    + '&to=' + encodeURIComponent(c.recipient_email||'')
    + '&su=' + encodeURIComponent(subject)
    + '&body=' + encodeURIComponent(lines.join('\n'));
}

function esc(s){ return String(s==null?'':s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

/* ---- 시작 ---- */
document.addEventListener('DOMContentLoaded', ()=>{
  // app.js는 index.html·report-apply.html·pair-report-apply.html·story-apply.html·story-upload.html이 공유한다 — 각 페이지에 실제로 있는 요소만 초기화한다
  if($('#navToggle') || $('#navLinks')) initNav();
  if($('.domain-card')) initDomainFlip();
  if($('#bookingForm')) initBooking();
  if($('#reportOrderForm')) initReportOrder();
  if($('#pairOrderForm')) initPairReportOrder();
  if($('#storyForm')) initStoryForm();
  if($('#storyUpload')) initStoryUpload();
  if($('#payMethodPick')) initPayMethodPick();
  if($('#adminScreen')) initAdmin();
  // 이메일 mailto 조합 (평문 노출/난독화 방지)
  const em = document.getElementById('emailLink');
  if(em){ em.href = 'mailto:' + em.dataset.user + '@' + em.dataset.domain; }
  // 모바일 결제 리다이렉트 복귀 처리 — 주소창의 paymentId/code를 읽어 접수를 마저 완료
  handlePaymentRedirect();
});
