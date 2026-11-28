import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { can, canAddItem, canEditItem, canViewItem, itemLimitFor, PLAN, previewInput, slugify, watchItemInput, type WatchItemInput } from '@promoeye/shared'
import type { WatchItem } from '@prisma/client'
import { num, prisma } from '../../lib/prisma.js'
import { parse } from '../../lib/validate.js'
import { previewSearch } from '../../collector/preview.js'
import { FRESH_MS } from '../../collector/run.js'
import { itemDTO } from '../../services/dto.js'
import { viewer, type Viewer } from '../../plugins/auth.js'
import { scopeFromQuery } from '../../services/access.js'

/**
 * Item de cliente nunca vai para a vitrine: o slug dele leva um sufixo da
 * conta, para não ocupar o endereço bonito (/ofertas/iphone-16) que um item
 * da PromoEye vai querer depois.
 */
async function uniqueSlug(name: string, ownerId: string | null, ignoreId?: string): Promise<string> {
  const base = `${slugify(name) || 'item'}${ownerId ? `-c${ownerId.slice(-6).toLowerCase()}` : ''}`
  for (let n = 1; n < 100; n++) {
    const slug = n === 1 ? base : `${base}-${n}`
    const taken = await prisma.watchItem.findUnique({ where: { slug } })
    if (!taken || taken.id === ignoreId) return slug
  }
  return `${base}-${Date.now()}`
}

function toData(input: WatchItemInput) {
  return {
    name: input.name,
    query: input.query,
    mustInclude: input.mustInclude,
    mustExclude: input.mustExclude,
    minPrice: input.minPrice,
    targetPrice: input.targetPrice,
    minDiscountPct: input.minDiscountPct,
    storeIds: input.storeIds,
    category: input.category || null,
    active: input.active,
    notes: input.notes || null,
  }
}

async function loadItemDTO(id: string, v: Viewer) {
  const fresh = new Date(Date.now() - FRESH_MS)
  const item = await prisma.watchItem.findUnique({ where: { id }, include: { owner: { select: { name: true } } } })
  if (!item || !canViewItem(v, item.ownerId)) return null
  const where = { watchItemId: id, hidden: false, OR: [{ source: 'MANUAL' as const }, { lastSeenAt: { gte: fresh } }] }
  const [best, offerCount, dealCount] = await Promise.all([
    prisma.offer.findFirst({ where: { ...where, available: true }, orderBy: { price: 'asc' }, include: { store: true } }),
    prisma.offer.count({ where }),
    prisma.offer.count({ where: { ...where, isDeal: true } }),
  ])
  return itemDTO(item, { best, offerCount, dealCount }, v)
}

/** Item que a pessoa pode editar, ou responde 404/403 e devolve null. */
async function editableItem(request: FastifyRequest, reply: FastifyReply, id: string): Promise<WatchItem | null> {
  const v = viewer(request)
  const item = await prisma.watchItem.findUnique({ where: { id } })
  if (!item || !canViewItem(v, item.ownerId)) {
    reply.code(404).send({ error: 'Item não encontrado.' })
    return null
  }
  if (!canEditItem(v, item.ownerId)) {
    reply.code(403).send({
      error: item.ownerId === null ? 'Este item é da amostra da PromoEye: dá para ver, mas não para mudar.' : 'Você não pode mudar este item.',
    })
    return null
  }
  return item
}

/** O dono pedido pelo admin existe e é cliente? (null = PromoEye) */
async function checkOwner(ownerId: string | null, reply: FastifyReply): Promise<boolean> {
  if (ownerId === null) return true
  const user = await prisma.adminUser.findUnique({ where: { id: ownerId }, select: { role: true } })
  if (!user) {
    reply.code(400).send({ error: 'Confira os campos destacados.', issues: [{ path: 'ownerId', message: 'Usuário não encontrado' }] })
    return false
  }
  return true
}

/**
 * "Testar busca" vai a todas as lojas de uma vez. Para quem não é admin,
 * conta por hora (PLAN.previewsPerHour), em memória: reiniciar o servidor
 * zera, o que é aceitável para um limite de proteção.
 */
const previewLog = new Map<string, number[]>()
function previewAllowed(v: Viewer, now = Date.now()): { ok: true } | { ok: false; retryMin: number } {
  const max = PLAN[v.role].previewsPerHour
  if (max === null || !v.id) return { ok: true }
  const recent = (previewLog.get(v.id) ?? []).filter((t) => t > now - 3_600_000)
  if (recent.length >= max) return { ok: false, retryMin: Math.max(1, Math.ceil((recent[0]! + 3_600_000 - now) / 60_000)) }
  recent.push(now)
  previewLog.set(v.id, recent)
  return { ok: true }
}

const listQuery = z.object({ owner: z.string().trim().max(40).optional() })

