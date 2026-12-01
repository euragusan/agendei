// Funções compartilhadas pelas páginas
window.BRAND = "Agendei"; // troque aqui o nome do seu produto

async function api(path, opts = {}) {
  const res = await fetch("/api" + path, {
    method: opts.method || "GET",
    headers: opts.body ? { "content-type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || "Erro " + res.status);
    e.status = res.status;
    throw e;
  }
  return data;
}
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (c) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const dur = (m) => (m >= 60 ? Math.floor(m / 60) + "h" + (m % 60 ? String(m % 60).padStart(2, "0") : "") : m + " min");
const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const WEEK_FULL = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
function addDays(dateStr, n) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const weekday = (dateStr) => new Date(dateStr + "T00:00:00Z").getUTCDay();
const brDate = (dateStr) => dateStr.split("-").reverse().slice(0, 2).join("/");
const waLink = (phone, text) => {
  let p = String(phone || "").replace(/\D/g, "");
  if (p.length <= 11) p = "55" + p;
  return "https://wa.me/" + p + (text ? "?text=" + encodeURIComponent(text) : "");
};
document.addEventListener("DOMContentLoaded", () => {
  $$("[data-brand]").forEach((el) => (el.innerHTML = esc(BRAND).replace(/(.)$/, "$1<span>.</span>")));
});
