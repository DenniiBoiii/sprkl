import { Request, Response } from "express"
import { PrismaClient, EventStatus, EventVisibility, EventKind, Topic, NotificationType } from "@prisma/client"
import { makeAuthMiddleware } from "./auth"
import { sendToUser } from "./dm"
import { existsKey } from "./media"

const prisma = new PrismaClient()

const requireAuth = makeAuthMiddleware(prisma)
const optionalAuth = makeAuthMiddleware(prisma, { optional: true })

// Validation helpers
function validateEventInput(body: any, requireId = false) {
  const errors: string[] = []
  if (requireId && !body.id) errors.push("id is required")
  if (!body.title || typeof body.title !== "string" || body.title.trim().length === 0) {
    errors.push("title is required")
  } else if (body.title.length > 100) {
    errors.push("title must be 100 characters or less")
  }
  if (body.description !== undefined && body.description !== null && (typeof body.description !== "string" || body.description.length > 2000)) {
    errors.push("description must be 2000 characters or less")
  }
  if (body.venueName !== undefined && body.venueName !== null && (typeof body.venueName !== "string" || body.venueName.length > 200)) {
    errors.push("venueName must be 200 characters or less")
  }
  if (body.address !== undefined && body.address !== null && (typeof body.address !== "string" || body.address.length > 500)) {
    errors.push("address must be 500 characters or less")
  }
  if (body.latitude !== undefined && body.latitude !== null && (typeof body.latitude !== "number" || body.latitude < -90 || body.latitude > 90)) {
    errors.push("latitude must be a valid coordinate")
  }
  if (body.longitude !== undefined && body.longitude !== null && (typeof body.longitude !== "number" || body.longitude < -180 || body.longitude > 180)) {
    errors.push("longitude must be a valid coordinate")
  }
  if (body.onlineLink !== undefined && body.onlineLink !== null) {
    try { new URL(body.onlineLink) } catch { errors.push("onlineLink must be a valid URL") }
  }
  if (!body.startsAt) {
    errors.push("startsAt is required")
  } else {
    const startsAt = new Date(body.startsAt)
    if (isNaN(startsAt.getTime())) errors.push("startsAt must be a valid ISO date")
    else if (startsAt < new Date()) errors.push("startsAt cannot be in the past")
  }
  if (body.endsAt !== undefined && body.endsAt !== null) {
    const endsAt = new Date(body.endsAt)
    if (isNaN(endsAt.getTime())) errors.push("endsAt must be a valid ISO date")
    else if (body.startsAt && endsAt <= new Date(body.startsAt)) errors.push("endsAt must be after startsAt")
  }
  if (body.capacity !== undefined && body.capacity !== null && (typeof body.capacity !== "number" || body.capacity < 1 || body.capacity > 100000)) {
    errors.push("capacity must be between 1 and 100000")
  }
  if (body.topics !== undefined) {
    if (!Array.isArray(body.topics)) errors.push("topics must be an array")
    else if (body.topics.length > 5) errors.push("maximum 5 topics")
    else {
      const validTopics = Object.values(Topic)
      const invalid = body.topics.filter((t: unknown) => !validTopics.includes(t as Topic))
      if (invalid.length > 0) errors.push(`invalid topic(s): ${invalid.join(", ")}`)
    }
  }
  if (body.visibility !== undefined && !Object.values(EventVisibility).includes(body.visibility)) {
    errors.push(`visibility must be one of: ${Object.values(EventVisibility).join(", ")}`)
  }
  if (body.kind !== undefined && !Object.values(EventKind).includes(body.kind)) {
    errors.push(`kind must be one of: ${Object.values(EventKind).join(", ")}`)
  }
  if (body.kind === EventKind.BUSINESS) {
    if (typeof body.organizationName !== "string" || body.organizationName.trim() === "") {
      errors.push("organizationName is required for business events")
    } else if (body.organizationName.length > 120) {
      errors.push("organizationName must be 120 characters or less")
    }
    if (typeof body.contactEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.contactEmail.trim())) {
      errors.push("a valid contactEmail is required for business events")
    }
  }
  return errors
}

