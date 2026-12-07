import { AsyncLocalStorage } from 'node:async_hooks';
import type { Provider } from '../contracts/executors.ts';
export type AccountContext = { id: string; provider: Provider; name: string; isolated: boolean; env: NodeJS.ProcessEnv; fileAuth?: boolean; run?: string; root?: string; purpose?: string };
const contexts = new AsyncLocalStorage<AccountContext>();
export const currentAccount = () => contexts.getStore();
export function withAccount<T>(account: AccountContext | undefined, work: () => T): T { return account ? contexts.run(account, work) : work(); }
