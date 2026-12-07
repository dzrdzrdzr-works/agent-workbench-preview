// These IDs are persisted in existing workspaces. A CLI can offer models from multiple vendors.
export const executors = {
  codex: {
    label: 'Codex',
    executor: 'Codex app-server',
    publisher: 'OpenAI',
    command: 'codex',
    npm: '@openai/codex',
    args: ['app-server'],
  },
  google: {
    label: 'Antigravity ACP',
    executor: 'Antigravity ACP',
    publisher: 'Google',
    command: 'agy',
    npm: '',
    args: ['acp', '--disable-telemetry', '--include-default-customizations=false'],
  },
  gemini: {
    label: 'Gemini CLI（企业 / API）',
    executor: 'Gemini CLI ACP',
    publisher: 'Google',
    command: 'gemini',
    npm: '@google/gemini-cli',
    args: [],
  },
  dsh: {
    label: 'DeepSeek Harness（DSH）',
    executor: 'DeepSeek Harness',
    publisher: 'DeepSeek',
    command: 'dsh',
    npm: '@deepseek-ai/dsh',
    args: ['--profile', 'acp'],
  },
  opencode: {
    label: 'OpenCode',
    executor: 'OpenCode',
    publisher: 'OpenCode',
    command: 'opencode',
    npm: '@opencode/cli',
    args: ['acp'],
  },
  copilot: {
    label: 'GitHub Copilot CLI',
    executor: 'GitHub Copilot CLI',
    publisher: 'GitHub',
    command: 'copilot',
    npm: '@github/copilot',
    args: ['--acp', '--stdio'],
  },
  qwen: {
    label: 'Qwen Code',
    executor: 'Qwen Code',
    publisher: 'Qwen',
    command: 'qwen',
    npm: '@qwen-code/qwen-code',
    args: ['--acp'],
  },
  kimi: {
    label: 'Kimi Code',
    executor: 'Kimi Code',
    publisher: 'Moonshot AI',
    command: 'kimi',
    npm: '@moonshot-ai/kimi-code',
    args: ['acp'],
  },
} as const;

export type Provider = keyof typeof executors;
export const providerIds = Object.keys(executors) as Provider[];
export const expandedIds: Provider[] = ['dsh', 'opencode', 'copilot', 'qwen', 'kimi'];
export function isProvider(id: unknown): id is Provider {
  return typeof id === 'string' && Object.hasOwn(executors, id);
}
export function excludedModel(model: string) {
  return /anthropic|claude|(?:^|[\s/:_.-])(?:sonnet|opus|haiku)(?:$|[\s/:_.\d-])/i.test(model);
}
