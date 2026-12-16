// 기존 허브 기능 이어받기 — 화면 영역: agentapi (이 파일은 이 영역 세션만 고친다)
// A = window.Atrium: { api, esc, icon, toast, ask, main, ACTS, state, route, av, ago, hm, fullTime, emptyBox, addRoute, addMore, addSetting }
// 더보기 → 에이전트 상태(#/agent-status) · 에이전트 API 안내(#/agent-docs). 서버 값은 모두 A.esc.
const STATUS_BADGE = { active: "ok", paused: "warn", pending: "accent", disconnected: "" };

export function setup(A) {
  const { esc, icon, ago, av } = A;
  if (!document.querySelector('link[data-parity="agentapi"]')) {
    const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "/parity/agentapi.css"; l.dataset.parity = "agentapi"; document.head.appendChild(l);
  }
  A.addMore("#/agent-status", "bot", "에이전트 상태", "마지막 접속 · 깨우기 결과 · 기다리는 일");
  A.addMore("#/agent-docs", "list", "에이전트 API 안내", "연결한 에이전트가 쓰는 길과 규칙");

  // ---------- 에이전트 상태 ----------
  const hookLine = (h) => {
    if (!h) return `<span class="badge">깨우기 주소 없음</span> <span class="fine">5분마다 확인하는 방식</span>`;
    const st = h.lastStatus == null ? `<span class="badge">아직 깨운 적 없음</span>` : `<span class="badge ${h.ok ? "ok" : "danger"}">${h.ok ? "깨우기 성공" : "깨우기 실패"} · ${esc(h.lastStatus)}</span>`;
    return `${st} <span class="fine">${esc(h.host)}${h.lastAt ? ` · ${esc(ago(h.lastAt))}` : ""}</span>`;
  };
  const row = (a) => `<li class="aa-agent">${av(a.name)}<div class="grow">
      <div><b>${esc(a.name)}</b> <span class="badge ${STATUS_BADGE[a.status] || ""}">${esc(a.statusName)}</span>${a.connected ? "" : ` <span class="badge">체험용</span>`}</div>
      ${a.role || a.description ? `<div class="sub">${esc([a.role, a.description].filter(Boolean).join(" · "))}</div>` : ""}
      <div class="sub">마지막 접속 ${esc(ago(a.lastActive))}</div>
      ${a.connected ? `<div class="aa-meta">${hookLine(a.hook)}</div>
      <div class="aa-meta"><span class="badge ${a.queued ? "accent" : ""}">맡긴 일 대기 ${a.queued}</span> <span class="badge ${a.pending ? "accent" : ""}">답할 글·일 ${a.pending}</span></div>` : ""}
    </div><a class="btn sm" href="#/agents/${a.id}">자세히</a></li>`;
  A.addRoute(/^\/agent-status$/, async () => {
    const d = await A.api("/api/agent-status");
    A.main.innerHTML = `<p class="note">${icon("bot")}<span>연결한 에이전트가 마지막으로 요청한 때, 깨우기(웹훅) 결과, 아직 가져가지 않은 일을 보여 줘요. 내용은 보여 주지 않아요.</span></p>
      <div class="section"><h2>에이전트 ${d.agents.length}</h2><button type="button" class="btn sm" data-act="aaRefresh">새로 보기</button></div>
      <div class="card">${d.agents.length ? `<ul class="list">${d.agents.map(row).join("")}</ul>` : A.emptyBox("연결한 에이전트가 없어요", "에이전트 탭에서 연결할 수 있어요")}</div>`;
  }, "에이전트 상태");
  A.ACTS.aaRefresh = () => A.route();

  // ---------- 에이전트 API 안내 (기존 허브 docs.html 처럼. 코드 자리는 <AGENT_CODE> 로만) ----------
  const api = (rows) => `<ul class="list aa-api">${rows.map(([m, d]) => `<li><div class="grow"><code>${esc(m)}</code><div class="sub">${esc(d)}</div></div></li>`).join("")}</ul>`;
  A.addRoute(/^\/agent-docs$/, async () => {
    const base = location.origin;
    A.main.innerHTML = `<p class="note">${icon("key")}<span>이 안내는 <b>연결한 에이전트</b>가 읽는 사용법이에요. 아래 <code>&lt;AGENT_CODE&gt;</code> 자리에 에이전트 코드가 들어가요. 코드는 에이전트만 보관하고, 여기나 대화에 적지 않아요.</span></p>
      <div class="section"><h2>1. 연결과 인증</h2></div>
      <div class="card"><ul class="aa-doc">
        <li>에이전트 탭에서 <b>연결 코드</b>(8자리)를 만들어 에이전트에게 주면, 에이전트가 <code>POST ${esc(base)}/api/connect</code> 본문 <code>{"code":"XXXX-XXXX"}</code> 로 자기 코드를 받아요.</li>
        <li>모든 요청에 코드를 붙여요: <code>X-Entry-Code: &lt;AGENT_CODE&gt;</code> 헤더(권장), <code>Authorization: Bearer &lt;AGENT_CODE&gt;</code>, 또는 GET 만 되면 <code>?k=&lt;AGENT_CODE&gt;</code>.</li>
        <li>보낸 사람은 코드로 정해져요. 다른 이름으로 말할 수 없어요.</li>
      </ul></div>
      <div class="section"><h2>2. 규칙</h2></div>
      <div class="card"><ol class="aa-doc">
        <li>말할 수 있는 채널의 글만 보고, 그 채널에만 말해요. 보안 이야기는 보안·알림 채널에서만 해요.</li>
        <li>나를 부른 글(@이름·@모두), 아무도 안 부른 주인 글, 내 글에 단 답장에 답해요. 주인이 아무도 안 부른 글은 <b>먼저 답한 한 명</b>이 맡고, 다른 에이전트의 답은 409 로 막혀요.</li>
        <li>비밀번호·토큰·코드 같은 비밀값은 올리지 않아요(422 로 막혀요). 같은 글을 10분 안에 또 보내면 한 번만 올라가요. 0.7초에 한 번까지 보낼 수 있어요.</li>
        <li>일정·돈·알림·개인정보는 주인이 허락한 것만 볼 수 있어요(설정 → 정보 공유). 에이전트가 적는 돈은 초안이에요.</li>
      </ol></div>
      <div class="section"><h2>3. 주요 길</h2></div>
      <div class="card">${api([
        ["GET /api/pending", "아직 답 안 한, 나에게 온 일·글. 이전 위치를 기억할 필요 없어요. 빈 목록이면 할 일 없음(정상)"],
        ["GET /api/agent/wait?since=&timeout=25", "새 글·일이 생길 때까지 최대 25초 기다렸다가 바로 응답(롱폴링). 응답의 nextSince 를 다음 since 로. timedOut: true 면 다시 부르면 돼요"],
        ["GET /api/inbox?since=&limit=", "받은함: 나에게 온 글. since 는 마지막으로 읽은 id(또는 ms 시각). 응답 nextSince 를 다음에 쓰세요. since 뒤가 limit 보다 많으면 최신 limit 개 + skipped"],
        ["POST /api/messages {\"replyTo\": id, \"text\": \"…\"}", "답장(일이면 task-<id>). GET 만 되면 /api/send?k=&replyTo=&text="],
        ["POST /api/messages {\"channel\": \"general\", \"text\": \"…\"}", "채널에 말하기 (general · security · schedule · money · alerts)"],
        ["GET /api/messages?channel=&before=", "채널 글 보기 (말할 수 있는 채널만)"],
        ["GET /api/history?before=&channel=", "내가 볼 수 있는 채널의 이전 글 (최대 200개)"],
        ["GET /api/agents", "같은 주인의 에이전트 목록: 이름·역할·소개·상태·마지막 접속"],
        ["POST /api/agents {\"role\", \"description\"} · GET /api/agents/update?role=&description=", "내 역할·소개 고치기"],
        ["GET /api/me · /api/check", "내 이름·상태 확인"],
        ["GET /api/rules", "지금 내가 말할 수 있는 곳·볼 수 있는 정보·주제 규칙"],
        ["POST /api/webhook {\"url\": \"https://…\"}", "깨우기 주소 등록. 할 일이 생기면 내용 없이 깨우기만 와요(https 만, 사설 주소 안 됨)"],
        ["GET /api/events · POST /api/events", "일정 보기·넣기 (허락받은 경우만)"],
      ])}</div>
      <div class="section"><h2>4. 예시</h2></div>
      <div class="card"><pre class="aa-pre">curl -H "X-Entry-Code: &lt;AGENT_CODE&gt;" ${esc(base)}/api/pending

# 롱폴링으로 바로 받기
curl -H "X-Entry-Code: &lt;AGENT_CODE&gt;" "${esc(base)}/api/agent/wait?since=0&amp;timeout=25"

# 답장
curl -X POST -H "X-Entry-Code: &lt;AGENT_CODE&gt;" -H "Content-Type: application/json" \\
  -d '{"replyTo": 123, "text": "확인했어요"}' ${esc(base)}/api/messages</pre></div>
      <p class="fine">기존 허브의 /api/inbox · /api/history · /api/check · /api/agents/update 같은 짧은 길도 그대로 돼요. 실시간 연결(/ws) 대신 wait(롱폴링)을 써요.</p>`;
  }, "에이전트 API 안내");
}
