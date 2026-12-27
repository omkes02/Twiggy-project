import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { isAppError } from "@/lib/errors";

export function jsonError(err: unknown) {
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error_code: "INVALID_INPUT",
        message: "Invalid request payload.",
        details: err.flatten(),
      },
      { status: 400 },
    );
  }

  if (isAppError(err)) {
    const headers: HeadersInit =
      err.status === 401
        ? { "WWW-Authenticate": 'Bearer realm="twiggy-mcp"' }
        : {};
    return NextResponse.json(
      {
        error_code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
      { status: err.status, headers },
    );
  }

  console.error("Unhandled API error:", err);
  return NextResponse.json(
    {
      error_code: "INTERNAL_ERROR",
      message: "Something went wrong. Please try again.",
    },
    { status: 500 },
  );
}
