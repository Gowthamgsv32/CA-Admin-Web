import { useEffect, useMemo, useState } from 'react'
import { CA_SHEET_ID, CURRENT_AFFAIRS_BASE, WORKER_URL } from '../config/api'
import { MONTH_NAMES, isoToDMY } from '../utils/dailyBytesPublish'
import { monthKeyFor } from '../utils/monthRepair'
import { fetchFresh } from '../utils/freshFetch'

const LANGS = [
  { code: 'hi', label: 'HI' },
  { code: 'ta', label: 'TA' },
  { code: 'ml', label: 'ML' },
]

function todayISO() {
  return new Date().toISOString().split('T')[0]
}

function isLangTranslated(article, lang) {
  return Boolean((article[`title_${lang}`] || '').trim() && (article[`desc_${lang}`] || '').trim())
}

function SheetsTab() {
  const [sheetTabs, setSheetTabs] = useState([])
  const [sheetTabsLoading, setSheetTabsLoading] = useState(true)
  const [sheetTabsError, setSheetTabsError] = useState('')
  const [selectedGid, setSelectedGid] = useState('')

  const [date, setDate] = useState(todayISO)

  // '' when idle, otherwise which button triggered the run — lets each
  // button show its own "Translating…" state while disabling both.
  const [translating, setTranslating] = useState('')
  const [translateError, setTranslateError] = useState('')
  const [translateResult, setTranslateResult] = useState(null)

  async function loadSheetTabs() {
    setSheetTabsError('')
    setSheetTabsLoading(true)
    try {
      const res = await fetch(`${WORKER_URL}/ca-sheet-tabs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sheetId: CA_SHEET_ID }),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || `Request failed (${res.status})`)
      if (!Array.isArray(result.tabs) || result.tabs.length === 0) {
        throw new Error('No tabs found in the sheet.')
      }
      setSheetTabs(result.tabs)
      setSelectedGid(result.tabs[result.tabs.length - 1].gid) // default: last (most recent) tab
    } catch (err) {
      setSheetTabsError(err.message)
    } finally {
      setSheetTabsLoading(false)
    }
  }

  useEffect(() => {
    loadSheetTabs()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedTab = useMemo(() => sheetTabs.find((t) => t.gid === selectedGid), [sheetTabs, selectedGid])

  async function runTranslate(mode) {
    setTranslateError('')
    setTranslateResult(null)

    if (!selectedTab) {
      setTranslateError('Select a tab first.')
      return
    }
    if (mode === 'day' && !date) {
      setTranslateError('Choose a date first.')
      return
    }

    setTranslating(mode)
    try {
      const res = await fetch(`${WORKER_URL}/ca-translate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sheetId: CA_SHEET_ID,
          tabName: selectedTab.name,
          mode,
          date: mode === 'day' ? isoToDMY(date) : undefined,
        }),
      })
      const result = await res.json()
      if (!res.ok || result.error) throw new Error(result.error || `Request failed (${res.status})`)
      setTranslateResult(result)
    } catch (err) {
      setTranslateError(err.message)
    } finally {
      setTranslating('')
    }
  }

  return (
    <>
      <section className="form-card">
        <h3>Select tab</h3>

        <div className="form-grid">
          <label className="field">
            <span>Tab</span>
            <select
              value={selectedGid}
              onChange={(e) => setSelectedGid(e.target.value)}
              disabled={sheetTabsLoading || sheetTabs.length === 0}
            >
              {sheetTabs.map((t) => (
                <option key={t.gid} value={t.gid}>
                  {t.name}
                </option>
              ))}
            </select>
            <span className="field-hint">
              {sheetTabsLoading && 'Loading sheet tabs…'}
              {sheetTabsError && `Couldn't load tabs: ${sheetTabsError}`}
            </span>
          </label>

          <label className="field">
            <span>Date (for "Translate This Date" only)</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>

        {translateError && (
          <div className="alert alert-error" style={{ whiteSpace: 'pre-wrap' }}>
            {translateError}
          </div>
        )}

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => runTranslate('day')}
            disabled={!!translating || sheetTabsLoading}
          >
            {translating === 'day' ? 'Translating…' : 'Translate This Date'}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => runTranslate('tab')}
            disabled={!!translating || sheetTabsLoading}
          >
            {translating === 'tab' ? 'Translating…' : 'Translate Entire Tab (missing only)'}
          </button>
        </div>

        <p className="field-hint">
          Only fills in empty Tamil/Hindi/Malayalam title and description cells for rows with English content —
          writes straight back into the "{selectedTab?.name || '…'}" tab, nothing is downloaded or previewed first.
        </p>
      </section>

      {translateResult && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Result</h3>
          </div>
          <div style={{ padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <p className="field-hint">
              Scanned {translateResult.rowsScanned} row{translateResult.rowsScanned === 1 ? '' : 's'} · filled{' '}
              {translateResult.cellsFilled} cell{translateResult.cellsFilled === 1 ? '' : 's'}.
            </p>
            {translateResult.cellsFilled === 0 ? (
              <div className="alert alert-success">Nothing to translate — every cell in scope is already filled.</div>
            ) : (
              <div className="alert alert-success">
                Hindi: {translateResult.byLanguage.hi} · Tamil: {translateResult.byLanguage.ta} · Malayalam:{' '}
                {translateResult.byLanguage.ml}
              </div>
            )}
          </div>
        </section>
      )}
    </>
  )
}

