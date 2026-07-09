import { z } from "zod";

export const MachineSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(255),
  hostname: z.string().min(1).max(255),
  pairedAt: z.string().datetime(),
  lastSeenAt: z.string().datetime().nullable(),
  online: z.boolean(),
});

// Pairing is server-arbitrated: the backend mints id/pairedAt, so a client
// only ever submits name+hostname (unlike Create*Schema resources elsewhere,
// where the client mints the id).
export const PairMachineSchema = MachineSchema.pick({ name: true, hostname: true });

export type Machine = z.infer<typeof MachineSchema>;
export type PairMachine = z.infer<typeof PairMachineSchema>;
