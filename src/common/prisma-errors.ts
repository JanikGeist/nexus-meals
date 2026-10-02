import { Prisma } from "@prisma/client";

/** A unique constraint rejected the write (Prisma P2002). */
export function isUniqueViolation(
  err: unknown,
): err is Prisma.PrismaClientKnownRequestError {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}
