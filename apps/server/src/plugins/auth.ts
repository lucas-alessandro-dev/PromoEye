import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fp from 'fastify-plugin'
import { accessState, can, type Capability, type Role, type ViewerRole } from '@promoeye/shared'
import { prisma } from '../lib/prisma.js'
import { config, isProd } from '../config.js'
import { getSettings } from '../services/settings.js'

export const SESSION_COOKIE = 'pe_admin'

/** Quem está logado (o que a sessão carrega para as rotas). */
export interface SessionUser {
  id: string
  email: string
  name: string
  role: Role
  itemLimit: number | null
  accessUntil: Date | null
}

/**
 * Quem está olhando o painel: uma conta, ou o visitante sem login (GUEST),
 * que só existe com o "Painel de amostra" ligado em Configurações.
 */
export interface Viewer {
  role: ViewerRole
  id: string | null
  user: SessionUser | null
}

/** Para código que roda como a PromoEye (rotas só de admin, tarefas internas). */
export const ADMIN_VIEWER: Viewer = { role: 'ADMIN', id: null, user: null }

type Hook = (request: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply | undefined>

declare module 'fastify' {
  interface FastifyRequest {
    user?: SessionUser
    viewer?: Viewer
  }
  interface FastifyInstance {
    /** Exige login (qualquer papel). */
    authenticate: Hook
    /** Conta logada ou, com o painel de amostra ligado, o visitante. Senão 401. */
    identify: Hook
    /** Exige a permissão (packages/shared/src/access.ts): 401 sem login, 403 sem a permissão. */
    requireCap: (cap: Capability) => Hook
  }
}

export async function createSession(userId: string, request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3_600_000)
  await prisma.adminSession.create({
    data: { id, userId, expiresAt, userAgent: (request.headers['user-agent'] ?? '').slice(0, 300) || null },
  })
  reply.setCookie(SESSION_COOKIE, id, {
    path: '/',
    httpOnly: true,
    // Strict: o cookie nunca vai junto numa requisição vinda de outro site.
    sameSite: 'strict',
    secure: isProd,
    signed: true,
    expires: expiresAt,
  })
}

function readSessionId(request: FastifyRequest): string | null {
  const raw = request.cookies[SESSION_COOKIE]
  if (!raw) return null
  const unsigned = request.unsignCookie(raw)
  return unsigned.valid && unsigned.value ? unsigned.value : null
}

export async function destroySession(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const id = readSessionId(request)
  if (id) await prisma.adminSession.deleteMany({ where: { id } })
  reply.clearCookie(SESSION_COOKIE, { path: '/' })
}

/**
 * Usuário da sessão, ou `null` se ausente, expirada, revogada — ou se a conta
 * foi desligada ou passou da validade depois do login (aí a sessão é apagada).
 */
export async function currentUser(request: FastifyRequest): Promise<SessionUser | null> {
  if (request.user) return request.user
  const id = readSessionId(request)
  if (!id) return null
  const session = await prisma.adminSession.findUnique({ where: { id }, include: { user: true } })
  if (!session) return null
  if (session.expiresAt.getTime() < Date.now() || accessState(session.user) !== 'ok') {
    await prisma.adminSession.delete({ where: { id } }).catch(() => undefined)
    return null
  }
  const u = session.user
  request.user = { id: u.id, email: u.email, name: u.name, role: u.role, itemLimit: u.itemLimit, accessUntil: u.accessUntil }
  return request.user
}

/** A conta logada ou, com o painel de amostra ligado, o visitante. */
export async function viewerOf(request: FastifyRequest): Promise<Viewer | null> {
  if (request.viewer) return request.viewer
  const user = await currentUser(request)
  if (user) {
    request.viewer = { role: user.role, id: user.id, user }
    return request.viewer
  }
  if ((await getSettings()).demoPanel) {
    request.viewer = { role: 'GUEST', id: null, user: null }
    return request.viewer
  }
  return null
}

/** O viewer que o `identify`/`requireCap` já resolveu para esta requisição. */
export function viewer(request: FastifyRequest): Viewer {
  if (!request.viewer) throw new Error('rota sem app.identify: o viewer não foi resolvido')
  return request.viewer
}

const LOGIN_REQUIRED = { error: 'Faça login para continuar.' }

export const authPlugin = fp(async (app: FastifyInstance) => {
  app.decorateRequest('user', undefined)
  app.decorateRequest('viewer', undefined)
  // `return reply` é obrigatório em hook async que responde: sem isso o
  // Fastify segue para o handler e a rota roda mesmo sem sessão.
  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await currentUser(request)
    if (!user) {
      reply.code(401).send(LOGIN_REQUIRED)
      return reply
    }
    await viewerOf(request)
    return undefined
  })

  app.decorate('identify', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(await viewerOf(request))) {
      reply.code(401).send(LOGIN_REQUIRED)
      return reply
    }
    return undefined
  })

  app.decorate('requireCap', (cap: Capability): Hook => {
    return async (request, reply) => {
      const v = await viewerOf(request)
      if (!v || v.role === 'GUEST') {
        if (v && can(v.role, cap)) return undefined
        reply.code(401).send(LOGIN_REQUIRED)
        return reply
      }
      if (!can(v.role, cap)) {
        reply.code(403).send({ error: 'Sua conta não tem acesso a isto.' })
        return reply
      }
      return undefined
    }
  })
})
