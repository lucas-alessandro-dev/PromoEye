import { z } from 'zod'

/**
 * Quem pode o quê no painel. Uma regra só, usada pelo servidor (que decide)
 * e pelo painel (que esconde o botão que daria 403).
 *
 * - ADMIN: a PromoEye. Tudo: lojas, catálogo, alertas, WhatsApp,
 *   configurações, usuários, "Buscar agora" e os itens de todo mundo.
 * - VIP: cliente. Cadastra os próprios itens (até 30), testa a busca,
 *   adiciona oferta manual e organiza as ofertas dos itens dele.
 * - USER ("comum"): conta de teste. Até 3 itens, "Testar busca" contado,
 *   só olha as ofertas. Nasce com validade de 7 dias.
 * - GUEST: visitante sem login. Só vê a amostra (os itens da PromoEye), sem
 *   mexer em nada. Desliga em Configurações › "Painel de amostra".
 *
 * Os itens da PromoEye (sem dono) são a amostra: é o que a vitrine pública
 * mostra e o que vai para o grupo de WhatsApp e para os alertas por e-mail.
 * Os itens de um cliente são só dele: nunca aparecem na vitrine.
 */

export const ROLES = ['ADMIN', 'VIP', 'USER'] as const
export type Role = (typeof ROLES)[number]
/** As contas mais o visitante sem login. */
export type ViewerRole = Role | 'GUEST'

export const ROLE_LABEL: Record<ViewerRole, string> = {
  ADMIN: 'Administrador',
  VIP: 'VIP',
  USER: 'Comum (teste)',
  GUEST: 'Visitante',
}

export const ROLE_HINT: Record<Role, string> = {
  ADMIN: 'Acesso total à PromoEye: lojas, WhatsApp, alertas, catálogo, configurações e usuários.',
  VIP: 'Cliente: cadastra os próprios itens, testa a busca, adiciona oferta manual e organiza as ofertas dele.',
  USER: 'Conta de teste: poucos itens e “Testar busca” contado, só para conhecer a plataforma.',
}

export const CAPABILITIES = [
  /** Cadastrar, editar e apagar os PRÓPRIOS itens. */
  'items.own',
  /** Ver e editar os itens de todo mundo, inclusive a amostra. */
  'items.all',
  /** "Testar busca" (busca ao vivo nas lojas, sem gravar). */
  'items.preview',
  /** Oferta manual nos itens que a pessoa pode editar. */
  'offers.manual',
  /** Ocultar, fixar e excluir ofertas dos itens que a pessoa pode editar. */
  'offers.curate',
  /** Link de afiliado colado na oferta e "Gerar mensagem" do WhatsApp. */
  'offers.affiliate',
  'catalog',
  'stores',
  'alerts',
  'whatsapp',
  /** Bot, grupo/canal e regras do envio para o Telegram. */
  'telegram',
  'settings',
  'users',
  /** "Buscar agora": dispara a coleta (uma por vez para o servidor inteiro). */
  'collect',
  /** Números do negócio: cliques, mensagens na fila, saúde do WhatsApp. */
  'stats',
] as const
export type Capability = (typeof CAPABILITIES)[number]

const GRANTS: Record<ViewerRole, readonly Capability[]> = {
  ADMIN: CAPABILITIES,
  VIP: ['items.own', 'items.preview', 'offers.manual', 'offers.curate'],
  USER: ['items.own', 'items.preview'],
  GUEST: [],
}

export function can(role: ViewerRole | null | undefined, cap: Capability): boolean {
  return role ? GRANTS[role].includes(cap) : false
}

export function capabilitiesOf(role: ViewerRole): Capability[] {
  return [...GRANTS[role]]
}

export interface PlanLimits {
  /** Itens próprios. null = sem limite. */
  maxItems: number | null
  /** "Testar busca" por hora (cada uma vai a todas as lojas). null = sem limite. */
  previewsPerHour: number | null
  /** Validade sugerida para a conta nova, em dias. null = sem validade. */
  defaultAccessDays: number | null
}

/**
 * Cada item custa uma busca por loja a cada coleta (de hora em hora, a cada
 * 20 min no pico). Os limites protegem as lojas — e a PromoEye de ser
 * bloqueada por elas — mais do que o servidor.
 */
