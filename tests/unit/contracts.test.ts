import { describe, it, expect } from 'vitest';
import { freezeMember, acyclic, limits } from '../../packages/domain/contract.ts';
import { validateSchema } from '../../packages/tools/artifacts.ts';
describe('冻结合同', () => {
  it('对子权限取交集，预算取严格值', () => {
    const s = freezeMember(
      {
        key: 'A',
        tools: ['workbench_reply', 'workbench_send_message'],
        targets: ['B', 'C'],
        inputKeys: ['price', 'note'],
        limits: { slots: 4 },
      },
      { tools: ['workbench_reply'], targets: ['B'], inputKeys: ['price'], limits: { slots: 2 } },
    );
    expect(s.tools).toEqual(['workbench_reply']);
    expect(s.targets).toEqual(['B']);
    expect(s.inputKeys).toEqual(['price']);
    expect(s.limits.slots).toBe(2);
  });
  it('拒绝无法强制的隔离要求与引用环', () => {
    expect(() => freezeMember({ key: 'A', hard: ['filesystemScope'] })).toThrow();
    expect(() =>
      acyclic(
        ['A', 'B'],
        [
          ['A', 'B'],
          ['B', 'A'],
        ],
      ),
    ).toThrow();
    expect(() => limits({ slots: -1 })).toThrow();
  });
  it('拒绝错误结构', () =>
    expect(validateSchema({ type: 'object', required: ['summary'] }, {}).pass).toBe(false));
});
