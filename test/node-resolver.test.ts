import assert from "node:assert/strict";
import test from "node:test";
import { getChannelAuthentication } from "../src/channel.js";
import {
  authenticateNode,
  AuthenticationError,
  BroadcastOfflineError,
  ChannelResolutionError,
  createNodeChannelResolver,
  resolveNodeChannel,
  RestrictedRoomError,
  SoopChat,
} from "../src/node.js";
import { createConnectPacket, createJoinPacket, PacketStreamParser } from "../src/protocol.js";

void test("keeps login and live-info response bodies out of public errors", async (context) => {
  const signal = new AbortController().signal;
  let body = "synthetic-secret";
  context.mock.method(
    globalThis,
    "fetch",
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(init?.redirect, undefined);
      return new Response(body);
    },
  );

  await assert.rejects(
    authenticateNode({ username: "synthetic-user", password: body }, { signal }),
    (error) =>
      error instanceof AuthenticationError &&
      error.message === "SOOP login API returned invalid JSON." &&
      error.cause === undefined,
  );
  await assert.rejects(
    resolveNodeChannel("streamer", { signal }),
    (error) =>
      error instanceof ChannelResolutionError &&
      error.message === "SOOP live-info API returned invalid JSON." &&
      error.cause === undefined,
  );
  body = JSON.stringify({ CHANNEL: { RESULT: -1, REASON: "password: synthetic-secret" } });
  await assert.rejects(resolveNodeChannel("streamer", { signal }), {
    name: "RestrictedRoomError",
    message: "Access to this room is restricted (password).",
  });
});

void test("preserves request cancellation while reading login and live-info response bodies", async (context) => {
  for (const request of [
    (signal: AbortSignal) =>
      authenticateNode({ username: "synthetic-user", password: "synthetic-password" }, { signal }),
    (signal: AbortSignal) => resolveNodeChannel("streamer", { signal }),
  ]) {
    const controller = new AbortController();
    context.mock.method(
      globalThis,
      "fetch",
      async () =>
        new Response(
          new ReadableStream({
            pull(stream) {
              controller.abort();
              stream.error(controller.signal.reason);
            },
          }),
        ),
    );
    await assert.rejects(request(controller.signal), { name: "AbortError" });
  }
});

void test("bounds a pending Node live-info request", async (context) => {
  let aborted = false;
  context.mock.method(globalThis, "fetch", (_input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal;
    assert.ok(signal instanceof AbortSignal);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          aborted = true;
          reject(signal.reason);
        },
        { once: true },
      );
    });
  });

  const client = new SoopChat({ streamerId: "streamer", resolverTimeoutMs: 5 });
  await assert.rejects(client.connect(), /channel resolution timed out after 5ms/);
  assert.equal(aborted, true);
});

void test("resolves and validates SOOP channel information", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        CHANNEL: {
          RESULT: 1,
          BNO: "10",
          CHATNO: "20",
          CHDOMAIN: "chat.example.test",
          CHPT: "8060",
          BPWD: "N",
        },
      }),
    );

  const result = await resolveNodeChannel("streamer", { signal: new AbortController().signal });
  assert.deepEqual(result, {
    broadcastNo: "10",
    chatNo: "20",
    chatDomain: "chat.example.test",
    chatPort: 8060,
  });

  for (const invalid of [
    { CHATNO: "20\x0cinjected" },
    { CHDOMAIN: "chat.example.test/path" },
    { CHPT: "0" },
    { CHPT: "65535" },
  ]) {
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          CHANNEL: {
            RESULT: 1,
            BNO: "10",
            CHATNO: "20",
            CHDOMAIN: "chat.example.test",
            CHPT: "8060",
            ...invalid,
          },
        }),
      );
    await assert.rejects(resolveNodeChannel("streamer", { signal: new AbortController().signal }), {
      name: "ChannelResolutionError",
    });
  }
  globalThis.fetch = () => assert.fail("Invalid resolver input reached the live API");
  await assert.rejects(
    resolveNodeChannel(" ", { signal: new AbortController().signal }),
    TypeError,
  );
  await assert.rejects(
    resolveNodeChannel("streamer", {
      signal: new AbortController().signal,
      roomPassword: "invalid\x0cpassword",
    }),
    TypeError,
  );
});

