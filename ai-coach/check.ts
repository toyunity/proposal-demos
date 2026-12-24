// 배포된 시연 서버를 실제로 두드려 보는 점검. 실행: deno run -A check.ts
// 마지막에 틀린 코드 잠금을 시험하므로 실행한 IP는 60초 동안 입장이 막히고, 틀린 횟수는 10분 동안 남는다.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL = "https://xpesocuczycnviaenxun.supabase.co";
const KEY = "sb_publishable_0NgIjQkXMjFXVz9Dxh6Tdg_SMyuJy2j";
const fn = (name: string, body: unknown, token?: string) =>
  fetch(`${URL}/functions/v1/${name}`, {
    method: "POST",
    headers: { apikey: KEY, "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const as = (token: string) =>
  createClient(URL, KEY, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
let fails = 0;
const ok = (cond: unknown, msg: string) => { console.log(cond ? "통과" : "실패", msg); if (!cond) fails++; };

// 입장
const ja = await fn("join", { code: "sunrise-24" });
const a = await ja.json();
const jb = await fn("join", { code: "RIVER-17" });
const b = await jb.json();
ok(ja.status === 200 && a.team_name === "Sunrise", "Sunrise 코드로 입장 (소문자도 됨)");
ok(jb.status === 200 && b.team_name === "River", "River 코드로 입장");
const teamA = JSON.parse(atob(a.access_token.split(".")[1])).app_metadata.team_id;

// 인증 없는 요청
ok((await fn("chat", { question_id: "customer" })).status === 401, "토큰 없이 chat 요청 → 401");
ok((await fn("chat", { question_id: "customer" }, "not-a-token")).status === 401, "가짜 토큰 → 401");
ok((await fn("chat", { question_id: "free text" }, a.access_token)).status === 400, "정해지지 않은 질문 → 400");

// SSE 스트림
const res = await fn("chat", { question_id: "customer" }, a.access_token);
const text = await res.text();
const pieces = text.split("\n\n").filter((e) => e.startsWith("data: {\"t\""));
ok(res.headers.get("content-type")?.startsWith("text/event-stream"), "응답이 SSE");
ok(text.startsWith("event: usage") && text.includes("event: done") && pieces.length > 10, `조각 ${pieces.length}개로 나뉘어 도착`);

// RLS: 팀별 분리
const A = as(a.access_token), B = as(b.access_token);
const own = await A.from("messages").select("id, team_id");
ok(!own.error && own.data!.length >= 2 && own.data!.every((m) => m.team_id === teamA), `Sunrise 팀은 자기 팀 대화 ${own.data?.length}건만 봄`);
const other = await A.from("messages").select("id").neq("team_id", teamA);
ok(!other.error && other.data!.length === 0, "Sunrise 팀이 다른 팀 대화 요청 → 0건");
const bReadsA = await B.from("messages").select("id").eq("team_id", teamA);
ok(!bReadsA.error && bReadsA.data!.length === 0, "River 팀이 Sunrise 팀 대화 요청 → 0건");
const ins = await B.from("messages").insert({ team_id: teamA, user_id: crypto.randomUUID(), role: "user", content: "x" });
ok(!!ins.error, "River 팀이 Sunrise 팀에 글 쓰기 → 거절");
const code = await A.from("teams").select("code_hash");
ok(!!code.error, "팀 코드 해시 열 읽기 → 거절");
const teams = await A.from("teams").select("name");
ok(!teams.error && teams.data!.length === 1 && teams.data![0].name === "Sunrise", "팀 표에서도 자기 팀만 보임");
const rpc = await A.rpc("consume_quota", { p_team: teamA });
ok(!!rpc.error, "브라우저에서 한도 함수 직접 호출 → 거절");
const anon = await createClient(URL, KEY, { auth: { persistSession: false } }).from("messages").select("id");
ok(!!anon.error || anon.data!.length === 0, "로그인 없이 대화 읽기 → 0건");

// 한도: 같은 1분 안에 동시 10회 → 정확히 5회 통과 (River은 아직 안 씀)
const sec = new Date().getUTCSeconds();
if (sec > 40) await new Promise((r) => setTimeout(r, (62 - sec) * 1000));
const codes = await Promise.all(Array.from({ length: 10 }, () => fn("chat", { probe: true }, b.access_token).then((r) => r.status)));
ok(codes.filter((c) => c === 200).length === 5 && codes.filter((c) => c === 429).length === 5, `동시 10회 → 통과 ${codes.filter((c) => c === 200).length} / 차단 ${codes.filter((c) => c === 429).length}`);

// 끊김: 답을 받다가 끊으면 받은 데까지 저장
const ac = new AbortController();
const cut = await fetch(`${URL}/functions/v1/chat`, {
  method: "POST", signal: ac.signal,
  headers: { apikey: KEY, "Content-Type": "application/json", Authorization: `Bearer ${a.access_token}` },
  body: JSON.stringify({ question_id: "test" }),
}).catch(() => null);
if (cut?.status === 200) { const rd = cut.body!.getReader(); for (let i = 0; i < 6; i++) await rd.read(); ac.abort(); }
await new Promise((r) => setTimeout(r, 5000));
const saved = await A.from("messages").select("content").like("content", "%(끊김)");
ok(cut?.status === 200 && !saved.error && saved.data!.length >= 1, "중간에 끊은 답이 받은 데까지 저장됨");

// 잠금: 틀린 코드 4회 → 맞는 코드(초기화되면 안 됨) → 틀린 코드 1회 → 423
const steps = [];
for (let i = 0; i < 4; i++) steps.push((await fn("join", { code: "WRONG-" + i })).status);
steps.push((await fn("join", { code: "SUNRISE-24" })).status);
steps.push((await fn("join", { code: "WRONG-X" })).status);
ok(steps.join(",") === "401,401,401,401,200,423", `틀림 4 → 맞음 → 틀림 1: ${steps.join(",")} (맞는 코드로 횟수가 초기화되지 않음)`);
ok((await fn("join", { code: "SUNRISE-24" })).status === 423, "잠긴 동안 맞는 코드 → 423");

console.log(fails ? `실패 ${fails}건` : "모두 통과");
Deno.exit(fails ? 1 : 0);
