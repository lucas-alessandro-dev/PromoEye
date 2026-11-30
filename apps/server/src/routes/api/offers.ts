import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  can,
  canEditItem,
  canViewItem,
  manualOfferInput,
  offerProductInput,
  offerUpdateInput,
  type MessageChannel,
  type OfferMessagesDTO,
} from '@promoeye/shared'
import { num, numReq, prisma, type Prisma } from '../../lib/prisma.js'
import { parse } from '../../lib/validate.js'
import { draftForBestDeal, FRESH_MS } from '../../collector/run.js'
import { linkOffersToProducts } from '../../collector/catalog.js'
import { messageDTO, offerDTO, offerInclude as include } from '../../services/dto.js'
import { telegramDraftEnabled } from '../../services/settings.js'
import { ADMIN_VIEWER, viewer } from '../../plugins/auth.js'
import { scopeFromQuery } from '../../services/access.js'

/**
 * Oferta de um item que a pessoa pode ver (`edit`: e organizar). Responde
 * 404/403 e devolve null quando não pode — oferta de item alheio é 404, para
 * não confirmar que existe.
 */
async function offerFor(request: FastifyRequest, reply: FastifyReply, id: string, edit: boolean) {
  const v = viewer(request)
  const offer = await prisma.offer.findUnique({ where: { id }, include: { watchItem: { select: { ownerId: true } } } })
  if (!offer || !canViewItem(v, offer.watchItem.ownerId)) {
    reply.code(404).send({ error: 'Oferta não encontrada.' })
    return null
  }
  if (edit && !canEditItem(v, offer.watchItem.ownerId)) {
    reply.code(403).send({ error: 'Esta oferta é de um item que você não pode mudar.' })
    return null
  }
  return offer
}

const listQuery = z.object({
  /** De quem são os itens (packages/shared/src/access.ts › OwnerFilter). */
  owner: z.string().trim().max(40).optional(),
  itemId: z.string().optional(),
  storeId: z.string().optional(),
  deals: z.enum(['0', '1']).optional(),
  hidden: z.enum(['0', '1']).optional(),
  fresh: z.enum(['0', '1']).default('1'),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
})

