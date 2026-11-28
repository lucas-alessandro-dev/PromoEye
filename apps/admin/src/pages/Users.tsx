import { useState } from 'react'
import {
  PLAN,
  ROLES,
  ROLE_HINT,
  ROLE_LABEL,
  accessDayProblem,
  dayFromNow,
  dayInBrasilia,
  timeAgo,
  userCreateInput,
  type Role,
  type UserDTO,
  type UserWithPasswordDTO,
} from '@promoeye/shared'
import { ApiError, api, errorMessage, type UserForm } from '../api'
import { useAuth } from '../context/auth'
import { useToast } from '../context/toast'
import { useLoad, useTitle } from '../lib/hooks'
import { formatDate } from '../lib/format'
import { Badge } from '../components/Deal'
import { SelectField, Switch, TextArea, TextField } from '../components/Fields'
import { ConfirmModal, Modal } from '../components/Modal'
import { Empty, ErrorBox, Loading } from '../components/States'

/**
 * Contas do painel. O admin cria a conta do cliente VIP (ou de teste), copia
 * a senha inicial e manda para ele; o cliente troca em "Minha conta".
 */
export function Users() {
  useTitle('Usuários')
  const { user: me } = useAuth()
  const { toast } = useToast()
  const { data, error, loading, reload, setData } = useLoad(() => api.users(), [])
  const [editing, setEditing] = useState<UserDTO | 'new' | null>(null)
  const [password, setPassword] = useState<UserWithPasswordDTO | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'reset' | 'delete'; user: UserDTO } | null>(null)
  const [busy, setBusy] = useState(false)

  const upsert = (u: UserDTO) => setData((d) => (d ? (d.some((x) => x.id === u.id) ? d.map((x) => (x.id === u.id ? u : x)) : [...d, u]) : [u]))

  const toggleActive = async (u: UserDTO) => {
    try {
      upsert(await api.updateUser(u.id, { active: !u.active }))
      toast(u.active ? 'Conta desativada: não entra mais e os itens dela param de ser coletados.' : 'Conta reativada.')
    } catch (err) {
      toast(errorMessage(err), 'danger')
    }
  }

  const runConfirm = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      if (confirm.kind === 'reset') {
        const res = await api.resetUserPassword(confirm.user.id)
        upsert(res.user)
        setPassword(res)
      } else {
        await api.deleteUser(confirm.user.id)
        setData((d) => (d ? d.filter((x) => x.id !== confirm.user.id) : d))
        toast('Conta apagada, com os itens dela.')
      }
      setConfirm(null)
    } catch (err) {
      toast(errorMessage(err), 'danger')
    } finally {
      setBusy(false)
    }
  }

  const counts = (data ?? []).reduce<Record<Role, number>>((acc, u) => ({ ...acc, [u.role]: (acc[u.role] ?? 0) + 1 }), { ADMIN: 0, VIP: 0, USER: 0 })

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Usuários</h1>
          <p className="lead">
            Contas do painel. Clientes VIP cadastram os próprios itens; contas comuns servem para testar. Os itens deles são
            privados: não aparecem na vitrine, no grupo de WhatsApp nem nos alertas.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
          Nova conta
        </button>
      </header>

      <div className="grid grid-3">
        {ROLES.map((r) => (
          <section key={r} className="card" aria-labelledby={`h-role-${r}`}>
            <h2 id={`h-role-${r}`}>
              {ROLE_LABEL[r]} <span className="muted small">· {counts[r]}</span>
            </h2>
            <p className="muted small">{ROLE_HINT[r]}</p>
            <p className="small">
              {PLAN[r].maxItems === null ? 'Itens sem limite' : `Até ${PLAN[r].maxItems} itens`}
              {PLAN[r].previewsPerHour !== null && ` · ${PLAN[r].previewsPerHour} testes de busca por hora`}
              {PLAN[r].defaultAccessDays !== null && ` · validade sugerida de ${PLAN[r].defaultAccessDays} dias`}
            </p>
          </section>
        ))}
      </div>

      {loading && !data && <Loading />}
      {error && !data ? <ErrorBox error={error} onRetry={reload} /> : null}
      {data && data.length === 0 && <Empty title="Nenhuma conta" />}

      {data && data.length > 0 && (
        <table className="rtable">
          <thead>
            <tr>
              <th scope="col">Conta</th>
              <th scope="col">Papel</th>
              <th scope="col">Itens</th>
              <th scope="col">Acesso</th>
              <th scope="col">Último login</th>
              <th scope="col">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((u) => {
              const self = u.id === me?.id
              return (
                <tr key={u.id} className={u.status === 'ok' ? '' : 'is-muted'}>
                  <td data-label="Conta">
                    {/* Um bloco só: no celular a célula vira grade (rótulo | valor). */}
                    <div>
                      <strong>{u.name}</strong>
                      {self && <span className="muted small"> (você)</span>}
                      <span className="muted small block">{u.email}</span>
                      {u.notes && <span className="muted small block">{u.notes}</span>}
                    </div>
                  </td>
                  <td data-label="Papel">
                    <Badge tone={u.role === 'ADMIN' ? 'info' : u.role === 'VIP' ? 'good' : 'neutral'}>{ROLE_LABEL[u.role]}</Badge>
                  </td>
                  <td data-label="Itens">
                    {u.role === 'ADMIN' ? (
                      <span className="muted">—</span>
                    ) : (
                      <div>
                        {u.itemCount} de {u.effectiveItemLimit ?? '∞'}
                        {u.itemLimit !== null && <span className="muted small block">teto próprio</span>}
                      </div>
                    )}
                  </td>
                  <td data-label="Acesso">
                    {u.status === 'disabled' ? (
                      <Badge tone="neutral">desativada</Badge>
                    ) : u.status === 'expired' ? (
                      <Badge tone="warn">venceu em {formatDate(u.accessUntil)}</Badge>
                    ) : u.accessUntil ? (
                      <>até {formatDate(u.accessUntil)}</>
                    ) : (
                      <span className="muted">sem validade</span>
                    )}
                  </td>
                  <td data-label="Último login">{u.lastLoginAt ? timeAgo(u.lastLoginAt) : <span className="muted">nunca</span>}</td>
                  <td data-label="Ações" className="cell-actions">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(u)}>
                      Editar
                    </button>
                    {!self && (
                      <details className="menu">
                        <summary className="btn btn-sm btn-ghost">Mais</summary>
                        <div className="menu-panel" onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}>
                          <button type="button" className="menu-item" onClick={() => setConfirm({ kind: 'reset', user: u })}>
                            Gerar senha nova
                          </button>
                          <button type="button" className="menu-item" onClick={() => void toggleActive(u)}>
                            {u.active ? 'Desativar' : 'Reativar'}
                          </button>
                          <button type="button" className="menu-item menu-danger" onClick={() => setConfirm({ kind: 'delete', user: u })}>
                            Apagar conta
                          </button>
                        </div>
                      </details>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      {editing && (
        <UserModal
          user={editing === 'new' ? null : editing}
          self={editing !== 'new' && editing.id === me?.id}
          onClose={() => setEditing(null)}
          onSaved={(res) => {
            setEditing(null)
            if ('password' in res) {
              upsert(res.user)
              setPassword(res)
            } else {
              upsert(res)
              toast('Conta salva.')
            }
          }}
        />
      )}

      {password && <PasswordModal result={password} onClose={() => setPassword(null)} />}

      {confirm?.kind === 'reset' && (
        <ConfirmModal title="Gerar senha nova?" confirmLabel="Gerar senha" busy={busy} onConfirm={() => void runConfirm()} onClose={() => setConfirm(null)}>
          <p>
            A senha atual de {confirm.user.name} deixa de valer e quem estiver logado com ela sai do painel. A nova aparece na tela
            uma vez, para você repassar.
          </p>
        </ConfirmModal>
      )}
      {confirm?.kind === 'delete' && (
        <ConfirmModal title="Apagar esta conta?" confirmLabel="Apagar conta" danger busy={busy} onConfirm={() => void runConfirm()} onClose={() => setConfirm(null)}>
          <p>
            {confirm.user.name} perde o acesso e {confirm.user.itemCount === 1 ? 'o item dela é apagado' : `os ${confirm.user.itemCount} itens dela são apagados`},
            com as ofertas e o histórico de preço. Para só bloquear o acesso, use “Desativar”.
          </p>
        </ConfirmModal>
      )}
    </div>
  )
}

interface FormState {
  name: string
  email: string
  role: Role
  itemLimit: string
  accessUntil: string
  notes: string
  active: boolean
}

function fromUser(u: UserDTO | null): FormState {
  if (!u) {
    return { name: '', email: '', role: 'VIP', itemLimit: '', accessUntil: '', notes: '', active: true }
  }
  return {
    name: u.name,
    email: u.email,
    role: u.role,
    itemLimit: u.itemLimit === null ? '' : String(u.itemLimit),
    accessUntil: u.accessUntil ? dayInBrasilia(u.accessUntil) : '',
    notes: u.notes ?? '',
    active: u.active,
  }
}

function UserModal({
  user,
  self,
  onClose,
  onSaved,
}: {
  user: UserDTO | null
  self: boolean
  onClose: () => void
  onSaved: (r: UserDTO | UserWithPasswordDTO) => void
}) {
  const [form, setForm] = useState<FormState>(() => fromUser(user))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }))

  // Conta nova: a validade acompanha o plano (comum = 7 dias; VIP e admin, sem).
  // Conta existente: a validade fica como está (admin nunca tem).
  const pickRole = (role: Role) => {
    setForm((f) => {
      const days = PLAN[role].defaultAccessDays
      const accessUntil = role === 'ADMIN' ? '' : user ? f.accessUntil : days !== null ? dayFromNow(days) : ''
      return { ...f, role, accessUntil }
    })
  }

  const submit = async () => {
    const body: UserForm = {
      name: form.name,
      email: form.email,
      role: form.role,
      itemLimit: form.role === 'ADMIN' ? null : form.itemLimit.trim(),
      accessUntil: form.role === 'ADMIN' ? null : form.accessUntil || null,
      notes: form.notes,
      ...(user ? { active: form.active } : {}),
    }
    const check = userCreateInput.safeParse(body)
    const fieldErrors: Record<string, string> = check.success
      ? {}
      : Object.fromEntries(check.error.issues.map((i) => [String(i.path[0]), i.message]))
    // Validade no passado criaria a conta já vencida. Na edição, manter a que
    // a conta já tem é aceito (a mesma regra do servidor).
    const dayProblem = accessDayProblem(body.accessUntil, { keep: user?.accessUntil ? dayInBrasilia(user.accessUntil) : null })
    if (dayProblem && !fieldErrors.accessUntil) fieldErrors.accessUntil = dayProblem
    if (Object.keys(fieldErrors).length) {
      setErrors(fieldErrors)
      setFormError('Confira os campos marcados.')
      return
    }
    setErrors({})
    setFormError(null)
    setBusy(true)
    try {
      onSaved(user ? await api.updateUser(user.id, body) : await api.createUser(body))
    } catch (err) {
      if (err instanceof ApiError && err.issues.length) setErrors(Object.fromEntries(err.issues.map((i) => [i.path.split('.')[0]!, i.message])))
      setFormError(errorMessage(err))
      setBusy(false)
    }
  }

  const planLimit = PLAN[form.role].maxItems

  return (
    <Modal
      title={user ? `Editar ${user.name}` : 'Nova conta'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="user-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Salvando…' : user ? 'Salvar' : 'Criar conta'}
          </button>
        </>
      }
    >
      <form
        id="user-form"
        className="form-grid"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <TextField label="Nome" value={form.name} onChange={(e) => set('name', e.target.value)} error={errors.name} maxLength={80} autoFocus />
        <TextField
          label="E-mail (é o login)"
          type="email"
          autoComplete="off"
          value={form.email}
          onChange={(e) => set('email', e.target.value)}
          error={errors.email}
          maxLength={160}
        />
        <div className="span-2">
          <SelectField
            label="Papel"
            value={form.role}
            onChange={(e) => pickRole(e.target.value as Role)}
            error={errors.role}
            disabled={self}
            hint={self ? 'Você não pode mudar o seu próprio papel.' : ROLE_HINT[form.role]}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </SelectField>
        </div>
        {form.role !== 'ADMIN' && (
          <>
            <TextField
              label="Teto de itens (opcional)"
              inputMode="numeric"
              value={form.itemLimit}
              onChange={(e) => set('itemLimit', e.target.value)}
              error={errors.itemLimit}
              placeholder={planLimit === null ? 'sem limite' : `padrão: ${planLimit}`}
              hint="Vazio = o do plano. Cada item é buscado em cada loja a cada coleta: mais itens, mais carga nas lojas."
            />
            <TextField
              label="Acesso até (opcional)"
              type="date"
              // O calendário não oferece dia passado (o formulário também recusa).
              min={dayInBrasilia(new Date())}
              value={form.accessUntil}
              onChange={(e) => set('accessUntil', e.target.value)}
              error={errors.accessUntil}
              hint="Último dia, no horário de Brasília. Vencida, a conta não entra e os itens param de ser coletados."
            />
          </>
        )}
        <div className="span-2">
          <TextArea
            label="Anotação (opcional)"
            value={form.notes}
            onChange={(e) => set('notes', e.target.value)}
            rows={2}
            maxLength={500}
            hint="Só você vê: plano combinado, contato, vencimento do pagamento…"
          />
        </div>
        {user && !self && (
          <div className="span-2">
            <Switch
              label="Conta ativa"
              checked={form.active}
              onChange={(v) => set('active', v)}
              hint="Desligada, a pessoa sai do painel na hora e os itens dela param de ser coletados (o histórico fica guardado)."
            />
          </div>
        )}
        {formError && (
          <p className="field-error span-2" role="alert">
            {formError}
          </p>
        )}
      </form>
    </Modal>
  )
}

function PasswordModal({ result, onClose }: { result: UserWithPasswordDTO; onClose: () => void }) {
  const { toast } = useToast()
  const text = `Seu acesso ao painel da PromoEye:\n${window.location.origin}/painel\nE-mail: ${result.user.email}\nSenha: ${result.password}\n\nTroque a senha em “Minha conta” depois de entrar.`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast('Copiado. Mande para o cliente por um canal privado.')
    } catch {
      toast('Não deu para copiar. Selecione o texto e copie à mão.', 'danger')
    }
  }
  return (
    <Modal
      title={`Senha de ${result.user.name}`}
      onClose={onClose}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Pronto, já copiei
        </button>
      }
    >
      <p>
        Esta senha aparece <strong>só agora</strong>: a PromoEye guarda apenas uma versão embaralhada dela. Copie e mande para{' '}
        {result.user.email} por um canal privado.
      </p>
      <div className="password-box">
        <code>{result.password}</code>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void copy()}>
          Copiar acesso
        </button>
      </div>
      <p className="muted small">Perdeu? Use “Gerar senha nova” na lista de usuários.</p>
    </Modal>
  )
}
