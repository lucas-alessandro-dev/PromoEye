import { createHash } from 'node:crypto'
import { config } from '../../config.js'
import { BlockedError, HttpStatusError, httpPostJson } from '../../lib/http.js'
import type { RawOffer, StoreAdapter } from '../types.js'

/**
 * Shopee: API oficial do programa Shopee Afiliados (GraphQL, "Open API").
 *
 * O site da Shopee bloqueia robôs e não tentamos contornar isso. A API é o
 * caminho autorizado: a Shopee a oferece aos afiliados justamente para
 * divulgar ofertas. Cada chamada é assinada com o AppID e o segredo da conta
 * (affiliate.shopee.com.br › Open API); sem eles a loja fica como manual.
 *
 * O que a busca (`productOfferV2`) traz e o que fazemos com isso:
 *  - `priceMin`/`priceMax`: o anúncio pode juntar opções de preços diferentes
 *    (cor, voltagem, kit). Com um preço só, ele é o `price`. Com faixa, não dá
 *    para saber qual opção custa o menor, e o filtro descarta (`priceMax`).
 *  - Sem preço "de", Pix, parcelas, estoque ou EAN: ficam vazios. O anúncio só
 *    aparece na API enquanto está ativo, então conta como disponível. A
 *    ligação ao catálogo é pelo painel, como na Amazon e na KaBuM!.
 *  - `shopType` 1 = Shopee Mall (loja oficial verificada pela Shopee). Com a
 *    política "só confiáveis", só passa loja Mall cujo nome está na lista.
 *  - `offerLink`: o link de afiliado da conta, pronto. Vai para a oferta.
 */

export const SHOPEE_API = 'https://open-api.affiliate.shopee.com.br/graphql'

export const SHOPEE_SETUP =
  'Falta a credencial da API de afiliados da Shopee: ponha SHOPEE_APP_ID e SHOPEE_APP_SECRET no .env (affiliate.shopee.com.br › Open API). Até lá, as ofertas da Shopee entram à mão.'

export interface ShopeeCredentials {
  appId: string
  secret: string
}

export function shopeeCredentials(): ShopeeCredentials | null {
  return config.SHOPEE_APP_ID && config.SHOPEE_APP_SECRET ? { appId: config.SHOPEE_APP_ID, secret: config.SHOPEE_APP_SECRET } : null
}

export interface ShopeeNode {
  itemId?: number | string | null
  productName?: string | null
  priceMin?: string | number | null
  priceMax?: string | number | null
  imageUrl?: string | null
  shopId?: number | string | null
  shopName?: string | null
  shopType?: (number | string)[] | null
  productLink?: string | null
  offerLink?: string | null
}

interface ShopeeError {
  message?: string
  extensions?: { code?: number | string; message?: string }
}

interface ShopeeResponse {
  data?: { productOfferV2?: { nodes?: ShopeeNode[] | null } | null } | null
  errors?: ShopeeError[] | null
}

/** Shopee Mall. Os outros valores são "Indicado" (2) e "Indicado Plus" (4), que a Shopee não verifica como loja oficial. */
const OFFICIAL_SHOP = 1

/** Assinatura da Open API: SHA-256 (hex) de AppID + Timestamp + corpo exato da requisição + segredo. */
export function shopeeSignature(appId: string, timestamp: number, payload: string, secret: string): string {
  return createHash('sha256').update(`${appId}${timestamp}${payload}${secret}`).digest('hex')
}

export function shopeeAuthorization(creds: ShopeeCredentials, timestamp: number, payload: string): string {
  const signature = shopeeSignature(creds.appId, timestamp, payload, creds.secret)
  return `SHA256 Credential=${creds.appId}, Timestamp=${timestamp}, Signature=${signature}`
}

/**
 * A busca do item entra como literal GraphQL. O JSON.stringify escapa aspas,
 * barra invertida e caracteres de controle do mesmo jeito que o GraphQL lê,
 * então nada do que a pessoa digita vira parte da consulta.
 */
export function shopeeSearchQuery(keyword: string, limit: number): string {
  const kw = keyword.replace(/\s+/g, ' ').trim().slice(0, 120)
  const n = Math.max(1, Math.min(50, Math.floor(limit)))
  return (
    `{productOfferV2(keyword:${JSON.stringify(kw)},page:1,limit:${n})` +
    '{nodes{itemId productName priceMin priceMax imageUrl shopId shopName shopType productLink offerLink}}}'
  )
}

function money(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : Number.NaN
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null
}