export async function itemRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.identify)

  app.get('/items', async (request, reply) => {
    const q = listQuery.parse(request.query)
    const where = scopeFromQuery(request, reply, q.owner)
    if (!where) return reply
    const v = viewer(request)
    const items = await prisma.watchItem.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] })
    const dtos = await Promise.all(items.map((i) => loadItemDTO(i.id, v)))
    return dtos.filter(Boolean)
  })

  app.get<{ Params: { id: string } }>('/items/:id', async (request, reply) => {
    const dto = await loadItemDTO(request.params.id, viewer(request))
    if (!dto) return reply.code(404).send({ error: 'Item não encontrado.' })
    return dto
  })

  app.post('/items', { preHandler: app.requireCap('items.own') }, async (request, reply) => {
    const input = parse(watchItemInput, request.body, reply)
    if (!input) return reply
    const v = viewer(request)
    const user = v.user!
    // Admin escolhe o dono (padrão: PromoEye, a amostra). Cliente: o dono é sempre ele.
    const ownerId = can(v.role, 'items.all') ? (input.ownerId ?? null) : user.id
    if (can(v.role, 'items.all') && !(await checkOwner(ownerId, reply))) return reply
    if (!can(v.role, 'items.all')) {
      const count = await prisma.watchItem.count({ where: { ownerId: user.id } })
      if (!canAddItem(v.role, user.itemLimit, count)) {
        const limit = itemLimitFor(v.role, user.itemLimit)
        return reply.code(403).send({
          error: `Sua conta acompanha até ${limit} ${limit === 1 ? 'item' : 'itens'}. Apague um item ou fale com a PromoEye para ampliar.`,
        })
      }
    }
    const item = await prisma.watchItem.create({ data: { ...toData(input), ownerId, slug: await uniqueSlug(input.name, ownerId) } })
    return reply.code(201).send(await loadItemDTO(item.id, v))
  })

  app.put<{ Params: { id: string } }>('/items/:id', { preHandler: app.requireCap('items.own') }, async (request, reply) => {
    const input = parse(watchItemInput, request.body, reply)
    if (!input) return reply
    const existing = await editableItem(request, reply, request.params.id)
    if (!existing) return reply
    const v = viewer(request)
    // Só o admin troca o dono; ausente = mantém.
    const ownerId = can(v.role, 'items.all') && input.ownerId !== undefined ? input.ownerId : existing.ownerId
    if (ownerId !== existing.ownerId && !(await checkOwner(ownerId, reply))) return reply
    // Nome novo, ou passou entre a amostra e um cliente: slug novo.
    const slug =
      existing.name === input.name && (existing.ownerId === null) === (ownerId === null)
        ? existing.slug
        : await uniqueSlug(input.name, ownerId, existing.id)
    await prisma.watchItem.update({ where: { id: existing.id }, data: { ...toData(input), slug, ownerId } })
    // Saiu da amostra para um cliente: o que esperava para o grupo de WhatsApp não vai mais.
    if (existing.ownerId === null && ownerId !== null) {
      await prisma.outboundMessage.updateMany({
        where: { status: { in: ['DRAFT', 'QUEUED'] }, offer: { watchItemId: existing.id } },
        data: { status: 'DISCARDED', error: 'O item passou para um cliente (não é mais da vitrine).' },
      })
    }
    return loadItemDTO(existing.id, v)
  })

  app.delete<{ Params: { id: string } }>('/items/:id', { preHandler: app.requireCap('items.own') }, async (request, reply) => {
    const existing = await editableItem(request, reply, request.params.id)
    if (!existing) return reply
    await prisma.watchItem.deleteMany({ where: { id: existing.id } })
    return reply.code(204).send()
  })

  app.post('/items/preview', { preHandler: app.requireCap('items.preview') }, async (request, reply) => {
    const input = parse(previewInput, request.body, reply)
    if (!input) return reply
    const allowed = previewAllowed(viewer(request))
    if (!allowed.ok) {
      return reply.code(429).send({
        error: `Você usou todos os testes de busca desta hora. Tente de novo em ${allowed.retryMin} min.`,
      })
    }
    return previewSearch(input)
  })

  app.get<{ Params: { id: string } }>('/items/:id/snapshots', async (request, reply) => {
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(request.query)
    const item = await prisma.watchItem.findUnique({ where: { id: request.params.id }, select: { ownerId: true } })
    if (!item || !canViewItem(viewer(request), item.ownerId)) return reply.code(404).send({ error: 'Item não encontrado.' })
    const rows = await prisma.itemSnapshot.findMany({
      where: { watchItemId: request.params.id, at: { gte: new Date(Date.now() - days * 86_400_000) } },
      orderBy: { at: 'asc' },
    })
    return rows.map((r) => ({ at: r.at.toISOString(), minPrice: num(r.minPrice), storeId: r.minStoreId }))
  })
}
