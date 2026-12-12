import { lazy, Suspense } from 'react'
import { Routes, Route } from 'react-router-dom'
import DashboardLayout from './layout/DashboardLayout'
import Dashboard from './pages/Dashboard'
import DailyBytesParser from './pages/DailyBytesParser'
import StaticParser from './pages/StaticParser'
import CAParser from './pages/CAParser'
import RecallGameParser from './pages/RecallGameParser'
import CaQbParser from './pages/CaQbParser'
import CaTranslateParser from './pages/CaTranslateParser'
import CaMonthRepair from './pages/CaMonthRepair'
import DailyBytesMonthRepair from './pages/DailyBytesMonthRepair'
import RecallGameMonthRepair from './pages/RecallGameMonthRepair'
import CaQbMonthRepair from './pages/CaQbMonthRepair'
import DailyBytesTopicsUpload from './pages/DailyBytesTopicsUpload'
import Translation from './pages/Translation'
import CaRegenerateMonth from './pages/CaRegenerateMonth'
import CaQbRegenerateMonth from './pages/CaQbRegenerateMonth'
import './App.css'

// Code-split: pdfjs-dist is heavy and only needed on this one page, so it
// shouldn't bloat the initial bundle for every visitor.
const TnpscParser = lazy(() => import('./pages/TnpscParser'))

function App() {
  return (
    <Routes>
      <Route element={<DashboardLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="daily-bytes-parser" element={<DailyBytesParser />} />
        <Route path="static-parser" element={<StaticParser />} />
        <Route path="ca-parser" element={<CAParser />} />
        <Route path="recall-game-parser" element={<RecallGameParser />} />
        <Route path="ca-qb-parser" element={<CaQbParser />} />
        <Route path="ca-translate" element={<CaTranslateParser />} />
        <Route path="ca-month-repair" element={<CaMonthRepair />} />
        <Route path="daily-bytes-month-repair" element={<DailyBytesMonthRepair />} />
        <Route path="recall-game-month-repair" element={<RecallGameMonthRepair />} />
        <Route path="ca-qb-month-repair" element={<CaQbMonthRepair />} />
        <Route path="daily-bytes-topics-upload" element={<DailyBytesTopicsUpload />} />
        <Route path="translation" element={<Translation />} />
        <Route path="ca-regenerate-month" element={<CaRegenerateMonth />} />
        <Route path="ca-qb-regenerate-month" element={<CaQbRegenerateMonth />} />
        <Route
          path="tnpsc-parser"
          element={
            <Suspense fallback={<div className="page"><p>Loading…</p></div>}>
              <TnpscParser />
            </Suspense>
          }
        />
      </Route>
    </Routes>
  )
}

export default App