void test("distinguishes offline and restricted rooms", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = async () => new Response(JSON.stringify({ CHANNEL: { RESULT: 0 } }));
  await assert.rejects(
    resolveNodeChannel("offline", { signal: new AbortController().signal }),
    BroadcastOfflineError,
  );

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        CHANNEL: {
          RESULT: 1,
          BNO: "10",
          CHATNO: "20",
          CHDOMAIN: "chat.example.test",
          CHPT: 8060,
          BPWD: "Y",
        },
      }),
    );
  await assert.rejects(
    resolveNodeChannel("password", { signal: new AbortController().signal }),
    (error) => error instanceof RestrictedRoomError && error.reason === "password",
  );

  globalThis.fetch = async () => new Response(JSON.stringify({ CHANNEL: { RESULT: -1988 } }));
  await assert.rejects(
    resolveNodeChannel("password", {
      signal: new AbortController().signal,
      roomPassword: "synthetic-wrong-password",
    }),
    (error) =>
      error instanceof RestrictedRoomError &&
      error.reason === "password" &&
      error.message === "SOOP rejected the room password.",
  );

  for (const [result, reason, message] of [
    [
      -2,
      "region",
      "This broadcast is unavailable in the current region due to copyright restrictions.",
    ],
    [-3, "blacklisted", "The broadcaster has blacklisted this viewer."],
    [-4, "kicked", "Access to this broadcast was revoked after a forced removal."],
    [-5, "suspended", "SOOP has suspended access to the service for a policy violation."],
    [-6, "adult", "Access to this room is restricted (adult)."],
    [-8, "adult", "Access to this room is restricted (adult)."],
    [-10, "ticketRequired", "This paid broadcast requires a ticket."],
    [-11, "loginRequired", "This paid broadcast requires login."],
    [-12, "ticketRequired", "This paid broadcast requires a ticket."],
    [-13, "region", "This paid broadcast is unavailable in the current region."],
    [-14, "subscriptionPlus", "Access to this room is restricted (subscriptionPlus)."],
  ] as const) {
    globalThis.fetch = async () => new Response(JSON.stringify({ CHANNEL: { RESULT: result } }));
    await assert.rejects(
      resolveNodeChannel(`restricted-${result}`, { signal: new AbortController().signal }),
      (error) =>
        error instanceof RestrictedRoomError &&
        error.reason === reason &&
        error.message === message,
    );
  }
});

void test("does not classify missing, malformed, or unhandled live results as offline", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });

  for (const body of [{}, { CHANNEL: {} }, { CHANNEL: { RESULT: "invalid" } }]) {
    globalThis.fetch = async () => new Response(JSON.stringify(body));
    await assert.rejects(
      resolveNodeChannel("streamer", { signal: new AbortController().signal }),
      ChannelResolutionError,
    );
  }

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ CHANNEL: { REASON: "not streaming" } }));
  await assert.rejects(
    resolveNodeChannel("streamer", { signal: new AbortController().signal }),
    BroadcastOfflineError,
  );

  globalThis.fetch = async () => new Response(JSON.stringify({ CHANNEL: { RESULT: -15 } }));
  await assert.rejects(
    resolveNodeChannel("streamer", { signal: new AbortController().signal }),
    (error) =>
      error instanceof ChannelResolutionError &&
      error.message === "SOOP live-info API returned RESULT=-15.",
  );
});

void test("uses the supplied fetch for live and password checks with or without authentication", async (context) => {
  context.mock.method(globalThis, "fetch", () => assert.fail("Unexpected global fetch"));
  const signal = new AbortController().signal;
  const requests: Array<{ type: string | null; password: string | null; cookie: string | null }> =
    [];
  let aidResponse: object | undefined;
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    assert.equal(init?.signal, signal);
    assert.ok(init?.body instanceof URLSearchParams);
    const body = init.body;
    requests.push({
      type: body.get("type"),
      password: body.get("pwd"),
      cookie: new Headers(init.headers).get("cookie"),
    });
    if (body.get("type") === "aid") {
      assert.equal(body.get("bno"), "10");
      return new Response(
        JSON.stringify(
          aidResponse ?? {
            CHANNEL: { RESULT: body.get("pwd") === "synthetic-room-password" ? 1 : 0 },
          },
        ),
      );
    }
    return new Response(
      JSON.stringify({
        CHANNEL: {
          RESULT: 1,
          BNO: "10",
          CHATNO: "20",
          CHDOMAIN: "chat.example.test",
          CHPT: "8060",
          BPWD: "Y",
          TK: "synthetic-ticket",
          FTK: "synthetic-fan-ticket",
        },
      }),
    );
  };

  const anonymous = await resolveNodeChannel("streamer", {
    signal,
    fetch,
    roomPassword: "synthetic-room-password",
  });
  assert.equal(JSON.stringify(anonymous).includes("synthetic-room-password"), false);

  const authenticated = await resolveNodeChannel("streamer", {
    signal,
    fetch,
    roomPassword: "synthetic-room-password",
    authentication: { authTicket: "synthetic-auth" },
  });
  assert.equal(authenticated.authentication.ticket, "synthetic-ticket");
  assert.deepEqual(
    requests.map(({ type, password, cookie }) => ({ type, password, cookie })),
    [
      { type: "live", password: "synthetic-room-password", cookie: null },
      { type: "aid", password: "synthetic-room-password", cookie: null },
      { type: "live", password: "synthetic-room-password", cookie: "AuthTicket=synthetic-auth" },
      { type: "aid", password: "synthetic-room-password", cookie: "AuthTicket=synthetic-auth" },
    ],
  );

  await assert.rejects(
    resolveNodeChannel("streamer", { signal, fetch, roomPassword: "synthetic-wrong-password" }),
    (error) =>
      error instanceof RestrictedRoomError &&
      error.reason === "password" &&
      error.message === "SOOP rejected the room password.",
  );

  for (aidResponse of [{ CHANNEL: {} }, { CHANNEL: { RESULT: "invalid" } }]) {
    await assert.rejects(
      resolveNodeChannel("streamer", { signal, fetch, roomPassword: "synthetic-room-password" }),
      ChannelResolutionError,
    );
  }
});

