// 팀 코드 입장: 코드 확인 → 반복 실패 잠금 → 팀 번호가 붙은 세션 발급
import { createClient } from "npm:@supabase/supabase-js@2";

const url = Deno.env.get("SUPABASE_URL")!;
const key = (name: string, legacy: string) => {
  const v = Deno.env.get(name);
  return v ? JSON.parse(v).default as string : Deno.env.get(legacy)!;
};
const admin = createClient(url, key("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const publishable = key("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");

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

const sha256Hex = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "method" }, 405);

  let code = "";
  try { code = String((await req.json()).code ?? ""); } catch { /* 빈 본문 */ }
  code = code.trim().toUpperCase().slice(0, 40);
  if (!code) return json(req, { error: "code_required" }, 400);

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const { data: r, error } = await admin.rpc("try_join", { p_key: ip, p_code_hash: await sha256Hex(code) });
  if (error) return json(req, { error: "server" }, 500);
  if (!r.ok) return json(req, r, r.locked_until ? 423 : 401);

  // 팀 번호는 app_metadata에 넣는다. 사용자가 직접 바꿀 수 없는 칸이라 RLS가 믿을 수 있다.
  // 시연용 임시 사용자는 쌓이기만 한다. 실제 서비스에서는 오래된 세션을 정리하는 작업을 둔다.
  const email = `${crypto.randomUUID()}@demo.example.com`;
  const password = crypto.randomUUID() + crypto.randomUUID();
  const { error: e1 } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, app_metadata: { team_id: r.team_id },
  });
  if (e1) return json(req, { error: "server" }, 500);

  const pub = createClient(url, publishable, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: s, error: e2 } = await pub.auth.signInWithPassword({ email, password });
  if (e2 || !s.session) return json(req, { error: "server" }, 500);

  return json(req, {
    team_name: r.team_name,
    access_token: s.session.access_token,
    refresh_token: s.session.refresh_token,
  });
});
