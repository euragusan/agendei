# Agendei v2 — agenda online para barbearias e salões

Roda 100% no Cloudflare: **Pages** (site + API) e **D1** (banco). Cada negócio tem seu link `/b/nome-do-negocio`.

## O que tem
- Cadastro, login, **trocar senha** e **esqueci minha senha**
- Página do cliente: serviços (soma tempo e preço) → **profissional** (ou "sem preferência") → dia/horário → confirmação
- **Sinal via Pix**: QR Code + copia e cola com o valor certo (fixo ou %), prazo para pagar e liberação automática do horário
- **Vários profissionais**, cada um com agenda e horário próprios; "sem preferência" distribui para quem estiver livre
- **WhatsApp automático** (Z-API ou Evolution API): confirmação + Pix para o cliente, aviso de novo agendamento para o dono e **lembrete X horas antes**
- Sem API: botão **"Lembrar"** na agenda abre o WhatsApp com a mensagem pronta
- Painel: agenda por dia/profissional, sinal recebido, reenviar Pix, confirmar/concluir/faltou/cancelar, lançar cliente ou bloquear horário
- **/admin** (só você): lista todos os negócios e gera link de nova senha para mandar pelo WhatsApp

## Colocar no ar (pelo navegador)

### 1. GitHub
github.com → **New repository** → `agendei` → **Private** → **Create** → **uploading an existing file** → arraste o conteúdo da pasta (`functions`, `lib`, `public`, `schema.sql`, `migracao_v2.sql`, `wrangler.toml`, `README.md`) → **Commit changes**.

### 2. Banco D1
dash.cloudflare.com → **Storage & Databases → D1** → **Create database** → `agendei-db` → aba **Console**:
- Instalação nova: cole `schema.sql` → **Execute**
- Já tinha a versão 1 rodando: cole `migracao_v2.sql` → **Execute** (uma vez só)

### 3. Pages
**Workers & Pages → Create → Pages → Connect to Git** → repositório `agendei`
- Framework preset: **None** · Build command: *(vazio)* · Build output directory: `public`
- **Save and Deploy**

### 4. Ligar o banco e as chaves
Projeto do Pages → **Settings**:
- **Bindings → Add → D1 database** → Variable name `DB` → `agendei-db`
- **Variables and Secrets → Add** (tipo **Secret**):
  | Nome | Para quê | Valor |
  |---|---|---|
  | `ADMIN_KEY` | entrar no /admin | uma senha forte inventada por você |
  | `CRON_KEY` | proteger o disparo dos lembretes | outra senha forte |
  | `RESEND_API_KEY` | *(opcional)* e-mail de "esqueci a senha" | chave do resend.com |
  | `MAIL_FROM` | *(opcional)* remetente | `Agendei <nao-responda@seudominio.com.br>` |

Depois: **Deployments → … → Retry deployment**.

### 5. Lembretes automáticos (agendador grátis)
O Pages não tem relógio próprio, então um serviço grátis chama o sistema a cada 10 min:
1. Crie conta em **cron-job.org** → **Create cronjob**
2. URL: `https://SEU-SITE.pages.dev/api/cron?key=SUA_CRON_KEY`
3. Execução: a cada **10 minutos** → **Create**

Só envia para negócios que configuraram Z-API ou Evolution API no painel.

### 6. Esqueci minha senha
- **Com e-mail** (Resend configurado, com domínio verificado): o cliente recebe o link sozinho.
- **Sem e-mail**: o cliente vê "fale com o suporte". Você abre `/admin`, clica em **Link de nova senha** e manda pelo WhatsApp (vale 1 hora).
- Coloque seu WhatsApp de suporte em `public/esqueci.html`, na linha `const SUPPORT_WHATSAPP = "";`

## Configurar WhatsApp automático (no painel → Configurações)
- **Z-API** (z-api.io, pago, mais simples): ID da instância + Token da instância + Client-Token (aba Segurança)
- **Evolution API** (gratuita, precisa de um servidor seu): URL `https://…` + nome da instância + API Key
- Clique em **Enviar mensagem de teste** para conferir.

## Trocar o nome do produto
`public/js/common.js`, linha 2: `window.BRAND = "Agendei";`

## Testar no computador (opcional)
```
npm i -g wrangler
npx wrangler d1 execute agendei-db --local --file=schema.sql
echo ADMIN_KEY=teste> .dev.vars
echo CRON_KEY=teste>> .dev.vars
npx wrangler pages dev
```

## Limitações conhecidas
- O Pix é conferido por você ("Sinal recebido"). Confirmação automática exige integração com Mercado Pago/PSP.
- Tokens da API de WhatsApp ficam guardados no banco (só o dono do negócio acessa pelo painel).
