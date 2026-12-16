// 내 장부 계좌 고치기·지우기 화면 (phase1 에서 옮겨 옴). 돈 화면의 계좌 줄을 누르면 열린다.
export function setup(A) {
  const { api, esc, toast, ask, ACTS } = A;
  ACTS.editAccount = async (el) => {
    const s = A.view.money || await api("/api/money");
    const a = s.accounts.find(x => x.id === +el.dataset.id); if (!a) return;
    const r = await ask({ title: `${a.name} 계좌`,
      body: `<label for="fa-n">이름</label><input id="fa-n" name="n" type="text" maxlength="30" required value="${esc(a.name)}">
        <label for="fa-t">종류</label><select id="fa-t" name="t">${[["bank", "은행"], ["card", "카드"], ["cash", "현금"]].map(([k, v]) => `<option value="${k}" ${a.type === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        <label for="fa-o">시작 잔액</label><input id="fa-o" name="o" type="text" inputmode="numeric" value="${esc(a.opening ?? 0)}">
        <p class="hint">계좌 지우기는 내역이 하나도 없을 때만 돼요. 실제 계좌 번호는 넣지 마세요.</p>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "지우기", value: "del", cls: "danger" }, { label: "저장", value: "ok", cls: "primary" }],
      onSubmit: (f, v) => v === "del" ? api(`/api/accounts/${a.id}`, { method: "DELETE" }) : api(`/api/accounts/${a.id}`, { method: "PATCH", body: { name: f.n.value, type: f.t.value, opening: f.o.value } }) });
    if (r) { toast(r.deleted ? "계좌를 지웠어요" : "저장했어요"); A.route(); }
  };
}
