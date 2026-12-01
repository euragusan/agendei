// Envio automático de WhatsApp via Z-API ou Evolution API (configurado por cada negócio no painel).

export const waEnabled = (biz) =>
  (biz.wa_provider === "zapi" && biz.wa_instance && biz.wa_token) ||
  (biz.wa_provider === "evolution" && biz.wa_url && biz.wa_instance && biz.wa_token);

export async function sendWhatsApp(biz, phone, text) {
  let p = String(phone || "").replace(/\D/g, "");
  if (!p) return { ok: false, error: "sem telefone" };
  if (p.length <= 11) p = "55" + p;
  try {
    let res;
    if (biz.wa_provider === "zapi") {
      res = await fetch(
        `https://api.z-api.io/instances/${encodeURIComponent(biz.wa_instance)}/token/${encodeURIComponent(biz.wa_token)}/send-text`,
        {
          method: "POST",
          headers: { "content-type": "application/json", ...(biz.wa_client_token ? { "Client-Token": biz.wa_client_token } : {}) },
          body: JSON.stringify({ phone: p, message: text }),
        }
      );
    } else if (biz.wa_provider === "evolution") {
      res = await fetch(`${biz.wa_url.replace(/\/+$/, "")}/message/sendText/${encodeURIComponent(biz.wa_instance)}`, {
        method: "POST",
        headers: { "content-type": "application/json", apikey: biz.wa_token },
        body: JSON.stringify({ number: p, text }),
      });
    } else return { ok: false, error: "WhatsApp automático não configurado" };
    if (!res.ok) return { ok: false, error: `API respondeu ${res.status}: ${(await res.text()).slice(0, 200)}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export const DEFAULT_REMINDER =
  "Olá, {nome}! Lembrete do seu horário na {negocio}: {servicos} com {profissional} — {quando}. Se precisar desmarcar, é só responder esta mensagem.";

export function fillTemplate(tpl, vars) {
  return String(tpl || DEFAULT_REMINDER).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}
