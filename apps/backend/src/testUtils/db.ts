import { vi } from "vitest";

// Shared by every test that exercises a db.transaction(tx => tx.update(...).set(...).where(...).returning())
// call: wires a fake tx whose update().set().where().returning() resolves to
// the given rows, and whose execute() (used by notify()) is a spy — then
// makes mockDb.transaction invoke the real callback with that fake tx.
export function mockTxUpdate(mockDb: { transaction: ReturnType<typeof vi.fn> }, rows: unknown[]) {
  const chain = { set: vi.fn(), where: vi.fn(), returning: vi.fn() };
  chain.set.mockReturnValue(chain);
  chain.where.mockReturnValue(chain);
  chain.returning.mockResolvedValue(rows);
  const execute = vi.fn().mockResolvedValue(undefined);
  const tx = { update: vi.fn().mockReturnValue(chain), execute };
  mockDb.transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));
  return { chain, execute, tx };
}
