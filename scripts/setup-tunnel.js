'use strict';
/**
 * Prepara o Cloudflare Tunnel do jogo e gera o cloudflared.yml.
 *
 * - Sem login na Cloudflare nesta máquina: abre o navegador (cloudflared tunnel login).
 * - Tunnel ainda não existe: cria.
 * - Tunnel existe mas as credenciais não estão nesta máquina (outro notebook): baixa com
 *   `cloudflared tunnel token --cred-file`.
 * - Aponta o DNS do hostname para o tunnel (sem sobrescrever registro de outro tunnel).
 *
 * Uso: node scripts/setup-tunnel.js [caminho-do-cloudflared]
 * Variáveis opcionais: QSE_TUNNEL (nome), QSE_HOSTNAME, QSE_PORT, QSE_CONFIG (arquivo de saída).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TUNNEL_NAME = process.env.QSE_TUNNEL || 'quem-sou-eu';
const HOSTNAME = process.env.QSE_HOSTNAME || 'quemsoueu.iagofreire.dev';
const PORT = Number(process.env.QSE_PORT) || 3000;
const CONFIG_PATH = path.resolve(process.env.QSE_CONFIG || path.join(__dirname, '..', 'cloudflared.yml'));
const CLOUDFLARED = process.argv[2] || 'cloudflared';
const CF_DIR = path.join(os.homedir(), '.cloudflared');
const CERT = path.join(CF_DIR, 'cert.pem');

// Config vazio e isolado: impede que um ~/.cloudflared/config.yml de outro projeto interfira.
const ISOLATED_CONFIG = path.join(os.tmpdir(), 'quem-sou-eu-cloudflared-empty.yml');

function fail(message) {
  console.error(`[ERRO] ${message}`);
  process.exit(1);
}

function cloudflared(args, { interactive = false } = {}) {
  const result = spawnSync(CLOUDFLARED, ['tunnel', '--config', ISOLATED_CONFIG, ...args], {
    encoding: 'utf8',
    stdio: interactive ? 'inherit' : 'pipe',
    windowsHide: true,
  });
  if (result.error) fail(`não consegui rodar o cloudflared (${result.error.message}).`);
  return { ok: result.status === 0, out: result.stdout || '', err: result.stderr || '' };
}

function readYamlValue(text, key) {
  const match = text.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return match ? match[1].trim().replace(/^["']|["']$/g, '') : null;
}

/** cloudflared.yml já existe e aponta para um arquivo de credenciais que existe? */
function existingConfigIsUsable() {
  if (!fs.existsSync(CONFIG_PATH)) return false;
  const credentials = readYamlValue(fs.readFileSync(CONFIG_PATH, 'utf8'), 'credentials-file');
  return Boolean(credentials && fs.existsSync(credentials));
}

function ensureLogin() {
  if (fs.existsSync(CERT)) return;
  console.log('Primeira vez nesta máquina: entre na sua conta da Cloudflare no navegador');
  console.log(`e autorize o domínio de ${HOSTNAME}.`);
  const login = cloudflared(['login'], { interactive: true });
  if (!login.ok || !fs.existsSync(CERT)) fail('o login na Cloudflare não foi concluído.');
}

function findTunnel() {
  const list = cloudflared(['list', '--output', 'json', '--name', TUNNEL_NAME]);
  if (!list.ok) fail(`não consegui listar os tunnels.\n${list.err.trim()}`);
  let tunnels;
  try {
    tunnels = JSON.parse(list.out || '[]');
  } catch {
    fail('resposta inesperada do cloudflared ao listar os tunnels.');
  }
  // O cloudflared devolve deleted_at "0001-01-01T00:00:00Z" para tunnels ativos.
  const isActive = (t) => !t.deleted_at || t.deleted_at.startsWith('0001-');
  return (tunnels || []).find((t) => t.name === TUNNEL_NAME && isActive(t)) || null;
}

function createTunnel() {
  console.log(`Criando o tunnel "${TUNNEL_NAME}"...`);
  const created = cloudflared(['create', TUNNEL_NAME]);
  if (!created.ok) fail(`não consegui criar o tunnel.\n${created.err.trim()}`);
  const tunnel = findTunnel();
  if (!tunnel) fail('o tunnel foi criado mas não apareceu na lista.');
  return tunnel.id;
}

function ensureCredentials(id) {
  const credentials = path.join(CF_DIR, `${id}.json`);
  if (fs.existsSync(credentials)) return credentials;
  console.log('Baixando as credenciais do tunnel para esta máquina...');
  const token = cloudflared(['token', '--cred-file', credentials, id]);
  if (!token.ok || !fs.existsSync(credentials)) {
    fail(`não consegui baixar as credenciais do tunnel.\n${token.err.trim()}`);
  }
  return credentials;
}

function ensureDns(id) {
  const route = cloudflared(['route', 'dns', id, HOSTNAME]);
  if (route.ok) return;
  console.warn(`[AVISO] Não consegui apontar ${HOSTNAME} para o tunnel:`);
  console.warn(route.err.trim());
  console.warn('Se o endereço já aponta para outro tunnel, corrija no painel da Cloudflare (DNS).');
}

function writeConfig(id, credentials) {
  const yaml = [
    '# Gerado por scripts/setup-tunnel.js. Não publique este arquivo.',
    `tunnel: ${id}`,
    `credentials-file: ${credentials}`,
    'no-autoupdate: true',
    '',
    'ingress:',
    `  - hostname: ${HOSTNAME}`,
    `    service: http://localhost:${PORT}`,
    '  - service: http_status:404',
    '',
  ].join('\n');
  fs.writeFileSync(CONFIG_PATH, yaml, 'utf8');
}

function main() {
  if (existingConfigIsUsable()) {
    console.log('Tunnel já configurado nesta máquina.');
    return;
  }
  fs.mkdirSync(CF_DIR, { recursive: true });
  fs.writeFileSync(ISOLATED_CONFIG, 'no-autoupdate: true\n', 'utf8');

  ensureLogin();
  const existing = findTunnel();
  const id = existing ? existing.id : createTunnel();
  const credentials = ensureCredentials(id);
  ensureDns(id);
  writeConfig(id, credentials);
  console.log(`Tunnel "${TUNNEL_NAME}" pronto para ${HOSTNAME}.`);
}

main();
