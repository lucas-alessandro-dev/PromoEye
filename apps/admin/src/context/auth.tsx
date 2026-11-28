import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { can as canRole, type Capability, type MeDTO, type ViewerRole } from '@promoeye/shared'
import { api, setUnauthorizedHandler } from '../api'

interface AuthValue {
  user: MeDTO | null
  loading: boolean
  /** true quando a sessão caiu no meio do uso (mostra aviso no login). */
  expired: boolean
  /** Sem login, o servidor deixa ver a amostra (Configurações › Painel de amostra). */
  demo: boolean
  /** Quem está vendo: o papel da conta, ou GUEST na amostra sem login. */
  role: ViewerRole | null
  /** Atalho para as regras de packages/shared/src/access.ts. */
  can: (cap: Capability) => boolean
  /** Visitante pediu a tela de entrar (a amostra continua a um clique). */
  wantsLogin: boolean
  setWantsLogin: (v: boolean) => void
  setUser: (u: MeDTO | null) => void
  /** Recarrega a conta (ex.: a contagem de itens depois de criar ou apagar um). */
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<MeDTO | null>(null)
  const [loading, setLoading] = useState(true)
  const [expired, setExpired] = useState(false)
  const [demo, setDemo] = useState(false)
  const [wantsLogin, setWantsLoginState] = useState(false)

  // Voltar para a amostra também tira o aviso de sessão expirada (senão o login continuaria na frente).
  const setWantsLogin = useCallback((v: boolean) => {
    setWantsLoginState(v)
    if (!v) setExpired(false)
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUserState(null)
      setExpired(true)
    })
    api
      .me()
      .then((me) => setUserState(me))
      .catch(async () => {
        setUserState(null)
        const info = await api.session().catch(() => ({ demo: false }))
        setDemo(info.demo)
      })
      .finally(() => setLoading(false))
    return () => setUnauthorizedHandler(null)
  }, [])

  const setUser = useCallback((u: MeDTO | null) => {
    setUserState(u)
    if (u) {
      setExpired(false)
      setWantsLoginState(false)
    }
  }, [])

  const refresh = useCallback(async () => {
    try {
      setUserState(await api.me())
    } catch {
      // 401 já cai no handler de sessão expirada
    }
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } finally {
      setUserState(null)
      setExpired(false)
      setWantsLoginState(false)
      const info = await api.session().catch(() => ({ demo: false }))
      setDemo(info.demo)
    }
  }, [])

  const role: ViewerRole | null = user ? user.role : demo ? 'GUEST' : null
  const can = useCallback((cap: Capability) => canRole(role, cap), [role])

  const value = useMemo(
    () => ({ user, loading, expired, demo, role, can, wantsLogin, setWantsLogin, setUser, refresh, logout }),
    [user, loading, expired, demo, role, can, wantsLogin, setWantsLogin, setUser, refresh, logout]
  )
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth fora do AuthProvider')
  return ctx
}
