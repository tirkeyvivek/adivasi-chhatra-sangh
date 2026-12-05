import { lazy, Suspense, useEffect } from 'react'
import { Outlet, Route, Routes, useLocation } from 'react-router'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import Home from './pages/Home'
import About from './pages/About'
import Campaigns from './pages/Campaigns'
import News from './pages/News'
import Picnic from './pages/Picnic'
import Join from './pages/Join'
import Contact from './pages/Contact'
import NotFound from './pages/NotFound'
import Policy from './pages/Policy'
import { terms, privacy, refund } from './data/policies'

// Admin is loaded on demand so it adds nothing to the public pages' bundle
const Admin = lazy(() => import('./pages/Admin'))
// Ticket pages carry the QR code library, so they load only when opened
const PicnicTicket = lazy(() => import('./pages/PicnicTicket'))
const PicnicGate = lazy(() => import('./pages/PicnicTicket').then((m) => ({ default: m.PicnicGate })))
const pageFallback = <p className="p-10 text-center text-forest-800">Loading…</p>

function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

function PublicLayout() {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  )
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route
          path="/admin"
          element={
            <Suspense fallback={<p className="p-10 text-center text-forest-800">Loading…</p>}>
              <Admin />
            </Suspense>
          }
        />
        <Route element={<PublicLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/about" element={<About />} />
          <Route path="/campaigns" element={<Campaigns />} />
          <Route path="/news" element={<News />} />
          <Route path="/picnic" element={<Picnic />} />
          <Route path="/picnic/ticket/:code" element={<Suspense fallback={pageFallback}><PicnicTicket /></Suspense>} />
          <Route path="/picnic/gate" element={<Suspense fallback={pageFallback}><PicnicGate /></Suspense>} />
          <Route path="/join" element={<Join />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/terms" element={<Policy policy={terms} />} />
          <Route path="/privacy" element={<Policy policy={privacy} />} />
          <Route path="/refund-policy" element={<Policy policy={refund} />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  )
}