export const PLAN: Record<ViewerRole, PlanLimits> = {
  ADMIN: { maxItems: null, previewsPerHour: null, defaultAccessDays: null },
  VIP: { maxItems: 30, previewsPerHour: 60, defaultAccessDays: null },
  USER: { maxItems: 3, previewsPerHour: 10, defaultAccessDays: 7 },
  GUEST: { maxItems: 0, previewsPerHour: 0, defaultAccessDays: null },
}

/** Teto de itens de uma conta: o do plano, ou o que o admin definiu para ela. Admin não tem teto. */
export function itemLimitFor(role: ViewerRole, override: number | null | undefined): number | null {
  if (role === 'ADMIN') return null
  if (role === 'GUEST') return 0
  return override ?? PLAN[role].maxItems
}

/** Cabe mais um item? `count` = itens próprios que a conta já tem (ativos ou pausados). */
export function canAddItem(role: ViewerRole, override: number | null | undefined, count: number): boolean {
  if (!can(role, 'items.own') && !can(role, 'items.all')) return false
  const limit = itemLimitFor(role, override)
  return limit === null || count < limit
}

export type AccessState = 'ok' | 'disabled' | 'expired'

/** A conta pode entrar agora? Desligada pelo admin ou com a validade vencida, não. */
export function accessState(u: { active: boolean; accessUntil: Date | string | null }, now: Date = new Date()): AccessState {
  if (!u.active) return 'disabled'
  if (u.accessUntil && new Date(u.accessUntil).getTime() <= now.getTime()) return 'expired'
  return 'ok'
}

export const ACCESS_MESSAGE: Record<Exclude<AccessState, 'ok'>, string> = {
  disabled: 'Esta conta está desativada. Fale com a PromoEye para reativar.',
  expired: 'O período de acesso desta conta terminou. Fale com a PromoEye para continuar.',
}

// ── De quem são os itens que a pessoa está vendo ───────────────────────────

/**
 * Filtro de dono que o painel manda (?owner=):
 * - "visible" (padrão): tudo o que a pessoa pode ver;
 * - "mine": só os itens da pessoa (para o admin, os da PromoEye);
 * - "sample": a amostra, os itens da PromoEye;
 * - "clients": só os itens de clientes (admin);
 * - qualquer outro valor: o id de um usuário (admin, ou o próprio id).
 */
export type OwnerFilter = 'visible' | 'mine' | 'sample' | 'clients' | (string & {})

export type ItemScope =
  | { kind: 'all' }
  | { kind: 'sample' }
  | { kind: 'clients' }
  | { kind: 'owner'; ownerId: string }
  | { kind: 'ownerOrSample'; ownerId: string }

/** Traduz o filtro pedido no que a pessoa pode ver. null = não pode (403). */
export function itemScope(viewer: { role: ViewerRole; id: string | null }, filter?: string | null): ItemScope | null {
  const f = filter?.trim() || 'visible'
  const admin = viewer.role === 'ADMIN'
  if (f === 'sample') return { kind: 'sample' }
  if (f === 'visible') {
    if (admin) return { kind: 'all' }
    if (viewer.role === 'GUEST' || !viewer.id) return { kind: 'sample' }
    return { kind: 'ownerOrSample', ownerId: viewer.id }
  }
  if (f === 'mine') {
    if (admin) return { kind: 'sample' }
    return viewer.role !== 'GUEST' && viewer.id ? { kind: 'owner', ownerId: viewer.id } : null
  }
  if (f === 'clients') return admin ? { kind: 'clients' } : null
  if (admin) return { kind: 'owner', ownerId: f }
  return viewer.id && f === viewer.id && viewer.role !== 'GUEST' ? { kind: 'owner', ownerId: f } : null
}

/** Item visível para a pessoa? (a amostra é visível para todos que entram no painel) */
export function canViewItem(viewer: { role: ViewerRole; id: string | null }, ownerId: string | null): boolean {
  if (viewer.role === 'ADMIN') return true
  if (ownerId === null) return true
  return viewer.role !== 'GUEST' && viewer.id !== null && ownerId === viewer.id
}

/** Pode editar o item (e as ofertas dele)? A amostra, só o admin. */
export function canEditItem(viewer: { role: ViewerRole; id: string | null }, ownerId: string | null): boolean {
  if (viewer.role === 'ADMIN') return true
  if (!can(viewer.role, 'items.own')) return false
  return ownerId !== null && ownerId === viewer.id
}

// ── Senhas e contas ────────────────────────────────────────────────────────

/** Sem 0/o, 1/l/i: a senha inicial é ditada ou copiada para o cliente. */
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