export async function offerRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.identify)

  app.get('/offers', async (request, reply) => {
    const q = listQuery.parse(request.query)
    const items = scopeFromQuery(request, reply, q.owner)
    if (!items) return reply
    const v = viewer(request)
    const and: Prisma.OfferWhereInput[] = [{ watchItem: items }]
    if (q.itemId) and.push({ watchItemId: q.itemId })
    if (q.storeId) and.push({ storeId: q.storeId })
    if (q.deals === '1') and.push({ isDeal: true })
    if (q.hidden !== '1') and.push({ hidden: false })
    if (q.fresh === '1') {
      and.push({ OR: [{ source: 'MANUAL' }, { lastSeenAt: { gte: new Date(Date.now() - FRESH_MS) } }] })
    }
    if (q.q) and.push({ title: { contains: q.q, mode: 'insensitive' } })
    const where: Prisma.OfferWhereInput = { AND: and }
    const [rows, total] = await Promise.all([
      prisma.offer.findMany({
        where,
        include,
        orderBy: [{ pinned: 'desc' }, { isDeal: 'desc' }, { score: 'desc' }, { price: 'asc' }],
        take: q.limit,
        skip: q.offset,
      }),
      prisma.offer.count({ where }),
    ])
    return { rows: rows.map((o) => offerDTO(o, v)), total }
  })

  app.patch<{ Params: { id: string } }>('/offers/:id', { preHandler: app.requireCap('offers.curate') }, async (request, reply) => {
    const input = parse(offerUpdateInput, request.body, reply)
    if (!input) return reply
    const v = viewer(request)
    const exists = await offerFor(request, reply, request.params.id, true)
    if (!exists) return reply
    // O link de afiliado é do negócio. O painel reenvia o atual em todo PATCH
    // (fixar nunca apaga o link): de quem não é admin, o campo é ignorado.
    if (!can(v.role, 'offers.affiliate')) input.affiliateUrl = undefined
    const updated = await prisma.offer.update({
      where: { id: exists.id },
      data: {
        ...(input.affiliateUrl !== undefined ? { affiliateUrl: input.affiliateUrl } : {}),
        ...(input.hidden !== undefined ? { hidden: input.hidden, ...(input.hidden ? { isDeal: false } : {}) } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
      },
      include,
    })
    return offerDTO(updated, v)
  })

  app.delete<{ Params: { id: string } }>('/offers/:id', { preHandler: app.requireCap('offers.curate') }, async (request, reply) => {
    const exists = await offerFor(request, reply, request.params.id, true)
    if (!exists) return reply
    // Rascunho (ou mensagem na fila) de uma oferta que não existe mais não deve
    // ir para o grupo. As já enviadas ficam (com offerId nulo) como histórico.
    await prisma.$transaction([
      prisma.outboundMessage.deleteMany({ where: { offerId: request.params.id, status: { in: ['DRAFT', 'QUEUED'] } } }),
      prisma.offer.deleteMany({ where: { id: request.params.id } }),
    ])
    return reply.code(204).send()
  })

  app.get<{ Params: { id: string } }>('/offers/:id/history', async (request, reply) => {
    if (!(await offerFor(request, reply, request.params.id, false))) return reply
    const points = await prisma.pricePoint.findMany({
      where: { offerId: request.params.id },
      orderBy: { at: 'asc' },
      take: 2000,
    })
    return points.map((p) => ({ at: p.at.toISOString(), price: numReq(p.price), listPrice: num(p.listPrice), available: p.available }))
  })

  /**
   * Oferta manual: Mercado Livre, Magalu e Casas Bahia bloqueiam robôs, então
   * o achado entra por aqui, com o link de afiliado gerado no programa da loja.
   * Recebe selos básicos na hora; os de histórico vêm nas próximas coletas.
   */
  app.post('/offers/manual', { preHandler: app.requireCap('offers.manual') }, async (request, reply) => {
    const input = parse(manualOfferInput, request.body, reply)
    if (!input) return reply
    const v = viewer(request)
    const [item, store] = await Promise.all([
      prisma.watchItem.findUnique({ where: { id: input.watchItemId } }),
      prisma.store.findUnique({ where: { id: input.storeId } }),
    ])
    if (!item || !canViewItem(v, item.ownerId)) return reply.code(400).send({ error: 'Item não encontrado.' })
    if (!canEditItem(v, item.ownerId)) return reply.code(403).send({ error: 'Você não pode adicionar ofertas a este item.' })
    if (!store) return reply.code(400).send({ error: 'Loja não encontrada.' })
    // Link de afiliado colado: só o admin (o /ir/ usa o modelo da loja para os demais).
    if (!can(v.role, 'offers.affiliate')) input.affiliateUrl = null

    const now = new Date()
    const externalId = `manual-${Buffer.from(input.url).toString('base64url').slice(-40)}`
    const target = num(item.targetPrice)
    const flags = target !== null && input.price <= target ? ['abaixo-do-alvo'] : []
    const data = {
      title: input.title,
      url: input.url,
      imageUrl: input.imageUrl,
      affiliateUrl: input.affiliateUrl,
      sellerName: input.sellerName || store.name,
      soldByStore: !input.sellerName,
      price: input.price,
      listPrice: input.listPrice,
      available: true,
      lastSeenAt: now,
      lastChangeAt: now,
      flags,
      isDeal: flags.length > 0,
      dealSince: flags.length ? now : null,
      score: flags.length ? 60 : 40,
    }
    const offer = await prisma.offer.upsert({
      where: { watchItemId_storeId_externalId: { watchItemId: item.id, storeId: store.id, externalId } },
      create: {
        ...data,
        source: 'MANUAL',
        watchItemId: item.id,
        storeId: store.id,
        externalId,
        lowestPrice: input.price,
        highestPrice: input.price,
        history: { create: { price: input.price, listPrice: input.listPrice, available: true } },
      },
      update: { ...data, history: { create: { price: input.price, listPrice: input.listPrice, available: true } } },
      include,
    })
    // Com EAN, a oferta manual (Mercado Livre, Magalu…) entra no catálogo ao lado das automáticas.
    if (input.gtin) {
      await linkOffersToProducts([
        { offerId: offer.id, gtin: input.gtin, title: input.title, imageUrl: input.imageUrl, brand: null, modelRef: null, category: item.category },
      ])
      const linked = await prisma.offer.findUniqueOrThrow({ where: { id: offer.id }, include })
      return reply.code(201).send(offerDTO(linked, v))
    }
    return reply.code(201).send(offerDTO(offer, v))
  })

  /**
   * Liga a oferta a um produto do catálogo pelo EAN (cria o produto se for o
   * primeiro), ou desliga com { gtin: null }. Para anúncios sem EAN na busca
   * (Amazon, KaBuM!, manuais). Se a loja mandar EAN na próxima coleta, o dela vence.
   */
  app.post<{ Params: { id: string } }>('/offers/:id/product', { preHandler: app.requireCap('catalog') }, async (request, reply) => {
    const input = parse(offerProductInput, request.body, reply)
    if (!input) return reply
    const offer = await prisma.offer.findUnique({ where: { id: request.params.id }, include: { watchItem: { select: { category: true } } } })
    if (!offer) return reply.code(404).send({ error: 'Oferta não encontrada.' })
    if (input.gtin) {
      await linkOffersToProducts([
        { offerId: offer.id, gtin: input.gtin, title: offer.title, imageUrl: offer.imageUrl, brand: offer.brand, modelRef: null, category: offer.watchItem.category },
      ])
    } else {
      await prisma.offer.update({ where: { id: offer.id }, data: { productId: null, gtin: null } })
    }
    return offerDTO(await prisma.offer.findUniqueOrThrow({ where: { id: offer.id }, include }), ADMIN_VIEWER)
  })

  app.post<{ Params: { id: string } }>('/offers/:id/message', { preHandler: app.requireCap('whatsapp') }, async (request, reply) => {
    const offer = await prisma.offer.findUnique({ where: { id: request.params.id }, include: { watchItem: true } })
    if (!offer) return reply.code(404).send({ error: 'Oferta não encontrada.' })
    if (offer.watchItem.ownerId !== null) {
      return reply.code(400).send({ error: 'Só itens da PromoEye (a amostra da vitrine) vão para os grupos.' })
    }
    // Todo item vai para os dois canais: o Telegram ganha o rascunho dele
    // sempre que tem bot e grupo escolhido (a mesma condição da coleta).
    const channels: MessageChannel[] = (await telegramDraftEnabled()) ? ['whatsapp', 'telegram'] : ['whatsapp']
    const out: OfferMessagesDTO = { whatsapp: null, telegram: null }
    for (const channel of channels) {
      await draftForBestDeal(offer.watchItem, offer.id, { force: true, channel })
      const msg = await prisma.outboundMessage.findFirst({
        where: { offerId: offer.id, channel },
        orderBy: { createdAt: 'desc' },
        include: { offer: { include: { store: { select: { name: true } } } } },
      })
      out[channel] = msg ? messageDTO(msg) : null
    }
    return reply.code(201).send(out)
  })
}
