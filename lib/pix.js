// Gera o "Pix Copia e Cola" (BR Code estático, padrão do Banco Central) com valor.

const tlv = (id, value) => id + String(value.length).padStart(2, "0") + value;

function crc16(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

// remove acentos e caracteres fora do padrão
const clean = (s, max) =>
  String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .\-]/g, "").trim().toUpperCase().slice(0, max);

export function normalizePixKey(key, type) {
  key = String(key || "").trim();
  const d = key.replace(/\D/g, "");
  switch (type) {
    case "cpf": return d.length === 11 ? d : null;
    case "cnpj": return d.length === 14 ? d : null;
    case "email": return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(key) ? key.toLowerCase() : null;
    case "telefone": {
      let p = d;
      if (p.length === 10 || p.length === 11) p = "55" + p;
      return p.length >= 12 && p.length <= 13 ? "+" + p : null;
    }
    case "aleatoria":
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key) ? key.toLowerCase() : null;
    default: return null;
  }
}

export function pixPayload({ key, name, city, amountCents, txid }) {
  const account = tlv("00", "br.gov.bcb.pix") + tlv("01", key);
  let p =
    tlv("00", "01") +
    tlv("26", account) +
    tlv("52", "0000") +
    tlv("53", "986") +
    (amountCents > 0 ? tlv("54", (amountCents / 100).toFixed(2)) : "") +
    tlv("58", "BR") +
    tlv("59", clean(name, 25) || "RECEBEDOR") +
    tlv("60", clean(city, 15) || "SAO PAULO") +
    tlv("62", tlv("05", (String(txid || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 25)) || "***")) +
    "6304";
  return p + crc16(p);
}