/**
 * Senha inicial legível: 4 grupos de 4 ("k7wq-3mzp-…"), ~79 bits. `random`
 * devolve bytes aleatórios (crypto.randomBytes no servidor).
 */
export function generatePassword(random: (n: number) => Uint8Array): string {
  const groups: string[] = []
  const max = Math.floor(256 / PASSWORD_ALPHABET.length) * PASSWORD_ALPHABET.length
  let group = ''
  while (groups.length < 4) {
    for (const b of random(16)) {
      if (b >= max) continue // sem viés de módulo
      group += PASSWORD_ALPHABET[b % PASSWORD_ALPHABET.length]
      if (group.length === 4) {
        groups.push(group)
        group = ''
        if (groups.length === 4) break
      }
    }
  }
  return groups.join('-')
}

export const MIN_PASSWORD = 12

/** "2026-12-05" → o fim daquele dia no horário de Brasília. */
export function endOfDayBrasilia(day: string): Date {
  return new Date(`${day}T23:59:59-03:00`)
}

/** Data ISO → "AAAA-MM-DD" no horário de Brasília (para o campo de data). */
export function dayInBrasilia(iso: string | Date): string {
  const d = new Date(iso)
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  return parts
}

/** "AAAA-MM-DD" daqui a `days` dias, no horário de Brasília. */
export function dayFromNow(days: number, now: Date = new Date()): string {
  return dayInBrasilia(new Date(now.getTime() + days * 86_400_000))
}

export const PAST_ACCESS_DAY = 'Essa data já passou: escolha hoje ou um dia futuro.'

/**
 * Validade que não pode ser gravada: um dia antes de hoje (Brasília) criaria
 * a conta já vencida. Hoje vale (a conta entra até 23:59). Na edição, `keep`
 * é a validade que a conta já tem: mantê-la é aceito, para dar para mexer numa
 * conta vencida (anotação, teto) sem ter de trocar a data. Para tirar o acesso
 * de alguém, desative a conta. Devolve a mensagem do erro, ou null.
 */
export function accessDayProblem(day: string | null | undefined, opts: { now?: Date; keep?: string | null } = {}): string | null {
  if (!day || day === opts.keep) return null
  return day < dayInBrasilia(opts.now ?? new Date()) ? PAST_ACCESS_DAY : null
}

const day = z
  .union([z.string().trim(), z.null()])
  .optional()
  .refine((v) => !v || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`))), 'Use uma data válida')
  .transform((v) => (v === undefined ? undefined : v ? v : null))

// '' e null primeiro: z.coerce.number() leria '' como 0 (teto zero).
const limit = z
  .union([z.literal(''), z.null(), z.coerce.number().int().min(0, 'Use de 0 a 500').max(500, 'Use de 0 a 500')])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v))

export const userCreateInput = z.object({
  email: z.string().trim().toLowerCase().max(160).email('E-mail inválido'),
  name: z.string().trim().min(2, 'Informe o nome').max(80),
  role: z.enum(ROLES),
  /** Teto de itens só desta conta. Vazio = o do plano. */
  itemLimit: limit,
  /** Último dia de acesso (horário de Brasília). Vazio = sem validade. */
  accessUntil: day,
  notes: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null)),
})
export type UserCreateInput = z.infer<typeof userCreateInput>

export const userUpdateInput = userCreateInput.partial().extend({
  /** Desligada, a conta não entra e os itens dela param de ser coletados. */
  active: z.boolean().optional(),
})
export type UserUpdateInput = z.infer<typeof userUpdateInput>

export const passwordChangeInput = z.object({
  current: z.string().min(1, 'Informe a senha atual').max(200),
  next: z.string().min(MIN_PASSWORD, `A senha nova precisa de ao menos ${MIN_PASSWORD} caracteres`).max(200),
})
export type PasswordChangeInput = z.infer<typeof passwordChangeInput>

export interface UserDTO {
  id: string
  email: string
  name: string
  role: Role
  active: boolean
  status: AccessState
  /** Teto definido para esta conta (null = o do plano). */
  itemLimit: number | null
  /** O teto que vale de fato (null = sem limite). */
  effectiveItemLimit: number | null
  accessUntil: string | null
  notes: string | null
  itemCount: number
  activeItemCount: number
  createdAt: string
  lastLoginAt: string | null
}

/** Conta criada ou senha trocada pelo admin: a senha aparece UMA vez, para repassar ao cliente. */
export interface UserWithPasswordDTO {
  user: UserDTO
  password: string
}
