import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseAmazonSearch } from '../apps/server/src/collector/adapters/amazon.js'
import { isKabumNoMatch, mapKabumProducts } from '../apps/server/src/collector/adapters/kabum.js'
import {
  SHOPEE_API,
  mapShopeeNodes,
  shopeeAdapter,
  shopeeAuthorization,
  shopeeError,
  shopeeSearchQuery,
  shopeeSignature,
  type ShopeeNode,
} from '../apps/server/src/collector/adapters/shopee.js'
import { mapVtexProducts } from '../apps/server/src/collector/adapters/vtex.js'
import { BlockedError, HttpStatusError } from '../apps/server/src/lib/http.js'

/** Recortes das respostas reais de 16/11/2026, só com os campos usados. */

describe('VTEX', () => {
  const product = (sellers: object[]) => ({
    productId: '3613755',
    productName: 'Apple iPhone 16 128GB Ultramarino',
    link: '/apple-iphone-16-128gb-ultramarino/p',
    items: [{ itemId: '1', images: [{ imageUrl: 'https://cdn.example/1.jpg' }], sellers }],
  })

  it('pega o vendedor disponível mais barato, preço à vista e parcelamento sem juros', () => {
    const [o] = mapVtexProducts(
      [
        product([
          { sellerId: '1', sellerName: 'Americanas', sellerDefault: true, commertialOffer: { Price: 5999, ListPrice: 6999, AvailableQuantity: 0 } },
          {
            sellerId: 'TALD1',
            sellerName: 'Loja iPlace',
            commertialOffer: {
              Price: 5549,
              spotPrice: 5270,
              ListPrice: 6104,
              AvailableQuantity: 5,
              Installments: [
                { Value: 554.9, InterestRate: 0, NumberOfInstallments: 10 },
                { Value: 500, InterestRate: 1.8, NumberOfInstallments: 12 },
              ],
            },
          },
        ]),
      ],
      'https://www.americanas.com.br'
    )
    expect(o).toMatchObject({
      externalId: '3613755',
      url: 'https://www.americanas.com.br/apple-iphone-16-128gb-ultramarino/p',
      price: 5270,
      cardPrice: 5549,
      listPrice: 6104,
      sellerName: 'Loja iPlace',
      soldByStore: false,
      available: true,
    })
    expect(o!.installments).toMatch(/^10x de R\$\s?554,90 sem juros$/)
  })

  it('sem estoque fica indisponível, sem inventar preço', () => {
    const [o] = mapVtexProducts(
      [product([{ sellerId: '1', sellerName: 'iByte', commertialOffer: { Price: 3099.9, AvailableQuantity: 0 } }])],
      'https://www.ibyte.com.br'
    )
    expect(o!.available).toBe(false)
    expect(o!.soldByStore).toBe(true)
  })

  it('esgotado guarda o mesmo preço à vista de quando há estoque (a volta não parece queda)', () => {
    const [o] = mapVtexProducts(
      [product([{ sellerId: '1', sellerName: 'Polishop', commertialOffer: { Price: 555.5, spotPrice: 499.95, AvailableQuantity: 0 } }])],
      'https://www.polishop.com.br'
    )
    expect(o).toMatchObject({ available: false, price: 499.95, cardPrice: 555.5, pixPrice: null })
  })

  it('outlet da Polishop (devolvido por cliente) vem marcado como não novo', () => {
    const seller = [{ sellerId: '1', sellerName: 'Polishop', commertialOffer: { Price: 444.4, spotPrice: 399.96, AvailableQuantity: 3 } }]
    const base = { productId: '1', link: '/x/p', items: [{ itemId: '1', sellers: seller }] }
    const rows = mapVtexProducts(
      [
        // Recortes reais de 24/11/2026: "- Outlet" no título e o agrupamento "Outlet" nas duas APIs.
        { ...base, productName: 'Fritadeira Elétrica Airfryer Ichef Smart Vision 6L - Outlet ', productClusters: [{ id: '2674', name: 'Outlet' }] },
        { ...base, productName: 'Zip Bag Foodsaver', productClusters: { '2674': 'Outlet', '2707': 'xml-all-products' } },
        { ...base, productName: 'Fritadeira Elétrica Airfryer Ichef Smart Vision 6L', productClusters: { '3348': 'Ação Outlet 25 e 26/07' } },
      ],
      'https://www.polishop.com.br'
    )
    expect(rows.map((r) => r.notNew)).toEqual(['outlet', 'outlet', null])
  })
})

