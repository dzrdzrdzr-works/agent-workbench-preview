import { test, expect, vi } from 'vitest';
import type { Rpc } from '../../packages/adapters/rpc.ts';
import {
  setNativeOption,
  nativeOptions,
  applyNativeOptions,
} from '../../packages/adapters/native-options.ts';
import { profileFor } from '../../packages/contracts/calls.ts';
import { Broker } from '../../packages/tools/broker.ts';

const schema = (speed: boolean, mode: string) => ({
  configOptions: [
    { id: 'speed', type: 'boolean', name: 'Fast responses', currentValue: speed },
    {
      id: 'mode',
      type: 'select',
      name: 'Mode',
      category: 'mode',
      currentValue: mode,
      options: [
        { name: 'Normal', value: 'default' },
        { name: 'Plan', value: 'plan' },
        { name: 'YOLO', value: 'yolo' },
      ],
    },
  ],
});
test('only select values advertised by the current session; merge and restore turn-level choices', async () => {
  let config = schema(false, 'default');
  const rpc = {
    request: vi.fn(async (_method: string, p: any) => {
      config =
        p.configId === 'mode'
          ? schema(config.configOptions[0].currentValue as boolean, p.value)
          : schema(p.value, config.configOptions[1].currentValue as string);
      return config;
    }),
  } as unknown as Rpc;
  expect(
    nativeOptions(config)
      .find((x) => x.id === 'mode')
      ?.choices.at(-1)?.disabled,
  ).toBe(true);
  const chosen = profileFor(
    { defaults: { native: { mode: 'plan' } }, rules: { request: { native: { speed: false } } } },
    'request',
    { native: { speed: true } },
  );
  const out = await applyNativeOptions(
    rpc,
    'one',
    config,
    { speed: false, mode: 'default' },
    chosen.native,
  );
  expect(nativeOptions(out).map((x) => x.current)).toEqual([true, 'plan']);
  await expect(setNativeOption(rpc, 'one', out, 'mode', 'yolo')).rejects.toThrow();
  await expect(setNativeOption(rpc, 'one', out, 'missing', true)).rejects.toThrow();
  const back = await applyNativeOptions(rpc, 'one', out, { speed: false, mode: 'default' });
  expect(nativeOptions(back).map((x) => x.current)).toEqual([false, 'default']);
  expect(rpc.request).toHaveBeenCalledWith(
    'session/set_config_option',
    { sessionId: 'one', configId: 'speed', type: 'boolean', value: true },
    12000,
  );
});
test('MCP HTTP calls the existing scoped tool handler and rejects a released token', async () => {
  const broker = new Broker();
  try {
    const applied = vi.fn(() => ({ ok: true, value: 'from runtime' })),
      lease = await broker.bind(applied);
    const headers = Object.fromEntries(lease.http.headers.map((x) => [x.name, x.value]));
    async function invoke(method: string, params: object = {}, token = headers) {
      return fetch(lease.http.url, {
        method: 'POST',
        headers: {
          ...token,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
      });
    }
    expect(
      (await (await invoke('initialize', { protocolVersion: '2025-06-18' })).json()).result
        .protocolVersion,
    ).toBe('2025-06-18');
    expect((await (await invoke('tools/list')).json()).result.tools.length).toBeGreaterThan(0);
    expect(
      (
        await (
          await invoke('tools/call', {
            name: 'workbench_report_progress',
            arguments: { body: 'progress' },
          })
        ).json()
      ).result.isError,
    ).toBe(false);
    expect(applied).toHaveBeenCalledWith('http:7', 'workbench_report_progress', { body: 'progress' });
    lease.release();
    expect((await invoke('tools/list')).status).toBe(403);
  } finally {
    await broker.close();
  }
});
