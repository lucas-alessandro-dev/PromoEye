import { useState } from 'react'
import { ROLE_HINT, ROLE_LABEL, passwordChangeInput } from '@promoeye/shared'
import { ApiError, api, errorMessage } from '../api'
import { useAuth } from '../context/auth'
import { useToast } from '../context/toast'
import { useTitle } from '../lib/hooks'
import { formatDate } from '../lib/format'
import { Badge } from '../components/Deal'
import { TextField } from '../components/Fields'

/** A própria conta: papel, plano e troca de senha. */
export function Account() {
  useTitle('Minha conta')
  const { user } = useAuth()
  const { toast } = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  if (!user) return null

  const submit = async () => {
    const parsed = passwordChangeInput.safeParse({ current, next })
    const errs: Record<string, string> = parsed.success ? {} : Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message]))
    if (next && again !== next) errs.again = 'As duas senhas novas não são iguais'
    setErrors(errs)
    if (!parsed.success || errs.again) return
    setBusy(true)
    try {
      await api.changePassword(parsed.data)
      setCurrent('')
      setNext('')
      setAgain('')
      toast('Senha trocada. As outras sessões desta conta foram encerradas.')
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(Object.fromEntries(err.issues.map((i) => [i.path, i.message])))
      else toast(errorMessage(err), 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Minha conta</h1>
          <p className="lead">
            {user.name} · {user.email}
          </p>
        </div>
      </header>

      <div className="grid grid-3">
        <section className="card" aria-labelledby="h-role">
          <h2 id="h-role">Papel</h2>
          <p>
            <Badge tone={user.role === 'ADMIN' ? 'info' : user.role === 'VIP' ? 'good' : 'neutral'}>{ROLE_LABEL[user.role]}</Badge>
          </p>
          <p className="muted small">{ROLE_HINT[user.role]}</p>
        </section>
        <section className="card" aria-labelledby="h-plan">
          <h2 id="h-plan">Itens</h2>
          {user.items.limit === null ? (
            <p className="muted">Sem limite.</p>
          ) : (
            <>
              <p className="big-number">
                {user.items.count} <span className="muted small">de {user.items.limit}</span>
              </p>
              {user.previewsPerHour !== null && <p className="muted small">{user.previewsPerHour} testes de busca por hora.</p>}
            </>
          )}
        </section>
        <section className="card" aria-labelledby="h-until">
          <h2 id="h-until">Acesso</h2>
          <p className={user.accessUntil ? 'big-number' : 'muted'}>{user.accessUntil ? formatDate(user.accessUntil) : 'Sem validade.'}</p>
          {user.accessUntil && <p className="muted small">Último dia de acesso. Para continuar, fale com a PromoEye.</p>}
        </section>
      </div>

      <section className="card form-card" aria-labelledby="h-pass">
        <h2 id="h-pass">Trocar a senha</h2>
        <form
          className="form-grid"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="span-2">
            <TextField label="Senha atual" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.current} />
          </div>
          <TextField
            label="Senha nova"
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={errors.next}
            hint="Ao menos 12 caracteres. Uma frase curta funciona bem."
          />
          <TextField label="Repita a senha nova" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} error={errors.again} />
          <div className="form-actions span-2">
            <span className="spacer" />
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Trocando…' : 'Trocar senha'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
