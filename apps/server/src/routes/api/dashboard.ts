import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { can, daysUntilBlackFriday, type DashboardDTO, type TelegramState, type WhatsAppState } from '@promoeye/shared'
import { prisma } from '../../lib/prisma.js'
import { viewer } from '../../plugins/auth.js'
import { runForViewer, runsForViewer, scopeFromQuery } from '../../services/access.js'
import { parse } from '../../lib/validate.js'
import { AlreadyRunningError, currentRun, FRESH_MS, startCollection } from '../../collector/run.js'
import { nextRunAt, scheduleEnabled } from '../../collector/scheduler.js'
import { peakEveryMin, peakWindow, windowDTO } from '../../lib/peak.js'
import { offerDTO, offerInclude, runDTO, storeDTO } from '../../services/dto.js'
import { getSenderSettings, getTelegramSettings } from '../../services/settings.js'
import { telegram, telegramConfigured, TelegramError } from '../../services/telegram/bot.js'
import { stateOf, waha, wahaConfigured } from '../../services/whatsapp/waha.js'

/**
 * Com o envio automático ligado, o painel avisa se o WhatsApp caiu — senão as
 * promoções param na fila sem ninguém ver. O WAHA tem 3 s para responder.
 */
function peakDTO(): DashboardDTO['peak'] {
  const w = windowDTO(peakWindow)
  return w && { ...w, everyMin: peakEveryMin }
}

async function whatsappSummary(): Promise<DashboardDTO['whatsapp']> {
  const sender = await getSenderSettings()
  if (!sender.autoSend) return { autoSend: false, state: null }
  if (!wahaConfigured()) return { autoSend: true, state: 'UNCONFIGURED' }
  const timeout = new Promise<'UNREACHABLE'>((r) => setTimeout(() => r('UNREACHABLE'), 3000).unref())
  const state = await Promise.race([
    waha()
      .getSession()
      .then((s): WhatsAppState => (s ? stateOf(s.status) : 'NO_SESSION'))
      .catch((): WhatsAppState => 'UNREACHABLE'),
    timeout,
  ])
  return { autoSend: true, state }
}

/** O mesmo para o Telegram: bot recusado ou fora do ar com o envio ligado vira aviso no painel. */
async function telegramSummary(): Promise<DashboardDTO['telegram']> {
  const [settings, queued] = await Promise.all([
    getTelegramSettings(),
    prisma.outboundMessage.count({ where: { channel: 'telegram', status: 'QUEUED' } }),
  ])
  if (!settings.autoSend) return { autoSend: false, state: null, queued }
  if (!telegramConfigured()) return { autoSend: true, state: 'UNCONFIGURED', queued }
  const timeout = new Promise<'UNREACHABLE'>((r) => setTimeout(() => r('UNREACHABLE'), 3000).unref())
  const state = await Promise.race([
    telegram()
      .getMe()
      .then((): TelegramState => 'READY')
      .catch((err: unknown): TelegramState =>
        err instanceof TelegramError && (err.status === 401 || err.status === 404) ? 'INVALID_TOKEN' : 'UNREACHABLE'
      ),
    timeout,
  ])
  return { autoSend: true, state, queued }
}

export async function dashboardRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.identify)

  /**
   * ?owner= escolhe de quem são os itens contados (padrão: tudo o que a
   * pessoa vê). Mensagens, cliques e WhatsApp são números do negócio: só o
   * admin recebe; para os outros vêm zerados.
   */
  app.get('/dashboard', async (request, reply): Promise<DashboardDTO | typeof reply> => {
    const { owner } = z.object({ owner: z.string().trim().max(40).optional() }).parse(request.query)
    const items = scopeFromQuery(request, reply, owner)
    if (!items) return reply
    const v = viewer(request)
    const stats = can(v.role, 'stats')
    const fresh = new Date(Date.now() - FRESH_MS)
    const freshWhere = { hidden: false, watchItem: items, OR: [{ source: 'MANUAL' as const }, { lastSeenAt: { gte: fresh } }] }
    const zero = Promise.resolve(0)
    const [lastRun, itemCount, activeItems, offers, deals, drafts, queued, clicks7d, topDeals, stores, whatsapp, telegramInfo] = await Promise.all([
      prisma.collectorRun.findFirst({ orderBy: { startedAt: 'desc' } }),
      prisma.watchItem.count({ where: items }),
      prisma.watchItem.count({ where: { AND: [items, { active: true }] } }),
      prisma.offer.count({ where: freshWhere }),
      prisma.offer.count({ where: { ...freshWhere, isDeal: true } }),
      stats ? prisma.outboundMessage.count({ where: { channel: 'whatsapp', status: 'DRAFT' } }) : zero,
      stats ? prisma.outboundMessage.count({ where: { channel: 'whatsapp', status: 'QUEUED' } }) : zero,
      stats ? prisma.click.count({ where: { at: { gte: new Date(Date.now() - 7 * 86_400_000) } } }) : zero,
      prisma.offer.findMany({
        where: { ...freshWhere, available: true, isDeal: true },
        orderBy: [{ pinned: 'desc' }, { score: 'desc' }],
        take: 8,
        include: offerInclude,
      }),
      prisma.store.findMany({ orderBy: { sortOrder: 'asc' }, include: { _count: { select: { offers: true } } } }),
      stats ? whatsappSummary() : Promise.resolve({ autoSend: false, state: null }),
      stats ? telegramSummary() : Promise.resolve({ autoSend: false, state: null, queued: 0 }),
    ])
    const bf = daysUntilBlackFriday()
    return {
      lastRun: lastRun ? await runForViewer(runDTO(lastRun), v) : null,
      running: currentRun() !== null,
      nextRunAt: nextRunAt()?.toISOString() ?? null,
      scheduleEnabled: scheduleEnabled(),
      peak: peakDTO(),
      counts: { items: itemCount, activeItems, offers, deals, draftMessages: drafts, queuedMessages: queued, clicks7d },
      topDeals: topDeals.map((o) => offerDTO(o, v)),
      stores: stores.map((s) => storeDTO(s, v)),
      blackFriday: { date: bf.date.toISOString(), days: bf.days },
      whatsapp,
      telegram: telegramInfo,
    }
  })

  app.get('/runs', async (request) => {
    const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(request.query)
    const runs = await prisma.collectorRun.findMany({ orderBy: { startedAt: 'desc' }, take: limit })
    const v = viewer(request)
    return runsForViewer(runs.map(runDTO), v)
  })

  app.get<{ Params: { id: string } }>('/runs/:id', async (request, reply) => {
    const run = await prisma.collectorRun.findUnique({ where: { id: request.params.id } })
    if (!run) return reply.code(404).send({ error: 'Coleta não encontrada.' })
    return runForViewer(runDTO(run), viewer(request))
  })

  // Uma coleta por vez para o servidor inteiro: um cliente apertando "Buscar
  // agora" faria a coleta agendada pular a vez. Só o admin dispara.
  app.post('/runs', { preHandler: app.requireCap('collect') }, async (request, reply) => {
    const body = parse(z.object({ itemIds: z.array(z.string()).max(200).optional() }), request.body, reply)
    if (!body) return reply
    try {
      const { runId, done } = await startCollection({
        trigger: 'manual',
        itemIds: body.itemIds,
        log: (m) => request.log.info(m),
      })
      done.catch((err) => request.log.error({ err }, 'coleta manual falhou'))
      return reply.code(202).send({ runId })
    } catch (err) {
      if (err instanceof AlreadyRunningError) {
        return reply.code(409).send({ error: 'Já existe uma coleta em andamento.', runId: err.runId })
      }
      throw err
    }
  })
}
