import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { permission } from '../../packages/adapters/execute.ts';
it('Codex 0.171.0 生成 schema 和 ACP 权限回执', () => {
  const validator = new Ajv({ strict: false });
  for (const [name, value] of [
    [
      'DynamicToolCallParams',
      { arguments: {}, callId: 'c', threadId: 's', tool: 'workbench_reply', turnId: 't' },
    ],
    ['DynamicToolCallResponse', { success: true, contentItems: [{ type: 'inputText', text: 'ok' }] }],
  ] as const) {
    const schema = JSON.parse(readFileSync('tests/fixtures/codex/' + name + '.json', 'utf8'));
    delete schema.$schema;
    expect(validator.compile(schema)(value)).toBe(true);
  }
  const opts = [
    { kind: 'allow_once', optionId: 'yes' },
    { kind: 'reject_once', optionId: 'no' },
  ];
  expect(permission({ toolCall: { title: 'workbench_reply' }, options: opts }).outcome.optionId).toBe(
    'yes',
  );
  expect(permission({ toolCall: { title: 'terminal' }, options: opts }).outcome.optionId).toBe('no');
});
