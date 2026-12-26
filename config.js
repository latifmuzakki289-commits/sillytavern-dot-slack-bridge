export const MODEL = 'dot-gpt-6.2-astra-ultra';
export const SYNTHETIC_USER_MESSAGE = 'DOT BRIDGE TEST';
export const safeId = /^[A-Za-z0-9_-]{8,64}$/;
export function getConfig(env = process.env) {
  const port = Number(env.DOT_BRIDGE_PORT || 8771);
  const mode = env.DOT_BRIDGE_MODE || 'test';
  const localToken = env.DOT_BRIDGE_TOKEN || '';
  const slackToken = env.DOT_SLACK_USER_TOKEN || '';
  const channel = env.DOT_SLACK_CHANNEL_ID || '';
  const owner = env.DOT_SLACK_OWNER_ID || '';
  const bot = env.DOT_SLACK_DOT_BOT_ID || '';
  const workspace = env.DOT_SLACK_TEAM_ID || '';
  const runId = env.DOT_BRIDGE_RUN_ID || '';
  const waitMs = Number(env.DOT_BRIDGE_TIMEOUT_MS || 180000);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid DOT_BRIDGE_PORT');
  if (!['test', 'private'].includes(mode)) throw new Error('Invalid DOT_BRIDGE_MODE');
  if (localToken.length < 32 || /\s/.test(localToken)) throw new Error('Set a local bridge secret with at least 32 characters');
  if (!slackToken.startsWith('xoxp-') || /\s/.test(slackToken)) throw new Error('Set an authorized Slack user OAuth token locally (not a bot token)');
  if (![channel,owner,bot,workspace].every(id => /^[A-Z][A-Z0-9]{7,}$/.test(id)) || owner === bot) throw new Error('Set verified Slack channel/owner/Dot bot/team IDs');
  if (!safeId.test(runId)) throw new Error('Set a fresh bridge run ID (8-64 letters, digits, _ or -)');
  if (!Number.isInteger(waitMs) || waitMs < 10000 || waitMs > 300000) throw new Error('Invalid timeout (10000..300000 ms)');
  return {port, mode, localToken, slackToken, channel, owner, bot, workspace, runId, waitMs, pollMs: 3000};
}