function buildYearOptions() {
  const current = new Date().getFullYear()
  const years = []
  for (let y = current - 2; y <= current + 1; y++) years.push(y)
  return years
}

const YEARS = buildYearOptions()

function JsonTab() {
  const now = new Date()
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(now.getFullYear())

  const [casData, setCasData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Freshly-generated (not written anywhere) translations from a Retry
  // click, keyed by article id then lang — { [id]: { hi: {title, desc}, ... } }
  const [overrides, setOverrides] = useState({})
  const [retryingId, setRetryingId] = useState(null)
  const [retryErrors, setRetryErrors] = useState({})

  const monthKey = useMemo(() => monthKeyFor(month, year), [month, year])

  async function loadMonth() {
    setError('')
    setLoading(true)
    setCasData(null)
    setOverrides({})
    setRetryErrors({})
    try {
      const res = await fetchFresh(`${CURRENT_AFFAIRS_BASE}/${monthKey}.json`)
      if (!res.ok) throw new Error(`Failed to load ${monthKey}.json (${res.status})`)
      const data = await res.json()
      setCasData(data.cas || [])
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadMonth()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey])

  async function handleRetry(article) {
    setRetryingId(article.id)
    setRetryErrors((prev) => ({ ...prev, [article.id]: null }))

    const missingLangs = LANGS.map((l) => l.code).filter(
      (lang) => !isLangTranslated(article, lang) && !overrides[article.id]?.[lang]
    )

    try {
      const results = {}
      for (const lang of missingLangs) {
        const res = await fetch(`${WORKER_URL}/translate-text`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ texts: [article.title_en, article.desc_en], targetLang: lang }),
        })
        const result = await res.json()
        if (!res.ok || result.error) throw new Error(`${lang.toUpperCase()}: ${result.error || `Request failed (${res.status})`}`)
        results[lang] = { title: result.translations[0], desc: result.translations[1] }
      }
      setOverrides((prev) => ({ ...prev, [article.id]: { ...prev[article.id], ...results } }))
    } catch (err) {
      setRetryErrors((prev) => ({ ...prev, [article.id]: err.message }))
    } finally {
      setRetryingId(null)
    }
  }

  return (
    <>
      <section className="form-card">
        <h3>Select month</h3>
        <div className="form-grid">
          <label className="field">
            <span>Month</span>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTH_NAMES.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Year</span>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        </div>

        {loading && <p className="field-hint">Loading {monthKey}.json…</p>}
        {error && <div className="alert alert-error">{error}</div>}

        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={loadMonth} disabled={loading}>
            Refresh
          </button>
        </div>

        <p className="field-hint">
          Read-only preview — Retry only generates a translation to review here, it doesn't write back to the
          sheet or publish anywhere yet.
        </p>
      </section>

      {casData && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Articles — {MONTH_NAMES[month - 1]} {year} ({casData.length})</h3>
          </div>

          {casData.length === 0 ? (
            <div className="empty-state" style={{ border: 'none', padding: '40px 20px' }}>
              <p>No articles found for {monthKey}.</p>
            </div>
          ) : (
            <div style={{ padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {casData.map((article) => {
                const allTranslated = LANGS.every(
                  (l) => isLangTranslated(article, l.code) || overrides[article.id]?.[l.code]
                )
                return (
                  <div
                    key={article.id}
                    style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                      <div>
                        <strong>{article.title_en}</strong>
                        <div className="field-hint">{article.date}</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => handleRetry(article)}
                        disabled={retryingId === article.id || allTranslated}
                      >
                        {retryingId === article.id ? 'Translating…' : allTranslated ? 'Fully translated' : 'Retry'}
                      </button>
                    </div>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {LANGS.map((l) => {
                        const published = isLangTranslated(article, l.code)
                        const generated = overrides[article.id]?.[l.code]
                        return (
                          <span key={l.code} className="field-hint">
                            {published ? '✅' : generated ? '🆕' : '❌'} {l.label}
                          </span>
                        )
                      })}
                    </div>

                    {retryErrors[article.id] && <div className="alert alert-error">{retryErrors[article.id]}</div>}

                    {LANGS.map((l) => {
                      const generated = overrides[article.id]?.[l.code]
                      if (!generated || isLangTranslated(article, l.code)) return null
                      return (
                        <label key={l.code} className="field">
                          <span>{l.label} (generated, not saved)</span>
                          <textarea className="textarea-mono" rows={3} readOnly value={`${generated.title}\n${generated.desc}`} />
                        </label>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}
    </>
  )
}

function CaTranslateParser() {
  const [subTab, setSubTab] = useState('sheets')

  return (
    <div className="page">
      <section className="welcome-card">
        <h2>CA Translate</h2>
        <p>
          Fills in missing Tamil, Hindi, and Malayalam titles/descriptions — translated from the English content
          with Azure Translator.
        </p>
      </section>

      <div className="button-row" style={{ marginBottom: 16 }}>
        <button
          type="button"
          className={`btn ${subTab === 'sheets' ? 'btn-primary' : 'btn-ghost'}`}
          aria-pressed={subTab === 'sheets'}
          onClick={() => setSubTab('sheets')}
        >
          Sheets
        </button>
        <button
          type="button"
          className={`btn ${subTab === 'json' ? 'btn-primary' : 'btn-ghost'}`}
          aria-pressed={subTab === 'json'}
          onClick={() => setSubTab('json')}
        >
          JSON
        </button>
      </div>

      {subTab === 'sheets' ? <SheetsTab /> : <JsonTab />}
    </div>
  )
}

export default CaTranslateParser
