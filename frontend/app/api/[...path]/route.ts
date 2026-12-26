import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

const COOKIE_NAME = "ring_session";

function upstreamBase(): string {
  return (
    process.env.API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:8000"
  ).replace(/\/$/, "");
}

function setSessionCookie(res: NextResponse, token: string, maxAge: number, req: NextRequest) {
  const isHttps =
    req.nextUrl.protocol === "https:" ||
    req.headers.get("x-forwarded-proto") === "https";
  res.cookies.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: "lax",
    path: "/",
    maxAge: maxAge > 0 ? maxAge : 86400,
  });
}

async function handleProxy(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const subPath = path.join("/");
  const targetUrl = `${upstreamBase()}/api/${subPath}${req.nextUrl.search}`;

  const cookieStore = await cookies();
  const cookieToken = cookieStore.get(COOKIE_NAME)?.value;

  const headers = new Headers();
  const contentType = req.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);
  const accept = req.headers.get("accept");
  if (accept) headers.set("Accept", accept);
  const reqId = req.headers.get("x-request-id");
  if (reqId) headers.set("X-Request-ID", reqId);

  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    headers.set("Authorization", authHeader);
  } else if (cookieToken) {
    headers.set("Authorization", `Bearer ${cookieToken}`);
  }

  let body: BodyInit | undefined;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const raw = await req.arrayBuffer();
    if (raw.byteLength > 0) body = raw;
  }

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body,
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      { detail: "Ring server is starting up or unreachable. Please try again shortly." },
      { status: 503 }
    );
  }

  if (subPath === "auth/logout") {
    const res = NextResponse.json({ ok: true }, { status: upstream.ok ? 200 : upstream.status });
    res.cookies.delete(COOKIE_NAME);
    return res;
  }

  if (
    (subPath === "auth/login/google/callback" || subPath === "auth/refresh") &&
    req.method === "POST"
  ) {
    const text = await upstream.text();
    let data: Record<string, any> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      return new NextResponse(text, { status: upstream.status });
    }
    if (upstream.ok && typeof data.access_token === "string" && data.access_token) {
      const token = data.access_token;
      const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 86400;
      const { access_token: _omitted, ...rest } = data;
      void _omitted;
      const safeBody = { ...rest, token_type: "cookie" };
      const res = NextResponse.json(safeBody, { status: upstream.status });
      setSessionCookie(res, token, expiresIn, req);
      return res;
    }
    return NextResponse.json(data, { status: upstream.status });
  }

  const upstreamType = upstream.headers.get("content-type") || "";
  if (upstreamType.includes("text/event-stream") && upstream.body) {
    const passthroughHeaders = new Headers({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    });
    const upstreamReqId = upstream.headers.get("x-request-id");
    if (upstreamReqId) passthroughHeaders.set("X-Request-ID", upstreamReqId);
    return new Response(upstream.body, { status: upstream.status, headers: passthroughHeaders });
  }

  const outHeaders = new Headers();
  if (upstreamType) outHeaders.set("Content-Type", upstreamType);
  const upstreamReqId = upstream.headers.get("x-request-id");
  if (upstreamReqId) outHeaders.set("X-Request-ID", upstreamReqId);

  // Fetch forbids even a zero-length ArrayBuffer for no-body statuses.
  const rawBody = [204, 205, 304].includes(upstream.status) ? null : await upstream.arrayBuffer();
  const res = new NextResponse(rawBody, { status: upstream.status, headers: outHeaders });
  if (upstream.status === 401 && cookieToken) {
    res.cookies.delete(COOKIE_NAME);
  }
  return res;
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PATCH = handleProxy;
export const PUT = handleProxy;
export const DELETE = handleProxy;