// Business-only organizer fields. Casual events store nulls so the two kinds
// never carry stale organizer data.
function organizerFields(kind: EventKind, body: any) {
  if (kind === EventKind.BUSINESS) {
    return { organizationName: body.organizationName.trim(), contactEmail: body.contactEmail.trim() }
  }
  return { organizationName: null, contactEmail: null }
}

// Shape for event list responses
function eventShape(event: any, viewerId?: string, attendeeStatus?: string) {
  return {
    id: event.id,
    creator: event.creator,
    title: event.title,
    description: event.description,
    venueName: event.venueName,
    address: event.address,
    latitude: event.latitude,
    longitude: event.longitude,
    onlineLink: event.onlineLink,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    capacity: event.capacity,
    topics: event.topics,
    kind: event.kind,
    posterKey: event.posterKey,
    organizationName: event.organizationName,
    contactEmail: event.contactEmail,
    visibility: event.visibility,
    status: event.status,
    attendeeCount: event._count?.attendees ?? 0,
    viewerRsvp: attendeeStatus ?? null,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
  }
}

// Notify event creator of RSVP
async function notifyEventRsvp(eventId: string, actorId: string, type: "RSVP" | "CANCEL") {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { creatorId: true, title: true },
  })
  if (!event || event.creatorId === actorId) return
  await prisma.notification.create({
    data: {
      recipientId: event.creatorId,
      actorId,
      type: NotificationType.EVENT_RSVP,
      eventId,
      key: `${event.creatorId}:EVENT_RSVP:${actorId}:${eventId}`,
    },
  })
  sendToUser(event.creatorId, { kind: "notify", notification: { type: "EVENT_RSVP", eventId, actorId } })
}

// Notify followers of new event
async function notifyFollowersOfEvent(eventId: string, creatorId: string) {
  const follows = await prisma.follow.findMany({
    where: { followedId: creatorId },
    select: { followerId: true },
  })
  for (const f of follows) {
    await prisma.notification.create({
      data: {
        recipientId: f.followerId,
        actorId: creatorId,
        type: NotificationType.EVENT_CREATED,
        eventId,
        key: `${f.followerId}:EVENT_CREATED:${creatorId}:${eventId}`,
      },
    })
    sendToUser(f.followerId, { kind: "notify", notification: { type: "EVENT_CREATED", eventId, actorId: creatorId } })
  }
}

// Check if viewer can see event based on visibility
async function canViewEvent(event: any, viewerId?: string): Promise<boolean> {
  if (event.status !== EventStatus.PUBLISHED) {
    return event.creatorId === viewerId // Only creator can see draft/cancelled/ended
  }
  if (event.visibility === EventVisibility.PUBLIC) return true
  if (!viewerId) return false
  if (event.visibility === EventVisibility.FOLLOWERS_ONLY) {
    const follow = await prisma.follow.findUnique({
      where: { followerId_followedId: { followerId: viewerId, followedId: event.creatorId } },
    })
    return !!follow
  }
  if (event.visibility === EventVisibility.PRIVATE) {
    // Private events are invite-only via share link, for now, only creator sees them
    // Could add an EventInvite model later for true private events
    return event.creatorId === viewerId
  }
  return false
}

