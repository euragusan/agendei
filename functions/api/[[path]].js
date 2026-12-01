// Agendei v2 — API (Cloudflare Pages Functions + D1)
import { pixPayload, normalizePixKey } from "../../lib/pix.js";
import { sendWhatsApp, waEnabled, fillTemplate, DEFAULT_REMINDER } from "../../lib/whatsapp.js";

const TZ_OFFSET_MIN = -180; // São Paulo (UTC-3)
const SESSION_DAYS = 30;
const STATUSES = ["pendente", "confirmado", "concluido", "cancelado", "faltou"];
const RESERVED = new Set(["admin", "api", "login", "cadastro", "painel", "agendar", "b", "www", "suporte", "esqueci", "redefinir"]);
const WEEK_FULL = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

// ---------- utilidades ----------
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
const fail = (msg, status = 400) => json({ error: msg }, status);
async function body(request) { try { return await request.json(); } catch { return {}; } }
const str = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const digits = (v) => String(v ?? "").replace(/\D/g, "").slice(0, 15);
const int = (v, min, max, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };

function nowSP() {
  const d = new Date(Date.now() + TZ_OFFSET_MIN * 60000);
  return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
const daysBetween = (a, b) => Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000);
const validDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && !isNaN(new Date(s + "T00:00:00Z"));
const hm = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + m; };
const validHM = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s || "");
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const money = (c) => "R$ " + (c / 100).toFixed(2).replace(".", ",");
const whenText = (date, start) =>
  `${WEEK_FULL[new Date(date + "T00:00:00Z").getUTCDay()]}, ${date.slice(8)}/${date.slice(5, 7)} às ${hhmm(start)}`;

function cleanHours(input) {
  const hours = {};
  for (let d = 0; d <= 6; d++) {
    const list = Array.isArray(input?.[d]) ? input[d] : [];
    hours[d] = list.filter((x) => Array.isArray(x) && validHM(x[0]) && validHM(x[1]) && hm(x[0]) < hm(x[1])).slice(0, 4);
  }
  return hours;
}

// ---------- criptografia ----------
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const randomToken = () => b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, "");
async function sha256(s) { return b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); }
async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), it = 100000;
  return `pbkdf2$${it}$${b64(salt)}$${b64(await pbkdf2(password, salt, it))}`;
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function checkPassword(password, stored) {
  const [, it, salt, hash] = String(stored).split("$");
  return safeEqual(b64(await pbkdf2(password, unb64(salt), Number(it))), hash);
}

