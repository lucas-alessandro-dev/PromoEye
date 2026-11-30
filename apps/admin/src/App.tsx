import type { ReactNode } from 'react'
import { Link, Route, Routes } from 'react-router'
import type { Capability } from '@promoeye/shared'
import { AuthProvider, useAuth } from './context/auth'
import { RunProvider } from './context/run'
import { ToastProvider } from './context/toast'
import { Layout } from './components/Layout'
import { FullPageLoading, Empty } from './components/States'
import { Login } from './pages/Login'
import { Dashboard } from './pages/Dashboard'
import { Items } from './pages/Items'
import { ItemForm } from './pages/ItemForm'
import { ItemDetail } from './pages/ItemDetail'
import { Offers } from './pages/Offers'
import { Stores } from './pages/Stores'
import { WhatsApp } from './pages/WhatsApp'
import { Telegram } from './pages/Telegram'
import { Settings } from './pages/Settings'
import { ProductDetail, Products } from './pages/Products'
import { Alerts } from './pages/Alerts'
import { Users } from './pages/Users'
import { Account } from './pages/Account'

/** Página que pede uma permissão: sem ela, um aviso no lugar (o servidor também recusa). */
function Need({ cap, children }: { cap: Capability | 'account'; children: ReactNode }) {
  const { can, user, setWantsLogin } = useAuth()
  const ok = cap === 'account' ? Boolean(user) : can(cap)
  if (ok) return <>{children}</>
  return (
    <Empty
      title={user ? 'Sua conta não tem acesso a esta página' : 'Entre para usar esta página'}
      action={
        user ? (
          <Link to="/">Voltar ao painel</Link>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => setWantsLogin(true)}>
            Entrar
          </button>
        )
      }
    >
      {user ? 'Esta parte do painel é da administração da PromoEye.' : 'Sem login você vê a amostra da PromoEye, só para olhar.'}
    </Empty>
  )
}

function Gate() {
  const { user, loading, demo, expired, wantsLogin } = useAuth()
  if (loading) return <FullPageLoading />
  // Sem conta: a amostra (se ligada), a não ser que a pessoa peça para entrar ou a sessão tenha caído.
  if (!user && (!demo || expired || wantsLogin)) return <Login />
  return (
    <RunProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="itens" element={<Items />} />
          <Route
            path="itens/novo"
            element={
              <Need cap="items.own">
                <ItemForm />
              </Need>
            }
          />
          <Route path="itens/:id" element={<ItemDetail />} />
          <Route
            path="itens/:id/editar"
            element={
              <Need cap="items.own">
                <ItemForm />
              </Need>
            }
          />
          <Route path="ofertas" element={<Offers />} />
          <Route path="lojas" element={<Need cap="stores"><Stores /></Need>} />
          <Route path="catalogo" element={<Need cap="catalog"><Products /></Need>} />
          <Route path="catalogo/:id" element={<Need cap="catalog"><ProductDetail /></Need>} />
          <Route path="alertas" element={<Need cap="alerts"><Alerts /></Need>} />
          <Route path="whatsapp" element={<Need cap="whatsapp"><WhatsApp /></Need>} />
          <Route path="telegram" element={<Need cap="telegram"><Telegram /></Need>} />
          <Route path="usuarios" element={<Need cap="users"><Users /></Need>} />
          <Route path="configuracoes" element={<Need cap="settings"><Settings /></Need>} />
          <Route path="conta" element={<Need cap="account"><Account /></Need>} />
          <Route
            path="*"
            element={
              <Empty title="Página não encontrada" action={<Link to="/">Voltar ao painel</Link>}>
                Esse endereço não existe no painel.
              </Empty>
            }
          />
        </Route>
      </Routes>
    </RunProvider>
  )
}

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </ToastProvider>
  )
}
