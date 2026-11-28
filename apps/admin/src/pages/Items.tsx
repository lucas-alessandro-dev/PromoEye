import { Link, useSearchParams } from 'react-router'
import { formatBRL, timeAgo, type UserDTO, type WatchItemDTO } from '@promoeye/shared'
import { api } from '../api'
import { useAuth } from '../context/auth'
import { useRun } from '../context/run'
import { useLoad, useTitle } from '../lib/hooks'
import { Badge } from '../components/Deal'
import { SelectField } from '../components/Fields'
import { Empty, ErrorBox, Loading } from '../components/States'

/**
 * Admin: todos os itens, com o dono e um filtro (PromoEye, clientes, cada conta).
 * Cliente: os itens dele, com o teto do plano, e a amostra da PromoEye embaixo.
 * Visitante: só a amostra.
 */
export function Items() {
  useTitle('Itens')
  const { can, user, role } = useAuth()
  const admin = can('items.all')
  const [params, setParams] = useSearchParams()
  const owner = admin ? (params.get('owner') ?? '') : ''
  const { version } = useRun()
  const { data, error, loading, reload } = useLoad(() => api.items(owner || undefined), [version, owner])
  const users = useLoad(() => (can('users') ? api.users() : Promise.resolve([] as UserDTO[])), [])

  const mine = (data ?? []).filter((i) => !admin && i.ownerId !== null && i.ownerId === user?.id)
  const sample = (data ?? []).filter((i) => !admin && i.ownerId === null)
  const limit = user?.items.limit ?? null
  const count = admin ? 0 : mine.length
  const full = limit !== null && count >= limit
  const canCreate = can('items.own') && !full

  const newButton = can('items.own') ? (
    full ? (
      <span className="muted small">Você chegou ao teto de {limit} itens.</span>
    ) : (
      <Link className="btn btn-primary" to="/itens/novo">
        Novo item
      </Link>
    )
  ) : null

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Itens acompanhados</h1>
          <p className="lead">
            {role === 'GUEST'
              ? 'A amostra: o que a PromoEye procura de hora em hora em cada loja.'
              : 'O que o PromoEye procura de hora em hora em cada loja.'}
            {!admin && limit !== null && (
              <>
                {' '}
                Sua conta: <strong>{count}</strong> de {limit} itens.
              </>
            )}
          </p>
        </div>
        {newButton}
      </header>

      {admin && (
        <form className="card filters" onSubmit={(e) => e.preventDefault()}>
          <SelectField
            label="De quem"
            value={owner}
            onChange={(e) => {
              const next = new URLSearchParams(params)
              if (e.target.value) next.set('owner', e.target.value)
              else next.delete('owner')
              setParams(next, { replace: true })
            }}
          >
            <option value="">Todos os itens</option>
            <option value="sample">PromoEye (amostra da vitrine)</option>
            <option value="clients">Todos os clientes</option>
            {(users.data ?? [])
              .filter((u) => u.role !== 'ADMIN')
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.email})
                </option>
              ))}
          </SelectField>
        </form>
      )}

      {loading && !data && <Loading />}
      {error && !data ? <ErrorBox error={error} onRetry={reload} /> : null}

      {data && admin && (data.length ? <ItemTable items={data} showOwner /> : <EmptyItems canCreate={canCreate} />)}

      {data && !admin && role !== 'GUEST' && (
        <>
          <h2 className="section-title">Meus itens</h2>
          {mine.length ? <ItemTable items={mine} /> : <EmptyItems canCreate={canCreate} />}
        </>
      )}

      {data && !admin && sample.length > 0 && (
        <>
          {role !== 'GUEST' && (
            <>
              <h2 className="section-title">Amostra da PromoEye</h2>
              <p className="muted">Os itens que a PromoEye acompanha e mostra na vitrine. Dá para abrir e ver o histórico; mexer, não.</p>
            </>
          )}
          <ItemTable items={sample} />
        </>
      )}
      {data && role === 'GUEST' && sample.length === 0 && <Empty title="A amostra está vazia por enquanto" />}
    </div>
  )
}

function EmptyItems({ canCreate }: { canCreate: boolean }) {
  return (
    <Empty
      title="Nenhum item ainda"
      action={
        canCreate ? (
          <Link className="btn btn-primary" to="/itens/novo">
            Acompanhar o primeiro item
          </Link>
        ) : undefined
      }
    >
      Diga o que você quer comprar (“iPhone 16 128GB”, “Air fryer Mondial 5L”, “RTX 5060”). O PromoEye busca nas lojas, descarta
      acessório e usado, e mostra quando o preço cai de verdade.
    </Empty>
  )
}

function ItemTable({ items, showOwner = false }: { items: WatchItemDTO[]; showOwner?: boolean }) {
  const { can } = useAuth()
  const { start, phase } = useRun()
  const running = phase === 'running' || phase === 'starting'
  return (
    <table className="rtable items-table">
      <thead>
        <tr>
          <th scope="col">Item</th>
          {showOwner && <th scope="col">Dono</th>}
          <th scope="col">Melhor preço agora</th>
          <th scope="col">Anúncios</th>
          <th scope="col">Preço-alvo</th>
          <th scope="col">Última coleta</th>
          <th scope="col">
            <span className="sr-only">Ações</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          const hit = item.best && item.targetPrice !== null && item.best.price <= item.targetPrice
          return (
            <tr key={item.id} className={item.active ? '' : 'is-muted'}>
              <td data-label="Item">
                <Link to={`/itens/${item.id}`} className="strong-link">
                  {item.name}
                </Link>
                {!item.active && (
                  <>
                    {' '}
                    <Badge tone="neutral">pausado</Badge>
                  </>
                )}
                <span className="muted small block">busca: “{item.query}”</span>
              </td>
              {showOwner && (
                <td data-label="Dono">{item.ownerId ? item.ownerName : <Badge tone="info">PromoEye · vitrine</Badge>}</td>
              )}
              <td data-label="Melhor preço agora">
                {item.best ? (
                  <>
                    <strong className="num">{formatBRL(item.best.price)}</strong>
                    <span className="muted small block">{item.best.storeName}</span>
                    {hit && <Badge tone="good">abaixo do alvo</Badge>}
                  </>
                ) : (
                  <span className="muted">nada encontrado</span>
                )}
              </td>
              <td data-label="Anúncios">
                {item.offerCount}
                {item.dealCount > 0 && (
                  <>
                    {' '}
                    <Badge tone="good">{item.dealCount === 1 ? '1 promoção' : `${item.dealCount} promoções`}</Badge>
                  </>
                )}
              </td>
              <td data-label="Preço-alvo">{item.targetPrice !== null ? formatBRL(item.targetPrice) : <span className="muted">—</span>}</td>
              <td data-label="Última coleta">{timeAgo(item.lastRunAt)}</td>
              <td data-label="Ações" className="cell-actions">
                {item.canEdit ? (
                  <Link className="btn btn-sm btn-ghost" to={`/itens/${item.id}/editar`}>
                    Editar
                  </Link>
                ) : (
                  <Link className="btn btn-sm btn-ghost" to={`/itens/${item.id}`}>
                    Ver
                  </Link>
                )}
                {can('collect') && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    disabled={running || !item.active}
                    onClick={() => void start([item.id])}
                    title={item.active ? 'Busca só este item em todas as lojas' : 'Item pausado'}
                  >
                    Buscar este
                  </button>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
