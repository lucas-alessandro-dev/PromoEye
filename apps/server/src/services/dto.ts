import { can, canEditItem, displayGtin, type MessageDTO, type OfferDTO, type RunDTO, type StoreDTO, type WatchItemDTO } from '@promoeye/shared'
import type { CollectorRun, Offer, OutboundMessage, Store, WatchItem } from '@prisma/client'
import { publicUrl } from '../config.js'
import { num, numReq } from '../lib/prisma.js'
import type { Viewer } from '../plugins/auth.js'
import { buildOutboundUrl, hasAffiliate } from './affiliate.js'
import { setupNeeded } from '../collector/adapters/index.js'

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

export type OfferWithRefs = Offer & {
  store: Store
  watchItem: Pick<WatchItem, 'id' | 'name' | 'ownerId'>
  /** Inclua `product: { select: { slug: true } }` na consulta para o painel ganhar o link do catálogo. */
  product?: { slug: string } | null
  _count?: { clicks: number }
}

/** O `include` que dá tudo o que o offerDTO usa. */
export const offerInclude = {
  store: true,
  watchItem: { select: { id: true, name: true, ownerId: true } },
  product: { select: { slug: true } },
  _count: { select: { clicks: true } },
} as const

/**
 * `v` = quem vai ver. Link de afiliado colado e cliques são do negócio: só o
 * admin recebe. Nas rotas que só o admin acessa, passe ADMIN_VIEWER.
 */
export function offerDTO(o: OfferWithRefs, v: Viewer): OfferDTO {
  const admin = v.role === 'ADMIN'
  return {
    id: o.id,
    watchItemId: o.watchItemId,
    watchItemName: o.watchItem.name,
    storeId: o.storeId,
    storeName: o.store.name,
    source: o.source,
    title: o.title,
    url: o.url,
    outboundUrl: `${publicUrl}/ir/${o.id}`,
    imageUrl: o.imageUrl,
    sellerName: o.sellerName,
    soldByStore: o.soldByStore,
    price: numReq(o.price),
    listPrice: num(o.listPrice),
    cardPrice: num(o.cardPrice),
    pixPrice: num(o.pixPrice),
    installments: o.installments,
    promoLabel: o.promoLabel,
    available: o.available,
    missingSince: iso(o.missingSince),
    gtin: o.gtin ? displayGtin(o.gtin) : null,
    brand: o.brand,
    productId: o.productId,
    productUrl: o.product ? `${publicUrl}/produtos/${o.product.slug}` : null,
    lowestPrice: numReq(o.lowestPrice),
    highestPrice: numReq(o.highestPrice),
    affiliateUrl: admin ? o.affiliateUrl : null,
    hasAffiliate: admin ? hasAffiliate({ affiliateUrl: o.affiliateUrl, template: o.store.affiliateTemplate }) : false,
    hidden: o.hidden,
    pinned: o.pinned,
    canEdit: can(v.role, 'offers.curate') && canEditItem(v, o.watchItem.ownerId),
    score: o.score,
    flags: o.flags,
    realDiscountPct: o.realDiscountPct,
    isDeal: o.isDeal,
    firstSeenAt: o.firstSeenAt.toISOString(),
    lastSeenAt: o.lastSeenAt.toISOString(),
    lastChangeAt: o.lastChangeAt.toISOString(),
    clicks: admin ? (o._count?.clicks ?? 0) : 0,
  }
}

export function outboundFor(o: Offer & { store: Pick<Store, 'affiliateTemplate'> }): string {
  return buildOutboundUrl(o.url, { affiliateUrl: o.affiliateUrl, template: o.store.affiliateTemplate, externalId: o.externalId })
}

/** O modelo de afiliado da loja é do negócio: só o admin recebe. */
export function storeDTO(s: Store & { _count?: { offers: number } }, v: Viewer): StoreDTO {
  return {
    id: s.id,
    name: s.name,
    domain: s.domain,
    adapter: s.adapter,
    setupNeeded: setupNeeded(s),
    enabled: s.enabled,
    sellerPolicy: s.sellerPolicy,
    affiliateTemplate: v.role === 'ADMIN' ? s.affiliateTemplate : null,
    trustNote: s.trustNote,
    lastOkAt: iso(s.lastOkAt),
    lastErrorAt: iso(s.lastErrorAt),
    lastError: s.lastError,
    offerCount: s._count?.offers ?? 0,
  }
}

export function runDTO(r: CollectorRun): RunDTO {
  return {
    id: r.id,
    trigger: r.trigger,
    status: r.status,
    startedAt: r.startedAt.toISOString(),
    finishedAt: iso(r.finishedAt),
    itemsChecked: r.itemsChecked,
    requests: r.requests,
    offersSeen: r.offersSeen,
    offersNew: r.offersNew,
    priceChanges: r.priceChanges,
    newDeals: r.newDeals,
    errors: (Array.isArray(r.errors) ? r.errors : []) as RunDTO['errors'],
  }
}

export function itemDTO(
  i: WatchItem & { owner?: { name: string } | null },
  extra: { best: (Offer & { store: Store }) | null; offerCount: number; dealCount: number },
  v: Viewer
): WatchItemDTO {
  return {
    id: i.id,
    slug: i.slug,
    name: i.name,
    query: i.query,
    mustInclude: i.mustInclude,
    mustExclude: i.mustExclude,
    minPrice: num(i.minPrice),
    targetPrice: num(i.targetPrice),
    minDiscountPct: i.minDiscountPct,
    storeIds: i.storeIds,
    category: i.category,
    active: i.active,
    // Anotação interna de quem edita: o visitante e o cliente não veem as notas da amostra.
    notes: canEditItem(v, i.ownerId) ? i.notes : null,
    lastRunAt: iso(i.lastRunAt),
    createdAt: i.createdAt.toISOString(),
    ownerId: i.ownerId,
    ownerName: i.ownerId ? (i.owner?.name ?? null) : null,
    canEdit: canEditItem(v, i.ownerId),
    best: extra.best
      ? {
          offerId: extra.best.id,
          storeId: extra.best.storeId,
          storeName: extra.best.store.name,
          price: numReq(extra.best.price),
          url: `${publicUrl}/ir/${extra.best.id}`,
        }
      : null,
    offerCount: extra.offerCount,
    dealCount: extra.dealCount,
  }
}

export function messageDTO(
  m: OutboundMessage & { offer: (Offer & { store: Pick<Store, 'name'> }) | null }
): MessageDTO {
  return {
    id: m.id,
    channel: m.channel,
    offerId: m.offerId,
    offerTitle: m.offer?.title ?? null,
    storeName: m.offer?.store.name ?? null,
    imageUrl: m.offer?.imageUrl ?? null,
    price: num(m.price),
    reason: m.reason,
    body: m.body,
    status: m.status,
    error: m.error,
    attempts: m.attempts,
    createdAt: m.createdAt.toISOString(),
    queuedAt: iso(m.queuedAt),
    sentAt: iso(m.sentAt),
  }
}
