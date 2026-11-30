import { describe, expect, it } from 'vitest'
import {
  PAST_ACCESS_DAY,
  accessDayProblem,
  accessState,
  can,
  canAddItem,
  canEditItem,
  canViewItem,
  dayInBrasilia,
  endOfDayBrasilia,
  generatePassword,
  itemLimitFor,
  itemScope,
  passwordChangeInput,
  settingsInput,
  userCreateInput,
  userUpdateInput,
  watchItemInput,
} from '@promoeye/shared'

const admin = { role: 'ADMIN' as const, id: 'u-admin' }
const vip = { role: 'VIP' as const, id: 'u-vip' }
const comum = { role: 'USER' as const, id: 'u-comum' }
const guest = { role: 'GUEST' as const, id: null }

describe('permissões por papel', () => {
  it('admin pode tudo; VIP mais que comum; visitante nada', () => {
    for (const cap of ['users', 'stores', 'whatsapp', 'telegram', 'settings', 'alerts', 'catalog', 'collect', 'stats', 'offers.affiliate'] as const) {
      expect(can('ADMIN', cap)).toBe(true)
      expect(can('VIP', cap)).toBe(false)
      expect(can('USER', cap)).toBe(false)
      expect(can('GUEST', cap)).toBe(false)
    }
    expect(can('VIP', 'items.own')).toBe(true)
    expect(can('VIP', 'offers.manual')).toBe(true)
    expect(can('VIP', 'offers.curate')).toBe(true)
    expect(can('USER', 'items.own')).toBe(true)
    expect(can('USER', 'items.preview')).toBe(true)
    expect(can('USER', 'offers.manual')).toBe(false)
    expect(can('USER', 'offers.curate')).toBe(false)
    expect(can('GUEST', 'items.preview')).toBe(false)
    expect(can(null, 'items.own')).toBe(false)
  })

  it('teto de itens: admin sem teto, VIP 30, comum 3, e o admin pode ajustar por conta', () => {
    expect(itemLimitFor('ADMIN', 2)).toBeNull()
    expect(itemLimitFor('VIP', null)).toBe(30)
    expect(itemLimitFor('VIP', 80)).toBe(80)
    expect(itemLimitFor('USER', undefined)).toBe(3)
    expect(itemLimitFor('GUEST', 10)).toBe(0)
    expect(canAddItem('USER', null, 2)).toBe(true)
    expect(canAddItem('USER', null, 3)).toBe(false)
    expect(canAddItem('VIP', 0, 0)).toBe(false)
    expect(canAddItem('ADMIN', null, 10_000)).toBe(true)
    expect(canAddItem('GUEST', null, 0)).toBe(false)
  })

  it('conta desligada ou vencida não entra', () => {
    const now = new Date('2026-11-28T12:00:00-03:00')
    expect(accessState({ active: true, accessUntil: null }, now)).toBe('ok')
    expect(accessState({ active: false, accessUntil: null }, now)).toBe('disabled')
    expect(accessState({ active: true, accessUntil: '2026-11-28T11:59:59-03:00' }, now)).toBe('expired')
    expect(accessState({ active: true, accessUntil: endOfDayBrasilia('2026-11-28') }, now)).toBe('ok')
  })

  it('validade no passado é recusada; hoje, futuro e vazio valem', () => {
    const now = new Date('2026-11-28T12:00:00-03:00')
    expect(accessDayProblem('1999-07-02', { now })).toBe(PAST_ACCESS_DAY)
    expect(accessDayProblem('2026-11-27', { now })).toBe(PAST_ACCESS_DAY)
    expect(accessDayProblem('2026-11-28', { now })).toBeNull()
    expect(accessDayProblem('2026-12-05', { now })).toBeNull()
    expect(accessDayProblem('', { now })).toBeNull()
    expect(accessDayProblem(null, { now })).toBeNull()
    expect(accessDayProblem(undefined, { now })).toBeNull()
  })

  it('validade: "hoje" é o dia de Brasília, mesmo quando em UTC já virou', () => {
    // 28/11 às 23:30 em Brasília = 29/11 02:30 em UTC.
    const lateNight = new Date('2026-11-29T02:30:00Z')
    expect(accessDayProblem('2026-11-28', { now: lateNight })).toBeNull()
    expect(accessDayProblem('2026-11-27', { now: lateNight })).toBe(PAST_ACCESS_DAY)
  })

  it('na edição, manter a validade que a conta já tem (mesmo vencida) é aceito', () => {
    const now = new Date('2026-11-28T12:00:00-03:00')
    expect(accessDayProblem('1999-07-02', { now, keep: '1999-07-02' })).toBeNull()
    expect(accessDayProblem('1999-07-03', { now, keep: '1999-07-02' })).toBe(PAST_ACCESS_DAY)
  })
})

