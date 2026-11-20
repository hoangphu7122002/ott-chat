import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import {
  createMemoryRateCounter,
  createRateLimiter,
  ok,
  resolveRateRules,
  systemClock,
  type AppError,
  type Result,
} from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import type { Database } from '@ott/platform/postgres';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import { createCallRouteCache, createMemoryCallAnswerClaims } from '@chat/application/relay-call-signal.js';
import type { ConnectionPoster, ConnectionRepository } from '@chat/application/ports.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import { createBlockChecker } from '@chat/adapters/outbound/store/block-checker.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { parseCallsEnabled } from '@chat/domain/call.js';
import { createHandler } from '@chat/entrypoints/ws/main.js';

/**
 * The chat WebSocket on the host (on by default; `DEV_WS=0` turns it off), so signalling for calls — and
 * typing — can be exercised on a laptop and in Playwright with no API Gateway.
 *
 * Until now `make dev` had **no socket at all** (`tests/e2e/chat-thread-ux.spec.ts`
 * says so): the web client's `/ws` simply never connected. A call needs two
 * browsers talking through a socket, so this adds the minimum: the *same*
 * `createHandler` the Lambda uses — same `$connect` token check, same
 * `$default` routing, same relay rules and rate limits — with the two things
 * only AWS can provide swapped for local ones:
 *
 * - connections live in **this process's memory**, not in DynamoDB. Tabs of two
 *   checkouts running side by side would otherwise find each other's connection
 *   ids in LocalStack's one shared table, and nothing about a socket should
 *   outlive the process that holds it anyway;
 * - posting to a connection writes to that connection's `ws` socket.
 *
 * **On by default.** With it on, the web app's socket opens, which changes what the
 * shell's connection banner and the typing indicator do on a laptop; the whole e2e
 * suite passes with it (it was run both ways), and a call check that needs a socket
 * nobody starts would silently never run. `DEV_WS=0` restores the old world.
 * Message fan-out (`services/realtime`) is still not part of `make dev`.
 */

/** A `ConnectionRepository` over a `Map`, for the life of the process. */
function createMemoryConnections(): ConnectionRepository {
  const connections = new Map<string, { userId: string; lastHeartbeat: Date; lastTypingAt: number }>();
  return {
    async register(userId, connectionId, now) {
      connections.set(connectionId, { userId, lastHeartbeat: now, lastTypingAt: 0 });
      return ok(undefined);
    },
    async forget(connectionId) {
      connections.delete(connectionId);
      return ok(undefined);
    },
    async recordHeartbeat(connectionId, now) {
      const existing = connections.get(connectionId);
      if (existing !== undefined) existing.lastHeartbeat = now;
      return ok(undefined);
    },
    async lastHeartbeatFor(userId) {
      let newest: Date | null = null;
      for (const connection of connections.values()) {
        if (connection.userId === userId && (newest === null || connection.lastHeartbeat > newest)) {
          newest = connection.lastHeartbeat;
        }
      }
      return ok(newest);
    },
    async listOnlineUserIds(since) {
      const online = new Set<string>();
      for (const connection of connections.values()) {
        if (connection.lastHeartbeat >= since) online.add(connection.userId);
      }
      return ok([...online]);
    },
    async listLiveConnectionIds(userId, since) {
      return ok(
        [...connections].filter(([, c]) => c.userId === userId && c.lastHeartbeat >= since).map(([id]) => id),
      );
    },
    async listConnectionIdsFor(userIds) {
      const wanted = new Set(userIds);
      return ok([...connections].filter(([, c]) => wanted.has(c.userId)).map(([id]) => id));
    },
    async ownerOf(connectionId) {
      return ok(connections.get(connectionId)?.userId ?? null);
    },
    async tryRecordTyping(connectionId, now, minIntervalMs) {
      const connection = connections.get(connectionId);
      if (connection === undefined) return ok(false);
      if (now.getTime() - connection.lastTypingAt < minIntervalMs) return ok(false);
      connection.lastTypingAt = now.getTime();
      return ok(true);
    },
  };
}

export function attachDevSocket(server: Server, chatDatabase: Database): void {
  const sockets = new Map<string, WebSocket>();

  const poster: ConnectionPoster = {
    async post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>> {
      sockets.get(connectionId)?.send(JSON.stringify(frame));
      return ok(undefined);
    },
  };

  const handler = createHandler({
    connections: createMemoryConnections(),
    memberships: createMembershipRepository(chatDatabase),
    conversations: createConversationRepository(chatDatabase),
    blocks: createBlockChecker(chatDatabase),
    callRoutes: createCallRouteCache(() => Date.now()),
    callAnswers: createMemoryCallAnswerClaims(),
    callsEnabled: parseCallsEnabled(process.env['CALLS_ENABLED']),
    poster,
    // The same in-process frame guard the Lambda builds (D-148), with the same rules.
    frameGuard: createRateLimiter({
      counter: createMemoryRateCounter(),
      clock: systemClock,
      rules: resolveRateRules(CHAT_RATE_DEFAULTS, process.env['RATE_LIMITS']),
    }),
    clock: systemClock,
    verifyAccessToken,
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const connectionId = randomUUID();
    const token = url.searchParams.get('token') ?? undefined;

    void handler({
      requestContext: { routeKey: '$connect', connectionId },
      queryStringParameters: { token },
    }).then((result) => {
      if (result.statusCode !== 200) {
        socket.write(`HTTP/1.1 ${result.statusCode} Refused\r\nConnection: close\r\n\r\n`);
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        sockets.set(connectionId, ws);
        ws.on('message', (data) => {
          void handler({ requestContext: { routeKey: '$default', connectionId }, body: data.toString() });
        });
        ws.on('close', () => {
          sockets.delete(connectionId);
          void handler({ requestContext: { routeKey: '$disconnect', connectionId } });
        });
      });
    });
  });

  console.warn('[dev-server] chat socket on /ws (in-memory connections; typing and calls only).');
}
