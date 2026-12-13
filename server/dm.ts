import { WebSocketServer, WebSocket } from "ws"
import type { Server } from "http"
import type { PrismaClient, Message } from "@prisma/client"
import { CallType, CallStatus } from "@prisma/client"
import type { Express, RequestHandler, Request, Response } from "express"
import { resolveSession } from "./auth"
import { sendPushToUser } from "./push"
import { sendDirectMessageEmail } from "./emailNotify"
import { existsKey } from "./media"
import { take, repeatedRecently, countLinks, WINDOWS } from "./limits"

const MAX_MESSAGE_LENGTH = 2000

// ---------------------------------------------------------------------------
// Raw WebSocket hub. One set of sockets per user id; a user can legitimately
// have several (multiple tabs). Sends are fan-out to every live socket of the
// recipient, so an open tab on the phone and the laptop both light up.
// ---------------------------------------------------------------------------

const socketsByUser = new Map<string, Set<WebSocket>>()

// Live group calls. Small mesh calls (host + joiners); nothing is persisted
// yet, so a call ends when everyone leaves or the host ends it.
type ActiveGroupCall = {
  callId: string
  groupId: string
  hostId: string
  type: CallType
  participants: Set<string>
  // A locked room refuses new joiners until the host unlocks it. People
  // already in the mesh are unaffected.
  locked: boolean
  createdAt: number
}
const groupCalls = new Map<string, ActiveGroupCall>()

// One active 1:1 call per user. A second caller gets a call-waiting offer
// instead of ringing over the current call.
const activeCalls = new Map<string, { callId: string; partnerId: string }>()

function clearActiveCall(userId: string, callId: string) {
  const entry = activeCalls.get(userId)
  if (entry?.callId === callId) activeCalls.delete(userId)
  const partner = entry ? activeCalls.get(entry.partnerId) : null
  if (partner?.callId === callId) activeCalls.delete(entry!.partnerId)
}

function leaveActiveCall(userId: string) {
  const entry = activeCalls.get(userId)
  if (!entry) return
  clearActiveCall(userId, entry.callId)
  sendToUser(entry.partnerId, { kind: "call-end", callId: entry.callId, from: userId })
}

// ---------------------------------------------------------------------------
// Live rooms. Host-only WebRTC star: the host publishes one camera/mic stream
// and opens a peer connection to each viewer. Viewers are receive-only. The
// room lives in memory; the database row is history (start, end, peak viewers).
// ---------------------------------------------------------------------------
type LiveChatMessage = {
  id: string
  userId: string
  username: string
  displayName: string
  avatarUrl: string | null
  content: string
  at: number
}

type ActiveLive = {
  id: string
  hostId: string
  title: string
  coverKey: string | null
  voiceOnly: boolean
  viewers: Set<string>
  guests: Set<string>
  guestRequests: Set<string>
  moderators: Set<string>
  slowSeconds: number
  lastChatAt: Map<string, number>
  pinned: LiveChatMessage | null
  muted: Set<string>
  kicked: Set<string>
  chat: LiveChatMessage[]
  startedAt: number
  peakViewers: number
  totalJoins: number
}

const liveRooms = new Map<string, ActiveLive>()
const MAX_LIVE_CHAT = 200
const MAX_LIVE_GUESTS = 3
const MAX_LIVE_TITLE = 80
const MAX_LIVE_CHAT_LENGTH = 300

function livePayload(kind: string, room: ActiveLive, extra: Record<string, unknown> = {}) {
  return { kind, liveId: room.id, title: room.title, coverKey: room.coverKey, hostId: room.hostId, voiceOnly: room.voiceOnly, moderators: [...room.moderators], viewerCount: room.viewers.size, ...extra }
}

function broadcastLive(room: ActiveLive, payload: Record<string, unknown>, except?: string) {
  if (room.hostId !== except) sendToUser(room.hostId, payload)
  for (const guest of room.guests) {
    if (guest !== except) sendToUser(guest, payload)
  }
  for (const viewer of room.viewers) {
    if (viewer === except) continue
    sendToUser(viewer, payload)
  }
}

async function endLiveRoom(prisma: PrismaClient, room: ActiveLive, by: string) {
  liveRooms.delete(room.id)
  await prisma.liveStream.updateMany({
    where: { id: room.id },
    data: { status: "ENDED", endedAt: new Date(), peakViewers: room.peakViewers, totalJoins: room.totalJoins },
  }).catch(() => {})
  broadcastLive(room, livePayload("live-ended", room, {
    by,
    peakViewers: room.peakViewers,
    totalJoins: room.totalJoins,
    startedAt: room.startedAt,
    chatCount: room.chat.length,
    guestCount: room.guests.size,
  }))
}

export function getLiveInfo(liveId: string) {
  const room = liveRooms.get(liveId)
  return room ? { id: room.id, hostId: room.hostId, title: room.title, moderators: [...room.moderators] } : null
}

export function getLiveViewerCounts(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const room of liveRooms.values()) counts[room.id] = room.viewers.size
  return counts
}

async function leaveLiveRooms(prisma: PrismaClient, userId: string) {
  for (const room of [...liveRooms.values()]) {
    if (room.hostId === userId) {
      await endLiveRoom(prisma, room, userId)
      continue
    }
    if (room.guests.delete(userId)) {
      room.moderators.delete(userId)
      sendToUser(room.hostId, livePayload("live-cohost-left", room, { userId }))
      continue
    }
    if (room.guestRequests.delete(userId)) {
      sendToUser(room.hostId, livePayload("live-guest-request-cancelled", room, { userId }))
    }
    if (room.viewers.delete(userId)) {
      await prisma.liveStream.updateMany({
        where: { id: room.id },
        data: { peakViewers: Math.max(room.peakViewers, room.viewers.size) },
      }).catch(() => {})
      sendToUser(room.hostId, livePayload("live-viewer-left", room, { userId }))
      broadcastLive(room, livePayload("live-count", room))
    }
  }
}

function groupCallPayload(kind: string, call: ActiveGroupCall, extra: Record<string, unknown> = {}) {
  return {
    kind,
    callId: call.callId,
    groupId: call.groupId,
    callType: call.type === CallType.VIDEO ? "video" : "audio",
    hostId: call.hostId,
    locked: call.locked,
    ...extra,
  }
}

function broadcastGroupCall(call: ActiveGroupCall, payload: Record<string, unknown>, except?: string) {
  for (const participant of call.participants) {
    if (participant === except) continue
    sendToUser(participant, payload)
  }
}

function addSocket(userId: string, ws: WebSocket) {
  let set = socketsByUser.get(userId)
  if (!set) {
    set = new Set()
    socketsByUser.set(userId, set)
  }
  set.add(ws)
}

function removeSocket(userId: string, ws: WebSocket) {
  const set = socketsByUser.get(userId)
  if (!set) return
  set.delete(ws)
  if (set.size === 0) socketsByUser.delete(userId)
}

export function sendToUser(userId: string, payload: unknown) {
  const set = socketsByUser.get(userId)
  if (!set) return
  const frame = JSON.stringify(payload)
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) ws.send(frame)
  }
}

// ---------------------------------------------------------------------------
// DM privilege + shape helpers
// ---------------------------------------------------------------------------

type SerializedMessage = {
  id: string
  from: string
  to: string
  content: string
  mediaKey: string | null
  mediaType: string | null
  fileName: string | null
  fileSize: number | null
  fileMime: string | null
  readByRecipient: boolean
  requested: boolean
  replyTo: { id: string; content: string; author: string } | null
  editedAt: Date | null
  deletedAt: Date | null
  createdAt: Date
  fromMe: boolean
}

const serializeMessage = (m: Message, viewerId: string): SerializedMessage => ({
  id: m.id,
  from: m.senderId,
  to: m.recipientId,
  content: m.content,
  mediaKey: m.mediaKey ?? null,
  mediaType: m.mediaType ?? null,
  fileName: m.fileName ?? null,
  fileSize: m.fileSize ?? null,
  fileMime: m.fileMime ?? null,
  readByRecipient: m.readByRecipient,
  requested: m.requested,
  replyTo: m.replyToId ? { id: m.replyToId, content: m.replyPreview ?? "", author: m.replyAuthor ?? "" } : null,
  editedAt: m.editedAt ?? null,
  deletedAt: m.deletedAt ?? null,
  createdAt: m.createdAt,
  fromMe: m.senderId === viewerId,
})

export function isUserOnline(userId: string) {
  return (socketsByUser.get(userId)?.size ?? 0) > 0
}

// Presence as other people are allowed to see it. The live dot and the last
// seen timestamp are separate switches: someone can appear online but keep
// their offline time private, or hide both.
export function presenceView(user: {
  id: string
  lastSeenAt?: Date | null
  showOnlineStatus?: boolean | null
  lastSeenVisibility?: string | null
}) {
  const online = user.showOnlineStatus !== false && isUserOnline(user.id)
  const visibility = user.lastSeenVisibility ?? "RECENT"
  const lastSeenAt = visibility === "HIDDEN" || visibility === "NOW" ? null : user.lastSeenAt ?? null
  return { online, lastSeenAt }
}

// Close a persisted group-call row. The live mesh can vanish at any moment
// (host ends, everyone leaves, socket drops), so every exit path calls this.
async function finalizeGroupCall(prisma: PrismaClient, callId: string, participantCount: number) {
  try {
    const row = await prisma.groupCall.findUnique({ where: { callId }, select: { answeredAt: true } })
    if (!row) return
    const now = new Date()
    const durationSeconds = row.answeredAt
      ? Math.max(0, Math.round((now.getTime() - row.answeredAt.getTime()) / 1000))
      : 0
    await prisma.groupCall.update({
      where: { callId },
      data: {
        status: row.answeredAt ? CallStatus.COMPLETED : CallStatus.CANCELLED,
        endedAt: now,
        durationSeconds,
        participantCount: Math.max(1, participantCount),
      },
    })
  } catch {
    /* call history must never break the live call */
  }
}

// Blocking is symmetric in this app (blocks apply in both directions), so a
// block from either side makes the thread untouchable, you can't see, open,
// or send to someone who's blocked you, and they can't see or send to you.
const isBlockedEitherWay = (prisma: PrismaClient, a: string, b: string) =>
  prisma.block
    .findFirst({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] } })
    .then((row) => row !== null)

async function blockedUserIds(prisma: PrismaClient, userId: string): Promise<Set<string>> {
  const blocks = await prisma.block.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  })
  return new Set(blocks.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)))
}

