import { useEffect, useMemo, useState } from 'react'
import { CA_GAME_BASE, CA_GAME_QB_ROOT_URL, CURRENT_AFFAIRS_BASE, WORKER_URL } from '../config/api'
import { MONTH_NAMES } from '../utils/dailyBytesPublish'
import { daysInMonth, dmyForDay, monthKeyFor, patchMonthEntry } from '../utils/monthRepair'
import { findFormatIssues, validateQbQuestionEntry } from '../utils/monthRepairValidate'
import { fetchFresh } from '../utils/freshFetch'
import { downloadBlob } from '../utils/download'
import { bytesToBase64, createZip } from '../utils/zip'
import DataCheckAlerts from '../components/DataCheckAlerts'

function buildYearOptions() {
  const current = new Date().getFullYear()
  const years = []
  for (let y = current - 2; y <= current + 1; y++) years.push(y)
  return years
}

const YEARS = buildYearOptions()

function CaQbRegenerateMonth() {
  const now = new Date()
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(now.getFullYear())

  const [root, setRoot] = useState(null)
  const [rootLoading, setRootLoading] = useState(true)
  const [rootError, setRootError] = useState('')

  // Flattened across every day in the month that has a published cas entry —
  // { key, date, title_en, desc_en, category } — fetched straight from
  // CurrentAffairs/{date}.json (the same source CA QB Parser reads day by
  // day), not the Sheet, since CA QB only ever needed the already-published
  // English title/desc as its Gemini prompt input.
  const [articles, setArticles] = useState(null)
  const [daysWithContent, setDaysWithContent] = useState(0)
  const [loadingMonth, setLoadingMonth] = useState(false)
  const [loadError, setLoadError] = useState('')

  // Per-article generation outcome, keyed by article.key — { status, data?, error? }.
  const [articleResults, setArticleResults] = useState({})
  const [generating, setGenerating] = useState(false)
  const [generateProgress, setGenerateProgress] = useState('')
  const [retryingKey, setRetryingKey] = useState(null)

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
      const res = await fetchFresh(CA_GAME_QB_ROOT_URL)
      if (!res.ok) throw new Error(`Failed to load gameRoot.json (${res.status})`)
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

  const existingEntry = useMemo(() => root?.downloads?.find((d) => d.month === monthKey), [root, monthKey])

  useEffect(() => {
    setVersionOverride(String((Number(existingEntry?.ver) || 0) + 1))
  }, [existingEntry])

  async function handleLoadMonth() {
    setLoadError('')
    setArticles(null)
    setArticleResults({})
    setPublishResults(null)
    setPublishError('')
    setPurgeStatus(null)
    setLoadingMonth(true)

    try {
      const total = daysInMonth(month, year)
      const flat = []
      let withContent = 0

      for (let d = 1; d <= total; d++) {
        const dateDMY = dmyForDay(d, month, year)
        const res = await fetchFresh(`${CURRENT_AFFAIRS_BASE}/${dateDMY}.json`)
        if (res.ok) {
          const data = await res.json()
          const cas = Array.isArray(data.cas) ? data.cas : []
          if (cas.length > 0) withContent += 1
          for (const article of cas) {
            flat.push({
              key: `${dateDMY}-${article.id}`,
              date: dateDMY,
              title_en: article.title_en,
              desc_en: article.desc_en,
              category: article.category,
            })
          }
        } else if (res.status !== 404 && res.status !== 403) {
          // Spaces returns 403 (not 404) for a GET on a key that was never
          // written — either status just means this one day has no CA
          // published, not a real failure, so keep scanning other days.
          throw new Error(`Failed to load ${dateDMY}.json (${res.status})`)
        }
      }

      if (flat.length === 0) {
        throw new Error(`No Current Affairs articles found for any day in ${monthKey}.`)
      }

      setArticles(flat)
      setDaysWithContent(withContent)
    } catch (err) {
      setLoadError(err.message)
    } finally {
      setLoadingMonth(false)
    }
  }

  async function generateQbForArticle(article) {
    const res = await fetch(`${WORKER_URL}/generate-ca-qb`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: article.title_en, text: article.desc_en }),
    })
    const result = await res.json()
    if (!res.ok || result.error) throw new Error(result.error || `Request failed (${res.status})`)
    if (!Array.isArray(result.data) || result.data.length === 0) {
      throw new Error('Gemini returned no questions.')
    }
    return result.data
  }

  async function handleGenerateAll() {
    if (!articles) return
    setArticleResults({})
    setPublishResults(null)
    setPublishError('')
    setPurgeStatus(null)
    setGenerating(true)
    try {
      // Every article is attempted even if an earlier one fails, so one bad
      // generation doesn't throw away work already done on the rest of the
      // month — failures surface as a per-article Retry button instead.
      const results = {}
      for (let i = 0; i < articles.length; i++) {
        const article = articles[i]
        setGenerateProgress(`Generating ${i + 1} of ${articles.length}: ${article.title_en}`)
        try {
          const data = await generateQbForArticle(article)
          results[article.key] = { status: 'success', data }
        } catch (err) {
          results[article.key] = { status: 'error', error: err.message }
        }
      }
      setArticleResults(results)
    } finally {
      setGenerating(false)
      setGenerateProgress('')
    }
  }

  async function handleRetryArticle(article) {
    setRetryingKey(article.key)
    try {
      const data = await generateQbForArticle(article)
      setArticleResults((prev) => ({ ...prev, [article.key]: { status: 'success', data } }))
    } catch (err) {
      setArticleResults((prev) => ({ ...prev, [article.key]: { status: 'error', error: err.message } }))
    } finally {
      setRetryingKey(null)
    }
  }

  async function handleRetryFailed() {
    if (!articles) return
    const failedArticles = articles.filter((a) => articleResults[a.key]?.status === 'error')
    if (failedArticles.length === 0) return

    setGenerating(true)
    try {
      const results = { ...articleResults }
      for (let i = 0; i < failedArticles.length; i++) {
        const article = failedArticles[i]
        setGenerateProgress(`Retrying ${i + 1} of ${failedArticles.length}…`)
        try {
          const data = await generateQbForArticle(article)
          results[article.key] = { status: 'success', data }
        } catch (err) {
          results[article.key] = { status: 'error', error: err.message }
        }
      }
      setArticleResults(results)
    } finally {
      setGenerating(false)
      setGenerateProgress('')
    }
  }

  const allSucceeded = Boolean(
    articles && articles.length > 0 && articles.every((a) => articleResults[a.key]?.status === 'success')
  )
  const anyAttempted = Object.keys(articleResults).length > 0
  const failedCount = articles ? articles.filter((a) => articleResults[a.key]?.status === 'error').length : 0

  // Recomputed live from root/articles/articleResults/the edited version —
  // only once every article has a successful generation, mirroring the
  // Month Repair screens' reactive-preview pattern. qid is stamped per date
  // (date digits + a running sequence that resets for each new date), the
  // same convention CA QB Parser uses for a single day.
  const preview = useMemo(() => {
    if (!root || !articles || !allSucceeded || !versionOverride.trim()) return null

    const ver = versionOverride.trim()
    const seqByDate = {}
    const monthQuestions = []
    for (const article of articles) {
      const dateDigits = article.date.replace(/-/g, '')
      seqByDate[article.date] = seqByDate[article.date] || 0
      for (const q of articleResults[article.key].data) {
        seqByDate[article.date] += 1
        monthQuestions.push({ qid: String(`${dateDigits}${seqByDate[article.date]}`), ...q })
      }
    }

    const desc = `${monthQuestions.length} questions`
    const { root: patchedRoot } = patchMonthEntry(root, {
      arrayKey: 'downloads',
      monthKey,
      desc,
      ver,
      buildNewEntry: () => ({
        title: `${MONTH_NAMES[month - 1]} Monthly Game`,
        desc,
        zip_url: `${CA_GAME_BASE}/${monthKey}.zip`,
        status: false,
        month: monthKey,
        type: 'MONTHLY',
      }),
    })

    return {
      rootText: JSON.stringify(patchedRoot, null, 2),
      monthText: JSON.stringify(monthQuestions, null, 2),
    }
  }, [root, articles, allSucceeded, versionOverride, monthKey, month, articleResults])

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
      return findFormatIssues(Array.isArray(parsed) ? parsed : [], 'qid', validateQbQuestionEntry)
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
    let nextQuestions
    try {
      nextRoot = JSON.parse(rootText)
      nextQuestions = JSON.parse(monthText)
      if (!Array.isArray(nextQuestions)) throw new Error('Month JSON must be an array.')
    } catch (err) {
      setPublishError(`Invalid JSON: ${err.message}`)
      return
    }

    setPublishing(true)
    try {
      const monthZipBytes = createZip([
        { name: `${monthKey}.json`, data: new TextEncoder().encode(JSON.stringify(nextQuestions)) },
      ])
      const files = [
        { key: 'Cagame/gameRoot.json', contentType: 'application/json', body: JSON.stringify(nextRoot) },
        {
          key: `Cagame/${monthKey}.zip`,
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
        <h2>CA QB Regenerate Month</h2>
        <p>
          Rebuilds an entire month's question bank from scratch, straight from each day's already-published
          Current Affairs articles — regenerates every article's exam questions with Gemini (now including
          Malayalam) and republishes the whole month, replacing what's currently live.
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

        {rootLoading && <p className="field-hint">Loading gameRoot.json…</p>}
        {rootError && <div className="alert alert-error">{rootError}</div>}
        {root && !rootLoading && (
          <p className="field-hint">
            Current downloads entry for {monthKey}: {existingEntry ? `${existingEntry.desc} (v${existingEntry.ver})` : 'none yet'}
          </p>
        )}

        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={loadRoot} disabled={rootLoading}>
            Refresh gameRoot.json
          </button>
        </div>
      </section>

      <section className="form-card">
        <h3>Load articles</h3>
        <p className="field-hint">
          Scans every day in {monthKey} and reads CurrentAffairs/&#123;date&#125;.json for each one that has
          content.
        </p>

        {loadError && <div className="alert alert-error">{loadError}</div>}
        {loadingMonth && <p className="field-hint">Scanning {monthKey}…</p>}

        <div className="form-actions">
          <button type="button" className="btn btn-primary" onClick={handleLoadMonth} disabled={loadingMonth}>
            {loadingMonth ? 'Loading…' : 'Load Month Articles'}
          </button>
        </div>
      </section>

      {articles && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>
              Articles ({articles.length} across {daysWithContent} day{daysWithContent === 1 ? '' : 's'})
            </h3>
            <div className="result-actions">
              <button type="button" className="btn btn-primary" onClick={handleGenerateAll} disabled={generating || retryingKey !== null}>
                {generating ? generateProgress || 'Generating…' : 'Generate QB for All Articles'}
              </button>
              {failedCount > 0 && (
                <button type="button" className="btn btn-ghost" onClick={handleRetryFailed} disabled={generating || retryingKey !== null}>
                  {generating ? generateProgress || 'Retrying…' : `Retry Failed (${failedCount})`}
                </button>
              )}
            </div>
          </div>

          {anyAttempted && failedCount > 0 && (
            <p className="field-hint" style={{ padding: '0 20px 12px' }}>
              {failedCount} article{failedCount === 1 ? '' : 's'} failed — retry just those below, the month JSON
              will build automatically once every article has succeeded.
            </p>
          )}

          <ul style={{ listStyle: 'none', margin: 0, padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 400, overflowY: 'auto' }}>
            {articles.map((article) => {
              const result = articleResults[article.key]
              return (
                <li key={article.key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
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
                        disabled={generating || retryingKey !== null}
                      >
                        {retryingKey === article.key ? 'Retrying…' : 'Retry'}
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
              <span>Month version (downloads ver)</span>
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
              <span>gameRoot.json (editable)</span>
              <textarea className="textarea-mono" rows={12} value={rootText} onChange={(e) => setRootText(e.target.value)} />
            </label>
          </div>
          <div style={{ padding: '16px 20px 20px' }}>
            <label className="field">
              <span>{monthKey}.json (editable — zipped as {monthKey}.zip on publish)</span>
              <textarea className="textarea-mono" rows={16} value={monthText} onChange={(e) => setMonthText(e.target.value)} />
            </label>
          </div>
        </section>
      )}
    </div>
  )
}

export default CaQbRegenerateMonth
