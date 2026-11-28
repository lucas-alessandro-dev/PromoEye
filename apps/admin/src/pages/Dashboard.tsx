import { useState } from 'react'
import { Link } from 'react-router'
import type { OwnerFilter, RunDTO, StoreDTO } from '@promoeye/shared'
import { timeAgo } from '@promoeye/shared'
import { api } from '../api'
import { useAuth } from '../context/auth'
import { useRun } from '../context/run'
import { useLoad, useTitle } from '../lib/hooks'
import { ADAPTER_LABEL, RUN_STATUS, formatDateTime, formatDuration, formatTime } from '../lib/format'
import { Badge, Flags, Price, Thumb } from '../components/Deal'
import { Empty, ErrorBox, Loading } from '../components/States'

/**
 * Cliente vê os próprios itens; sem nenhum ainda (ou sem login), a amostra da
 * PromoEye. O admin vê tudo. Mensagens, cliques e saúde das lojas são do admin.
 */
function useScope(): [OwnerFilter | undefined, (s: 'mine' | 'sample') => void, boolean] {
  const { user, role } = useAuth()
  const client = role === 'VIP' || role === 'USER'
  const [pick, setPick] = useState<'mine' | 'sample' | null>(null)
  if (role === 'ADMIN') return [undefined, setPick, false]
  if (!client) return ['sample', setPick, false]
  return [pick ?? ((user?.items.count ?? 0) > 0 ? 'mine' : 'sample'), setPick, true]
}