// ---------------------------------------------------------------------------
// WebSocket protocol (also carries the Notification push, server → client
// `{ kind: "notify", notification }`, see the notify() helper in index.ts):
//   client → server:  { kind: "ping" } | { kind: "send", to, content, tempId }
//                     | { kind: "read", with }
//   server → client:  { kind: "pong" }
//                     | { kind: "sent", tempId, message }   (persisted + ack)
//                     | { kind: "dm", message }              (delivered)
//                     | { kind: "read", with, count }        (read receipt)
//                     | { kind: "notify", notification }     (activity feed)
//                     | { kind: "error", tempId?, message }  (rejected send)
// ---------------------------------------------------------------------------

export function attachDmWebSocket(server: Server, prisma: PrismaClient) {
  const wss = new WebSocketServer({ server, path: "/ws" })

  wss.on("connection", async (ws, req) => {
    // The browser WebSocket API can't set headers, so the handshake carries
    // the bearer token as a query param (same privilege model as the HTTP
    // middleware; the token is session-scoped and the connection is still
    // rejected 4401 when it's missing/expired/2FA-pending).
    const rawToken = new URL(req.url ?? "/ws", "http://localhost").searchParams.get("token")
    const session = rawToken ? await resolveSession(prisma, rawToken) : null
    if (!session) {
      ws.close(4401, "invalid session")
      return
    }
    const userId = session.user.id

    addSocket(userId, ws)
    void prisma.user.update({ where: { id: userId }, data: { lastSeenAt: new Date() } }).catch(() => {})
    ws.on("pong", () => {
      // heartbeat answer, mark alive
      ;(ws as WebSocket & { isAlive?: boolean }).isAlive = true
    })

    ws.on("message", async (raw) => {
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return
      }
      if (msg.kind === "ping") {
        ws.send(JSON.stringify({ kind: "pong" }))
        return
      }
      if (msg.kind === "read") {
        const withId = msg.with
        if (typeof withId === "string" && withId !== userId) {
          const updated = await prisma.message.updateMany({
            where: { senderId: withId, recipientId: userId, readByRecipient: false },
            data: { readByRecipient: true },
          })
          if (updated.count > 0) sendToUser(withId, { kind: "read", with: userId, count: updated.count })
        }
        return
      }
      // WebRTC call signalling. The server is a dumb relay: it never inspects
      // SDP or candidates, it only validates the recipient and stamps the
      // authenticated sender id so a client can't spoof `from`.
      if (msg.kind === "call-offer" || msg.kind === "call-answer" || msg.kind === "call-ice" || msg.kind === "call-end" || msg.kind === "call-reject" || msg.kind === "call-reaction" || msg.kind === "call-recording" || msg.kind === "call-reconnect" || msg.kind === "call-reconnect-ask") {
        const to = msg.to
        const callId = msg.callId
        if (typeof to !== "string" || to === userId || typeof callId !== "string" || callId.length > 80) return
        if (await isBlockedEitherWay(prisma, userId, to)) {
          ws.send(JSON.stringify({ kind: "call-reject", callId, to: userId, reason: "blocked" }))
          return
        }
        const target = await prisma.user.findUnique({ where: { id: to }, select: { id: true } })
        if (!target) return
        // Stranger calls are gated on the recipient accepting the message
        // request (or following the caller). The client hides the buttons, but
        // the relay enforces it too.
        if (msg.kind === "call-offer") {
          const calleeFollowsCaller = await prisma.follow.findUnique({
            where: { followerId_followedId: { followerId: to, followedId: userId } },
            select: { id: true },
          })
          const acceptedRequest = calleeFollowsCaller ? null : await prisma.messageRequest.findFirst({
            where: {
              OR: [
                { senderId: userId, recipientId: to, status: "ACCEPTED" },
                { senderId: to, recipientId: userId, status: "ACCEPTED" },
              ],
            },
            select: { id: true },
          })
          if (!calleeFollowsCaller && !acceptedRequest) {
            ws.send(JSON.stringify({ kind: "call-reject", callId, to: userId, reason: "Message request not accepted yet" }))
            return
          }
        }
        if (msg.kind === "call-offer") {
          const busy = activeCalls.get(to)
          if (busy && busy.callId !== callId) {
            const fromUser = await prisma.user.findUnique({
              where: { id: userId },
              select: { id: true, username: true, displayName: true, avatarUrl: true },
            })
            sendToUser(to, {
              kind: "call-waiting",
              callId,
              from: userId,
              fromUser,
              callType: msg.callType === "video" ? "video" : "audio",
              sdp: msg.sdp,
            })
            const callType = msg.callType === "video" ? CallType.VIDEO : CallType.AUDIO
            await prisma.call.upsert({
              where: { callId },
              update: {},
              create: { callId, callerId: userId, calleeId: to, type: callType, status: CallStatus.RINGING },
            }).catch(() => {})
            return
          }
        }
        const payload: Record<string, unknown> = { ...msg, from: userId }
        if (msg.kind === "call-offer") {
          payload.fromUser = await prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, username: true, displayName: true, avatarUrl: true },
          })
          const callType = msg.callType === "video" ? CallType.VIDEO : CallType.AUDIO
          await prisma.call.upsert({
            where: { callId },
            update: {},
            create: { callId, callerId: userId, calleeId: to, type: callType, status: CallStatus.RINGING },
          }).catch(() => {})
          // Unanswered calls self-heal in the log after 45s.
          setTimeout(() => {
            prisma.call.updateMany({
              where: { callId, status: CallStatus.RINGING },
              data: { status: CallStatus.MISSED, endedAt: new Date() },
            }).catch(() => {})
          }, 45_000)
        } else if (msg.kind === "call-answer") {
          activeCalls.set(userId, { callId, partnerId: to })
          activeCalls.set(to, { callId, partnerId: userId })
          await prisma.call.updateMany({
            where: { callId },
            data: { status: CallStatus.ANSWERED, answeredAt: new Date() },
          }).catch(() => {})
        } else if (msg.kind === "call-end") {
          clearActiveCall(userId, callId)
          const call = await prisma.call.findUnique({ where: { callId } }).catch(() => null)
          if (call) {
            const now = new Date()
            const durationSeconds = call.answeredAt
              ? Math.max(0, Math.round((now.getTime() - call.answeredAt.getTime()) / 1000))
              : 0
            const status = call.status === CallStatus.RINGING ? CallStatus.CANCELLED : CallStatus.COMPLETED
            await prisma.call.update({
              where: { callId },
              data: { status, endedAt: now, durationSeconds },
            }).catch(() => {})
          }
        } else if (msg.kind === "call-reject") {
          clearActiveCall(userId, callId)
          await prisma.call.updateMany({
            where: { callId },
            data: { status: CallStatus.REJECTED, endedAt: new Date() },
          }).catch(() => {})
        } else if (msg.kind === "call-recording") {
          sendToUser(to, { kind: "call-recording", callId, recording: msg.recording === true, from: userId })
          return
        } else if (msg.kind === "call-reaction") {
          const emoji = typeof msg.emoji === "string" ? msg.emoji.slice(0, 8) : ""
          if (!emoji) return
          sendToUser(to, { kind: "call-reaction", callId, emoji, from: userId })
          return
        }
        sendToUser(to, payload)
        return
      }
      // Group calls: a small WebRTC mesh relayed through the same socket. The
      // starter rings every member; members who accept are added to the mesh.
      if (msg.kind === "group-call-start") {
        const groupId = msg.groupId
        const callId = msg.callId
        if (typeof groupId !== "string" || typeof callId !== "string" || callId.length > 80) return
        if (groupCalls.has(callId)) return
        const group = await prisma.groupChat.findUnique({
          where: { id: groupId },
          select: { id: true, name: true, members: { select: { userId: true } } },
        })
        if (!group || !group.members.some((m) => m.userId === userId)) {
          return ws.send(JSON.stringify({ kind: "error", message: "You're not in that group" }))
        }
        const callType = msg.callType === "video" ? CallType.VIDEO : CallType.AUDIO
        const call: ActiveGroupCall = { callId, groupId, hostId: userId, type: callType, participants: new Set([userId]), locked: false, createdAt: Date.now() }
        groupCalls.set(callId, call)
        await prisma.groupCall.create({
          data: {
            callId,
            groupId,
            hostId: userId,
            type: callType,
            status: CallStatus.RINGING,
            participantCount: 1,
          },
        }).catch(() => {})
        const fromUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        })
        for (const member of group.members) {
          if (member.userId === userId) continue
          sendToUser(member.userId, groupCallPayload("group-call-incoming", call, {
            group: { id: group.id, name: group.name },
            from: userId,
            fromUser,
          }))
        }
        ws.send(JSON.stringify(groupCallPayload("group-call-started", call, { participants: [...call.participants] })))
        return
      }
      if (msg.kind === "group-call-accept") {
        const callId = msg.callId
        if (typeof callId !== "string") return
        const call = groupCalls.get(callId)
        if (!call) return ws.send(JSON.stringify({ kind: "group-call-ended", callId }))
        if (call.locked && userId !== call.hostId && !call.participants.has(userId)) {
          ws.send(JSON.stringify(groupCallPayload("group-call-locked-out", call, { by: call.hostId })))
          return
        }
        const member = await prisma.groupMember.findUnique({
          where: { groupId_userId: { groupId: call.groupId, userId } },
          select: { id: true },
        })
        if (!member) return
        const existing = [...call.participants]
        call.participants.add(userId)
        await prisma.groupCall.updateMany({
          where: { callId, answeredAt: null },
          data: { status: CallStatus.ANSWERED, answeredAt: new Date() },
        }).catch(() => {})
        await prisma.groupCall.updateMany({
          where: { callId },
          data: { participantCount: call.participants.size },
        }).catch(() => {})
        const fromUser = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        })
        // Existing participants offer to the newcomer. The newcomer only
        // receives the current roster and waits, which avoids offer glare when
        // two people join at once.
        for (const participant of existing) {
          sendToUser(participant, groupCallPayload("group-call-joined", call, { userId, fromUser, participants: [...call.participants] }))
        }
        sendToUser(userId, groupCallPayload("group-call-welcome", call, { participants: [...call.participants] }))
        return
      }
      if (msg.kind === "group-call-offer" || msg.kind === "group-call-answer" || msg.kind === "group-call-ice") {
        const callId = msg.callId
        const to = msg.to
        if (typeof callId !== "string" || typeof to !== "string") return
        const call = groupCalls.get(callId)
        if (!call || !call.participants.has(userId) || !call.participants.has(to)) return
        sendToUser(to, { ...msg, from: userId })
        return
      }
      if (msg.kind === "group-call-raise" || msg.kind === "group-call-reaction" || msg.kind === "group-call-mute-all") {
        const callId = msg.callId
        if (typeof callId !== "string") return
        const call = groupCalls.get(callId)
        if (!call || !call.participants.has(userId)) return
        if (msg.kind === "group-call-mute-all" && call.hostId !== userId) return
        if (msg.kind === "group-call-reaction") {
          const emoji = typeof msg.emoji === "string" ? msg.emoji.slice(0, 8) : ""
          if (!emoji) return
          broadcastGroupCall(call, { kind: msg.kind, callId, emoji, from: userId }, userId)
          return
        }
        broadcastGroupCall(call, { ...msg, from: userId }, userId)
        return
      }
      // Host controls: lock the room, or remove one participant. Both are
      // host-only and both leave the database row consistent.
      if (msg.kind === "group-call-lock") {
        const callId = msg.callId
        if (typeof callId !== "string") return
        const call = groupCalls.get(callId)
        if (!call || call.hostId !== userId) return
        call.locked = Boolean(msg.locked)
        broadcastGroupCall(call, groupCallPayload("group-call-locked", call, { locked: call.locked, by: userId }))
        return
      }
      if (msg.kind === "group-call-remove") {
        const callId = msg.callId
        const target = msg.userId
        if (typeof callId !== "string" || typeof target !== "string") return
        const call = groupCalls.get(callId)
        if (!call || call.hostId !== userId) return
        if (target === call.hostId || !call.participants.has(target)) return
        call.participants.delete(target)
        sendToUser(target, groupCallPayload("group-call-removed", call, { userId: target, by: userId }))
        broadcastGroupCall(call, groupCallPayload("group-call-removed", call, { userId: target, by: userId }), target)
        await prisma.groupCall.updateMany({
          where: { callId },
          data: { participantCount: call.participants.size },
        }).catch(() => {})
        if (call.participants.size === 0) {
          await finalizeGroupCall(prisma, callId, 0)
          groupCalls.delete(callId)
        }
        return
      }
      if (msg.kind === "group-call-decline") {
        const callId = msg.callId
        if (typeof callId !== "string") return
        const call = groupCalls.get(callId)
        if (!call) return
        broadcastGroupCall(call, groupCallPayload("group-call-declined", call, { userId }), userId)
        return
      }
      if (msg.kind === "group-call-leave" || msg.kind === "group-call-end") {
        const callId = msg.callId
        if (typeof callId !== "string") return
        const call = groupCalls.get(callId)
        if (!call) return
        const remaining = [...call.participants].filter((id) => id !== userId)
        // A host who leaves hands the room to the next participant instead of
        // dropping everyone. That is what makes a warm transfer work: the
        // caller adds the new person, leaves, and the other two stay connected.
        if (msg.kind === "group-call-end" || (call.hostId === userId && remaining.length === 0)) {
          await finalizeGroupCall(prisma, callId, call.participants.size)
          groupCalls.delete(callId)
          broadcastGroupCall(call, groupCallPayload("group-call-ended", call, { by: userId }))
          return
        }
        if (call.hostId === userId) {
          call.hostId = remaining[0]
          broadcastGroupCall(call, groupCallPayload("group-call-host", call, { userId: call.hostId }), userId)
        }
        call.participants.delete(userId)
        await prisma.groupCall.updateMany({
          where: { callId },
          data: { participantCount: call.participants.size },
        }).catch(() => {})
        broadcastGroupCall(call, groupCallPayload("group-call-left", call, { userId }))
        if (call.participants.size === 0) {
          await finalizeGroupCall(prisma, callId, 0)
          groupCalls.delete(callId)
        }
        return
      }

      // Live rooms -------------------------------------------------------
      if (msg.kind === "typing") {
        const to = msg.to
        if (typeof to !== "string" || to === userId || to.length > 80) return
        sendToUser(to, { kind: "typing", from: userId, at: Date.now() })
        return
      }

      if (msg.kind === "group-typing") {
        const groupId = msg.groupId
        if (typeof groupId !== "string") return
        const member = await prisma.groupMember.findUnique({
          where: { groupId_userId: { groupId, userId } },
          select: { id: true },
        }).catch(() => null)
        if (!member) return
        const group = await prisma.groupChat.findUnique({
          where: { id: groupId },
          select: { members: { select: { userId: true } } },
        }).catch(() => null)
        if (!group) return
        for (const other of group.members) {
          if (other.userId !== userId) sendToUser(other.userId, { kind: "group-typing", groupId, from: userId, at: Date.now() })
        }
        return
      }

      if (msg.kind === "live-start") {
        const liveId = msg.liveId
        const title = typeof msg.title === "string" ? msg.title.trim().slice(0, MAX_LIVE_TITLE) : ""
        if (typeof liveId !== "string" || liveId.length > 80 || !title) return
        if (liveRooms.has(liveId)) return
        for (const room of [...liveRooms.values()]) {
          if (room.hostId === userId) await endLiveRoom(prisma, room, userId)
        }
        const room: ActiveLive = {
          id: liveId,
          hostId: userId,
          title,
          coverKey: typeof msg.coverKey === "string" && (msg.coverKey.startsWith("photos/") || msg.coverKey.startsWith("covers/")) && existsKey(msg.coverKey) ? msg.coverKey : null,
          voiceOnly: msg.voiceOnly === true,
          viewers: new Set(),
          guests: new Set(),
          guestRequests: new Set(),
          moderators: new Set(),
          slowSeconds: 0,
          lastChatAt: new Map(),
          pinned: null,
          muted: new Set(),
          kicked: new Set(),
          chat: [],
          startedAt: Date.now(),
          peakViewers: 0,
          totalJoins: 0,
        }
        liveRooms.set(liveId, room)
        await prisma.liveStream.create({
          data: { id: liveId, hostId: userId, title, coverKey: room.coverKey, status: "LIVE" },
        }).catch(() => {})
        ws.send(JSON.stringify(livePayload("live-started", room)))
        return
      }

      if (msg.kind === "live-join") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room) return ws.send(JSON.stringify({ kind: "live-ended", liveId }))
        if (room.hostId === userId) return
        if (room.kicked.has(userId)) {
          return ws.send(JSON.stringify({ kind: "live-error", liveId, message: "You were removed from this live" }))
        }
        if (await isBlockedEitherWay(prisma, userId, room.hostId)) {
          return ws.send(JSON.stringify({ kind: "live-error", liveId, message: "You can’t join this live" }))
        }
        const follows = await prisma.follow.findUnique({
          where: { followerId_followedId: { followerId: userId, followedId: room.hostId } },
          select: { id: true },
        }).catch(() => null)
        if (!follows) {
          return ws.send(JSON.stringify({ kind: "live-error", liveId, message: "Follow this person to watch their live" }))
        }
        const isNew = !room.viewers.has(userId)
        room.viewers.add(userId)
        if (isNew) {
          room.totalJoins += 1
          room.peakViewers = Math.max(room.peakViewers, room.viewers.size)
          await prisma.liveStream.updateMany({
            where: { id: liveId },
            data: { peakViewers: room.peakViewers, totalJoins: room.totalJoins },
          }).catch(() => {})
        }
        const host = await prisma.user.findUnique({
          where: { id: room.hostId },
          select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true },
        })
        const viewer = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        })
        ws.send(JSON.stringify(livePayload("live-welcome", room, {
          host, chat: room.chat, you: userId,
          slowSeconds: room.slowSeconds, pinned: room.pinned,
        })))
        sendToUser(room.hostId, livePayload("live-viewer-joined", room, { viewer }))
        broadcastLive(room, livePayload("live-count", room))
        return
      }

      if (msg.kind === "live-leave") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room) return
        if (room.viewers.delete(userId)) {
          sendToUser(room.hostId, livePayload("live-viewer-left", room, { userId }))
          broadcastLive(room, livePayload("live-count", room))
        }
        return
      }

      if (msg.kind === "live-end") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId !== userId) return
        await endLiveRoom(prisma, room, userId)
        return
      }

      if (msg.kind === "live-offer" || msg.kind === "live-answer" || msg.kind === "live-ice") {
        const liveId = msg.liveId
        const to = msg.to
        if (typeof liveId !== "string" || typeof to !== "string" || to === userId) return
        const room = liveRooms.get(liveId)
        if (!room) return
        const senderOk = userId === room.hostId || room.guests.has(userId) || room.viewers.has(userId)
        const targetOk = to === room.hostId || room.guests.has(to) || room.viewers.has(to)
        if (!senderOk || !targetOk) return
        sendToUser(to, { ...msg, from: userId })
        return
      }

      if (msg.kind === "live-chat") {
        const liveId = msg.liveId
        const content = typeof msg.content === "string" ? msg.content.trim().slice(0, MAX_LIVE_CHAT_LENGTH) : ""
        if (typeof liveId !== "string" || !content) return
        const room = liveRooms.get(liveId)
        if (!room) return
        if (userId !== room.hostId && !room.guests.has(userId) && !room.viewers.has(userId)) return
        if (userId !== room.hostId && !room.guests.has(userId) && room.muted.has(userId)) {
          return ws.send(JSON.stringify({ kind: "live-muted", liveId, muted: true }))
        }
        if (room.slowSeconds > 0 && userId !== room.hostId) {
          const last = room.lastChatAt.get(userId) ?? 0
          const wait = room.slowSeconds * 1000 - (Date.now() - last)
          if (wait > 0) {
            return ws.send(JSON.stringify({ kind: "live-slow", liveId, seconds: Math.ceil(wait / 1000) }))
          }
        }
        room.lastChatAt.set(userId, Date.now())
        const author = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        })
        if (!author) return
        const chat: LiveChatMessage = { ...author, userId: author.id, content, at: Date.now() }
        room.chat.push(chat)
        if (room.chat.length > MAX_LIVE_CHAT) room.chat.splice(0, room.chat.length - MAX_LIVE_CHAT)
        broadcastLive(room, livePayload("live-chat", room, { message: chat }))
        return
      }

      if (msg.kind === "live-moderator") {
        const liveId = msg.liveId
        const targetId = msg.userId
        if (typeof liveId !== "string" || typeof targetId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId !== userId) return
        if (!room.guests.has(targetId)) return
        if (msg.enabled === false) room.moderators.delete(targetId)
        else room.moderators.add(targetId)
        broadcastLive(room, livePayload("live-moderator-changed", room, { moderators: [...room.moderators] }))
        return
      }

      // Slow mode and pinned chat are host controls. Both are broadcast so
      // every client sees the same state.
      if (msg.kind === "live-slow-mode") {
        const liveId = msg.liveId
        const seconds = Number(msg.seconds)
        if (typeof liveId !== "string" || ![0, 5, 15, 30].includes(seconds)) return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId !== userId) return
        room.slowSeconds = seconds
        broadcastLive(room, livePayload("live-slow-mode", room, { seconds }))
        return
      }

      if (msg.kind === "live-pin-chat") {
        const liveId = msg.liveId
        const messageId = msg.messageId
        if (typeof liveId !== "string" || typeof messageId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId !== userId) return
        const message = room.chat.find((item) => item.id === messageId) ?? null
        room.pinned = message
        broadcastLive(room, livePayload("live-pinned", room, { message }))
        return
      }

      if (msg.kind === "live-unpin-chat") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId !== userId) return
        room.pinned = null
        broadcastLive(room, livePayload("live-pinned", room, { message: null }))
        return
      }

      // Viewers can ask to join the live. The host sees the request and can
      // turn it into a normal guest invite; nothing is published until the
      // viewer accepts.
      if (msg.kind === "live-guest-request") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId === userId) return
        if (room.kicked.has(userId)) return
        if (!room.viewers.has(userId)) return
        if (room.guests.size >= MAX_LIVE_GUESTS) {
          return ws.send(JSON.stringify({ kind: "live-guest-denied", liveId, message: "This live is full right now" }))
        }
        if (await isBlockedEitherWay(prisma, userId, room.hostId)) return
        room.guestRequests.add(userId)
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        })
        sendToUser(room.hostId, livePayload("live-guest-request", room, { user }))
        return
      }

      if (msg.kind === "live-guest-request-cancel") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room) return
        if (room.guestRequests.delete(userId)) {
          sendToUser(room.hostId, livePayload("live-guest-request-cancelled", room, { userId }))
        }
        return
      }

      if (msg.kind === "live-guest-request-decline") {
        const liveId = msg.liveId
        const targetId = msg.userId
        if (typeof liveId !== "string" || typeof targetId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId !== userId) return
        if (room.guestRequests.delete(targetId)) {
          sendToUser(targetId, { kind: "live-guest-declined", liveId })
        }
        return
      }

      // Guest invites. Each guest publishes to the host (who composites for
      // viewers) rather than opening a second viewer star, so a phone only
      // uploads one stream per participant.
      if (msg.kind === "live-cohost-invite") {
        const liveId = msg.liveId
        const targetId = msg.to
        if (typeof liveId !== "string" || typeof targetId !== "string" || targetId === userId) return
        const room = liveRooms.get(liveId)
        if (!room || room.hostId !== userId) return
        if (room.voiceOnly) {
          return ws.send(JSON.stringify({ kind: "live-error", liveId, message: "Voice lives don’t support guests yet" }))
        }
        if (room.guests.size >= MAX_LIVE_GUESTS) {
          return ws.send(JSON.stringify({ kind: "live-error", liveId, message: "This live already has the maximum guests" }))
        }
        if (room.kicked.has(targetId) || await isBlockedEitherWay(prisma, userId, targetId)) return
        room.guestRequests.delete(targetId)
        const host = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true },
        })
        sendToUser(targetId, { kind: "live-cohost-invite", liveId, from: userId, host, title: room.title })
        return
      }

      if (msg.kind === "live-cohost-accept") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room) return ws.send(JSON.stringify({ kind: "live-ended", liveId }))
        if (room.hostId === userId || room.kicked.has(userId)) return
        if (room.guests.size >= MAX_LIVE_GUESTS && !room.guests.has(userId)) {
          return ws.send(JSON.stringify({ kind: "live-error", liveId, message: "This live is full" }))
        }
        if (await isBlockedEitherWay(prisma, userId, room.hostId)) return
        room.guestRequests.delete(userId)
        room.guests.add(userId)
        const cohost = await prisma.user.findUnique({
          where: { id: userId },
          select: { id: true, username: true, displayName: true, avatarUrl: true },
        })
        const host = await prisma.user.findUnique({
          where: { id: room.hostId },
          select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true },
        })
        sendToUser(room.hostId, livePayload("live-cohost-joined", room, { cohost }))
        sendToUser(userId, livePayload("live-cohost-welcome", room, {
          host, chat: room.chat, slowSeconds: room.slowSeconds, pinned: room.pinned,
        }))
        return
      }

      if (msg.kind === "live-cohost-ready") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room || !room.guests.has(userId)) return
        sendToUser(room.hostId, livePayload("live-cohost-ready", room, { cohostId: userId }))
        return
      }

      if (msg.kind === "live-cohost-decline") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room) return
        sendToUser(room.hostId, livePayload("live-cohost-declined", room, { userId }))
        return
      }

      if (msg.kind === "live-cohost-leave" || msg.kind === "live-cohost-remove") {
        const liveId = msg.liveId
        if (typeof liveId !== "string") return
        const room = liveRooms.get(liveId)
        if (!room) return
        const isHost = room.hostId === userId
        const targetId = isHost && typeof msg.userId === "string" ? msg.userId : userId
        if (targetId === room.hostId || !room.guests.has(targetId)) return
        if (!isHost && targetId !== userId) return
        room.guests.delete(targetId)
        sendToUser(room.hostId, livePayload("live-cohost-left", room, { userId: targetId }))
        sendToUser(targetId, livePayload("live-cohost-ended", room, { by: userId }))
        return
      }

      // Host moderation for live chat. Muting is per-room and only blocks
      // chat; kicking removes the viewer and prevents re-joining this room.
      if (msg.kind === "live-mute" || msg.kind === "live-unmute") {
        const liveId = msg.liveId
        const targetId = msg.userId
        if (typeof liveId !== "string" || typeof targetId !== "string" || targetId === userId) return
        const room = liveRooms.get(liveId)
        if (!room) return
        const isHost = room.hostId === userId
        const isModerator = room.moderators.has(userId)
        if (!isHost && !isModerator) return
        if (!isHost && !room.viewers.has(targetId)) return
        if (!room.guests.has(targetId) && !room.viewers.has(targetId)) return
        if (msg.kind === "live-mute") room.muted.add(targetId)
        else room.muted.delete(targetId)
        sendToUser(targetId, { kind: msg.kind === "live-mute" ? "live-muted" : "live-unmuted", liveId, muted: msg.kind === "live-mute" })
        sendToUser(room.hostId, livePayload("live-moderation", room, { action: msg.kind === "live-mute" ? "muted" : "unmuted", userId: targetId }))
        return
      }

      if (msg.kind === "live-kick") {
        const liveId = msg.liveId
        const targetId = msg.userId
        if (typeof liveId !== "string" || typeof targetId !== "string" || targetId === userId) return
        const room = liveRooms.get(liveId)
        if (!room) return
        const isHost = room.hostId === userId
        const isModerator = room.moderators.has(userId)
        if (!isHost && !isModerator) return
        if (!isHost && !room.viewers.has(targetId)) return
        if (!room.guests.has(targetId) && !room.viewers.has(targetId)) return
        room.kicked.add(targetId)
        room.muted.delete(targetId)
        room.guestRequests.delete(targetId)
        room.moderators.delete(targetId)
        if (room.guests.delete(targetId)) {
          sendToUser(targetId, { kind: "live-cohost-ended", liveId, by: userId })
          sendToUser(room.hostId, livePayload("live-cohost-left", room, { userId: targetId }))
        } else {
          room.viewers.delete(targetId)
          sendToUser(targetId, { kind: "live-kicked", liveId })
        }
        sendToUser(room.hostId, livePayload("live-moderation", room, { action: "kicked", userId: targetId }))
        broadcastLive(room, livePayload("live-count", room))
        return
      }

      if (msg.kind === "send") {
        const to = msg.to
        const tempId = msg.tempId
        const content = typeof msg.content === "string" ? (msg.content as string).trim() : ""
        const mediaKey = typeof msg.mediaKey === "string" && /^(photos|files)\/[A-Za-z0-9._-]+$/.test(msg.mediaKey) ? msg.mediaKey : null
        const mediaType = mediaKey ? (mediaKey.startsWith("files/") ? "FILE" : "PHOTO") : null
        const fileName = mediaType === "FILE" && typeof msg.fileName === "string" ? msg.fileName.slice(0, 140) : null
        const fileSize = mediaType === "FILE" && Number.isFinite(Number(msg.fileSize)) ? Math.max(0, Math.round(Number(msg.fileSize))) : null
        const fileMime = mediaType === "FILE" && typeof msg.fileMime === "string" ? msg.fileMime.slice(0, 120) : null

        // DM spam is almost always velocity plus copy-paste. Throttle both,
        // with a message the sender can actually read.
        if (content) {
          const burst = take(`dm:${userId}`, 30, WINDOWS.MINUTE)
          if (!burst.ok) {
            return ws.send(JSON.stringify({ kind: "error", tempId, message: `You’re sending fast, wait ${burst.retryAfter}s before the next message.` }))
          }
          const sameText = take(`dm-copy:${userId}`, 5, WINDOWS.FIVE_MIN)
          if (!sameText.ok) {
            return ws.send(JSON.stringify({ kind: "error", tempId, message: "That message was just sent to someone. Personalise it or wait a moment." }))
          }
          if (countLinks(content) > 2) {
            return ws.send(JSON.stringify({ kind: "error", tempId, message: "Messages can include up to two links." }))
          }
          if (repeatedRecently(`dm-text:${userId}`, content, WINDOWS.FIVE_MIN, 4)) {
            return ws.send(JSON.stringify({ kind: "error", tempId, message: "You’ve sent that exact message a few times, try something new." }))
          }
        }

        if (typeof to !== "string" || to === userId) {
          return ws.send(JSON.stringify({ kind: "error", tempId, message: "You can't message that person" }))
        }
        if (!content && !mediaKey) {
          return ws.send(JSON.stringify({ kind: "error", tempId, message: "Message can't be empty" }))
        }
        if (content.length > MAX_MESSAGE_LENGTH) {
          return ws.send(JSON.stringify({ kind: "error", tempId, message: "Message is too long" }))
        }
        const target = await prisma.user.findUnique({ where: { id: to }, select: { id: true } })
        if (!target) {
          return ws.send(JSON.stringify({ kind: "error", tempId, message: "That person doesn't exist" }))
        }
        if (await isBlockedEitherWay(prisma, userId, to)) {
          return ws.send(JSON.stringify({ kind: "error", tempId, message: "You can't message this person" }))
        }

        // Message requests: a recipient who does not follow the sender (and
        // who has not already accepted a request) gets this in Requests, not
        // the main inbox. The relay enforces the same rule for calls.
        const [recipientFollowsSender, outgoingRequest, incomingRequest] = await Promise.all([
          prisma.follow.findUnique({
            where: { followerId_followedId: { followerId: to, followedId: userId } },
            select: { id: true },
          }),
          prisma.messageRequest.findUnique({
            where: { senderId_recipientId: { senderId: userId, recipientId: to } },
          }),
          prisma.messageRequest.findUnique({
            where: { senderId_recipientId: { senderId: to, recipientId: userId } },
          }),
        ])
        if (outgoingRequest?.status === "DECLINED") {
          return ws.send(JSON.stringify({ kind: "error", tempId, message: "This person isn't accepting messages" }))
        }
        const allowed = !!recipientFollowsSender || outgoingRequest?.status === "ACCEPTED" || incomingRequest?.status === "ACCEPTED"
        if (allowed && outgoingRequest?.status === "PENDING") {
          await prisma.$transaction([
            prisma.messageRequest.update({ where: { id: outgoingRequest.id }, data: { status: "ACCEPTED", respondedAt: new Date() } }),
            prisma.message.updateMany({ where: { senderId: userId, recipientId: to, requested: true }, data: { requested: false } }),
          ]).catch(() => {})
        }
        const requested = !allowed
        let requestId: string | null = outgoingRequest?.id ?? null
        if (requested) {
          const request = await prisma.messageRequest.upsert({
            where: { senderId_recipientId: { senderId: userId, recipientId: to } },
            create: { senderId: userId, recipientId: to, status: "PENDING" },
            update: {},
          })
          requestId = request.id
        }

        let replyToId: string | null = null
        let replyPreview: string | null = null
        let replyAuthor: string | null = null
        if (typeof msg.replyToId === "string") {
          const ref = await prisma.message.findUnique({
            where: { id: msg.replyToId },
            select: { id: true, senderId: true, recipientId: true, content: true, mediaKey: true, deletedAt: true, sender: { select: { username: true } } },
          })
          const inThread = ref && ((ref.senderId === userId && ref.recipientId === to) || (ref.senderId === to && ref.recipientId === userId))
          if (inThread && !ref.deletedAt) {
            replyToId = ref.id
            replyPreview = ref.content ? ref.content.slice(0, 140) : ref.mediaKey ? (ref.mediaKey.startsWith("files/") ? "File" : "Photo") : ""
            replyAuthor = ref.sender.username
          }
        }
        const message = await prisma.message.create({
          data: { senderId: userId, recipientId: to, content: content.slice(0, MAX_MESSAGE_LENGTH), mediaKey, mediaType, fileName, fileSize, fileMime, requested, replyToId, replyPreview, replyAuthor },
        })

        const [sender, recipientUser, chatPref] = await Promise.all([
          prisma.user.findUnique({ where: { id: userId }, select: { username: true, displayName: true, avatarUrl: true } }),
          prisma.user.findUnique({ where: { id: to }, select: { notificationPrefs: true, quietModeUntil: true } }),
          prisma.chatPreference.findUnique({ where: { userId_partnerId: { userId: to, partnerId: userId } }, select: { mutedUntil: true } }),
        ])
        const prefs = (recipientUser?.notificationPrefs as Record<string, boolean> | null) ?? {}
        const quiet = recipientUser?.quietModeUntil && recipientUser.quietModeUntil.getTime() > Date.now()
        const chatMuted = chatPref?.mutedUntil && chatPref.mutedUntil.getTime() > Date.now()
        if (requested) {
          sendToUser(to, {
            kind: "message-request",
            request: {
              id: requestId,
              sender: { id: userId, username: sender?.username ?? "someone", displayName: sender?.displayName ?? null, avatarUrl: sender?.avatarUrl ?? null },
              createdAt: message.createdAt,
            },
            message: serializeMessage(message, to),
          })
          if (!quiet && !chatMuted && prefs.messages !== false) {
            void sendPushToUser(prisma, to, {
              title: sender?.username ? `Message request from @${sender.username}` : "Message request",
              body: content ? content.slice(0, 160) : mediaType === "FILE" ? (fileName || "File") : "Photo",
              data: { kind: "dm", from: userId },
            })
          }
        } else {
          // Serialize from the recipient's point of view. Using the sender id
          // here marked every live-delivered message as `fromMe` on the
          // recipient's screen, so it rendered as if they had sent it.
          sendToUser(to, { kind: "dm", message: serializeMessage(message, to) })
          if (!quiet && !chatMuted && prefs.messages !== false) {
            void sendPushToUser(prisma, to, {
              title: sender?.username ? `@${sender.username}` : "New message",
              body: content ? content.slice(0, 160) : mediaType === "FILE" ? (fileName || "File") : "Photo",
              data: { kind: "dm", from: userId },
            })
          }
        }
        ws.send(JSON.stringify({ kind: "sent", tempId, message: serializeMessage(message, userId), requested }))
        if (!chatMuted) {
          void sendDirectMessageEmail(prisma, {
            recipientId: to,
            senderId: userId,
            preview: content,
            requested,
          })
        }
        return
      }
    })

    const leaveGroupCalls = () => {
      for (const [callId, call] of groupCalls) {
        if (!call.participants.has(userId)) continue
        if (call.hostId === userId) {
          void finalizeGroupCall(prisma, callId, call.participants.size)
          groupCalls.delete(callId)
          broadcastGroupCall(call, groupCallPayload("group-call-ended", call, { by: userId }))
        } else {
          call.participants.delete(userId)
          void prisma.groupCall.updateMany({
            where: { callId },
            data: { participantCount: call.participants.size },
          }).catch(() => {})
          broadcastGroupCall(call, groupCallPayload("group-call-left", call, { userId }))
          if (call.participants.size === 0) {
            void finalizeGroupCall(prisma, callId, 0)
            groupCalls.delete(callId)
          }
        }
      }
    }
    ws.on("close", () => {
      removeSocket(userId, ws)
      leaveGroupCalls()
      void leaveLiveRooms(prisma, userId)
      if (!isUserOnline(userId)) {
        leaveActiveCall(userId)
        void prisma.user.update({ where: { id: userId }, data: { lastSeenAt: new Date() } }).catch(() => {})
      }
    })
    ws.on("error", () => {
      removeSocket(userId, ws)
      leaveGroupCalls()
      void leaveLiveRooms(prisma, userId)
      if (!isUserOnline(userId)) {
        leaveActiveCall(userId)
        void prisma.user.update({ where: { id: userId }, data: { lastSeenAt: new Date() } }).catch(() => {})
      }
    })
  })

  // Classic ws heartbeat: ping every 30s, terminate anything that didn't pong.
  const interval = setInterval(() => {
    for (const ws of wss.clients) {
      const alive = (ws as WebSocket & { isAlive?: boolean }).isAlive
      if (alive === false) {
        ws.terminate()
        continue
      }
      ;(ws as WebSocket & { isAlive?: boolean }).isAlive = false
      ws.ping()
    }
  }, 30_000)
  wss.on("close", () => clearInterval(interval))
}