describe('KaBuM!', () => {
  it('usa o preço da oferta relâmpago quando está valendo', () => {
    const future = Math.floor(Date.now() / 1000) + 3600
    const [o] = mapKabumProducts([
      {
        id: 877566,
        attributes: {
          title: 'Placa de Vídeo MSI RTX 5060 8G SHADOW 2X OC',
          price: 4003.52,
          price_with_discount: 3402.99,
          old_price: 0,
          offer: { name: 'ESQUENTA BLACK DAS BLACKS', price: 3647.05, price_with_discount: 3099.99, quantity_available: 9, ends_at: future },
          available: true,
          is_marketplace: false,
          photos: { g: ['https://images.kabum.example/g.jpg'] },
          product_link: 'placa-de-video-msi-rtx-5060',
        },
      },
    ])
    expect(o).toMatchObject({
      price: 3099.99,
      cardPrice: 3647.05,
      listPrice: 4003.52,
      promoLabel: 'ESQUENTA BLACK DAS BLACKS',
      soldByStore: true,
      url: 'https://www.kabum.com.br/produto/877566/placa-de-video-msi-rtx-5060',
    })
  })

  it('oferta vencida é ignorada', () => {
    const [o] = mapKabumProducts([
      {
        id: 1,
        attributes: {
          title: 'X',
          price: 100,
          price_with_discount: 90,
          old_price: 0,
          offer: { name: 'Velha', price: 50, price_with_discount: 40, ends_at: 1000 },
          available: true,
          is_marketplace: true,
          marketplace: { seller_name: 'UP DISTRIBUIDORA' },
        },
      },
    ])
    expect(o).toMatchObject({ price: 90, promoLabel: null, soldByStore: false, sellerName: 'UP DISTRIBUIDORA' })
  })

  it('404 CATALOG_NOT_MATCH é busca vazia, não erro (resposta real de 17/11/2026)', () => {
    const noMatch = '{"errors":[{"code":"CATALOG_NOT_MATCH","detail":"No matching data have been found."}]}'
    expect(isKabumNoMatch(new HttpStatusError(404, noMatch))).toBe(true)
    // Qualquer outro 404 ou erro continua sendo erro.
    expect(isKabumNoMatch(new HttpStatusError(404, '<html>Not Found</html>'))).toBe(false)
    expect(isKabumNoMatch(new HttpStatusError(500, noMatch))).toBe(false)
    expect(isKabumNoMatch(new Error('HTTP 404'))).toBe(false)
  })
})

describe('Amazon', () => {
  const card = (asin: string, title: string, price: string, list = '', sponsored = false) => `
    <div data-component-type="s-search-result" data-asin="${asin}">
      ${sponsored ? '<span class="puis-sponsored-label-text">Patrocinado</span>' : ''}
      <img class="s-image" src="https://m.media-amazon.example/${asin}.jpg">
      <h2 aria-label="${sponsored ? 'Anúncio patrocinado – ' : ''}${title}"><span>${title}</span></h2>
      <span class="a-price"><span class="a-offscreen">${price}</span></span>
      ${list ? `<span class="a-price a-text-price"><span class="a-offscreen">${list}</span></span>` : ''}
    </div>`

  it('lê título, preço, "de" e marca patrocinado', () => {
    const html = `<html><body>${card('B0DJFTCKNN', 'Apple iPhone 16 (128 GB) – Branco', 'R$ 4.799,00', 'R$ 6.799,00')}${card('B0DXR6MKR8', 'iPhone 16e Apple 128GB', 'R$ 3.129,00', '', true)}</body></html>`
    const rows = parseAmazonSearch(html)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ externalId: 'B0DJFTCKNN', price: 4799, listPrice: 6799, url: 'https://www.amazon.com.br/dp/B0DJFTCKNN', sponsored: false })
    expect(rows[1]).toMatchObject({ title: 'iPhone 16e Apple 128GB', sponsored: true })
  })

  it('captcha vira bloqueio, sem tentar contornar', () => {
    expect(() => parseAmazonSearch('<html><form action="/errors/validateCaptcha">Digite os caracteres que você vê</form></html>')).toThrow(BlockedError)
  })

  it('página sem resultados reconhecíveis é falha, não "zero anúncios"', () => {
    expect(() => parseAmazonSearch('<html><body><div>layout novo</div></body></html>')).toThrow(/sem resultados/)
    expect(parseAmazonSearch('<html><body>Nenhum resultado para xyz</body></html>')).toEqual([])
  })
})