// ---------- sessão ----------
function cookie(request, name) {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? m[1] : null;
}
async function createSession(env, businessId) {
  const token = randomToken(), exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  await env.DB.prepare("INSERT INTO sessions (token, business_id, expires_at) VALUES (?, ?, ?)").bind(token, businessId, exp).run();
  return `sess=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
async function currentBusiness(request, env) {
  const token = cookie(request, "sess");
  if (!token) return null;
  return env.DB.prepare(
    "SELECT b.* FROM sessions s JOIN businesses b ON b.id = s.business_id WHERE s.token = ? AND s.expires_at > ?"
  ).bind(token, Math.floor(Date.now() / 1000)).first();
}

function depositFor(biz, totalCents) {
  if (!biz.pix_key || biz.deposit_type === "none" || totalCents <= 0) return 0;
  if (biz.deposit_type === "fixed") return Math.min(biz.deposit_value, totalCents);
  if (biz.deposit_type === "percent") return Math.round((totalCents * Math.min(100, biz.deposit_value)) / 100);
  return 0;
}
function publicBusiness(b) {
  return {
    slug: b.slug, name: b.name, whatsapp: b.whatsapp, address: b.address, slot_step: b.slot_step, days_ahead: b.days_ahead,
    deposit: b.pix_key && b.deposit_type !== "none" ? { type: b.deposit_type, value: b.deposit_value, hold_min: b.deposit_hold_min } : null,
  };
}
function privateBusiness(b) {
  return {
    ...publicBusiness(b), email: b.email, pix_key: b.pix_key, pix_key_type: b.pix_key_type, pix_name: b.pix_name, pix_city: b.pix_city,
    deposit_type: b.deposit_type, deposit_value: b.deposit_value, deposit_hold_min: b.deposit_hold_min,
    wa_provider: b.wa_provider, wa_url: b.wa_url, wa_instance: b.wa_instance,
    wa_token_set: !!b.wa_token, wa_client_token_set: !!b.wa_client_token,
    reminder_hours: b.reminder_hours, reminder_text: b.reminder_text || DEFAULT_REMINDER,
  };
}
const activePros = async (env, bizId) =>
  (await env.DB.prepare("SELECT * FROM professionals WHERE business_id = ? AND active = 1 ORDER BY sort, id").bind(bizId).all()).results;

// libera horários de quem não pagou o sinal no prazo
async function expireUnpaid(env, biz) {
  if (!(biz.deposit_hold_min > 0)) return;
  await env.DB.prepare(
    `UPDATE bookings SET status = 'cancelado' WHERE business_id = ? AND status = 'pendente'
     AND deposit_cents > 0 AND deposit_paid = 0 AND created_at < datetime('now', ?)`
  ).bind(biz.id, `-${biz.deposit_hold_min} minutes`).run();
}

// ---------- horários livres (por profissional) ----------
// devolve Map(minuto -> id do profissional que está livre)
async function availability(env, biz, date, duration, proId) {
  const today = nowSP(), map = new Map();
  if (!validDate(date) || date < today.date || date > addDays(today.date, biz.days_ahead)) return map;
  await expireUnpaid(env, biz);
  let pros = await activePros(env, biz.id);
  if (proId) pros = pros.filter((p) => p.id === proId);
  if (!pros.length) return map;
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  const { results: busy } = await env.DB.prepare(
    "SELECT professional_id, start_min, end_min FROM bookings WHERE business_id = ? AND date = ? AND status != 'cancelado'"
  ).bind(biz.id, date).all();
  const step = Math.max(5, biz.slot_step || 15);
  for (const pro of pros) {
    const mine = busy.filter((x) => x.professional_id === pro.id);
    const intervals = (JSON.parse(pro.hours_json || "{}")[weekday] || []).map(([a, b]) => [hm(a), hm(b)]);
    for (const [a, b] of intervals) {
      for (let t = a; t + duration <= b; t += step) {
        if (map.has(t)) continue;
        if (date === today.date && t <= today.min) continue;
        if (mine.some((x) => t < x.end_min && t + duration > x.start_min)) continue;
        map.set(t, pro.id);
      }
    }
  }
  return new Map([...map.entries()].sort((x, y) => x[0] - y[0]));
}

// insere só se o profissional estiver livre (uma única instrução SQL = sem conflito)
async function insertBooking(env, f) {
  const r = await env.DB.prepare(
    `INSERT INTO bookings (business_id, professional_id, date, start_min, end_min, client_name, client_phone,
       services_text, total_cents, status, deposit_cents, deposit_paid)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM bookings WHERE business_id = ? AND professional_id = ? AND date = ? AND status != 'cancelado'
       AND start_min < ? AND end_min > ?)`
  ).bind(
    f.bizId, f.proId, f.date, f.start, f.end, f.name, f.phone, f.services, f.total, f.status, f.deposit || 0, f.depositPaid || 0,
    f.bizId, f.proId, f.date, f.end, f.start
  ).run();
  return r.meta.changes ? r.meta.last_row_id : null;
}

async function pickServices(env, bizId, ids) {
  ids = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Boolean))].slice(0, 10);
  if (!ids.length) return null;
  const { results } = await env.DB.prepare(
    `SELECT * FROM services WHERE business_id = ? AND active = 1 AND id IN (${ids.map(() => "?").join(",")})`
  ).bind(bizId, ...ids).all();
  if (results.length !== ids.length) return null;
  return {
    duration: results.reduce((s, x) => s + x.duration_min, 0),
    total: results.reduce((s, x) => s + x.price_cents, 0),
    text: results.map((x) => x.name).join(" + "),
  };
}
function pixFor(biz, amountCents, bookingId) {
  const key = normalizePixKey(biz.pix_key, biz.pix_key_type);
  if (!key || amountCents <= 0) return null;
  return pixPayload({ key, name: biz.pix_name || biz.name, city: biz.pix_city, amountCents, txid: "AG" + bookingId });
}

// ---------- e-mail (Resend) ----------
async function sendEmail(env, to, subject, html) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return false;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, html }),
  });
  return r.ok;
}
async function createResetLink(env, origin, bizId) {
  const token = randomToken();
  await env.DB.prepare("INSERT INTO password_resets (token_hash, business_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), bizId, Math.floor(Date.now() / 1000) + 3600).run();
  return `${origin}/redefinir?t=${token}`;
}

// ---------- lembretes (chamado pelo agendador externo) ----------
async function runReminders(env) {
  const today = nowSP();
  const { results } = await env.DB.prepare(
    `SELECT bk.*, b.name AS biz_name, b.reminder_hours, b.reminder_text, b.wa_provider, b.wa_url, b.wa_instance,
            b.wa_token, b.wa_client_token, p.name AS pro_name
     FROM bookings bk JOIN businesses b ON b.id = bk.business_id
     LEFT JOIN professionals p ON p.id = bk.professional_id
     WHERE bk.reminded_at IS NULL AND bk.status IN ('pendente','confirmado') AND bk.client_phone != ''
       AND NOT (bk.deposit_cents > 0 AND bk.deposit_paid = 0)
       AND b.wa_provider != 'none' AND b.reminder_hours > 0 AND bk.date BETWEEN ? AND ?
     ORDER BY bk.date, bk.start_min LIMIT 200`
  ).bind(today.date, addDays(today.date, 3)).all();
  let sent = 0, failed = 0;
  for (const bk of results) {
    const minutesUntil = daysBetween(today.date, bk.date) * 1440 + bk.start_min - today.min;
    if (minutesUntil <= 0 || minutesUntil > bk.reminder_hours * 60) continue;
    if (sent + failed >= 40) break; // limite por execução
    const biz = { wa_provider: bk.wa_provider, wa_url: bk.wa_url, wa_instance: bk.wa_instance, wa_token: bk.wa_token, wa_client_token: bk.wa_client_token };
    if (!waEnabled(biz)) continue;
    const text = fillTemplate(bk.reminder_text, {
      nome: bk.client_name.split(" ")[0], negocio: bk.biz_name, servicos: bk.services_text,
      profissional: bk.pro_name || bk.biz_name, quando: whenText(bk.date, bk.start_min), hora: hhmm(bk.start_min),
    });
    const r = await sendWhatsApp(biz, bk.client_phone, text);
    // marca mesmo se falhar, para não repetir sem parar (o erro fica no log)
    await env.DB.prepare("UPDATE bookings SET reminded_at = ? WHERE id = ?").bind(r.ok ? new Date().toISOString() : "erro", bk.id).run();
    r.ok ? sent++ : (failed++, console.error("lembrete", bk.id, r.error));
  }
  return { sent, failed };
}

// ---------- rotas ----------
export async function onRequest(context) {
  const { request, env, params } = context;
  if (!env.DB) return fail("Banco de dados não ligado. Configure o binding D1 com o nome DB.", 500);
  const path = params.path || [];
  const method = request.method;
  const route = `${method} /${path.join("/")}`;
  const origin = new URL(request.url).origin;

  try {
    // ===== LEMBRETES (agendador externo, ex: cron-job.org) =====
    if (path[0] === "cron") {
      const key = new URL(request.url).searchParams.get("key") || "";
      if (!env.CRON_KEY || !safeEqual(key, env.CRON_KEY)) return fail("Chave inválida", 403);
      return json({ ok: true, ...(await runReminders(env)) });
    }

    // ===== ADMIN (você, dono do sistema) =====
    if (path[0] === "admin") {
      const key = request.headers.get("x-admin-key") || "";
      if (!env.ADMIN_KEY || !safeEqual(key, env.ADMIN_KEY)) return fail("Chave de administrador inválida", 403);
      if (route === "GET /admin/businesses") {
        const { results } = await env.DB.prepare(
          `SELECT b.id, b.name, b.slug, b.email, b.whatsapp, b.created_at,
             (SELECT COUNT(*) FROM bookings WHERE business_id = b.id) AS bookings,
             (SELECT MAX(created_at) FROM bookings WHERE business_id = b.id) AS last_booking
           FROM businesses b ORDER BY b.id DESC`
        ).all();
        return json({ businesses: results });
      }
      if (route === "POST /admin/reset-link") {
        const b = await body(request);
        const biz = await env.DB.prepare("SELECT id FROM businesses WHERE id = ?").bind(Number(b.business_id)).first();
        if (!biz) return fail("Negócio não encontrado", 404);
        return json({ link: await createResetLink(env, origin, biz.id) });
      }
      return fail("Rota não encontrada", 404);
    }

    // ===== PÚBLICO =====
    if (path[0] === "public" && path[1]) {
      const biz = await env.DB.prepare("SELECT * FROM businesses WHERE slug = ?").bind(str(path[1], 60).toLowerCase()).first();
      if (!biz) return fail("Página não encontrada", 404);

      if (method === "GET" && path.length === 2) {
        const { results: services } = await env.DB.prepare(
          "SELECT id, name, duration_min, price_cents FROM services WHERE business_id = ? AND active = 1 ORDER BY sort, id"
        ).bind(biz.id).all();
        const pros = (await activePros(env, biz.id)).map((p) => ({ id: p.id, name: p.name, hours: JSON.parse(p.hours_json) }));
        return json({ business: publicBusiness(biz), services, professionals: pros, today: nowSP().date });
      }

      if (method === "GET" && path[2] === "slots") {
        const url = new URL(request.url);
        const picked = await pickServices(env, biz.id, (url.searchParams.get("services") || "").split(","));
        if (!picked) return fail("Escolha ao menos um serviço");
        const map = await availability(env, biz, url.searchParams.get("date"), picked.duration, Number(url.searchParams.get("pro")) || null);
        return json({ slots: [...map.keys()] });
      }

      if (method === "POST" && path[2] === "book") {
        const b = await body(request);
        const name = str(b.name, 80), phone = digits(b.phone);
        if (name.length < 2) return fail("Informe seu nome");
        if (phone.length < 10) return fail("Informe um WhatsApp válido com DDD");
        const picked = await pickServices(env, biz.id, b.services);
        if (!picked) return fail("Escolha ao menos um serviço");
        const start = Number(b.start), wantedPro = Number(b.pro) || null;
        const map = await availability(env, biz, b.date, picked.duration, wantedPro);
        if (!map.has(start)) return fail("Esse horário não está mais disponível. Escolha outro.", 409);
        const proId = map.get(start);
        const deposit = depositFor(biz, picked.total);
        const id = await insertBooking(env, {
          bizId: biz.id, proId, date: b.date, start, end: start + picked.duration, name, phone,
          services: picked.text, total: picked.total, status: "pendente", deposit,
        });
        if (!id) return fail("Esse horário acabou de ser ocupado. Escolha outro.", 409);
        const pro = await env.DB.prepare("SELECT name FROM professionals WHERE id = ?").bind(proId).first();
        const pix = deposit ? pixFor(biz, deposit, id) : null;
        const when = whenText(b.date, start);

        // avisos automáticos (se o negócio configurou a API de WhatsApp)
        if (waEnabled(biz)) {
          const toClient =
            `Olá, ${name.split(" ")[0]}! Recebemos seu agendamento na ${biz.name}:\n${picked.text} com ${pro?.name}\n${when}\nTotal: ${money(picked.total)}` +
            (pix ? `\n\nPara garantir o horário, pague o sinal de ${money(deposit)} pelo Pix copia e cola abaixo` +
              (biz.deposit_hold_min > 0 ? ` em até ${biz.deposit_hold_min} min` : "") + ` e envie o comprovante aqui.` : "");
          const jobs = [sendWhatsApp(biz, phone, toClient)];
          if (pix) jobs.push(sendWhatsApp(biz, phone, pix));
          if (biz.whatsapp) jobs.push(sendWhatsApp(biz, biz.whatsapp,
            `📅 Novo agendamento: ${name} (${phone})\n${picked.text} com ${pro?.name}\n${when}` + (deposit ? `\nSinal: ${money(deposit)} (aguardando)` : "")));
          context.waitUntil(Promise.all(jobs).then((r) => r.forEach((x) => !x.ok && console.error("whatsapp", x.error))));
        }
        return json({
          ok: true, id, date: b.date, start, end: start + picked.duration, services: picked.text, total_cents: picked.total,
          professional: pro?.name, deposit_cents: deposit, pix, hold_min: deposit ? biz.deposit_hold_min : 0,
        });
      }
      return fail("Rota não encontrada", 404);
    }

    // ===== CONTA =====
    if (route === "POST /signup") {
      const b = await body(request);
      const name = str(b.name, 80), email = str(b.email, 120).toLowerCase();
      const slug = str(b.slug, 40).toLowerCase(), password = String(b.password || "");
      if (name.length < 2) return fail("Informe o nome do negócio");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail("E-mail inválido");
      if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) || RESERVED.has(slug))
        return fail("Link inválido: use de 3 a 40 letras minúsculas, números ou hífen");
      if (password.length < 6) return fail("A senha precisa ter pelo menos 6 caracteres");
      const exists = await env.DB.prepare("SELECT slug FROM businesses WHERE slug = ? OR email = ?").bind(slug, email).first();
      if (exists) return fail(exists.slug === slug ? "Esse link já está em uso" : "Esse e-mail já tem conta", 409);
      const r = await env.DB.prepare("INSERT INTO businesses (slug, name, email, whatsapp, password_hash) VALUES (?, ?, ?, ?, ?)")
        .bind(slug, name, email, digits(b.whatsapp), await hashPassword(password)).run();
      const bizId = r.meta.last_row_id;
      await env.DB.batch([
        env.DB.prepare("INSERT INTO professionals (business_id, name, hours_json, sort) SELECT id, name, hours_json, 1 FROM businesses WHERE id = ?").bind(bizId),
        env.DB.prepare("INSERT INTO services (business_id, name, duration_min, price_cents, sort) VALUES (?, 'Corte', 30, 4000, 1)").bind(bizId),
        env.DB.prepare("INSERT INTO services (business_id, name, duration_min, price_cents, sort) VALUES (?, 'Barba', 20, 3000, 2)").bind(bizId),
      ]);
      return json({ ok: true, slug }, 200, { "set-cookie": await createSession(env, bizId) });
    }

    if (route === "POST /login") {
      const b = await body(request);
      const biz = await env.DB.prepare("SELECT * FROM businesses WHERE email = ?").bind(str(b.email, 120).toLowerCase()).first();
      if (!biz || !(await checkPassword(String(b.password || ""), biz.password_hash))) return fail("E-mail ou senha incorretos", 401);
      return json({ ok: true, slug: biz.slug }, 200, { "set-cookie": await createSession(env, biz.id) });
    }

    if (route === "POST /logout") {
      const token = cookie(request, "sess");
      if (token) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
      return json({ ok: true }, 200, { "set-cookie": "sess=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    }

    if (route === "POST /forgot") {
      const b = await body(request);
      const email = str(b.email, 120).toLowerCase();
      const biz = await env.DB.prepare("SELECT id, name FROM businesses WHERE email = ?").bind(email).first();
      const emailOn = !!(env.RESEND_API_KEY && env.MAIL_FROM);
      if (biz && emailOn) {
        const link = await createResetLink(env, origin, biz.id);
        await sendEmail(env, email, "Redefinir sua senha",
          `<p>Olá! Recebemos um pedido para redefinir a senha de <b>${biz.name.replace(/[<>&]/g, "")}</b>.</p>
           <p><a href="${link}">Clique aqui para criar uma nova senha</a> (vale por 1 hora).</p>
           <p>Se não foi você, ignore este e-mail.</p>`);
      }
      return json({ ok: true, email_enabled: emailOn });
    }

    if (route === "POST /reset") {
      const b = await body(request);
      const password = String(b.password || "");
      if (password.length < 6) return fail("A senha precisa ter pelo menos 6 caracteres");
      const row = await env.DB.prepare("SELECT * FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?")
        .bind(await sha256(String(b.token || "")), Math.floor(Date.now() / 1000)).first();
      if (!row) return fail("Link inválido ou vencido. Peça um novo.", 400);
      await env.DB.batch([
        env.DB.prepare("UPDATE businesses SET password_hash = ? WHERE id = ?").bind(await hashPassword(password), row.business_id),
        env.DB.prepare("UPDATE password_resets SET used = 1 WHERE token_hash = ?").bind(row.token_hash),
        env.DB.prepare("DELETE FROM sessions WHERE business_id = ?").bind(row.business_id),
      ]);
      return json({ ok: true });
    }

    // ===== PAINEL (precisa estar logado) =====
    const biz = await currentBusiness(request, env);
    if (!biz) return fail("Faça login novamente", 401);

    if (route === "GET /me") return json({ business: privateBusiness(biz), today: nowSP().date });

    if (route === "PUT /me") {
      const b = await body(request);
      const pixType = ["cpf", "cnpj", "email", "telefone", "aleatoria"].includes(b.pix_key_type) ? b.pix_key_type : "telefone";
      const pixKey = str(b.pix_key, 100);
      if (pixKey && !normalizePixKey(pixKey, pixType)) return fail("Chave Pix inválida para o tipo escolhido");
      const depType = ["none", "fixed", "percent"].includes(b.deposit_type) ? b.deposit_type : "none";
      if (depType !== "none" && !pixKey) return fail("Para cobrar sinal, cadastre a chave Pix");
      const provider = ["none", "zapi", "evolution"].includes(b.wa_provider) ? b.wa_provider : "none";
      const waUrl = str(b.wa_url, 200);
      if (provider === "evolution" && !/^https:\/\//.test(waUrl)) return fail("A URL da Evolution API precisa começar com https://");
      await env.DB.prepare(
        `UPDATE businesses SET name = ?, whatsapp = ?, address = ?, slot_step = ?, days_ahead = ?,
           pix_key = ?, pix_key_type = ?, pix_name = ?, pix_city = ?, deposit_type = ?, deposit_value = ?, deposit_hold_min = ?,
           wa_provider = ?, wa_url = ?, wa_instance = ?, wa_token = ?, wa_client_token = ?, reminder_hours = ?, reminder_text = ?
         WHERE id = ?`
      ).bind(
        str(b.name, 80) || biz.name, digits(b.whatsapp), str(b.address, 160),
        [5, 10, 15, 20, 30, 60].includes(Number(b.slot_step)) ? Number(b.slot_step) : 15, int(b.days_ahead, 1, 180, 30),
        pixKey, pixType, str(b.pix_name, 25), str(b.pix_city, 15), depType,
        depType === "percent" ? int(b.deposit_value, 1, 100, 30) : int(b.deposit_value, 0, 10000000, 0), int(b.deposit_hold_min, 0, 1440, 30),
        provider, waUrl, str(b.wa_instance, 120),
        b.wa_token ? str(b.wa_token, 300) : biz.wa_token, b.wa_client_token ? str(b.wa_client_token, 300) : biz.wa_client_token,
        int(b.reminder_hours, 0, 72, 24), str(b.reminder_text, 600) === DEFAULT_REMINDER ? "" : str(b.reminder_text, 600),
        biz.id
      ).run();
      return json({ ok: true });
    }

    if (route === "POST /wa-test") {
      if (!waEnabled(biz)) return fail("Salve primeiro os dados da API de WhatsApp");
      if (!biz.whatsapp) return fail("Cadastre o WhatsApp do negócio para receber o teste");
      const r = await sendWhatsApp(biz, biz.whatsapp, `✅ Teste do ${biz.name}: o envio automático de WhatsApp está funcionando!`);
      return r.ok ? json({ ok: true }) : fail("Falhou: " + r.error);
    }

    if (route === "PUT /password") {
      const b = await body(request);
      if (!(await checkPassword(String(b.current || ""), biz.password_hash))) return fail("Senha atual incorreta");
      if (String(b.password || "").length < 6) return fail("A nova senha precisa ter pelo menos 6 caracteres");
      await env.DB.prepare("UPDATE businesses SET password_hash = ? WHERE id = ?").bind(await hashPassword(b.password), biz.id).run();
      return json({ ok: true });
    }

    // --- profissionais ---
    if (route === "GET /professionals") {
      const { results } = await env.DB.prepare("SELECT * FROM professionals WHERE business_id = ? ORDER BY sort, id").bind(biz.id).all();
      return json({ professionals: results.map((p) => ({ ...p, hours: JSON.parse(p.hours_json), hours_json: undefined })) });
    }
    if (route === "POST /professionals") {
      const b = await body(request);
      const name = str(b.name, 60);
      if (!name) return fail("Informe o nome do profissional");
      const first = await env.DB.prepare("SELECT hours_json FROM professionals WHERE business_id = ? ORDER BY sort, id LIMIT 1").bind(biz.id).first();
      await env.DB.prepare("INSERT INTO professionals (business_id, name, hours_json, sort) VALUES (?, ?, ?, 99)")
        .bind(biz.id, name, first?.hours_json || biz.hours_json).run();
      return json({ ok: true });
    }
    if (method === "PUT" && path[0] === "professionals" && path[1]) {
      const b = await body(request);
      const name = str(b.name, 60);
      if (!name) return fail("Informe o nome do profissional");
      const active = b.active === false ? 0 : 1;
      if (!active) {
        const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM professionals WHERE business_id = ? AND active = 1 AND id != ?").bind(biz.id, Number(path[1])).first();
        if (!n.n) return fail("Precisa ficar pelo menos um profissional ativo");
      }
      await env.DB.prepare("UPDATE professionals SET name = ?, hours_json = ?, active = ? WHERE id = ? AND business_id = ?")
        .bind(name, JSON.stringify(cleanHours(b.hours)), active, Number(path[1]), biz.id).run();
      return json({ ok: true });
    }
    if (method === "DELETE" && path[0] === "professionals" && path[1]) {
      const id = Number(path[1]);
      const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM professionals WHERE business_id = ? AND id != ?").bind(biz.id, id).first();
      if (!n.n) return fail("Não dá para excluir o único profissional");
      const future = await env.DB.prepare("SELECT COUNT(*) AS n FROM bookings WHERE professional_id = ? AND date >= ? AND status IN ('pendente','confirmado')")
        .bind(id, nowSP().date).first();
      if (future.n) return fail(`Esse profissional tem ${future.n} agendamento(s) futuros. Desative em vez de excluir.`);
      await env.DB.prepare("DELETE FROM professionals WHERE id = ? AND business_id = ?").bind(id, biz.id).run();
      return json({ ok: true });
    }

    // --- serviços ---
    if (route === "GET /services") {
      const { results } = await env.DB.prepare("SELECT * FROM services WHERE business_id = ? ORDER BY sort, id").bind(biz.id).all();
      return json({ services: results });
    }
    if (route === "POST /services" || (method === "PUT" && path[0] === "services" && path[1])) {
      const b = await body(request);
      const name = str(b.name, 60), dur = Math.round(Number(b.duration_min)), price = Math.round(Number(b.price_cents) || 0);
      if (!name) return fail("Informe o nome do serviço");
      if (!(dur >= 5 && dur <= 600)) return fail("Duração entre 5 e 600 minutos");
      if (price < 0) return fail("Preço inválido");
      if (method === "POST") {
        await env.DB.prepare("INSERT INTO services (business_id, name, duration_min, price_cents, sort) VALUES (?, ?, ?, ?, 99)")
          .bind(biz.id, name, dur, price).run();
      } else {
        await env.DB.prepare("UPDATE services SET name = ?, duration_min = ?, price_cents = ?, active = ? WHERE id = ? AND business_id = ?")
          .bind(name, dur, price, b.active === false ? 0 : 1, Number(path[1]), biz.id).run();
      }
      return json({ ok: true });
    }
    if (method === "DELETE" && path[0] === "services" && path[1]) {
      await env.DB.prepare("DELETE FROM services WHERE id = ? AND business_id = ?").bind(Number(path[1]), biz.id).run();
      return json({ ok: true });
    }

    // --- agendamentos ---
    if (route === "GET /bookings") {
      await expireUnpaid(env, biz);
      const url = new URL(request.url);
      const from = url.searchParams.get("from"), to = url.searchParams.get("to") || from;
      if (!validDate(from) || !validDate(to)) return fail("Data inválida");
      const { results } = await env.DB.prepare(
        `SELECT bk.*, p.name AS professional_name FROM bookings bk LEFT JOIN professionals p ON p.id = bk.professional_id
         WHERE bk.business_id = ? AND bk.date BETWEEN ? AND ? ORDER BY bk.date, bk.start_min`
      ).bind(biz.id, from, to).all();
      return json({ bookings: results, reminder_text: biz.reminder_text || DEFAULT_REMINDER });
    }

    if (route === "POST /bookings") { // cliente que ligou / bloqueio
      const b = await body(request);
      if (!validDate(b.date) || !validHM(b.time)) return fail("Data ou hora inválida");
      const dur = Math.round(Number(b.duration_min));
      if (!(dur >= 5 && dur <= 720)) return fail("Duração inválida");
      const pro = await env.DB.prepare("SELECT id FROM professionals WHERE id = ? AND business_id = ?").bind(Number(b.professional_id), biz.id).first();
      if (!pro) return fail("Escolha o profissional");
      const start = hm(b.time);
      const id = await insertBooking(env, {
        bizId: biz.id, proId: pro.id, date: b.date, start, end: start + dur,
        name: str(b.client_name, 80) || "Horário bloqueado", phone: digits(b.client_phone),
        services: str(b.services_text, 120) || "—", total: Math.round(Number(b.total_cents) || 0), status: "confirmado",
      });
      if (!id) return fail("Esse profissional já tem agendamento nesse horário", 409);
      return json({ ok: true, id });
    }

    if (method === "PATCH" && path[0] === "bookings" && path[1]) {
      const b = await body(request), id = Number(path[1]);
      if (b.deposit_paid === true) {
        const bk = await env.DB.prepare("SELECT * FROM bookings WHERE id = ? AND business_id = ?").bind(id, biz.id).first();
        if (!bk) return fail("Agendamento não encontrado", 404);
        if (bk.status === "cancelado") {
          const clash = await env.DB.prepare(
            "SELECT 1 FROM bookings WHERE id != ? AND professional_id = ? AND date = ? AND status != 'cancelado' AND start_min < ? AND end_min > ?"
          ).bind(id, bk.professional_id, bk.date, bk.end_min, bk.start_min).first();
          if (clash) {
            await env.DB.prepare("UPDATE bookings SET deposit_paid = 1 WHERE id = ?").bind(id).run();
            return fail("Sinal registrado, mas o horário venceu e já foi ocupado. Combine outro horário com o cliente.", 409);
          }
        }
        await env.DB.prepare("UPDATE bookings SET deposit_paid = 1, status = CASE WHEN status IN ('pendente','cancelado') THEN 'confirmado' ELSE status END WHERE id = ? AND business_id = ?")
          .bind(id, biz.id).run();
        return json({ ok: true });
      }
      if (!STATUSES.includes(b.status)) return fail("Status inválido");
      if (b.status !== "cancelado") { // reabrir só se o horário ainda estiver livre
        const bk = await env.DB.prepare("SELECT * FROM bookings WHERE id = ? AND business_id = ?").bind(id, biz.id).first();
        if (bk?.status === "cancelado") {
          const clash = await env.DB.prepare(
            "SELECT 1 FROM bookings WHERE id != ? AND professional_id = ? AND date = ? AND status != 'cancelado' AND start_min < ? AND end_min > ?"
          ).bind(id, bk.professional_id, bk.date, bk.end_min, bk.start_min).first();
          if (clash) return fail("Esse horário já foi ocupado por outro agendamento");
        }
      }
      await env.DB.prepare("UPDATE bookings SET status = ? WHERE id = ? AND business_id = ?").bind(b.status, id, biz.id).run();
      return json({ ok: true });
    }

    if (method === "GET" && path[0] === "bookings" && path[2] === "pix") { // Pix do sinal para reenviar
      const bk = await env.DB.prepare("SELECT * FROM bookings WHERE id = ? AND business_id = ?").bind(Number(path[1]), biz.id).first();
      if (!bk || !bk.deposit_cents) return fail("Sem sinal neste agendamento", 404);
      return json({ pix: pixFor(biz, bk.deposit_cents, bk.id), deposit_cents: bk.deposit_cents });
    }

    return fail("Rota não encontrada", 404);
  } catch (e) {
    console.error(e);
    return fail("Erro interno: " + (e?.message || e), 500);
  }
}
