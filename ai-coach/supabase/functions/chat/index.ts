// AI 코칭 중계: 사용자 확인 → 팀 사용량 차감 → 답을 SSE로 흘려보냄 → 대화 저장
// 시연에서는 AI를 부르지 않고 예시 답을 보낸다. 실제 서비스에서는 streamAnswer 자리에서
// AI API 스트림을 받아 그대로 넘기고, API 키는 Deno.env(서버 비밀값)에서만 읽는다.
import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const secret = Deno.env.get("SUPABASE_SECRET_KEYS");
const admin = createClient(url, secret ? JSON.parse(secret).default : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ALLOWED = ["https://toyunity.github.io"];
const cors = (req: Request) => {
  const o = req.headers.get("origin") ?? "";
  const ok = ALLOWED.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
  return {
    "Access-Control-Allow-Origin": ok ? o : ALLOWED[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
};
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

// 자유 입력은 받지 않는다. 질문 번호만 받는다.
const QUESTIONS: Record<string, { q: string; a: string }> = {
  customer: {
    q: "우리 아이디어의 첫 고객은 누구일까요?",
    a: "지금 그 문제를 가장 자주 겪는 사람부터 적어 보세요. 그 사람이 이번 주에 그 문제로 돈이나 시간을 쓰고 있다면 첫 고객 후보예요. 후보 다섯 명을 만나 지난번에 그 문제를 어떻게 해결했는지 물어보세요.",
  },
  price: {
    q: "가격은 어떻게 정하면 좋을까요?",
    a: "고객이 지금 쓰는 다른 방법의 비용을 먼저 적어 보세요. 그보다 싸거나, 같은 값에 시간을 줄여 주면 설득이 쉬워요. 처음 열 명에게는 가격 두 개를 보여 주고 어느 쪽을 고르는지 기록해 보세요.",
  },
  test: {
    q: "이번 주에 해 볼 가장 작은 실험은 뭘까요?",
    a: "만들기 전에 먼저 팔아 보는 실험이 가장 작아요. 한 장짜리 소개 글과 신청 버튼을 만들고, 아는 사람 스무 명에게 보내 보세요. 세 명 넘게 신청하면 다음 단계로 가도 좋아요.",
  },
};

// 어절 단위로 흘려보낸다(실제 AI 스트림과 비슷한 크기).
async function* streamAnswer(text: string) {
  for (const piece of text.match(/\S+\s*/g) ?? []) {
    await new Promise((r) => setTimeout(r, 55));
    yield piece;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "method" }, 405);

  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json(req, { error: "unauthorized" }, 401);
  const { data: u, error: ue } = await admin.auth.getUser(token);
  const team = u?.user?.app_metadata?.team_id as string | undefined;
  if (ue || !team) return json(req, { error: "unauthorized" }, 401);

  let body: { question_id?: string; probe?: boolean } = {};
  try { body = await req.json(); } catch { /* 빈 본문 */ }
  const item = body.question_id ? QUESTIONS[body.question_id] : undefined;
  if (!item && !body.probe) return json(req, { error: "unknown_question" }, 400);

  // 스트림을 열기 전에 한도부터 차감한다. 넘으면 바로 429.
  type Quota = { allowed: boolean; used_now: number; lim: number; reset_at: string };
  const { data: q, error: qe } = await admin.rpc("consume_quota", { p_team: team }).single<Quota>();
  if (qe || !q) return json(req, { error: "server" }, 500);
  const usage = { used: q.used_now, limit: q.lim, reset_at: q.reset_at };
  if (!q.allowed) return json(req, { error: "quota", ...usage }, 429);
  if (body.probe) return json(req, { ok: true, ...usage });   // 한도 시험용: 차감만 하고 답은 보내지 않음

  await admin.from("messages").insert({ team_id: team, user_id: u.user!.id, role: "user", content: item!.q });

  const enc = new TextEncoder();
  let stopped = false;
  const stream = new ReadableStream({
    async start(c) {
      let sent = "";
      c.enqueue(enc.encode(`event: usage\ndata: ${JSON.stringify(usage)}\n\n`));
      for await (const piece of streamAnswer(item!.a)) {
        if (stopped) break;
        sent += piece;
        try { c.enqueue(enc.encode(`data: ${JSON.stringify({ t: piece })}\n\n`)); } catch { stopped = true; }
      }
      // 끊겨도 받은 데까지 저장해서 새로고침 뒤 이어 볼 수 있게 한다.
      await admin.from("messages").insert({
        team_id: team, user_id: u.user!.id, role: "assistant", content: stopped ? `${sent} …(끊김)` : sent,
      });
      if (!stopped) {
        c.enqueue(enc.encode(`event: done\ndata: {}\n\n`));
        c.close();
      }
    },
    cancel() { stopped = true; },
  });
  return new Response(stream, {
    headers: { ...cors(req), "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
  });
});
