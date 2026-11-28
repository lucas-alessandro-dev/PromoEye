import { randomBytes } from 'node:crypto'
import argon2 from 'argon2'
import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  accessDayProblem,
  accessState,
  dayInBrasilia,
  endOfDayBrasilia,
  generatePassword,
  itemLimitFor,
  userCreateInput,
  userUpdateInput,
  type UserDTO,
  type UserWithPasswordDTO,
} from '@promoeye/shared'
import type { AdminUser, Prisma } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { parse } from '../../lib/validate.js'

/**
 * Usuários do painel (só o admin):
 *
 *   GET    /api/admin/users                 lista, com quantos itens cada um tem
 *   POST   /api/admin/users                 cria; a senha inicial volta UMA vez
 *   PATCH  /api/admin/users/:id             papel, teto de itens, validade, ativo…
 *   POST   /api/admin/users/:id/password    gera senha nova (derruba as sessões)
 *   DELETE /api/admin/users/:id             apaga a conta E os itens dela
 *
 * O admin não consegue se trancar do lado de fora: não muda o próprio papel,
 * não se desativa e não se apaga — e sempre sobra ao menos um admin.
 */

type UserRow = AdminUser & { _count: { items: number } }

function userDTO(u: UserRow, activeItems: number): UserDTO {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    active: u.active,
    status: accessState(u),
    itemLimit: u.itemLimit,
    effectiveItemLimit: itemLimitFor(u.role, u.itemLimit),
    accessUntil: u.accessUntil ? u.accessUntil.toISOString() : null,
    notes: u.notes,
    itemCount: u._count.items,
    activeItemCount: activeItems,
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
  }
}

const withCount = { _count: { select: { items: true } } } as const

async function loadUser(id: string): Promise<UserDTO | null> {
  const u = await prisma.adminUser.findUnique({ where: { id }, include: withCount })
  if (!u) return null
  const active = await prisma.watchItem.count({ where: { ownerId: id, active: true } })
  return userDTO(u, active)
}

async function newPassword(): Promise<{ password: string; passwordHash: string }> {
  const password = generatePassword((n) => randomBytes(n))
  return { password, passwordHash: await argon2.hash(password, { type: argon2.argon2id }) }
}

function conflict(reply: FastifyReply) {
  return reply.code(409).send({ error: 'Confira os campos destacados.', issues: [{ path: 'email', message: 'Já existe uma conta com este e-mail' }] })
}

/** Validade no passado: 400 com o erro no campo (o painel mostra embaixo dele). */
function pastDay(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: 'Confira os campos destacados.', issues: [{ path: 'accessUntil', message }] })
}

