export type CapabilityStatus = 'ready' | 'declared' | 'missing' | 'unknown';
export type Feature = { id: string; state: CapabilityStatus; source: string };
export type CapabilitySnapshot = {
  protocol: string;
  scope?:string;
  features: Feature[];
  authMethods: { id: string; name: string }[];
};
export const capabilityLabels: Record<string, string> = {
  create: '创建原生会话',
  list: '列出原生会话',
  resume: '保留历史续用',
  fork: '从原生会话分支',
  close: '关闭原生会话',
  cancel: '取消当前回合',
  steer: '向当前回合追加',
  mcpStdio: '工作台工具 · MCP stdio',
  mcpHttp: 'MCP HTTP',
  mcpSse: 'MCP SSE',
  text: '文本输入',
  image: '图片输入',
  audio: '音频输入',
  embeddedContext: '嵌入资料',
  additionalDirectories: '额外工作目录',
  models: '账户模型目录',
  reasoning: '推理档位',
  serviceTiers: '服务档位',
  skills: '原生技能',
  permissionProfiles: '原生权限配置',
  policyRead: 'Codex 只读工作目录',
  policyWrite: 'Codex 工作区写入',
  legacyModes: '传统会话模式',
  optionBoolean: '会话布尔选项',
  selectedTerminal: '客户端终端',
};
