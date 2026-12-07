export function demoSpec(tag: string) {
  return {
    title: '交叉核对 · ' + tag,
    strategy: 'coordinator',
    trigger: 'manual',
    limits: { turns: 15, messages: 22, hops: 12 },
    members: [
      {
        key: 'A',
        name: '任务协调',
        provider: 'codex',
        targets: ['B', 'C'],
        goal:
          'Coordinate the following exchange with actual tools. First call workbench_request_work to B asking for 17+25 with marker ' +
          tag +
          '. Wait. When B replies, ask B a NEW follow-up using request_work: double the first result. End that turn. After the SECOND reply request C to independently check both numbers (include them and the marker). Wait for C reply. Then submit {summary: "..."} with both numbers. Never submit before C replies.',
      },
      {
        key: 'B',
        name: '独立计算',
        provider: 'google',
        targets: ['A'],
        goal: 'For each request from A compute the requested answer. Use workbench_reply with the CURRENT message id and marker. After the first reply end the turn. After the second reply ALSO submit your final {summary:"..."}. Do not send extra messages.',
      },
      {
        key: 'C',
        name: '结果复核',
        provider: 'codex',
        targets: ['A'],
        goal: 'Check the numbers from A independently. Reply via workbench_reply to the current request id with the marker, then call workbench_submit_task with {summary:"..."}.',
      },
    ],
  };
}