// Register event routes
export function registerEventRoutes(app: any) {
  // POST /events, create a new event
  app.post("/events", requireAuth, async (req: Request, res: Response) => {
    const errors = validateEventInput(req.body)
    if (errors.length > 0) return res.status(400).json({ errors })

    const { title, description, venueName, address, latitude, longitude, onlineLink, startsAt, endsAt, capacity, topics, visibility, kind, posterKey } = req.body
    if (posterKey !== undefined && posterKey !== null && (!existsKey(posterKey) || !String(posterKey).startsWith("posters/"))) {
      return res.status(400).json({ error: "that poster wasn't uploaded to this server" })
    }

    const event = await prisma.event.create({
      data: {
        creatorId: req.user!.id,
        title: title.trim(),
        description: description?.trim() || null,
        venueName: venueName?.trim() || null,
        address: address?.trim() || null,
        latitude: latitude ?? null,
        longitude: longitude ?? null,
        onlineLink: onlineLink?.trim() || null,
        startsAt: new Date(startsAt),
        endsAt: endsAt ? new Date(endsAt) : null,
        capacity: capacity ?? null,
        topics: topics ?? [],
        kind: kind ?? EventKind.CASUAL,
        posterKey: posterKey ?? null,
        ...organizerFields(kind ?? EventKind.CASUAL, req.body),
        visibility: visibility ?? EventVisibility.PUBLIC,
        status: EventStatus.PUBLISHED,
      },
      include: { creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
    })

    // Creator auto-RSVPs
    await prisma.eventAttendee.create({
      data: { eventId: event.id, userId: req.user!.id, status: "GOING" },
    })

    // Notify followers
    await notifyFollowersOfEvent(event.id, req.user!.id)

    res.status(201).json(eventShape(event, req.user!.id, "GOING"))
  })

  // GET /events, discover events (with filters)
  app.get("/events", optionalAuth, async (req: Request, res: Response) => {
    const viewerId = req.user?.id
    const { status, visibility, kind, topic, nearLat, nearLng, radiusKm, from, to, limit = "20", cursor } = req.query

    const where: any = {}

    // Casual vs business discovery
    if (kind) {
      if (!Object.values(EventKind).includes(kind as EventKind)) {
        return res.status(400).json({ error: "invalid kind" })
      }
      where.kind = kind
    }

    // Status filter (default to PUBLISHED for non-creators)
    if (status) {
      if (!Object.values(EventStatus).includes(status as EventStatus)) {
        return res.status(400).json({ error: "invalid status" })
      }
      where.status = status
    } else if (!viewerId) {
      where.status = EventStatus.PUBLISHED
    }

    // Visibility filter
    if (visibility) {
      if (!Object.values(EventVisibility).includes(visibility as EventVisibility)) {
        return res.status(400).json({ error: "invalid visibility" })
      }
      where.visibility = visibility
    }

    // Topic filter
    if (topic) {
      if (!Object.values(Topic).includes(topic as Topic)) {
        return res.status(400).json({ error: "invalid topic" })
      }
      where.topics = { has: topic }
    }

    // Time range
    if (from || to) {
      where.startsAt = {}
      if (from) where.startsAt.gte = new Date(from as string)
      if (to) where.startsAt.lte = new Date(to as string)
    }

    // Geographic filter (simple bounding box approximation)
    if (nearLat && nearLng && radiusKm) {
      const lat = Number(nearLat)
      const lng = Number(nearLng)
      const radius = Number(radiusKm)
      if (isNaN(lat) || isNaN(lng) || isNaN(radius)) {
        return res.status(400).json({ error: "invalid location params" })
      }
      // Rough degree conversion: 1 degree ≈ 111km
      const deg = radius / 111
      where.latitude = { gte: lat - deg, lte: lat + deg }
      where.longitude = { gte: lng - deg, lte: lng + deg }
    }

    const take = Math.min(Number(limit), 50)
    const events = await prisma.event.findMany({
      where,
      orderBy: [{ boostScore: "desc" }, { startsAt: "asc" }],
      take: take + 1,
      cursor: cursor ? { id: cursor as string } : undefined,
      include: {
        creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        attendees: viewerId ? { where: { userId: viewerId }, select: { status: true } } : false,
        _count: { select: { attendees: true } },
      },
    })

    let nextCursor: string | undefined
    if (events.length > take) {
      const next = events.pop()
      nextCursor = next!.id
    }

    // Filter by visibility permissions
    const visibleEvents = []
    for (const e of events) {
      if (await canViewEvent(e, viewerId)) {
        visibleEvents.push(eventShape(e, viewerId, e.attendees?.[0]?.status))
      }
    }

    res.json({ events: visibleEvents, nextCursor })
  })

  // GET /events/:id, get single event
  app.get("/events/:id", optionalAuth, async (req: Request, res: Response) => {
    const viewerId = req.user?.id
    const event = await prisma.event.findUnique({
      where: { id: req.params.id },
      include: {
        creator: { select: { id: true, username: true, displayName: true, avatarUrl: true, bio: true } },
        attendees: {
          where: viewerId ? { userId: viewerId } : {},
          select: { userId: true, status: true },
        },
        _count: { select: { attendees: true } },
      },
    })
    if (!event) return res.status(404).json({ error: "event not found" })
    if (!(await canViewEvent(event, viewerId))) return res.status(404).json({ error: "event not found" })

    res.json(eventShape(event, viewerId, event.attendees[0]?.status))
  })

  // PATCH /events/:id, update event (creator only)
  app.patch("/events/:id", requireAuth, async (req: Request, res: Response) => {
    const event = await prisma.event.findUnique({ where: { id: req.params.id } })
    if (!event) return res.status(404).json({ error: "event not found" })
    if (event.creatorId !== req.user!.id) return res.status(403).json({ error: "not the event creator" })

    const errors = validateEventInput(req.body)
    if (errors.length > 0) return res.status(400).json({ errors })

    const { title, description, venueName, address, latitude, longitude, onlineLink, startsAt, endsAt, capacity, topics, visibility, status, kind, posterKey } = req.body
    if (posterKey !== undefined && posterKey !== null && (!existsKey(posterKey) || !String(posterKey).startsWith("posters/"))) {
      return res.status(400).json({ error: "that poster wasn't uploaded to this server" })
    }

    const updated = await prisma.event.update({
      where: { id: event.id },
      data: {
        title: title?.trim(),
        description: description?.trim() ?? null,
        venueName: venueName?.trim() ?? null,
        address: address?.trim() ?? null,
        latitude: latitude ?? null,
        longitude: longitude ?? null,
        onlineLink: onlineLink?.trim() ?? null,
        startsAt: startsAt ? new Date(startsAt) : undefined,
        endsAt: endsAt ? new Date(endsAt) : null,
        capacity: capacity ?? null,
        topics: topics ?? undefined,
        ...(posterKey !== undefined ? { posterKey } : {}),
        // Organizer fields only change when the kind is sent, so a plain edit
        // to a business event doesn't wipe its organizer.
        ...(kind !== undefined ? { kind, ...organizerFields(kind, req.body) } : {}),
        visibility: visibility ?? undefined,
        status: status ?? undefined,
      },
      include: {
        creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
        attendees: { where: { userId: req.user!.id }, select: { status: true } },
        _count: { select: { attendees: true } },
      },
    })

    res.json(eventShape(updated, req.user!.id, updated.attendees[0]?.status))
  })

  // DELETE /events/:id, delete/cancel event (creator only)
  app.delete("/events/:id", requireAuth, async (req: Request, res: Response) => {
    const event = await prisma.event.findUnique({ where: { id: req.params.id } })
    if (!event) return res.status(404).json({ error: "event not found" })
    if (event.creatorId !== req.user!.id) return res.status(403).json({ error: "not the event creator" })

    // Soft delete: mark as CANCELLED
    await prisma.event.update({
      where: { id: event.id },
      data: { status: EventStatus.CANCELLED },
    })

    // Notify attendees
    const attendees = await prisma.eventAttendee.findMany({
      where: { eventId: event.id, userId: { not: req.user!.id } },
      select: { userId: true },
    })
    for (const a of attendees) {
      await prisma.notification.create({
        data: {
          recipientId: a.userId,
          actorId: req.user!.id,
          type: NotificationType.EVENT_RSVP, // Reusing for cancellation notice
          eventId: event.id,
          key: `${a.userId}:EVENT_CANCELLED:${req.user!.id}:${event.id}`,
        },
      })
      sendToUser(a.userId, { kind: "notify", notification: { type: "EVENT_CANCELLED", eventId: event.id, actorId: req.user!.id } })
    }

    res.json({ cancelled: true })
  })

  // POST /events/:id/rsvp. RSVP to an event
  app.post("/events/:id/rsvp", requireAuth, async (req: Request, res: Response) => {
    const { status: rsvpStatus } = req.body
    if (!["GOING", "INTERESTED", "DECLINED"].includes(rsvpStatus)) {
      return res.status(400).json({ error: "status must be GOING, INTERESTED, or DECLINED" })
    }

    const event = await prisma.event.findUnique({
      where: { id: req.params.id },
      include: { attendees: { where: { userId: req.user!.id } } },
    })
    if (!event) return res.status(404).json({ error: "event not found" })
    if (!(await canViewEvent(event, req.user!.id))) return res.status(404).json({ error: "event not found" })
    if (event.status !== EventStatus.PUBLISHED) return res.status(400).json({ error: "event is not open for RSVPs" })

    // Check capacity
    if (rsvpStatus === "GOING" && event.capacity) {
      const goingCount = await prisma.eventAttendee.count({ where: { eventId: event.id, status: "GOING" } })
      const alreadyGoing = event.attendees[0]?.status === "GOING"
      if (!alreadyGoing && goingCount >= event.capacity) {
        return res.status(400).json({ error: "event is at capacity" })
      }
    }

    const attendee = await prisma.eventAttendee.upsert({
      where: { eventId_userId: { eventId: event.id, userId: req.user!.id } },
      update: { status: rsvpStatus },
      create: { eventId: event.id, userId: req.user!.id, status: rsvpStatus },
    })

    if (rsvpStatus === "GOING") await notifyEventRsvp(event.id, req.user!.id, "RSVP")

    res.json({ rsvp: attendee.status })
  })

  // DELETE /events/:id/rsvp, cancel RSVP
  app.delete("/events/:id/rsvp", requireAuth, async (req: Request, res: Response) => {
    const event = await prisma.event.findUnique({ where: { id: req.params.id } })
    if (!event) return res.status(404).json({ error: "event not found" })

    await prisma.eventAttendee.deleteMany({
      where: { eventId: event.id, userId: req.user!.id },
    })

    await notifyEventRsvp(event.id, req.user!.id, "CANCEL")

    res.json({ rsvp: null })
  })

  // GET /events/:id/attendees, list attendees (creator or public events)
  app.get("/events/:id/attendees", optionalAuth, async (req: Request, res: Response) => {
    const viewerId = req.user?.id
    const event = await prisma.event.findUnique({ where: { id: req.params.id } })
    if (!event) return res.status(404).json({ error: "event not found" })
    if (!(await canViewEvent(event, viewerId))) return res.status(404).json({ error: "event not found" })

    // Only creator or public events show full attendee list
    const canSeeAll = event.creatorId === viewerId || event.visibility === EventVisibility.PUBLIC

    const attendees = await prisma.eventAttendee.findMany({
      where: { eventId: event.id, status: canSeeAll ? undefined : "GOING" },
      include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
      orderBy: { createdAt: "asc" },
    })

    res.json(attendees.map((a) => ({ ...a.user, status: a.status })))
  })

  // GET /me/events, my events (created + attending)
  app.get("/me/events", requireAuth, async (req: Request, res: Response) => {
    const userId = req.user!.id
    const { tab = "created" } = req.query // "created" | "attending"

    if (tab === "created") {
      const events = await prisma.event.findMany({
        where: { creatorId: userId },
        orderBy: { createdAt: "desc" },
        include: {
          creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
          attendees: { where: { userId }, select: { status: true } },
          _count: { select: { attendees: true } },
        },
      })
      return res.json(events.map((e) => eventShape(e, userId, e.attendees[0]?.status)))
    }

    const attendances = await prisma.eventAttendee.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      include: {
        event: {
          include: {
            creator: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
            attendees: { where: { userId }, select: { status: true } },
            _count: { select: { attendees: true } },
          },
        },
      },
    })

    const events = []
    for (const a of attendances) {
      const e = a.event
      if (e && await canViewEvent(e, userId)) {
        events.push(eventShape(e, userId, e.attendees[0]?.status))
      }
    }

    res.json(events)
  })
}