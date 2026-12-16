// 화면 영역 파일을 차례로 붙인다. 각 파일은 setup(A) 에서 길·더보기·설정 항목을 등록한다.
import * as dm from "./dm.js";
import * as rooms from "./rooms.js";
import * as board from "./board.js";
import * as agentapi from "./agentapi.js";
import * as account from "./account.js";
import * as integrations from "./integrations.js";
import * as google from "./google.js";
import * as friends from "./friends.js";
import * as money from "./money.js";
export function setupParity(A) { for (const m of [dm, rooms, board, agentapi, account, integrations, google, friends, money]) { try { m.setup?.(A); } catch (e) { console.error("parity setup", e); } } }
