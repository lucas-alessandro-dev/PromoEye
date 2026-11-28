import argon2 from 'argon2'
import type { FastifyInstance } from 'fastify'
import { ACCESS_MESSAGE, accessState, itemLimitFor, loginInput, passwordChangeInput, PLAN, type MeDTO, type SessionInfoDTO } from '@promoeye/shared'
import { prisma } from '../../lib/prisma.js'
import { parse } from '../../lib/validate.js'
import { createSession, currentUser, destroySession, type SessionUser } from '../../plugins/auth.js'
import { getSettings } from '../../services/settings.js'

/**
 * Hash usado quando o e-mail não existe, para o tempo de resposta ser igual
 * ao de uma senha errada — senão dá para descobrir quais e-mails têm conta.
 */
let dummyHash: string | null = null
async function dummy(): Promise<string> {
  dummyHash ??= await argon2.hash('promoeye-dummy-password')
  return dummyHash
}

export async function meDTO(u: Pick<SessionUser, 'id' | 'email' | 'name' | 'role' | 'itemLimit' | 'accessUntil'>): Promise<MeDTO> {
  const count = u.role === 'ADMIN' ? 0 : await prisma.watchItem.count({ where: { ownerId: u.id } })
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    accessUntil: u.accessUntil ? u.accessUntil.toISOString() : null,
    items: { count, limit: itemLimitFor(u.role, u.itemLimit) },
    previewsPerHour: PLAN[u.role].previewsPerHour,
  }
}

export async function authRoutes(app: FastifyInstance) {
  app.post(
    '/login',
    { config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const data = parse(loginInput, request.body, reply)
      if (!data) return reply

      const user = await prisma.adminUser.findUnique({ where: { email: data.email } })
      const ok = await argon2.verify(user?.passwordHash ?? (await dummy()), data.password).catch(() => false)
      if (!user || !ok) {
        return reply.code(401).send({ error: 'E-mail ou senha incorretos.' })
      }
      // Só depois da senha certa: quem não sabe a senha não descobre que a conta existe.
      const state = accessState(user)
      if (state !== 'ok') return reply.code(403).send({ error: ACCESS_MESSAGE[state] })
      await createSession(user.id, request, reply)
      await prisma.adminUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } })
      return meDTO(user)
    }
  )

  app.post('/logout', async (request, reply) => {
    await destroySession(request, reply)
    return reply.code(204).send()
  })

  app.get('/me', async (request, reply) => {
    const user = await currentUser(request)
    if (!user) return reply.code(401).send({ error: 'Faça login para continuar.' })
    return meDTO(user)
  })

  /** Antes do login: o painel mostra a amostra ou a tela de entrar? */
  app.get('/session', async (): Promise<SessionInfoDTO> => ({ demo: (await getSettings()).demoPanel }))

  /** Trocar a própria senha. Derruba as outras sessões da conta (a atual continua). */
  app.post(
    '/me/password',
    { preHandler: app.authenticate, config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const data = parse(passwordChangeInput, request.body, reply)
      if (!data) return reply
      const me = request.user!
      const user = await prisma.adminUser.findUniqueOrThrow({ where: { id: me.id } })
      const ok = await argon2.verify(user.passwordHash, data.current).catch(() => false)
      if (!ok) {
        return reply.code(400).send({ error: 'Confira os campos destacados.', issues: [{ path: 'current', message: 'Senha atual incorreta' }] })
      }
      const passwordHash = await argon2.hash(data.next, { type: argon2.argon2id })
      await prisma.adminUser.update({ where: { id: user.id }, data: { passwordHash } })
      await prisma.adminSession.deleteMany({ where: { userId: user.id } })
      await createSession(user.id, request, reply)
      return reply.code(204).send()
    }
  )
}
