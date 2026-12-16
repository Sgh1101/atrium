// 정보 공유 권한: 에이전트 × 영역 × 모드. 기본은 모두 꺼짐. 검사는 서버의 guard 한 곳에서만.

export const AREAS = {
  schedule: { name: "일정", desc: "일정 목록·달력·알림" },
  money: { name: "가계부", desc: "계좌·장부·잔액" },
  inbox: { name: "알림함", desc: "메일·결제·문자 알림" },
  personal: { name: "개인정보", desc: "이름·생일·주소·연락처" },
};
export const MODES = { read: "보기", write: "수정" };
export const AREA_KEYS = Object.keys(AREAS);
export const MODE_KEYS = Object.keys(MODES);
export const permName = (area, mode) => `${AREAS[area]?.name || area} ${MODES[mode] || mode}`;

/** 권한이 없을 때 던진다. 가짜 에이전트는 이걸 잡아 "권한이 없어요"로 답하고, 에이전트 API는 403 으로 돌려준다 */
export class PermissionDenied extends Error {
  constructor(area, mode, reason = null) {
    super(reason === "paused" ? "에이전트가 일시정지 상태라 접근할 수 없어요"
      : reason === "disconnected" ? "연결이 해제된 에이전트예요"
      : `${permName(area, mode)} 권한이 없어요. 설정 → 정보 공유에서 켜 주세요`);
    this.area = area; this.mode = mode; this.reason = reason;
  }
  toJSON() { return { error: this.message, needs: { area: this.area, mode: this.mode }, reason: this.reason || "no_grant" }; }
}

export const validArea = (a) => AREA_KEYS.includes(a);
export const validMode = (m) => MODE_KEYS.includes(m);
