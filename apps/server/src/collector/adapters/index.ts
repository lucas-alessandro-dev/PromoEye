import type { StoreAdapter, StoreContext } from '../types.js'
import { amazonAdapter } from './amazon.js'
import { kabumAdapter } from './kabum.js'
import { SHOPEE_SETUP, shopeeAdapter, shopeeCredentials } from './shopee.js'
import { vtexAdapter } from './vtex.js'

/**
 * `null` = sem coleta automática: loja MANUAL, ou uma que ainda espera
 * credencial (Shopee sem SHOPEE_APP_ID/SECRET). O coletor pula; as ofertas
 * entram pelo painel.
 */
export function adapterFor(store: StoreContext): StoreAdapter | null {
  switch (store.adapter) {
    case 'VTEX':
      return vtexAdapter(store)
    case 'KABUM':
      return kabumAdapter()
    case 'AMAZON':
      return amazonAdapter()
    case 'SHOPEE': {
      const creds = shopeeCredentials()
      return creds ? shopeeAdapter(creds) : null
    }
    case 'MANUAL':
      return null
  }
}

/** O que falta para a coleta automática desta loja funcionar. null = nada (ou loja manual). */
export function setupNeeded(store: Pick<StoreContext, 'adapter'>): string | null {
  if (store.adapter === 'SHOPEE' && !shopeeCredentials()) return SHOPEE_SETUP
  return null
}

/**
 * A loja é mesmo conferida pelo coletor? A vitrine diz "conferidos de hora em
 * hora em N lojas": a Shopee sem credencial não entra nessa conta.
 */
export function collectsAutomatically(store: Pick<StoreContext, 'adapter'>): boolean {
  return store.adapter !== 'MANUAL' && setupNeeded(store) === null
}