describe('Shopee (API de afiliados)', () => {
  const node = (over: Partial<ShopeeNode> = {}): ShopeeNode => ({
    itemId: 22334455667,
    productName: 'Fritadeira Air Fryer Mondial  4L AFN-40-BI  127V',
    priceMin: '299.90',
    priceMax: '299.90',
    imageUrl: 'https://cf.shopee.com.br/file/abc',
    shopId: 123456,
    shopName: 'Mondial Oficial',
    shopType: [1],
    productLink: 'https://shopee.com.br/product/123456/22334455667',
    offerLink: 'https://s.shopee.com.br/AbCdEf',
    ...over,
  })

  it('anúncio de preço único da loja oficial: preço, link limpo, link de afiliado e selo Mall', () => {
    const [o] = mapShopeeNodes([node()])
    expect(o).toMatchObject({
      externalId: '22334455667',
      title: 'Fritadeira Air Fryer Mondial 4L AFN-40-BI 127V',
      price: 299.9,
      listPrice: null,
      pixPrice: null,
      url: 'https://shopee.com.br/product/123456/22334455667',
      affiliateUrl: 'https://s.shopee.com.br/AbCdEf',
      sellerName: 'Mondial Oficial',
      soldByStore: false,
      officialSeller: true,
      priceMax: null,
      available: true,
      gtin: null,
    })
  })

  it('opções com preços diferentes ficam marcadas (o filtro descarta)', () => {
    const [o] = mapShopeeNodes([node({ priceMin: '249.9', priceMax: '389.9' })])
    expect(o).toMatchObject({ price: 249.9, priceMax: 389.9 })
  })

  it('loja fora do Mall: selo false; sem shopType: não informa', () => {
    expect(mapShopeeNodes([node({ shopType: [2, 4] })])[0]?.officialSeller).toBe(false)
    expect(mapShopeeNodes([node({ shopType: null })])[0]?.officialSeller).toBeNull()
  })

  it('só aceita link https da Shopee; sem link, monta pelo id da loja e do item', () => {
    const [o] = mapShopeeNodes([node({ productLink: 'http://shopee.com.br/x', offerLink: 'https://encurta.example/x' })])
    expect(o).toMatchObject({ url: 'https://shopee.com.br/product/123456/22334455667', affiliateUrl: null })
    expect(mapShopeeNodes([node({ productLink: null, shopId: null })])).toEqual([])
  })

  it('pula anúncio sem id, sem título, sem preço ou repetido', () => {
    const rows = mapShopeeNodes([node(), node(), node({ itemId: null }), node({ itemId: 1, productName: ' ' }), node({ itemId: 2, priceMin: '', priceMax: null })])
    expect(rows).toHaveLength(1)
  })

  it('assinatura: SHA-256 de AppID + Timestamp + corpo + segredo, no cabeçalho do formato da Shopee', () => {
    const creds = { appId: '18300000001', secret: 'segredo-de-teste' }
    const payload = '{"query":"{}"}'
    expect(shopeeSignature(creds.appId, 1764000000, payload, creds.secret)).toBe('47aa5a2e418ab673718ffa7c3bde4569927c5c5f7c68b0aecf560e9cb4f12831')
    expect(shopeeAuthorization(creds, 1764000000, payload)).toBe(
      'SHA256 Credential=18300000001, Timestamp=1764000000, Signature=47aa5a2e418ab673718ffa7c3bde4569927c5c5f7c68b0aecf560e9cb4f12831'
    )
  })

  it('a busca entra escapada na consulta, e o limite fica entre 1 e 50', () => {
    const q = shopeeSearchQuery('air "fryer"\\ }\n mondial', 200)
    expect(q).toContain('keyword:"air \\"fryer\\"\\\\ } mondial"')
    expect(q).toContain('limit:50')
    expect(shopeeSearchQuery('x', 0)).toContain('limit:1')
  })

  it('erros da API: limite e credencial param a loja nesta coleta; o resto é erro comum com o código', () => {
    expect(shopeeError([{ extensions: { code: 10030, message: 'Rate limit exceeded' } }])).toBeInstanceOf(BlockedError)
    const auth = shopeeError([{ extensions: { code: 10020, message: 'Invalid Signature' } }])
    expect(auth).toBeInstanceOf(BlockedError)
    expect(auth.message).toContain('SHOPEE_APP_ID')
    expect(shopeeError([{ extensions: { code: 10035 } }])).toBeInstanceOf(BlockedError)
    const other = shopeeError([{ message: 'Cannot query field "x"', extensions: { code: 10010 } }])
    expect(other).not.toBeInstanceOf(BlockedError)
    expect(other.message).toContain('10010')
  })

  describe('requisição', () => {
    afterEach(() => vi.restoreAllMocks())

    it('POST assinado sobre os bytes exatos do corpo; lê os anúncios', async () => {
      const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ data: { productOfferV2: { nodes: [node()] } } }), { status: 200 })
      )
      const creds = { appId: '18300000001', secret: 'segredo-de-teste' }
      const rows = await shopeeAdapter(creds, () => 1764000000_000).search('air fryer mondial', { limit: 24 })
      expect(rows).toHaveLength(1)

      const [url, init] = fetchMock.mock.calls[0]!
      expect(url).toBe(SHOPEE_API)
      expect(init?.method).toBe('POST')
      const body = String(init?.body)
      expect(JSON.parse(body).query).toContain('keyword:"air fryer mondial"')
      const headers = init?.headers as Record<string, string>
      expect(headers['Content-Type']).toBe('application/json')
      expect(headers.Authorization).toBe(shopeeAuthorization(creds, 1764000000, body))
      expect(headers.Authorization).not.toContain(creds.secret)
    })

    it('resposta só com erro vira o erro da Shopee', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ errors: [{ message: 'error', extensions: { code: 10020, message: 'Invalid Credential' } }] }), { status: 200 })
      )
      await expect(shopeeAdapter({ appId: 'a1234', secret: 'segredo-de-teste' }).search('x', { limit: 5 })).rejects.toThrow(/credencial/)
    })
  })
})
