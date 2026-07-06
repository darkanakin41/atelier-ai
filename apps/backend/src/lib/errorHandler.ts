import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export function zodErrorHandler(error: FastifyError, _req: FastifyRequest, reply: FastifyReply) {
  if (error instanceof ZodError) {
    return reply.status(400).send({ error: "invalid request", issues: error.issues });
  }
  return reply.send(error);
}