export async function userRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireCap('users'))

  app.get('/users', async (): Promise<UserDTO[]> => {
    const [users, active] = await Promise.all([
      prisma.adminUser.findMany({ include: withCount, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] }),
      prisma.watchItem.groupBy({ by: ['ownerId'], where: { ownerId: { not: null }, active: true }, _count: true }),
    ])
    const activeBy = new Map(active.map((r) => [r.ownerId, r._count]))
    return users.map((u) => userDTO(u, activeBy.get(u.id) ?? 0))
  })

  app.post('/users', async (request, reply): Promise<UserWithPasswordDTO | FastifyReply> => {
    const input = parse(userCreateInput, request.body, reply)
    if (!input) return reply
    const dayProblem = input.role === 'ADMIN' ? null : accessDayProblem(input.accessUntil)
    if (dayProblem) return pastDay(reply, dayProblem)
    if (await prisma.adminUser.findUnique({ where: { email: input.email } })) return conflict(reply)
    const { password, passwordHash } = await newPassword()
    const created = await prisma.adminUser.create({
      data: {
        email: input.email,
        name: input.name,
        role: input.role,
        passwordHash,
        itemLimit: input.itemLimit ?? null,
        accessUntil: input.accessUntil ? endOfDayBrasilia(input.accessUntil) : null,
        notes: input.notes,
      },
    })
    request.log.info({ userId: created.id, role: created.role, by: request.user?.id }, 'usuário criado')
    return reply.code(201).send({ user: (await loadUser(created.id))!, password })
  })

  app.patch<{ Params: { id: string } }>('/users/:id', async (request, reply) => {
    const input = parse(userUpdateInput, request.body, reply)
    if (!input) return reply
    const existing = await prisma.adminUser.findUnique({ where: { id: request.params.id } })
    if (!existing) return reply.code(404).send({ error: 'Usuário não encontrado.' })
    const self = existing.id === request.user!.id
    if (self && ((input.role && input.role !== existing.role) || input.active === false)) {
      return reply.code(400).send({ error: 'Você não pode tirar o seu próprio acesso de admin. Peça a outro admin.' })
    }
    if (self && input.accessUntil) {
      return reply.code(400).send({ error: 'A sua própria conta de admin não pode ter validade.' })
    }
    // Manter a validade que a conta já tem é aceito, mesmo vencida (accessDayProblem).
    const dayProblem = accessDayProblem(input.accessUntil, { keep: existing.accessUntil ? dayInBrasilia(existing.accessUntil) : null })
    if (dayProblem) return pastDay(reply, dayProblem)
    if (input.email && input.email !== existing.email && (await prisma.adminUser.findUnique({ where: { email: input.email } }))) {
      return conflict(reply)
    }

    const data: Prisma.AdminUserUpdateInput = {
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.itemLimit !== undefined ? { itemLimit: input.itemLimit } : {}),
      ...(input.accessUntil !== undefined ? { accessUntil: input.accessUntil ? endOfDayBrasilia(input.accessUntil) : null } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    }
    const updated = await prisma.adminUser.update({ where: { id: existing.id }, data })
    // Perdeu o acesso (desligada, vencida ou rebaixada): as sessões abertas caem agora,
    // não quando expirarem.
    const lostAccess = accessState(updated) !== 'ok' || (existing.role === 'ADMIN' && updated.role !== 'ADMIN')
    if (lostAccess) await prisma.adminSession.deleteMany({ where: { userId: existing.id } })
    request.log.info({ userId: existing.id, changed: Object.keys(data), by: request.user?.id }, 'usuário alterado')
    return loadUser(existing.id)
  })

  app.post<{ Params: { id: string } }>('/users/:id/password', async (request, reply): Promise<UserWithPasswordDTO | FastifyReply> => {
    const existing = await prisma.adminUser.findUnique({ where: { id: request.params.id } })
    if (!existing) return reply.code(404).send({ error: 'Usuário não encontrado.' })
    if (existing.id === request.user!.id) {
      return reply.code(400).send({ error: 'Para a sua própria senha, use “Minha conta”.' })
    }
    const { password, passwordHash } = await newPassword()
    await prisma.$transaction([
      prisma.adminUser.update({ where: { id: existing.id }, data: { passwordHash } }),
      prisma.adminSession.deleteMany({ where: { userId: existing.id } }),
    ])
    request.log.info({ userId: existing.id, by: request.user?.id }, 'senha do usuário trocada')
    return { user: (await loadUser(existing.id))!, password }
  })

  app.delete<{ Params: { id: string } }>('/users/:id', async (request, reply) => {
    const existing = await prisma.adminUser.findUnique({ where: { id: request.params.id } })
    if (!existing) return reply.code(204).send()
    if (existing.id === request.user!.id) return reply.code(400).send({ error: 'Você não pode apagar a sua própria conta.' })
    if (existing.role === 'ADMIN' && (await prisma.adminUser.count({ where: { role: 'ADMIN' } })) <= 1) {
      return reply.code(400).send({ error: 'Esta é a última conta de admin.' })
    }
    // Os itens da conta (e as ofertas e o histórico deles) vão junto: onDelete Cascade.
    await prisma.adminUser.delete({ where: { id: existing.id } })
    request.log.info({ userId: existing.id, by: request.user?.id }, 'usuário apagado')
    return reply.code(204).send()
  })
}
