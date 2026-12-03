import { SupervisorRefused, type OwnerRequest, type SupervisedRecord } from './supervisor.js';

/** Agent-side client of the local supervisor. Refusals keep their reason; anything else is "unreachable". */
export function httpSupervisor(base: string) {
  async function post(path: string, body: unknown, ms: number): Promise<SupervisedRecord> {
    const response = await fetch(new URL(path, base), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(ms), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const answer = await response.json() as SupervisedRecord & { refused?: string };
    if (response.status === 403 && typeof answer.refused === 'string') throw new SupervisorRefused(answer.refused);
    if (response.status !== 200) throw new Error(`Supervisor answered ${response.status}`);
    return answer;
  }
  return {
    request: (r: OwnerRequest) => post('/request', r, 100_000), // Outlasts the device approval.
    settlement: (id: string, transaction: string) => post('/settlement', { id, transaction }, 30_000),
  };
}