void test("authenticates once and keeps chat tickets out of channel data", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  let loginCalls = 0;
  let liveCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("LoginAction.php")) {
      loginCalls += 1;
      assert.ok(init?.body instanceof URLSearchParams);
      const form = init.body;
      assert.equal(form.get("szUid"), "synthetic-user");
      assert.equal(form.get("szPassword"), "synthetic-password");
      const headers = new Headers();
      headers.append("set-cookie", "AuthTicket=synthetic-auth; Path=/; HttpOnly");
      return new Response(JSON.stringify({ RESULT: 1 }), { headers });
    }

    liveCalls += 1;
    assert.equal(new Headers(init?.headers).get("cookie"), "AuthTicket=synthetic-auth");
    return new Response(
      JSON.stringify({
        CHANNEL: {
          RESULT: 1,
          BNO: "10",
          CHATNO: "20",
          CHDOMAIN: "chat.example.test",
          CHPT: "8060",
          BPWD: "N",
          TK: "synthetic-ticket",
          FTK: "synthetic-fan-ticket",
        },
      }),
    );
  };

  const resolver = createNodeChannelResolver({
    username: "synthetic-user",
    password: "synthetic-password",
  });
  const channel = await resolver("streamer", { signal: new AbortController().signal });
  await resolver("streamer", { signal: new AbortController().signal });

  assert.equal(loginCalls, 1);
  assert.equal(liveCalls, 2);
  assert.equal(JSON.stringify(channel).includes("ticket"), false);
  assert.deepEqual(getChannelAuthentication(channel), {
    ticket: "synthetic-ticket",
    fanTicket: "synthetic-fan-ticket",
  });

  const parser = new PacketStreamParser();
  const [connect] = parser.push(createConnectPacket("synthetic-ticket"));
  const [join] = parser.push(createJoinPacket("20", "synthetic-fan-ticket"));
  assert.ok(connect && "fields" in connect && join && "fields" in join);
  assert.deepEqual(connect.fields, ["synthetic-ticket", "", "16", ""]);
  assert.deepEqual(join.fields, ["20", "synthetic-fan-ticket", "0", "", "", ""]);

  globalThis.fetch = async () => new Response(JSON.stringify({ RESULT: 0 }));
  await assert.rejects(
    createNodeChannelResolver({ username: "synthetic-user", password: "wrong" })("streamer", {
      signal: new AbortController().signal,
    }),
    AuthenticationError,
  );
});

void test("returns serializable chat authentication for a browser resolver", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  let loginCalls = 0;
  let liveCalls = 0;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("LoginAction.php")) {
      loginCalls += 1;
      const headers = new Headers();
      headers.append("set-cookie", "AuthTicket=browser-auth; Path=/; HttpOnly");
      return new Response(JSON.stringify({ RESULT: 1 }), { headers });
    }

    liveCalls += 1;
    assert.equal(new Headers(init?.headers).get("cookie"), "AuthTicket=browser-auth");
    return new Response(
      JSON.stringify({
        CHANNEL: {
          RESULT: 1,
          BNO: "10",
          CHATNO: "20",
          CHDOMAIN: "chat.example.test",
          CHPT: "8060",
          BPWD: "N",
          TK: "browser-ticket",
          FTK: "browser-fan-ticket",
        },
      }),
    );
  };

  const signal = new AbortController().signal;
  const authentication = await authenticateNode(
    { username: "synthetic-user", password: "synthetic-password" },
    { signal },
  );
  const channel = await resolveNodeChannel("streamer", { signal, authentication });

  assert.deepEqual(authentication, { authTicket: "browser-auth" });
  assert.deepEqual(channel, {
    broadcastNo: "10",
    chatNo: "20",
    chatDomain: "chat.example.test",
    chatPort: 8060,
    authentication: {
      ticket: "browser-ticket",
      fanTicket: "browser-fan-ticket",
    },
  });
  assert.equal(loginCalls, 1);
  assert.equal(liveCalls, 1);
  await assert.rejects(
    resolveNodeChannel("streamer", {
      signal,
      authentication: { authTicket: "invalid;ticket" },
    }),
    AuthenticationError,
  );
  assert.equal(liveCalls, 1);
});
