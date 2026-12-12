import { useEffect, useMemo, useRef, useState } from 'react'
import { CA_ROOT_URL, CA_SHEET_ID, CURRENT_AFFAIRS_BASE, WORKER_URL } from '../config/api'
import { MONTH_NAMES } from '../utils/dailyBytesPublish'
import { monthKeyFor, patchMonthEntry } from '../utils/monthRepair'
import { findFormatIssues, validateCasEntry, validateCaQuestionEntry } from '../utils/monthRepairValidate'
import { buildSheetCsvUrl, parseCaSheet } from '../utils/caSheetParser'
import { buildMonthZipBytes } from '../utils/caPublish'
import { fetchFresh } from '../utils/freshFetch'
import { bytesToBase64 } from '../utils/zip'
import { downloadBlob } from '../utils/download'
import DataCheckAlerts from '../components/DataCheckAlerts'

function buildYearOptions() {
  const current = new Date().getFullYear()
  const years = []
  for (let y = current - 2; y <= current + 1; y++) years.push(y)
  return years
}

const YEARS = buildYearOptions()

function CaRegenerateMonth() {
  const now = new Date()
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(now.getFullYear())

  const [root, setRoot] = useState(null)
  const [rootLoading, setRootLoading] = useState(true)
  const [rootError, setRootError] = useState('')

  const [sheetTabs, setSheetTabs] = useState([])
  const [sheetTabsLoading, setSheetTabsLoading] = useState(true)
  const [sheetTabsError, setSheetTabsError] = useState('')
  const [selectedGid, setSelectedGid] = useState('')

  // { cas, questions, skipped, skippedSamples } — questions is always []
  // here since we're about to regenerate it entirely.
  const [sheetParsed, setSheetParsed] = useState(null)
  const [sheetLoading, setSheetLoading] = useState(false)
  const [sheetError, setSheetError] = useState('')
  const fileInputRef = useRef(null)

  // Per-article generation outcome, keyed by cas id — { status: 'success'|'error', data?, error? }.
  const [articleResults, setArticleResults] = useState({})
  const [generating, setGenerating] = useState(false)
  const [generateProgress, setGenerateProgress] = useState('')
  const [retryingId, setRetryingId] = useState(null)

  const [versionOverride, setVersionOverride] = useState('')
  const [rootText, setRootText] = useState('')
  const [monthText, setMonthText] = useState('')

  const [publishing, setPublishing] = useState(false)
  const [publishResults, setPublishResults] = useState(null)
  const [publishError, setPublishError] = useState('')
  const [purgeStatus, setPurgeStatus] = useState(null)

  const monthKey = useMemo(() => monthKeyFor(month, year), [month, year])

  async function loadRoot() {
    setRootError('')
    setRootLoading(true)
    try {
      const res = await fetchFresh(CA_ROOT_URL)
      if (!res.ok) throw new Error(`Failed to load root.json (${res.status})`)
      setRoot(await res.json())
    } catch (err) {
      setRootError(err.message)
    } finally {
      setRootLoading(false)
    }
  }

  useEffect(() => {
    loadRoot()
  }, [])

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

  const existingEntry = useMemo(() => root?.av_mos?.find((m) => m.month === monthKey), [root, monthKey])

  useEffect(() => {
    setVersionOverride(String((Number(existingEntry?.ver) || 0) + 1))
  }, [existingEntry])

  function applyParsedCsv(csvText) {
    const result = parseCaSheet(csvText, { version: 0, hasHeader: true })
    if (result.cas.length === 0) {
      throw new Error('No valid rows found. Check that dates are in dd-mm-yyyy format.')
    }
    setSheetParsed(result)
  }

  function resetForNewLoad() {
    setSheetError('')
    setSheetParsed(null)
    setArticleResults({})
    setPublishResults(null)
    setPublishError('')
    setPurgeStatus(null)
  }

  async function handleLoadFromSheet() {
    resetForNewLoad()

    if (!selectedGid) {
      setSheetError('No tab selected.')
      return
    }

    const tab = sheetTabs.find((t) => t.gid === selectedGid)
    setSheetLoading(true)
    try {
      const url = buildSheetCsvUrl(CA_SHEET_ID, selectedGid)
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) {
        throw new Error(
          `Failed to fetch the "${tab?.name || selectedGid}" tab (${res.status}). Make sure the sheet is shared ` +
            'as "Anyone with the link can view", or use Upload CSV instead.'
        )
      }
      applyParsedCsv(await res.text())
    } catch (err) {
      setSheetError(err.message)
    } finally {
      setSheetLoading(false)
    }
  }

  function handleUploadCsv(e) {
    const file = e.target.files?.[0]
    if (!file) return
    resetForNewLoad()
    setSheetLoading(true)

    const reader = new FileReader()
    reader.onload = () => {
      try {
        applyParsedCsv(String(reader.result))
      } catch (err) {
        setSheetError(err.message)
      } finally {
        setSheetLoading(false)
      }
    }
    reader.onerror = () => {
      setSheetError('Failed to read the file.')
      setSheetLoading(false)
    }
    reader.readAsText(file)

    e.target.value = '' // allow re-selecting the same file name later
  }

  async function generateQuestionsForArticle(article) {
    const res = await fetch(`${WORKER_URL}/generate-ca-questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cas: [{ title_en: article.title_en, desc_en: article.desc_en, category: article.category, date: article.date }],
      }),
    })
    const result = await res.json()
    if (!res.ok || result.error) throw new Error(result.error || `Request failed (${res.status})`)
    if (!Array.isArray(result.data) || result.data.length !== 2) {
      throw new Error(`Expected 2 questions, got ${result.data?.length ?? 0}.`)
    }
    return result.data
  }

  async function handleGenerateAll() {
    if (!sheetParsed) return
    setPublishResults(null)
    setPublishError('')
    setPurgeStatus(null)
    setGenerating(true)
    try {
      const results = {}
      const articles = sheetParsed.cas
      for (let i = 0; i < articles.length; i++) {
        const article = articles[i]
        setGenerateProgress(`Generating ${i + 1} of ${articles.length}…`)
        try {
          const data = await generateQuestionsForArticle(article)
          results[article.id] = { status: 'success', data }
        } catch (err) {
          results[article.id] = { status: 'error', error: err.message }
        }
      }
      setArticleResults(results)
    } finally {
      setGenerating(false)
      setGenerateProgress('')
    }
  }

  async function handleRetryArticle(article) {
    setRetryingId(article.id)
    try {
      const data = await generateQuestionsForArticle(article)
      setArticleResults((prev) => ({ ...prev, [article.id]: { status: 'success', data } }))
    } catch (err) {
      setArticleResults((prev) => ({ ...prev, [article.id]: { status: 'error', error: err.message } }))
    } finally {
      setRetryingId(null)
    }
  }

  async function handleRetryFailed() {
    if (!sheetParsed) return
    const failedArticles = sheetParsed.cas.filter((a) => articleResults[a.id]?.status === 'error')
    if (failedArticles.length === 0) return

    setGenerating(true)
    try {
      const results = { ...articleResults }
      for (let i = 0; i < failedArticles.length; i++) {
        const article = failedArticles[i]
        setGenerateProgress(`Retrying ${i + 1} of ${failedArticles.length}…`)
        try {
          const data = await generateQuestionsForArticle(article)
          results[article.id] = { status: 'success', data }
        } catch (err) {
          results[article.id] = { status: 'error', error: err.message }
        }
      }
      setArticleResults(results)
    } finally {
      setGenerating(false)
      setGenerateProgress('')
    }
  }

  const allSucceeded = Boolean(
    sheetParsed && sheetParsed.cas.length > 0 && sheetParsed.cas.every((a) => articleResults[a.id]?.status === 'success')
  )
  const anyAttempted = Object.keys(articleResults).length > 0
  const failedCount = sheetParsed
    ? sheetParsed.cas.filter((a) => articleResults[a.id]?.status === 'error').length
    : 0

  // Recomputed live from root/sheetParsed/articleResults/the edited version —
  // only once every article has a successful generation, mirroring the
  // Month Repair screens' reactive-preview pattern.
  const preview = useMemo(() => {
    if (!root || !sheetParsed || !allSucceeded || !versionOverride.trim()) return null

    const ver = versionOverride.trim()
    const contentVer = Number(ver) * 1000
    const restampedCas = sheetParsed.cas.map((c) => ({ ...c, ver: contentVer }))

    const questions = []
    const seqByDate = {}
    for (const article of sheetParsed.cas) {
      const dateDigits = article.date.replace(/-/g, '')
      seqByDate[article.date] = seqByDate[article.date] || 0
      for (const q of articleResults[article.id].data) {
        seqByDate[article.date] += 1
        questions.push({ qid: Number(`${dateDigits}${seqByDate[article.date]}`), ...q })
      }
    }

    const monthJson = { cas: restampedCas, questions }
    const desc = `${restampedCas.length} Current Affairs, ${questions.length} Questions`

    const { root: patchedRoot } = patchMonthEntry(root, {
      arrayKey: 'av_mos',
      monthKey,
      desc,
      ver,
      buildNewEntry: () => ({
        title: `${MONTH_NAMES[month - 1]} Current Affairs`,
        desc,
        url: `${CURRENT_AFFAIRS_BASE}/${monthKey}.json`,
        zip_url: `${CURRENT_AFFAIRS_BASE}/${monthKey}.zip`,
        status: false,
        month: monthKey,
      }),
    })

    return {
      rootText: JSON.stringify(patchedRoot, null, 2),
      monthText: JSON.stringify(monthJson, null, 2),
    }
  }, [root, sheetParsed, allSucceeded, versionOverride, monthKey, month, articleResults])

  useEffect(() => {
    if (preview) {
      setRootText(preview.rootText)
      setMonthText(preview.monthText)
    }
  }, [preview])

  const formatIssues = useMemo(() => {
    if (!preview) return []
    try {
      const parsed = JSON.parse(monthText)
      return [
        ...findFormatIssues(parsed.cas || [], 'id', validateCasEntry),
        ...findFormatIssues(parsed.questions || [], 'qid', validateCaQuestionEntry),
      ]
    } catch {
      return []
    }
  }, [preview, monthText])

  function handleDownloadMonth() {
    if (!monthText || !monthKey) return
    downloadBlob(monthText, `${monthKey}.json`, 'application/json')
  }

  async function handlePublish() {
    setPublishError('')
    setPublishResults(null)
    setPurgeStatus(null)

    let nextRoot
    let nextMonthJson
    try {
      nextRoot = JSON.parse(rootText)
      nextMonthJson = JSON.parse(monthText)
    } catch (err) {
      setPublishError(`Invalid JSON: ${err.message}`)
      return
    }

    setPublishing(true)
    try {
      const monthZipBytes = buildMonthZipBytes(nextMonthJson, monthKey)
      const files = [
        { key: 'CurrentAffairs/root.json', contentType: 'application/json', body: JSON.stringify(nextRoot) },
        {
          key: `CurrentAffairs/${monthKey}.json`,
          contentType: 'application/json',
          body: JSON.stringify(nextMonthJson),
        },
        {
          key: `CurrentAffairs/${monthKey}.zip`,
          contentType: 'application/zip',
          bodyBase64: bytesToBase64(monthZipBytes),
        },
      ]

      const res = await fetch(`${WORKER_URL}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files }),
      })
      const result = await res.json()
      setPublishResults(result.results)

      if (result.results?.every((r) => r.success)) {
        setRoot(nextRoot)

        try {
          const purgeRes = await fetch(`${WORKER_URL}/purge-cdn`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: files.map((f) => f.key) }),
          })
          const purgeResult = await purgeRes.json()
          setPurgeStatus(
            purgeRes.ok && purgeResult.success
              ? { success: true }
              : { success: false, error: purgeResult.error || `Request failed (${purgeRes.status})` }
          )
        } catch (err) {
          setPurgeStatus({ success: false, error: err.message })
        }
      }
    } catch (err) {
      setPublishError(`Publish failed: ${err.message}`)
    } finally {
      setPublishing(false)
    }
  }

  return (
    <div className="page">
      <section className="welcome-card">
        <h2>CA Regenerate Month</h2>
        <p>
          Rebuilds an entire month's cas + questions from scratch straight from the content sheet (now including
          Malayalam) — regenerates every article's quiz questions with Gemini (also in Malayalam) and republishes
          the whole month, replacing what's currently live.
        </p>
      </section>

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

        {rootLoading && <p className="field-hint">Loading root.json…</p>}
        {rootError && <div className="alert alert-error">{rootError}</div>}
        {root && !rootLoading && (
          <p className="field-hint">
            Current av_mos entry for {monthKey}: {existingEntry ? `${existingEntry.desc} (v${existingEntry.ver})` : 'none yet'}
          </p>
        )}

        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={loadRoot} disabled={rootLoading}>
            Refresh root.json
          </button>
        </div>
      </section>

      <section className="form-card">
        <h3>Load articles from the sheet</h3>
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
        </div>

        {sheetError && <div className="alert alert-error" style={{ whiteSpace: 'pre-wrap' }}>{sheetError}</div>}
        {sheetLoading && <p className="field-hint">Loading…</p>}

        <div className="form-actions">
          <button type="button" className="btn btn-primary" onClick={handleLoadFromSheet} disabled={sheetLoading || sheetTabsLoading}>
            Load from Sheet
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => fileInputRef.current?.click()} disabled={sheetLoading}>
            Upload CSV instead
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="text/csv,.csv"
            onChange={handleUploadCsv}
            style={{ display: 'none' }}
          />
        </div>
        <p className="field-hint">
          "Upload CSV instead" is a fallback for when the live sheet fetch fails — export the selected tab as CSV
          from Google Sheets (File → Download → .csv) and upload it here; it's parsed exactly the same way.
        </p>
      </section>

      {sheetParsed && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Articles ({sheetParsed.cas.length})</h3>
            <div className="result-actions">
              <button type="button" className="btn btn-primary" onClick={handleGenerateAll} disabled={generating || retryingId !== null}>
                {generating ? generateProgress || 'Generating…' : 'Generate Questions for All Articles'}
              </button>
              {failedCount > 0 && (
                <button type="button" className="btn btn-ghost" onClick={handleRetryFailed} disabled={generating || retryingId !== null}>
                  {generating ? generateProgress || 'Retrying…' : `Retry Failed (${failedCount})`}
                </button>
              )}
            </div>
          </div>

          {sheetParsed.skipped > 0 && (
            <div className="alert alert-warning" style={{ margin: '0 20px 16px' }}>
              Skipped {sheetParsed.skipped} row{sheetParsed.skipped === 1 ? '' : 's'} with a missing or malformed date.
            </div>
          )}

          {anyAttempted && failedCount > 0 && (
            <p className="field-hint" style={{ padding: '0 20px 12px' }}>
              {failedCount} article{failedCount === 1 ? '' : 's'} failed — retry just those below, the month JSON
              will build automatically once every article has succeeded.
            </p>
          )}

          <ul style={{ listStyle: 'none', margin: 0, padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {sheetParsed.cas.map((article) => {
              const result = articleResults[article.id]
              return (
                <li key={article.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontSize: 13 }}>
                      {!result ? '⬜' : result.status === 'success' ? '✅' : '❌'} {article.title_en}{' '}
                      <span className="field-hint">({article.date})</span>
                    </span>
                    {result?.status === 'error' && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => handleRetryArticle(article)}
                        disabled={generating || retryingId !== null}
                      >
                        {retryingId === article.id ? 'Retrying…' : 'Retry'}
                      </button>
                    )}
                  </div>
                  {result?.status === 'error' && (
                    <span className="field-hint" style={{ color: '#d64545' }}>{result.error}</span>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {preview && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Data checks</h3>
          </div>
          <div style={{ padding: '0 20px 20px' }}>
            <DataCheckAlerts conflicts={[]} formatIssues={formatIssues} />
          </div>
        </section>
      )}

      {allSucceeded && (
        <section className="form-card">
          <h3>Month version</h3>
          <div className="form-grid">
            <label className="field">
              <span>Month version (av_mos ver)</span>
              <input type="text" value={versionOverride} onChange={(e) => setVersionOverride(e.target.value)} />
              <span className="field-hint">
                {existingEntry ? `Currently ${existingEntry.ver}` : 'No existing entry — will be created'} — the
                preview below updates automatically as you change this.
              </span>
            </label>
          </div>
        </section>
      )}

      {preview && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Review before publish</h3>
            <div className="result-actions">
              <button type="button" className="btn btn-ghost" onClick={handleDownloadMonth}>
                Download Month JSON
              </button>
              <button type="button" className="btn btn-primary" onClick={handlePublish} disabled={publishing}>
                {publishing ? 'Publishing…' : 'Publish to Spaces'}
              </button>
            </div>
          </div>

          {publishError && (
            <div className="alert alert-error" style={{ margin: '0 20px 16px' }}>
              {publishError}
            </div>
          )}

          {publishResults && (
            <div style={{ padding: '0 20px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {publishResults.map((r) => (
                <div key={r.key} className={`alert ${r.success ? 'alert-success' : 'alert-error'}`}>
                  {r.key} — {r.success ? 'uploaded' : r.error}
                </div>
              ))}
              {purgeStatus && (
                <div className={`alert ${purgeStatus.success ? 'alert-success' : 'alert-error'}`}>
                  CDN cache purge — {purgeStatus.success ? 'succeeded' : purgeStatus.error}
                </div>
              )}
            </div>
          )}

          <div style={{ padding: '0 20px' }}>
            <label className="field">
              <span>root.json (editable)</span>
              <textarea className="textarea-mono" rows={12} value={rootText} onChange={(e) => setRootText(e.target.value)} />
            </label>
          </div>
          <div style={{ padding: '16px 20px 20px' }}>
            <label className="field">
              <span>{monthKey}.json (editable)</span>
              <textarea className="textarea-mono" rows={16} value={monthText} onChange={(e) => setMonthText(e.target.value)} />
            </label>
          </div>
        </section>
      )}
    </div>
  )
}

export default CaRegenerateMonth