const SHOPEE_HOST = /(^|\.)shopee\.com\.br$|(^|\.)shope\.ee$/i

/** Só https e só domínio da Shopee: o /ir/ nunca manda o clique para outro lugar. */
function shopeeUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && SHOPEE_HOST.test(u.hostname) ? u.toString() : null
  } catch {
    return null
  }
}

const digits = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim())

export function mapShopeeNodes(nodes: ShopeeNode[]): RawOffer[] {
  const out: RawOffer[] = []
  const seen = new Set<string>()
  for (const n of nodes) {
    const itemId = digits(n.itemId)
    if (!/^\d+$/.test(itemId) || seen.has(itemId)) continue
    const title = (n.productName ?? '').replace(/\s+/g, ' ').trim()
    if (!title) continue
    const min = money(n.priceMin)
    const max = money(n.priceMax)
    const price = min ?? max
    if (!price) continue
    const shopId = digits(n.shopId)
    const url =
      shopeeUrl(n.productLink) ?? (/^\d+$/.test(shopId) ? `https://shopee.com.br/product/${shopId}/${itemId}` : null)
    if (!url) continue
    seen.add(itemId)

    out.push({
      externalId: itemId,
      title,
      url,
      imageUrl: typeof n.imageUrl === 'string' && /^https:\/\//i.test(n.imageUrl) ? n.imageUrl : null,
      price,
      listPrice: null,
      cardPrice: null,
      pixPrice: null,
      installments: null,
      sellerName: n.shopName?.trim() || null,
      // A Shopee é marketplace: quem vende é sempre a loja do anúncio.
      soldByStore: false,
      available: true,
      sponsored: false,
      promoLabel: null,
      gtin: null,
      brand: null,
      modelRef: null,
      notNew: null,
      priceMax: max !== null && max - price >= 0.01 ? max : null,
      officialSeller: Array.isArray(n.shopType) ? n.shopType.map(Number).includes(OFFICIAL_SHOP) : null,
      affiliateUrl: shopeeUrl(n.offerLink),
    })
  }
  return out
}

/**
 * Erros da Open API vêm em `errors[].extensions.code`. Credencial recusada,
 * acesso negado e limite de consultas param a Shopee nesta coleta
 * (BlockedError): as outras buscas dariam o mesmo erro.
 */
export function shopeeError(errors: ShopeeError[]): Error {
  const e = errors[0] ?? {}
  const code = Number(e.extensions?.code)
  const detail = String(e.extensions?.message || e.message || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
  if (code === 10030) return new BlockedError('a Shopee pediu para esperar: limite de consultas da API de afiliados atingido')
  if (code === 10020) {
    return new BlockedError(
      `a Shopee recusou a credencial (${detail || 'assinatura inválida'}): confira SHOPEE_APP_ID, SHOPEE_APP_SECRET e o relógio do servidor`
    )
  }
  if (code >= 10031 && code <= 10035) {
    return new BlockedError(`a Shopee negou acesso à API de afiliados (${detail || `código ${code}`}): confira a conta em affiliate.shopee.com.br`)
  }
  return new Error(`a API da Shopee respondeu erro${Number.isFinite(code) ? ` ${code}` : ''}: ${detail || 'sem detalhe'}`)
}

/** HTTP 4xx com o erro da API no corpo: mostra o motivo da Shopee, não só "HTTP 400". */
function errorFromBody(err: HttpStatusError): Error {
  try {
    const data = JSON.parse(err.body) as ShopeeResponse
    if (data.errors?.length) return shopeeError(data.errors)
  } catch {
    // corpo que não é JSON: fica o erro HTTP
  }
  return err
}

export function shopeeAdapter(creds: ShopeeCredentials, now: () => number = Date.now): StoreAdapter {
  return {
    async search(query, opts) {
      const payload = JSON.stringify({ query: shopeeSearchQuery(query, opts.limit) })
      const timestamp = Math.floor(now() / 1000)
      let data: ShopeeResponse
      try {
        data = await httpPostJson<ShopeeResponse>(SHOPEE_API, payload, {
          signal: opts.signal,
          headers: { Authorization: shopeeAuthorization(creds, timestamp, payload) },
        })
      } catch (err) {
        throw err instanceof HttpStatusError && err.status < 500 ? errorFromBody(err) : err
      }
      const nodes = data.data?.productOfferV2?.nodes
      if (data.errors?.length && !nodes) throw shopeeError(data.errors)
      return mapShopeeNodes(nodes ?? [])
    },
  }
}