describe('de quem são os itens que cada um vê', () => {
  it('padrão: admin vê tudo; cliente vê os dele e a amostra; visitante só a amostra', () => {
    expect(itemScope(admin)).toEqual({ kind: 'all' })
    expect(itemScope(vip)).toEqual({ kind: 'ownerOrSample', ownerId: 'u-vip' })
    expect(itemScope(comum, 'visible')).toEqual({ kind: 'ownerOrSample', ownerId: 'u-comum' })
    expect(itemScope(guest)).toEqual({ kind: 'sample' })
  })

  it('cliente não espia os itens de outro cliente', () => {
    expect(itemScope(vip, 'mine')).toEqual({ kind: 'owner', ownerId: 'u-vip' })
    expect(itemScope(vip, 'u-vip')).toEqual({ kind: 'owner', ownerId: 'u-vip' })
    expect(itemScope(vip, 'u-comum')).toBeNull()
    expect(itemScope(vip, 'clients')).toBeNull()
    expect(itemScope(guest, 'mine')).toBeNull()
    expect(itemScope(guest, 'u-vip')).toBeNull()
    expect(itemScope(admin, 'u-vip')).toEqual({ kind: 'owner', ownerId: 'u-vip' })
    expect(itemScope(admin, 'clients')).toEqual({ kind: 'clients' })
    expect(itemScope(admin, 'mine')).toEqual({ kind: 'sample' })
  })

  it('a amostra é de todos para ver, só do admin para mexer', () => {
    expect(canViewItem(guest, null)).toBe(true)
    expect(canViewItem(vip, null)).toBe(true)
    expect(canViewItem(vip, 'u-comum')).toBe(false)
    expect(canViewItem(admin, 'u-comum')).toBe(true)
    expect(canEditItem(vip, null)).toBe(false)
    expect(canEditItem(vip, 'u-vip')).toBe(true)
    expect(canEditItem(comum, 'u-comum')).toBe(true)
    expect(canEditItem(comum, 'u-vip')).toBe(false)
    expect(canEditItem(admin, null)).toBe(true)
    expect(canEditItem(guest, null)).toBe(false)
  })
})

describe('contas', () => {
  it('senha inicial: 4 grupos de 4, sem caracteres ambíguos', () => {
    let seed = 7
    const random = (n: number) => Uint8Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) % 256))
    const p = generatePassword(random)
    expect(p).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/)
    expect(p).not.toMatch(/[01ilo]/)
    expect(p.length).toBeGreaterThanOrEqual(12)
  })

  it('criar conta: e-mail minúsculo, teto e validade vazios viram null', () => {
    const r = userCreateInput.parse({ email: ' Cliente@Exemplo.com ', name: 'Cliente', role: 'VIP', itemLimit: '', accessUntil: '' })
    expect(r.email).toBe('cliente@exemplo.com')
    expect(r.itemLimit).toBeNull()
    expect(r.accessUntil).toBeNull()
    expect(userCreateInput.safeParse({ email: 'a@b.co', name: 'A B', role: 'GUEST' }).success).toBe(false)
    expect(userCreateInput.safeParse({ email: 'a@b.co', name: 'A B', role: 'USER', accessUntil: '28/11/2026' }).success).toBe(false)
  })

  it('editar conta: o que não veio continua undefined (não apaga)', () => {
    const r = userUpdateInput.parse({ active: false })
    expect(r.active).toBe(false)
    expect(r.itemLimit).toBeUndefined()
    expect(r.accessUntil).toBeUndefined()
    expect(userUpdateInput.parse({ itemLimit: '' }).itemLimit).toBeNull()
    expect(userUpdateInput.parse({ accessUntil: '2026-12-05' }).accessUntil).toBe('2026-12-05')
  })

  it('senha nova com no mínimo 12 caracteres', () => {
    expect(passwordChangeInput.safeParse({ current: 'x', next: 'curta' }).success).toBe(false)
    expect(passwordChangeInput.safeParse({ current: 'x', next: 'uma-senha-boa-de-verdade' }).success).toBe(true)
  })

  it('data de validade vai e volta no horário de Brasília', () => {
    expect(dayInBrasilia(endOfDayBrasilia('2026-12-05'))).toBe('2026-12-05')
    // 01:00 UTC do dia 6 ainda é dia 5 em Brasília
    expect(dayInBrasilia('2026-12-06T01:00:00Z')).toBe('2026-12-05')
  })

  it('o dono do item é opcional no contrato (só o admin escolhe)', () => {
    const base = { name: 'Air fryer', query: 'air fryer 5l' }
    expect(watchItemInput.parse(base).ownerId).toBeUndefined()
    expect(watchItemInput.parse({ ...base, ownerId: null }).ownerId).toBeNull()
    expect(watchItemInput.parse({ ...base, ownerId: 'u-vip' }).ownerId).toBe('u-vip')
  })

  it('configurações levam o painel de amostra', () => {
    const shape = settingsInput.shape
    expect(shape.demoPanel).toBeDefined()
  })
})
