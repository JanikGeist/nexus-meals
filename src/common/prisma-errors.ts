import { Prisma } from "@prisma/client";

/** A unique constraint rejected the write (Prisma P2002). */
export function isUniqueViolation(
  err: unknown,
): err is Prisma.PrismaClientKnownRequestError {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

/** MySQL deadlock (1213) or lock wait timeout (1205), as Prisma reports them. */
export function isDeadlock(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2034") return true;
    if (err.code === "P2010") {
      const code = (err.meta as { code?: string } | undefined)?.code;
      return code === "1213" || code === "1205";
    }
  }
  return false;
}
