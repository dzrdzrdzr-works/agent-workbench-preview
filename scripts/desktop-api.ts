import { readFileSync } from 'node:fs';
import { readDesktopApi } from '../apps/runtime/desktop-api.ts';

const usage = `用法
  pnpm desktop:api status
  pnpm desktop:api get /api/...
  pnpm desktop:api post /api/... 输入.json
  pnpm desktop:api command 操作 输入.json 幂等键
  输入.json 可用 - 从标准输入读取。`;

async function main() {
  const args = process.argv.slice(2);
  const [mode, target, file, key] = args;
  if (!mode || mode === '--help') {
    console.log(usage);
    return;
  }
  const argumentCounts: Record<string, number> = { status: 1, get: 2, post: 3, command: 4 };
  if (argumentCounts[mode] !== args.length) throw Error(usage);

  const connection = readDesktopApi();
  async function request(path: string, data?: unknown, idempotencyKey?: string) {
    const url = new URL(path, connection.origin);
    if (!path.startsWith('/api/') || url.origin !== connection.origin || !url.pathname.startsWith('/api/') || url.hash)
      throw Error('请输入 /api/ 开头的工作台接口路径');
    const headers: Record<string, string> = { authorization: 'Bearer ' + connection.token };
    if (data !== undefined) headers['content-type'] = 'application/json';
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    const reply = await fetch(url, {
      method: data === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(data),
      redirect: 'error', signal: AbortSignal.timeout(30000),
    });
    const result = await reply.json();
    if (!reply.ok) throw Error(`${reply.status} ${result.code ?? ''} ${result.message ?? ''}`.trim());
    return result;
  }

  const status = await request('/api/status');
  if (status.apiVersion !== 1 || status.pid !== connection.pid) throw Error('桌面 API 连接已失效，请重新启动工作台');
  let result = status;
  if (mode === 'get') result = await request(target);
  if (mode === 'post' || mode === 'command') {
    const data = JSON.parse(readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, ''));
    result = mode === 'post'
      ? await request(target, data)
      : await request('/api/command', { action: target, data, expected: status.revision }, key);
  }
  console.log(JSON.stringify(result, null, 2));
}

main().catch((err: Error) => {
  console.error(err instanceof SyntaxError ? '输入或响应不是有效的 JSON' : err.message);
  process.exitCode = 1;
});
