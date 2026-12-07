import { probeMany } from '../packages/adapters/probe.ts';
const rows = await probeMany();
console.log(
  JSON.stringify(
    rows.map((r) => ({
      provider: r.provider,
      version: r.version,
      handshake: r.protocol,
      auth: r.auth,
      resume: r.capabilities.resume?.evidence,
    })),
    null,
    2,
  ),
);
