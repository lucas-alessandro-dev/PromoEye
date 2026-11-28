import type { FastifyReply, FastifyRequest } from 'fastify'
import { itemScope, type ItemScope, type RunDTO } from '@promoeye/shared'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { viewer, type Viewer } from '../plugins/auth.js'

/**
 * O lado do servidor das regras de packages/shared/src/access.ts: transforma
 * "quem está vendo" em filtro do Prisma.
 */

/** Itens da PromoEye: a amostra. Só eles aparecem na vitrine, no WhatsApp e nos alertas. */
export const SAMPLE_ITEM = { ownerId: null } satisfies Prisma.WatchItemWhereInput

export function itemWhere(scope: ItemScope): Prisma.WatchItemWhereInput {
  switch (scope.kind) {
    case 'all':
      return {}
    case 'sample':
      return { ownerId: null }
    case 'clients':
      return { ownerId: { not: null } }
    case 'owner':
      return { ownerId: scope.ownerId }
    case 'ownerOrSample':
      return { OR: [{ ownerId: null }, { ownerId: scope.ownerId }] }
  }
}

/**
 * Filtro de itens para o `?owner=` pedido. Responde 403 (e devolve null)
 * quando a pessoa pede o que não pode ver.
 */
export function scopeFromQuery(request: FastifyRequest, reply: FastifyReply, owner?: string | null): Prisma.WatchItemWhereInput | null {
  const v = viewer(request)
  const scope = itemScope({ role: v.role, id: v.id }, owner)
  if (!scope) {
    reply.code(403).send({ error: 'Você não tem acesso a esses itens.' })
    return null
  }
  return itemWhere(scope)
}

/** Tudo o que a pessoa pode ver (o padrão das listas). */
export function visibleItems(v: Viewer): Prisma.WatchItemWhereInput {
  return itemWhere(itemScope({ role: v.role, id: v.id }, 'visible')!)
}

/** Itens cujo dono ainda pode usar a PromoEye: a amostra e as contas ativas e no prazo. A coleta só passa por estes. */
export function collectableItems(now: Date = new Date()): Prisma.WatchItemWhereInput {
  return {
    OR: [{ ownerId: null }, { owner: { active: true, OR: [{ accessUntil: null }, { accessUntil: { gt: now } }] } }],
  }
}

/**
 * Falhas da coleta citam o nome do item. Quem não é admin só vê as falhas
 * sem item (a loja inteira) ou de itens que ele pode ver — o nome do item de
 * um cliente não vaza para outro.
 */
export async function runsForViewer(runs: RunDTO[], v: Viewer): Promise<RunDTO[]> {
  if (v.role === 'ADMIN' || !runs.length) return runs
  const names = new Set(
    (await prisma.watchItem.findMany({ where: visibleItems(v), select: { name: true } })).map((i) => i.name)
  )
  return runs.map((run) => ({ ...run, errors: run.errors.filter((e) => !e.item || names.has(e.item)) }))
}

export async function runForViewer(run: RunDTO, v: Viewer): Promise<RunDTO> {
  return (await runsForViewer([run], v))[0]!
}