// ---------------------------------------------------------------------------
// HTTP surface (history + inbox). Sending and read-marking go over the
// WebSocket, that's the real-time-half of the consistency decision; these
// endpoints exist to load state, not to change it.
// ---------------------------------------------------------------------------

export function registerDmRoutes(
  app: Express,
  prisma: PrismaClient,
  requireAuth: RequestHandler,
  requireNotSuspended: RequestHandler
) {
  // Scheduled sends. A short worker turns due rows into normal messages, so
  // every existing thread, push, and read path keeps working unchanged.
  const deliverScheduled = async () => {
    const due = await prisma.scheduledMessage.findMany({
      where: { sentAt: null, cancelledAt: null, scheduledAt: { lte: new Date() } },
      orderBy: { scheduledAt: "asc" },
      take: 50,
    })
    for (const item of due) {
      const claimed = await prisma.scheduledMessage.updateMany({
        where: { id: item.id, sentAt: null, cancelledAt: null },
        data: { sentAt: new Date() },
      }).catch(() => ({ count: 0 }))
      if (!claimed.count) continue
      const message = await prisma.message.create({
        data: {
          senderId: item.senderId,
          recipientId: item.recipientId,
          content: item.content,
          mediaKey: item.mediaKey,
          mediaType: item.mediaType,
          requested: false,
        },
      }).catch(() => null)
      if (!message) continue
      sendToUser(item.recipientId, { kind: "dm", message: serializeMessage(message, item.recipientId) })
      sendToUser(item.senderId, { kind: "scheduled-sent", id: item.id, message: serializeMessage(message, item.senderId) })
      const [sender, recipientUser, chatPref] = await Promise.all([
        prisma.user.findUnique({ where: { id: item.senderId }, select: { username: true } }),
        prisma.user.findUnique({ where: { id: item.recipientId }, select: { notificationPrefs: true, quietModeUntil: true } }),
        prisma.chatPreference.findUnique({ where: { userId_partnerId: { userId: item.recipientId, partnerId: item.senderId } }, select: { mutedUntil: true } }),
      ])
      const prefs = (recipientUser?.notificationPrefs as Record<string, boolean> | null) ?? {}
      const quiet = recipientUser?.quietModeUntil && recipientUser.quietModeUntil.getTime() > Date.now()
      const muted = chatPref?.mutedUntil && chatPref.mutedUntil.getTime() > Date.now()
      if (!quiet && !muted && prefs.messages !== false) {
        void sendPushToUser(prisma, item.recipientId, {
          title: sender?.username ? `@${sender.username}` : "New message",
          body: item.content ? item.content.slice(0, 160) : "Photo",
          data: { kind: "dm", from: item.senderId },
        })
      }
      if (!muted) {
        void sendDirectMessageEmail(prisma, {
          recipientId: item.recipientId,
          senderId: item.senderId,
          preview: item.content || "Photo",
          requested: false,
        })
      }
    }
  }
  const scheduledTimer = setInterval(() => { void deliverScheduled().catch((err) => console.error("scheduled send failed:", err)) }, 15_000)
  scheduledTimer.unref?.()
  void deliverScheduled().catch(() => {})

  // GET /dm/unread, total unread message count across all threads, used for
  // the inbox badge. Excludes senders blocked either way, matching what the
  // conversation list actually shows.
  app.get("/dm/unread", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const blocked = await blockedUserIds(prisma, me)
    const total = await prisma.message.count({
      where: {
        recipientId: me,
        readByRecipient: false,
        senderId: blocked.size > 0 ? { notIn: [...blocked] } : undefined,
      },
    })
    res.json({ total })
  })

  // GET /dm/conversations, one row per thread, newest-last-message first.
  // A "conversation" only exists once there are actual messages, and any
  // thread involving a blocked account is invisible entirely.
  app.get("/dm/conversations", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const messages = await prisma.message.findMany({
      where: { OR: [{ senderId: me }, { recipientId: me }] },
      orderBy: { createdAt: "desc" },
      take: 500,
      select: { id: true, senderId: true, recipientId: true, content: true, mediaKey: true, mediaType: true, fileName: true, fileSize: true, fileMime: true, readByRecipient: true, requested: true, replyToId: true, replyPreview: true, replyAuthor: true, editedAt: true, deletedAt: true, createdAt: true },
    })

    const blocked = await blockedUserIds(prisma, me)
    const threads = new Map<string, { lastAt: number; unread: number; last: SerializedMessage | null }>()
    for (const m of messages) {
      const partnerId = m.senderId === me ? m.recipientId : m.senderId
      if (blocked.has(partnerId)) continue
      const t = threads.get(partnerId) ?? { lastAt: 0, unread: 0, last: null }
      if (m.createdAt.getTime() > t.lastAt) {
        t.lastAt = m.createdAt.getTime()
        t.last = serializeMessage(m, me)
      }
      if (!m.readByRecipient && m.recipientId === me) t.unread++
      threads.set(partnerId, t)
    }

    // Threads with a pending incoming request belong in Requests, not Chats.
    const pendingIncoming = await prisma.messageRequest.findMany({
      where: { recipientId: me, status: "PENDING" },
      select: { senderId: true },
    })
    const requestSenderIds = new Set(pendingIncoming.map((r) => r.senderId))

    const partnerIds = [...threads.keys()].filter((id) => !requestSenderIds.has(id))
    const partners = partnerIds.length
      ? await prisma.user.findMany({
          where: { id: { in: partnerIds } },
          select: { id: true, username: true, displayName: true, avatarUrl: true, isPrivate: true, lastSeenAt: true, showOnlineStatus: true, lastSeenVisibility: true },
        })
      : []
    const partnerById = new Map(partners.map((p) => [p.id, { ...p, ...presenceView(p) }]))

    const prefs = await prisma.chatPreference.findMany({
      where: { userId: me },
      select: { partnerId: true, mutedUntil: true, archived: true },
    })
    const prefById = new Map(prefs.map((pref) => [pref.partnerId, pref]))
    const ordered = [...threads.entries()]
      .filter(([partnerId]) => !requestSenderIds.has(partnerId))
      .sort((a, b) => b[1].lastAt - a[1].lastAt)
      .map(([partnerId, t]) => {
        const pref = prefById.get(partnerId)
        return {
          partner: partnerById.get(t.last!.from === me ? t.last!.to : t.last!.from) ?? null,
          unread: t.unread,
          mutedUntil: pref?.mutedUntil ?? null,
          archived: pref?.archived ?? false,
          lastMessage: t.last ? { content: t.last.content, mediaKey: t.last.mediaKey, mediaType: t.last.mediaType, fileName: t.last.fileName, fromMe: t.last.fromMe, requested: t.last.requested, deleted: Boolean(t.last.deletedAt), at: t.last.createdAt } : null,
        }
      })
      .filter((c) => c.partner !== null)
    res.json(ordered)
  })

  // GET /dm/calls, recent direct and group call history, newest first.
  // The Messages inbox shows this behind the Calls tab.
  app.get("/dm/calls", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id

    const [calls, groupCalls] = await Promise.all([
      prisma.call.findMany({
        where: { OR: [{ callerId: me }, { calleeId: me }] },
        orderBy: { startedAt: "desc" },
        take: 100,
      }),
      prisma.groupCall.findMany({
        where: { group: { members: { some: { userId: me } } } },
        orderBy: { startedAt: "desc" },
        take: 100,
        include: {
          group: { select: { id: true, name: true } },
          host: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true } },
        },
      }),
    ])

    const blocked = await blockedUserIds(prisma, me)
    const visible = calls.filter((c) => !blocked.has(c.callerId === me ? c.calleeId : c.callerId))
    const partnerIds = [...new Set(visible.map((c) => (c.callerId === me ? c.calleeId : c.callerId)))]
    const partners = partnerIds.length
      ? await prisma.user.findMany({
          where: { id: { in: partnerIds } },
          select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, lastSeenAt: true, showOnlineStatus: true, lastSeenVisibility: true },
        })
      : []
    const partnerById = new Map(partners.map((p) => [p.id, { ...p, ...presenceView(p) }]))

    const direct = visible
      .map((c) => {
        const outgoing = c.callerId === me
        const partnerId = outgoing ? c.calleeId : c.callerId
        return {
          id: c.id,
          callId: c.callId,
          kind: "DIRECT" as const,
          type: c.type,
          status: c.status,
          direction: outgoing ? "OUTGOING" : "INCOMING",
          missed: c.status === CallStatus.MISSED && !outgoing,
          startedAt: c.startedAt,
          answeredAt: c.answeredAt,
          endedAt: c.endedAt,
          durationSeconds: c.durationSeconds,
          partner: partnerById.get(partnerId) ?? null,
        }
      })
      .filter((c) => c.partner !== null)

    const group = groupCalls.map((c) => ({
      id: c.id,
      callId: c.callId,
      kind: "GROUP" as const,
      type: c.type,
      status: c.status,
      direction: "GROUP",
      missed: false,
      startedAt: c.startedAt,
      answeredAt: c.answeredAt,
      endedAt: c.endedAt,
      durationSeconds: c.durationSeconds,
      participantCount: c.participantCount,
      group: c.group,
      host: c.host,
    }))

    res.json(
      [...direct, ...group]
        .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
        .slice(0, 100)
    )
  })

  // GET /dm/requests, incoming stranger threads waiting for approval.
  app.get("/dm/requests", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const rows = await prisma.messageRequest.findMany({
      where: { recipientId: me, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        sender: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, lastSeenAt: true, showOnlineStatus: true, lastSeenVisibility: true } },
      },
    })
    const senderIds = rows.map((r) => r.senderId)
    const messages = senderIds.length
      ? await prisma.message.findMany({
          where: { recipientId: me, requested: true, senderId: { in: senderIds } },
          orderBy: { createdAt: "desc" },
          select: { id: true, senderId: true, recipientId: true, content: true, mediaKey: true, mediaType: true, fileName: true, fileSize: true, fileMime: true, readByRecipient: true, requested: true, replyToId: true, replyPreview: true, replyAuthor: true, editedAt: true, deletedAt: true, createdAt: true },
        })
      : []
    const latest = new Map<string, (typeof messages)[number]>()
    const counts = new Map<string, number>()
    for (const m of messages) {
      if (!latest.has(m.senderId)) latest.set(m.senderId, m)
      counts.set(m.senderId, (counts.get(m.senderId) ?? 0) + 1)
    }
    res.json(rows.map((r) => ({
      id: r.id,
      sender: { ...r.sender, ...presenceView(r.sender) },
      createdAt: r.createdAt,
      count: counts.get(r.senderId) ?? 0,
      message: latest.get(r.senderId) ? serializeMessage(latest.get(r.senderId)!, me) : null,
    })))
  })

  // POST /dm/requests/:id/accept, recipient approves the thread. The sender
  // can now message and call normally, and the messages join the inbox.
  app.post("/dm/requests/:id/accept", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const request = await prisma.messageRequest.findUnique({
      where: { id: req.params.id },
      include: { sender: { select: { id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true, lastSeenAt: true, showOnlineStatus: true, lastSeenVisibility: true } } },
    })
    if (!request || request.recipientId !== me) return res.status(404).json({ error: "request not found" })
    if (request.status !== "ACCEPTED") {
      await prisma.$transaction([
        prisma.messageRequest.update({ where: { id: request.id }, data: { status: "ACCEPTED", respondedAt: new Date() } }),
        prisma.message.updateMany({ where: { senderId: request.senderId, recipientId: me, requested: true }, data: { requested: false } }),
      ])
    }
    sendToUser(request.senderId, { kind: "message-request-accepted", requestId: request.id, by: me })
    res.json({ ok: true, partner: { ...request.sender, ...presenceView(request.sender) } })
  })

  // POST /dm/requests/:id/read, dismiss a request without accepting or
  // declining it. The sender is not told, and future messages stay gated.
  app.post("/dm/requests/:id/read", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const request = await prisma.messageRequest.findUnique({ where: { id: req.params.id }, select: { id: true, recipientId: true, status: true } })
    if (!request || request.recipientId !== me) return res.status(404).json({ error: "request not found" })
    if (request.status === "PENDING") {
      await prisma.messageRequest.update({ where: { id: request.id }, data: { status: "READ", respondedAt: new Date() } })
    }
    res.json({ ok: true })
  })

  // POST /dm/requests/:id/decline, recipient says no. The sender is told, and
  // further messages are blocked by the send handler.
  app.post("/dm/requests/:id/decline", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const request = await prisma.messageRequest.findUnique({ where: { id: req.params.id }, select: { id: true, senderId: true, recipientId: true } })
    if (!request || request.recipientId !== me) return res.status(404).json({ error: "request not found" })
    await prisma.messageRequest.update({ where: { id: request.id }, data: { status: "DECLINED", respondedAt: new Date() } })
    sendToUser(request.senderId, { kind: "message-request-declined", requestId: request.id })
    res.json({ ok: true })
  })

  // GET /dm/thread/:userId, the full newest-first... oldest-first history
  // with one specific person. 403 if blocked (either direction).
  app.get("/dm/thread/:userId", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const partnerId = req.params.userId

    if (partnerId === me) {
      return res.status(400).json({ error: "You can't open a thread with yourself" })
    }
    const partner = await prisma.user.findUnique({
      where: { id: partnerId },
      select: { id: true, username: true, displayName: true, avatarUrl: true, isPrivate: true, lastSeenAt: true, showOnlineStatus: true, lastSeenVisibility: true },
    })
    if (!partner) return res.status(404).json({ error: "User not found" })
    if (await isBlockedEitherWay(prisma, me, partnerId)) {
      return res.status(403).json({ error: "You can't open this conversation" })
    }

    const messages = await prisma.message.findMany({
      where: {
        OR: [
          { senderId: me, recipientId: partnerId },
          { senderId: partnerId, recipientId: me },
        ],
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, senderId: true, recipientId: true, content: true, mediaKey: true, mediaType: true, fileName: true, fileSize: true, fileMime: true, readByRecipient: true, requested: true, replyToId: true, replyPreview: true, replyAuthor: true, editedAt: true, deletedAt: true, createdAt: true },
    })

    const calls = await prisma.call.findMany({
      where: {
        OR: [
          { callerId: me, calleeId: partnerId },
          { callerId: partnerId, calleeId: me },
        ],
      },
      orderBy: { startedAt: "asc" },
      select: {
        id: true, callId: true, callerId: true, calleeId: true,
        type: true, status: true, startedAt: true, answeredAt: true,
        endedAt: true, durationSeconds: true,
      },
    })

    const request = await prisma.messageRequest.findUnique({
      where: { senderId_recipientId: { senderId: me, recipientId: partnerId } },
      select: { id: true, status: true, createdAt: true },
    })
    const [pin, pref] = await Promise.all([
      prisma.chatPin.findUnique({ where: { userId_partnerId: { userId: me, partnerId } }, select: { messageId: true } }),
      prisma.chatPreference.findUnique({ where: { userId_partnerId: { userId: me, partnerId } }, select: { mutedUntil: true, archived: true } }),
    ])
    const pinned = pin ? messages.find((m) => m.id === pin.messageId) : null
    const scheduled = await prisma.scheduledMessage.findMany({
      where: { senderId: me, recipientId: partnerId, sentAt: null, cancelledAt: null },
      orderBy: { scheduledAt: "asc" },
      select: { id: true, content: true, mediaKey: true, mediaType: true, scheduledAt: true },
    })
    res.json({
      partner: { ...partner, ...presenceView(partner) },
      messages: messages.map((m) => serializeMessage(m, me)),
      calls,
      request: request ? { ...request, direction: "OUTGOING" } : null,
      pinned: pinned ? serializeMessage(pinned, me) : null,
      mutedUntil: pref?.mutedUntil ?? null,
      archived: pref?.archived ?? false,
      scheduled,
    })
  })

  app.post("/dm/thread/:userId/pin", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const partnerId = req.params.userId
    const messageId = typeof req.body?.messageId === "string" ? req.body.messageId : ""
    if (!messageId) return res.status(400).json({ error: "messageId is required" })
    const message = await prisma.message.findUnique({ where: { id: messageId } })
    if (!message || message.deletedAt) return res.status(404).json({ error: "message not found" })
    const inThread = (message.senderId === me && message.recipientId === partnerId) || (message.senderId === partnerId && message.recipientId === me)
    if (!inThread) return res.status(404).json({ error: "message not found in this thread" })
    await prisma.$transaction([
      prisma.chatPin.upsert({
        where: { userId_partnerId: { userId: me, partnerId } },
        create: { userId: me, partnerId, messageId },
        update: { messageId },
      }),
      prisma.chatPin.upsert({
        where: { userId_partnerId: { userId: partnerId, partnerId: me } },
        create: { userId: partnerId, partnerId: me, messageId },
        update: { messageId },
      }),
    ])
    sendToUser(me, { kind: "chat-pinned", withUserId: partnerId, message: serializeMessage(message, me) })
    sendToUser(partnerId, { kind: "chat-pinned", withUserId: me, message: serializeMessage(message, partnerId) })
    res.json({ pinned: serializeMessage(message, me) })
  })

  app.delete("/dm/thread/:userId/pin", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const partnerId = req.params.userId
    await prisma.chatPin.deleteMany({
      where: {
        OR: [
          { userId: me, partnerId },
          { userId: partnerId, partnerId: me },
        ],
      },
    })
    sendToUser(me, { kind: "chat-pinned", withUserId: partnerId, message: null })
    sendToUser(partnerId, { kind: "chat-pinned", withUserId: me, message: null })
    res.json({ pinned: null })
  })

  app.patch("/dm/thread/:userId/preferences", requireAuth, async (req: Request, res: Response) => {
    const me = req.user!.id
    const partnerId = req.params.userId
    if (partnerId === me) return res.status(400).json({ error: "can't set preferences for yourself" })
    const partner = await prisma.user.findUnique({ where: { id: partnerId }, select: { id: true } })
    if (!partner) return res.status(404).json({ error: "User not found" })
    const mutedUntilRaw = req.body?.mutedUntil
    let mutedUntil: Date | null | undefined
    if (mutedUntilRaw === null) mutedUntil = null
    else if (typeof mutedUntilRaw === "string" && mutedUntilRaw) {
      const parsed = new Date(mutedUntilRaw)
      if (Number.isNaN(parsed.getTime())) return res.status(400).json({ error: "invalid mute time" })
      mutedUntil = parsed
    }
    const archived = typeof req.body?.archived === "boolean" ? req.body.archived : undefined
    const pref = await prisma.chatPreference.upsert({
      where: { userId_partnerId: { userId: me, partnerId } },
      create: { userId: me, partnerId, mutedUntil: mutedUntil ?? null, archived: archived ?? false },
      update: {
        ...(mutedUntil !== undefined ? { mutedUntil } : {}),
        ...(archived !== undefined ? { archived } : {}),
      },
    })
    res.json({ mutedUntil: pref.mutedUntil, archived: pref.archived })
  })

  // Edit and delete are soft: the row stays so a tombstone keeps the thread
  // in order. Only the sender can change their own message.
  const broadcastDirectMessage = (kind: string, message: Message) => {
    sendToUser(message.senderId, { kind, message: serializeMessage(message, message.senderId) })
    sendToUser(message.recipientId, { kind, message: serializeMessage(message, message.recipientId) })
  }

  app.patch("/dm/messages/:id", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : ""
    if (!content) return res.status(400).json({ error: "Message can't be empty" })
    if (content.length > MAX_MESSAGE_LENGTH) return res.status(400).json({ error: "Message is too long" })
    const message = await prisma.message.findUnique({ where: { id: req.params.id } })
    if (!message) return res.status(404).json({ error: "message not found" })
    if (message.senderId !== req.user!.id) return res.status(403).json({ error: "You can only edit your own messages" })
    if (message.deletedAt) return res.status(400).json({ error: "That message was deleted" })
    const updated = await prisma.message.update({
      where: { id: message.id },
      data: { content, editedAt: new Date() },
    })
    broadcastDirectMessage("message-edited", updated)
    res.json({ message: serializeMessage(updated, req.user!.id) })
  })

  app.delete("/dm/messages/:id", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const message = await prisma.message.findUnique({ where: { id: req.params.id } })
    if (!message) return res.status(404).json({ error: "message not found" })
    if (message.senderId !== req.user!.id) return res.status(403).json({ error: "You can only delete your own messages" })
    if (message.deletedAt) return res.json({ message: serializeMessage(message, req.user!.id) })
    const updated = await prisma.message.update({
      where: { id: message.id },
      data: { content: "", deletedAt: new Date() },
    })
    broadcastDirectMessage("message-deleted", updated)
    res.json({ message: serializeMessage(updated, req.user!.id) })
  })

  app.post("/dm/thread/:userId/schedule", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const me = req.user!.id
    const recipientId = req.params.userId
    if (recipientId === me) return res.status(400).json({ error: "You can't schedule a message to yourself" })
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : ""
    const mediaKey = typeof req.body?.mediaKey === "string" && /^photos\/[A-Za-z0-9._-]+$/.test(req.body.mediaKey) ? req.body.mediaKey : null
    if (!content && !mediaKey) return res.status(400).json({ error: "Message can't be empty" })
    if (content.length > MAX_MESSAGE_LENGTH) return res.status(400).json({ error: "Message is too long" })
    const when = new Date(req.body?.scheduledAt)
    if (Number.isNaN(when.getTime())) return res.status(400).json({ error: "Pick a valid time" })
    const now = Date.now()
    if (when.getTime() < now + 5_000) return res.status(400).json({ error: "Pick a time at least 5 seconds from now" })
    if (when.getTime() > now + 30 * 24 * 3600 * 1000) return res.status(400).json({ error: "Schedule within the next 30 days" })
    const recipient = await prisma.user.findUnique({ where: { id: recipientId }, select: { id: true } })
    if (!recipient) return res.status(404).json({ error: "User not found" })
    if (await isBlockedEitherWay(prisma, me, recipientId)) return res.status(403).json({ error: "You can't message this person" })
    const scheduled = await prisma.scheduledMessage.create({
      data: { senderId: me, recipientId, content, mediaKey, mediaType: mediaKey ? "PHOTO" : null, scheduledAt: when },
      select: { id: true, content: true, mediaKey: true, mediaType: true, scheduledAt: true },
    })
    res.status(201).json({ scheduled })
  })

  app.delete("/dm/scheduled/:id", requireAuth, async (req: Request, res: Response) => {
    const updated = await prisma.scheduledMessage.updateMany({
      where: { id: req.params.id, senderId: req.user!.id, sentAt: null, cancelledAt: null },
      data: { cancelledAt: new Date() },
    })
    if (!updated.count) return res.status(404).json({ error: "scheduled message not found" })
    res.json({ ok: true })
  })

  // -------------------------------------------------------------------------
  // Group chats
  // -------------------------------------------------------------------------
  const GROUP_USER_SELECT = {
    id: true, username: true, displayName: true, avatarUrl: true, verifiedAt: true,
  } as const
  const GROUP_INCLUDE = {
    members: { include: { user: { select: GROUP_USER_SELECT } } },
  } as const
  const serializeGroupMessage = (m: { id: string; groupId: string; senderId: string; content: string; mediaKey?: string | null; mediaType?: string | null; fileName?: string | null; fileSize?: number | null; fileMime?: string | null; replyToId?: string | null; replyPreview?: string | null; replyAuthor?: string | null; editedAt?: Date | null; deletedAt?: Date | null; createdAt: Date; sender: { id: string; username: string; displayName: string | null; avatarUrl: string | null; verifiedAt: Date | null } | null }) => ({
    id: m.id,
    groupId: m.groupId,
    senderId: m.senderId,
    content: m.content,
    mediaKey: m.mediaKey ?? null,
    mediaType: m.mediaType ?? null,
    fileName: m.fileName ?? null,
    fileSize: m.fileSize ?? null,
    fileMime: m.fileMime ?? null,
    replyTo: m.replyToId ? { id: m.replyToId, content: m.replyPreview ?? "", author: m.replyAuthor ?? "" } : null,
    editedAt: m.editedAt ?? null,
    deletedAt: m.deletedAt ?? null,
    createdAt: m.createdAt,
    sender: m.sender,
  })

  app.post("/groups", requireAuth, async (req: Request, res: Response) => {
    const { name, memberIds } = req.body ?? {}
    if (typeof name !== "string" || name.trim() === "" || name.length > 60) {
      return res.status(400).json({ error: "group name must be 1-60 characters" })
    }
    if (!Array.isArray(memberIds)) return res.status(400).json({ error: "memberIds must be an array" })
    const requested = [...new Set(memberIds.filter((id: unknown): id is string => typeof id === "string"))]
    if (requested.length === 0) return res.status(400).json({ error: "add at least one other person" })
    const users = await prisma.user.findMany({
      where: { id: { in: [...requested, req.user!.id] } },
      select: { id: true },
    })
    const valid = new Set(users.map((u) => u.id))
    const memberSet = [...new Set([req.user!.id, ...requested])].filter((id) => valid.has(id))
    if (memberSet.length < 2) return res.status(400).json({ error: "add at least one other person" })

    const group = await prisma.groupChat.create({
      data: {
        name: name.trim(),
        ownerId: req.user!.id,
        members: {
          create: memberSet.map((userId) => ({
            userId,
            role: userId === req.user!.id ? "owner" : "member",
          })),
        },
      },
      include: GROUP_INCLUDE,
    })
    res.status(201).json(group)
  })

  app.get("/groups", requireAuth, async (req: Request, res: Response) => {
    const groups = await prisma.groupChat.findMany({
      where: { members: { some: { userId: req.user!.id } } },
      include: {
        ...GROUP_INCLUDE,
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { sender: { select: GROUP_USER_SELECT } },
        },
      },
    })
    const ordered = groups
      .map((g) => ({ ...g, lastMessage: g.messages[0] ? serializeGroupMessage(g.messages[0]) : null, messages: undefined }))
      .sort((a, b) => new Date(b.lastMessage?.createdAt ?? b.createdAt).getTime() - new Date(a.lastMessage?.createdAt ?? a.createdAt).getTime())
    res.json({ groups: ordered })
  })

  app.get("/groups/:id", requireAuth, async (req: Request, res: Response) => {
    const group = await prisma.groupChat.findFirst({
      where: { id: req.params.id, members: { some: { userId: req.user!.id } } },
      include: {
        ...GROUP_INCLUDE,
        messages: {
          orderBy: { createdAt: "asc" },
          take: 300,
          include: { sender: { select: GROUP_USER_SELECT } },
        },
      },
    })
    if (!group) return res.status(404).json({ error: "group not found" })
    res.json({ ...group, messages: group.messages.map(serializeGroupMessage) })
  })

  app.post("/groups/:id/messages", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : ""
    const mediaKey = typeof req.body?.mediaKey === "string" && /^(photos|files)\/[A-Za-z0-9._-]+$/.test(req.body.mediaKey) ? req.body.mediaKey : null
    const mediaType = mediaKey ? (mediaKey.startsWith("files/") ? "FILE" : "PHOTO") : null
    const fileName = mediaType === "FILE" && typeof req.body?.fileName === "string" ? req.body.fileName.slice(0, 140) : null
    const fileSize = mediaType === "FILE" && Number.isFinite(Number(req.body?.fileSize)) ? Math.max(0, Math.round(Number(req.body.fileSize))) : null
    const fileMime = mediaType === "FILE" && typeof req.body?.fileMime === "string" ? req.body.fileMime.slice(0, 120) : null
    if (!content && !mediaKey) return res.status(400).json({ error: "Message can't be empty" })
    if (content.length > MAX_MESSAGE_LENGTH) return res.status(400).json({ error: "Message is too long" })
    const group = await prisma.groupChat.findFirst({
      where: { id: req.params.id, members: { some: { userId: req.user!.id } } },
      include: { members: { select: { userId: true } } },
    })
    if (!group) return res.status(404).json({ error: "group not found" })
    let replyToId: string | null = null
    let replyPreview: string | null = null
    let replyAuthor: string | null = null
    if (typeof req.body?.replyToId === "string") {
      const ref = await prisma.groupMessage.findUnique({
        where: { id: req.body.replyToId },
        select: { id: true, groupId: true, content: true, deletedAt: true, sender: { select: { username: true } } },
      })
      if (ref && ref.groupId === group.id && !ref.deletedAt) {
        replyToId = ref.id
        replyPreview = ref.content.slice(0, 140)
        replyAuthor = ref.sender.username
      }
    }
    const message = await prisma.groupMessage.create({
      data: { groupId: group.id, senderId: req.user!.id, content, mediaKey, mediaType, fileName, fileSize, fileMime, replyToId, replyPreview, replyAuthor },
      include: { sender: { select: GROUP_USER_SELECT } },
    })
    const payload = { kind: "group-message", groupId: group.id, message: serializeGroupMessage(message) }
    for (const member of group.members) {
      if (member.userId !== req.user!.id) sendToUser(member.userId, payload)
    }
    res.status(201).json(serializeGroupMessage(message))
  })

  app.patch("/groups/:id/messages/:messageId", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : ""
    if (!content) return res.status(400).json({ error: "Message can't be empty" })
    if (content.length > MAX_MESSAGE_LENGTH) return res.status(400).json({ error: "Message is too long" })
    const message = await prisma.groupMessage.findUnique({ where: { id: req.params.messageId }, include: { sender: { select: GROUP_USER_SELECT } } })
    if (!message || message.groupId !== req.params.id) return res.status(404).json({ error: "message not found" })
    if (message.senderId !== req.user!.id) return res.status(403).json({ error: "You can only edit your own messages" })
    if (message.deletedAt) return res.status(400).json({ error: "That message was deleted" })
    const updated = await prisma.groupMessage.update({
      where: { id: message.id },
      data: { content, editedAt: new Date() },
      include: { sender: { select: GROUP_USER_SELECT } },
    })
    const members = await prisma.groupMember.findMany({ where: { groupId: updated.groupId }, select: { userId: true } })
    for (const member of members) sendToUser(member.userId, { kind: "group-message-edited", groupId: updated.groupId, message: serializeGroupMessage(updated) })
    res.json(serializeGroupMessage(updated))
  })

  app.delete("/groups/:id/messages/:messageId", requireAuth, requireNotSuspended, async (req: Request, res: Response) => {
    const message = await prisma.groupMessage.findUnique({ where: { id: req.params.messageId }, include: { sender: { select: GROUP_USER_SELECT } } })
    if (!message || message.groupId !== req.params.id) return res.status(404).json({ error: "message not found" })
    if (message.senderId !== req.user!.id) return res.status(403).json({ error: "You can only delete your own messages" })
    const updated = await prisma.groupMessage.update({
      where: { id: message.id },
      data: { content: "", deletedAt: message.deletedAt ?? new Date() },
      include: { sender: { select: GROUP_USER_SELECT } },
    }) as NonNullable<typeof message>
    const members = await prisma.groupMember.findMany({ where: { groupId: updated.groupId }, select: { userId: true } })
    for (const member of members) sendToUser(member.userId, { kind: "group-message-deleted", groupId: updated.groupId, message: serializeGroupMessage(updated) })
    res.json(serializeGroupMessage(updated))
  })

  app.patch("/groups/:id/pin", requireAuth, async (req: Request, res: Response) => {
    const member = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId: req.params.id, userId: req.user!.id } },
      select: { id: true },
    })
    if (!member) return res.status(404).json({ error: "group not found" })
    const messageId = typeof req.body?.messageId === "string" ? req.body.messageId : ""
    if (!messageId) return res.status(400).json({ error: "messageId is required" })
    const message = await prisma.groupMessage.findUnique({ where: { id: messageId }, include: { sender: { select: GROUP_USER_SELECT } } })
    if (!message || message.groupId !== req.params.id || message.deletedAt) return res.status(404).json({ error: "message not found" })
    await prisma.groupChat.update({ where: { id: req.params.id }, data: { pinnedMessageId: messageId } })
    const members = await prisma.groupMember.findMany({ where: { groupId: req.params.id }, select: { userId: true } })
    for (const m of members) sendToUser(m.userId, { kind: "group-pinned", groupId: req.params.id, message: serializeGroupMessage(message) })
    res.json({ pinned: serializeGroupMessage(message) })
  })

  app.delete("/groups/:id/pin", requireAuth, async (req: Request, res: Response) => {
    const member = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId: req.params.id, userId: req.user!.id } },
      select: { id: true },
    })
    if (!member) return res.status(404).json({ error: "group not found" })
    await prisma.groupChat.update({ where: { id: req.params.id }, data: { pinnedMessageId: null } })
    const members = await prisma.groupMember.findMany({ where: { groupId: req.params.id }, select: { userId: true } })
    for (const m of members) sendToUser(m.userId, { kind: "group-pinned", groupId: req.params.id, message: null })
    res.json({ pinned: null })
  })

  app.post("/groups/:id/leave", requireAuth, async (req: Request, res: Response) => {
    const member = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId: req.params.id, userId: req.user!.id } },
    })
    if (!member) return res.status(404).json({ error: "group not found" })
    if (member.role === "owner") {
      const other = await prisma.groupMember.findFirst({
        where: { groupId: req.params.id, userId: { not: req.user!.id } },
        orderBy: { joinedAt: "asc" },
      })
      if (!other) {
        await prisma.groupChat.delete({ where: { id: req.params.id } })
        return res.status(204).end()
      }
      await prisma.$transaction([
        prisma.groupMember.update({ where: { id: other.id }, data: { role: "owner" } }),
        prisma.groupChat.update({ where: { id: req.params.id }, data: { ownerId: other.userId } }),
        prisma.groupMember.delete({ where: { id: member.id } }),
      ])
      return res.status(204).end()
    }
    await prisma.groupMember.delete({ where: { id: member.id } })
    res.status(204).end()
  })

  app.delete("/groups/:id", requireAuth, async (req: Request, res: Response) => {
    const group = await prisma.groupChat.findUnique({ where: { id: req.params.id }, select: { ownerId: true } })
    if (!group) return res.status(404).json({ error: "group not found" })
    if (group.ownerId !== req.user!.id) return res.status(403).json({ error: "only the owner can delete this group" })
    await prisma.groupChat.delete({ where: { id: req.params.id } })
    res.status(204).end()
  })
}