export function Dashboard() {
  useTitle('Painel')
  const { can } = useAuth()
  const { version } = useRun()
  const [scope, setScope, canSwitch] = useScope()
  const { data, error, loading, reload } = useLoad(() => api.dashboard(scope), [version, scope])

  if (loading && !data) return <Loading />
  if (error && !data) return <ErrorBox error={error} onRetry={reload} />
  if (!data) return null

  const { lastRun, nextRunAt, scheduleEnabled, peak, counts, topDeals, stores, whatsapp, telegram } = data
  const cadence = peak?.active ? `a cada ${peak.everyMin} min` : 'de hora em hora'
  const waDown = whatsapp.autoSend && whatsapp.state !== 'WORKING'
  const tgDown = telegram.autoSend && telegram.state !== 'READY'
  const admin = can('stats')
  const sample = scope === 'sample'

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Painel</h1>
          <p className="lead">
            {sample
              ? 'A amostra: o que a PromoEye acompanha nas lojas confiáveis, conferido de hora em hora.'
              : admin
                ? 'O que o PromoEye encontrou nas lojas confiáveis.'
                : 'O que o PromoEye encontrou para os seus itens nas lojas confiáveis.'}
          </p>
        </div>
      </header>

      {canSwitch && (
        <div className="segmented" role="group" aria-label="De quem são os itens">
          <button type="button" className="seg-btn" aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>
            Meus itens
          </button>
          <button type="button" className="seg-btn" aria-pressed={scope === 'sample'} onClick={() => setScope('sample')}>
            Amostra da PromoEye
          </button>
        </div>
      )}

      {waDown && (
        <div className="notice notice-warn" role="alert">
          <p>
            O envio automático está ligado, mas o WhatsApp não está conectado
            {whatsapp.state === 'UNREACHABLE' ? ' (o WAHA não respondeu)' : ''}. As promoções estão parando na fila
            {counts.queuedMessages > 0 ? ` (${counts.queuedMessages} agora)` : ''}.{' '}
            <Link to="/whatsapp">Conectar de novo</Link>
          </p>
        </div>
      )}

      {tgDown && (
        <div className="notice notice-warn" role="alert">
          <p>
            O envio automático para o Telegram está ligado, mas o bot{' '}
            {telegram.state === 'INVALID_TOKEN'
              ? 'teve o token recusado'
              : telegram.state === 'UNCONFIGURED'
                ? 'não está configurado no servidor'
                : 'não respondeu'}
            . As promoções estão parando na fila{telegram.queued > 0 ? ` (${telegram.queued} agora)` : ''}.{' '}
            <Link to="/telegram">Ver o Telegram</Link>
          </p>
        </div>
      )}

      <div className="grid grid-3">
        <section className="card" aria-labelledby="h-last-run">
          <h2 id="h-last-run">Última coleta</h2>
          {lastRun ? (
            <RunSummary run={lastRun} />
          ) : (
            <p className="muted">{can('collect') ? 'Nenhuma coleta ainda. Clique em “Buscar agora”.' : 'Nenhuma coleta ainda.'}</p>
          )}
        </section>

        <section className="card" aria-labelledby="h-next">
          <h2 id="h-next">Próxima coleta</h2>
          {scheduleEnabled ? (
            nextRunAt ? (
              <>
                <p className="big-number">{formatTime(nextRunAt)}</p>
                <p className="muted">
                  {formatDateTime(nextRunAt)} · {cadence}
                </p>
              </>
            ) : (
              <p className="muted">Agendada {cadence}.</p>
            )
          ) : null}
          {scheduleEnabled && peak ? (
            <p className="muted small">
              {peak.active
                ? `Black Friday: a cada ${peak.everyMin} min até ${formatDateTime(peak.until)}.`
                : `Black Friday: a cada ${peak.everyMin} min de ${formatDateTime(peak.from)} a ${formatDateTime(peak.until)}.`}
            </p>
          ) : null}
          {scheduleEnabled ? null : can('collect') ? (
            <p className="muted">
              A busca automática está desligada neste servidor (<code>COLLECT_ENABLED=false</code>). “Buscar agora” continua
              funcionando.
            </p>
          ) : (
            <p className="muted">A busca automática está pausada no momento.</p>
          )}
        </section>

        <section className="card" aria-labelledby="h-numbers">
          <h2 id="h-numbers">Em números</h2>
          <dl className="stats">
            <div>
              <dt>Itens ativos</dt>
              <dd>
                {counts.activeItems} <span className="muted small">de {counts.items}</span>
              </dd>
            </div>
            <div>
              <dt>Anúncios acompanhados</dt>
              <dd>{counts.offers}</dd>
            </div>
            <div>
              <dt>Promoções agora</dt>
              <dd>{counts.deals}</dd>
            </div>
            {admin && (
              <>
                <div>
                  <dt>Mensagens para enviar</dt>
                  <dd>{counts.draftMessages > 0 ? <Link to="/whatsapp">{counts.draftMessages}</Link> : 0}</dd>
                </div>
                {(whatsapp.autoSend || counts.queuedMessages > 0) && (
                  <div>
                    <dt>Na fila do WhatsApp</dt>
                    <dd>{counts.queuedMessages}</dd>
                  </div>
                )}
                {(telegram.autoSend || telegram.queued > 0) && (
                  <div>
                    <dt>Na fila do Telegram</dt>
                    <dd>{telegram.queued > 0 ? <Link to="/telegram">{telegram.queued}</Link> : 0}</dd>
                  </div>
                )}
                <div>
                  <dt>Cliques em 7 dias</dt>
                  <dd>{counts.clicks7d}</dd>
                </div>
              </>
            )}
          </dl>
          <PlanNote />
        </section>
      </div>

      <section className="card" aria-labelledby="h-deals">
        <div className="card-head">
          <h2 id="h-deals">Melhores promoções agora</h2>
          <Link to={`/ofertas?deals=1${scope ? `&owner=${scope}` : ''}`}>Ver todas as promoções</Link>
        </div>
        {topDeals.length ? (
          <ul className="deal-grid">
            {topDeals.map((o) => (
              <li key={o.id} className="deal-tile">
                <Thumb src={o.imageUrl} size={96} />
                <div className="deal-tile-body">
                  <p className="offer-meta">
                    <strong>{o.storeName}</strong> · <Link to={`/itens/${o.watchItemId}`}>{o.watchItemName}</Link>
                  </p>
                  <p className="deal-tile-title">{o.title}</p>
                  <Price price={o.price} listPrice={o.listPrice} flags={o.flags} />
                  <Flags flags={o.flags} max={2} hideShortHistory />
                  <a className="btn btn-sm btn-ghost" href={o.outboundUrl} target="_blank" rel="noopener noreferrer">
                    Abrir na loja
                  </a>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="Nenhuma promoção por enquanto">
            Uma oferta vira promoção quando fica abaixo do seu preço-alvo, bate o menor preço que já vimos ou fica bem abaixo do
            preço normal dos últimos 30 dias. Nos primeiros dias o histórico ainda é curto.
          </Empty>
        )}
      </section>

      {admin && (
        <section className="card" aria-labelledby="h-stores">
          <div className="card-head">
            <h2 id="h-stores">Saúde das lojas</h2>
            <Link to="/lojas">Configurar lojas</Link>
          </div>
          <StoreHealth stores={stores} />
        </section>
      )}
    </div>
  )
}

/** Quantos itens a conta usa do plano, com o caminho para o próximo passo. */
function PlanNote() {
  const { user, role } = useAuth()
  if (role === 'GUEST') {
    return <p className="muted small">Com uma conta, você cadastra os seus itens e o PromoEye acompanha o preço deles nas lojas.</p>
  }
  if (!user || user.items.limit === null) return null
  const left = Math.max(0, user.items.limit - user.items.count)
  return (
    <p className="muted small">
      Sua conta: {user.items.count} de {user.items.limit} itens.{' '}
      {left > 0 ? <Link to="/itens/novo">Cadastrar item</Link> : 'Para acompanhar mais, fale com a PromoEye.'}
    </p>
  )
}

function RunSummary({ run }: { run: RunDTO }) {
  const s = RUN_STATUS[run.status]
  const took = run.finishedAt ? new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime() : null
  return (
    <div className="run-summary">
      <p>
        <Badge tone={s.tone}>{s.label}</Badge> <span className="muted">{timeAgo(run.startedAt)}</span>
        {took !== null && <span className="muted"> · levou {formatDuration(took)}</span>}
      </p>
      <dl className="stats stats-compact">
        <div>
          <dt>Anúncios vistos</dt>
          <dd>{run.offersSeen}</dd>
        </div>
        <div>
          <dt>Novos</dt>
          <dd>{run.offersNew}</dd>
        </div>
        <div>
          <dt>Mudanças de preço</dt>
          <dd>{run.priceChanges}</dd>
        </div>
        <div>
          <dt>Promoções novas</dt>
          <dd>{run.newDeals}</dd>
        </div>
      </dl>
      {run.errors.length > 0 && (
        <details className="run-errors">
          <summary>
            {run.errors.length === 1 ? '1 falha' : `${run.errors.length} falhas`} nesta coleta
          </summary>
          <ul>
            {run.errors.slice(0, 40).map((e, i) => (
              <li key={i}>
                {[e.store, e.item].filter(Boolean).join(' · ')}
                {(e.store || e.item) && ': '}
                {e.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function StoreHealth({ stores }: { stores: StoreDTO[] }) {
  if (!stores.length) return <p className="muted">Nenhuma loja cadastrada. Rode o seed do banco.</p>
  return (
    <table className="rtable">
      <thead>
        <tr>
          <th scope="col">Loja</th>
          <th scope="col">Coleta</th>
          <th scope="col">Último sucesso</th>
          <th scope="col">Último erro</th>
        </tr>
      </thead>
      <tbody>
        {stores.map((s) => {
          const failing = s.lastErrorAt && (!s.lastOkAt || new Date(s.lastErrorAt) > new Date(s.lastOkAt))
          return (
            <tr key={s.id}>
              <td data-label="Loja">
                <strong>{s.name}</strong>
                {!s.enabled && (
                  <>
                    {' '}
                    <Badge tone="neutral">desligada</Badge>
                  </>
                )}
              </td>
              <td data-label="Coleta">
                {s.adapter === 'MANUAL' ? (
                  <Badge tone="neutral">manual</Badge>
                ) : failing ? (
                  <Badge tone="warn">com erro</Badge>
                ) : s.lastOkAt ? (
                  <Badge tone="good">ok</Badge>
                ) : (
                  <span className="muted">{ADAPTER_LABEL[s.adapter]}</span>
                )}
              </td>
              <td data-label="Último sucesso">{s.adapter === 'MANUAL' ? '—' : s.lastOkAt ? timeAgo(s.lastOkAt) : 'nunca'}</td>
              <td data-label="Último erro">
                {s.lastErrorAt ? (
                  <span>
                    {timeAgo(s.lastErrorAt)}
                    {s.lastError && <span className="muted small"> · {s.lastError}</span>}
                  </span>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
