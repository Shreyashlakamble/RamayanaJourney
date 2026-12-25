import { BrowserRouter, Route, Routes } from 'react-router-dom'
import MainLayout from '../layouts/MainLayout'
import HomePage from '../pages/HomePage'
import { lazy, Suspense } from 'react'

const JourneyPage = lazy(() => import('../pages/JourneyPage'))
const LocationPage = lazy(() => import('../pages/LocationPage'))

function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<MainLayout />}>
          <Route path="/" element={<HomePage />} />

          <Route
            path="/journey"
            element={<Suspense fallback={<div className="min-h-screen" aria-busy="true" />}><JourneyPage /></Suspense>}
          />

          <Route
            path="/locations/:slug"
            element={<Suspense fallback={<div className="min-h-screen" aria-busy="true" />}><LocationPage /></Suspense>}
          />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

export default AppRouter
