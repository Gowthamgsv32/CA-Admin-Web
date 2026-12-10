import { useEffect, useMemo, useState } from 'react'
import {
  CA_GAME_BASE,
  CA_GAME_ROOT_URL,
  CA_ROOT_URL,
  CA_SHEET_ID,
  CURRENT_AFFAIRS_BASE,
  ROOT_URL,
  VER_FILE_URL,
  WORKER_URL,
} from '../config/api'
import { downloadBlob } from '../utils/download'
import { fetchFresh } from '../utils/freshFetch'
import { createZip, bytesToBase64, extractFirstFileFromZip } from '../utils/zip'
import { isoToDMY, mergeMonthJson, monthKeyFromDMY } from '../utils/dailyBytesPublish'
import { buildSheetCsvUrl, parseCaSheet } from '../utils/caSheetParser'
import { buildNextCaGameRoot, buildNextCaRoot, buildMonthZipBytes } from '../utils/caPublish'

function todayISO() {
  return new Date().toISOString().split('T')[0]
}

function dmyToISO(dmy) {
  const [d, m, y] = dmy.split('-')
  return `${y}-${m}-${d}`
}

function CAParser() {
  const [currentRoot, setCurrentRoot] = useState(null)
  const [currentVerFile, setCurrentVerFile] = useState(null)
  const [loadingCurrent, setLoadingCurrent] = useState(true)
  const [currentError, setCurrentError] = useState('')

  const [sheetTabs, setSheetTabs] = useState([])
  const [sheetTabsLoading, setSheetTabsLoading] = useState(true)
  const [sheetTabsError, setSheetTabsError] = useState('')
  const [selectedGid, setSelectedGid] = useState('')
  const [sheetHasHeader, setSheetHasHeader] = useState(true)
  const [sheetVersion, setSheetVersion] = useState('')
  const [sheetLoading, setSheetLoading] = useState(false)
  const [sheetError, setSheetError] = useState('')
  const [sheetParsed, setSheetParsed] = useState(null)
  const [sheetShowJson, setSheetShowJson] = useState(false)

  const [caRoot, setCaRoot] = useState(null)
  const [caRootLoading, setCaRootLoading] = useState(false)
  const [caRootError, setCaRootError] = useState('')
  const [genDate, setGenDate] = useState(() => isoToDMY(todayISO()))

  const [remoteMonthQuestions, setRemoteMonthQuestions] = useState(null)
  const [remoteMonthLoading, setRemoteMonthLoading] = useState(false)
  const [remoteMonthError, setRemoteMonthError] = useState('')

  const [generatedQuestions, setGeneratedQuestions] = useState([])
  const [questionsLoading, setQuestionsLoading] = useState(false)
  const [questionsProgress, setQuestionsProgress] = useState('')
  const [questionsError, setQuestionsError] = useState('')
  // Per-article generation outcome, keyed by cas id — { status: 'success'|'error', data?, error? }.
  // Lets one article's failure be retried on its own instead of re-running
  // the whole day's batch (which also meant re-spending Gemini quota on
  // articles that had already succeeded).
  const [articleResults, setArticleResults] = useState({})
  const [retryingId, setRetryingId] = useState(null)

  const [publishingCa, setPublishingCa] = useState(false)
  const [publishCaError, setPublishCaError] = useState('')
  const [publishCaResults, setPublishCaResults] = useState(null)
  const [purgeStatus, setPurgeStatus] = useState(null)

  const [caGameRoot, setCaGameRoot] = useState(null)
  const [caGameRootLoading, setCaGameRootLoading] = useState(false)
  const [caGameRootError, setCaGameRootError] = useState('')

  const [caGameMonthJson, setCaGameMonthJson] = useState(null)
  const [caGameMonthLoading, setCaGameMonthLoading] = useState(false)
  const [caGameMonthError, setCaGameMonthError] = useState('')

  const [publishingCaGame, setPublishingCaGame] = useState(false)
  const [publishCaGameError, setPublishCaGameError] = useState('')
  const [publishCaGameResults, setPublishCaGameResults] = useState(null)
  const [purgeCaGameStatus, setPurgeCaGameStatus] = useState(null)

  async function loadCurrentState() {
    setLoadingCurrent(true)
    setCurrentError('')
    try {
      const [rootRes, verRes] = await Promise.all([
        fetchFresh(ROOT_URL),
        fetchFresh(VER_FILE_URL),
      ])
      if (!rootRes.ok) throw new Error(`Failed to load root.json (${rootRes.status})`)
      if (!verRes.ok) throw new Error(`Failed to load ver.json (${verRes.status})`)
      setCurrentRoot(await rootRes.json())
      setCurrentVerFile(await verRes.json())
    } catch (err) {
      setCurrentError(err.message)
    } finally {
      setLoadingCurrent(false)
    }
  }

  useEffect(() => {
    loadCurrentState()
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

  async function handleFetchSheet() {
    setSheetError('')
    setSheetParsed(null)

    if (!selectedGid) {
      setSheetError('No tab selected.')
      return
    }

    setSheetLoading(true)
    try {
      const url = buildSheetCsvUrl(CA_SHEET_ID, selectedGid)
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) {
        throw new Error(
          `Failed to fetch the selected tab (${res.status}). Make sure the sheet is shared as ` +
            '"Anyone with the link can view".'
        )
      }
      const csvText = await res.text()
      const result = parseCaSheet(csvText, { version: Number(sheetVersion) || 0, hasHeader: sheetHasHeader })
      if (result.cas.length === 0) {
        throw new Error('No valid rows found. Check that dates are in dd-mm-yyyy format.')
      }
      setSheetParsed(result)
    } catch (err) {
      setSheetError(err.message)
    } finally {
      setSheetLoading(false)
    }
  }

  function handleDownloadSheetJson() {
    if (!sheetParsed) return
    const tabName = sheetTabs.find((t) => t.gid === selectedGid)?.name || 'ca'
    const json = JSON.stringify({ cas: sheetParsed.cas, questions: sheetParsed.questions }, null, 2)
    downloadBlob(json, `${tabName}.json`, 'application/json')
  }

  async function handleLoadCaRoot() {
    setCaRootError('')
    setCaRootLoading(true)
    try {
      const res = await fetchFresh(CA_ROOT_URL)
      if (!res.ok) throw new Error(`Failed to load root.json (${res.status})`)
      setCaRoot(await res.json())
    } catch (err) {
      setCaRootError(err.message)
    } finally {
      setCaRootLoading(false)
    }
  }

  useEffect(() => {
    handleLoadCaRoot()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The month json url/key is always derived from whichever date is picked —
  // pick a different date and everything below (existing question count,
  // month file fetched, root av_mos entry updated) follows automatically.
  const genMonthKey = useMemo(() => (genDate ? monthKeyFromDMY(genDate) : ''), [genDate])

  // The av_mos entry for the month actually being generated — not just
  // av_mos[0] (the most recently *published* month), which is a different
  // entry whenever generating for a month that hasn't been published yet.
  const sheetVersionMonthEntry = useMemo(
    () => caRoot?.av_mos?.find((m) => m.month === genMonthKey) || null,
    [caRoot, genMonthKey]
  )

  // The sheet stamps each cas row with a "ver" (used for client-side cache
  // busting), scoped to the month being generated: continues from that
  // month's own av_mos entry when one already exists, or starts fresh at
  // 1000 when it doesn't (a new month) — e.g. existing ver "10" -> next ver
  // 11 -> stamp 11000; no existing entry -> next ver 1 -> stamp 1000.
  useEffect(() => {
    if (!caRoot || !genMonthKey) return
    const nextMonthVer = (Number(sheetVersionMonthEntry?.ver) || 0) + 1
    setSheetVersion(String(nextMonthVer * 1000))
  }, [caRoot, genMonthKey, sheetVersionMonthEntry])

  const dayJsonPreview = useMemo(() => {
    if (!sheetParsed || !genDate) return null
    return { cas: sheetParsed.cas.filter((c) => c.date === genDate), questions: generatedQuestions }
  }, [sheetParsed, genDate, generatedQuestions])

  const monthJsonPreview = useMemo(() => {
    if (!sheetParsed) return null
    return { cas: sheetParsed.cas, questions: [...(remoteMonthQuestions || []), ...generatedQuestions] }
  }, [sheetParsed, remoteMonthQuestions, generatedQuestions])

  // A newly generated batch only makes sense for the date/month it was
  // generated for — switching either invalidates it and re-fetches the
  // existing month's questions so qid numbering starts from the right place.
  useEffect(() => {
    setGeneratedQuestions([])
    setArticleResults({})
  }, [genDate])

  useEffect(() => {
    if (!genMonthKey) return
    setRemoteMonthError('')
    setRemoteMonthLoading(true)
    fetchFresh(`${CURRENT_AFFAIRS_BASE}/${genMonthKey}.json`)
      .then((res) => {
        if (!res.ok) {
          if (res.status === 404 || res.status === 403) return { questions: [] }
          throw new Error(`Failed to load ${genMonthKey}.json (${res.status})`)
        }
        return res.json()
      })
      .then((data) => setRemoteMonthQuestions(Array.isArray(data.questions) ? data.questions : []))
      .catch((err) => {
        setRemoteMonthError(err.message)
        setRemoteMonthQuestions([])
      })
      .finally(() => setRemoteMonthLoading(false))
  }, [genMonthKey])

  async function handleLoadCaGameRoot() {
    setCaGameRootError('')
    setCaGameRootLoading(true)
    try {
      const res = await fetchFresh(CA_GAME_ROOT_URL)
      if (!res.ok) throw new Error(`Failed to load root.json (${res.status})`)
      setCaGameRoot(await res.json())
    } catch (err) {
      setCaGameRootError(err.message)
    } finally {
      setCaGameRootLoading(false)
    }
  }

  useEffect(() => {
    handleLoadCaGameRoot()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Cagame's month file is a zip, not raw JSON — download it, pull the JSON
  // back out, and use that as the base to merge this day's cas/questions into.
  useEffect(() => {
    if (!genMonthKey) return
    setCaGameMonthError('')
    setCaGameMonthLoading(true)
    fetchFresh(`${CA_GAME_BASE}/${genMonthKey}.zip`)
      .then(async (res) => {
        if (!res.ok) {
          if (res.status === 404 || res.status === 403) return { cas: [], questions: [] }
          throw new Error(`Failed to load ${genMonthKey}.zip (${res.status})`)
        }
        const buffer = new Uint8Array(await res.arrayBuffer())
        const jsonBytes = extractFirstFileFromZip(buffer)
        return JSON.parse(new TextDecoder().decode(jsonBytes))
      })
      .then((data) => setCaGameMonthJson({ cas: data.cas || [], questions: data.questions || [] }))
      .catch((err) => {
        setCaGameMonthError(err.message)
        setCaGameMonthJson({ cas: [], questions: [] })
      })
      .finally(() => setCaGameMonthLoading(false))
  }, [genMonthKey])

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

  // Flattens every article's 2 questions (in dayJsonPreview.cas order, so
  // the result is identical regardless of which articles needed a retry)
  // and stamps qid sequentially, continuing from whatever's already
  // published this month.
  function buildGeneratedQuestionsFrom(results) {
    const dateDigits = genDate.replace(/-/g, '')
    const startSeq = (remoteMonthQuestions?.length || 0) + 1
    const flat = dayJsonPreview.cas.flatMap((article) => results[article.id].data)
    return flat.map((q, i) => ({ qid: Number(`${dateDigits}${startSeq + i}`), ...q }))
  }

  async function handleGenerateQuestions() {
    setQuestionsError('')
    setArticleResults({})
    setGeneratedQuestions([])

    if (!dayJsonPreview || dayJsonPreview.cas.length === 0) {
      setQuestionsError('No cas entries for the selected date.')
      return
    }

    setQuestionsLoading(true)
    try {
      // Every article is attempted even if an earlier one fails, so one bad
      // generation doesn't throw away work already done on the rest of the
      // day — failures surface as a per-article Retry button instead.
      const results = {}
      const articles = dayJsonPreview.cas
      for (let i = 0; i < articles.length; i++) {
        const article = articles[i]
        setQuestionsProgress(`Generating ${i + 1} of ${articles.length}…`)
        try {
          const data = await generateQuestionsForArticle(article)
          results[article.id] = { status: 'success', data }
        } catch (err) {
          results[article.id] = { status: 'error', error: err.message }
        }
      }
      setArticleResults(results)

      const failedCount = Object.values(results).filter((r) => r.status === 'error').length
      if (failedCount > 0) {
        setQuestionsError(
          `${failedCount} article${failedCount === 1 ? '' : 's'} failed to generate — retry just ${failedCount === 1 ? 'it' : 'those'} below.`
        )
        return
      }
      setGeneratedQuestions(buildGeneratedQuestionsFrom(results))
    } finally {
      setQuestionsLoading(false)
      setQuestionsProgress('')
    }
  }

  async function handleRetryQuestionArticle(article) {
    setQuestionsError('')
    setRetryingId(article.id)
    try {
      const data = await generateQuestionsForArticle(article)
      const nextResults = { ...articleResults, [article.id]: { status: 'success', data } }
      setArticleResults(nextResults)

      const allSucceeded = dayJsonPreview.cas.every((a) => nextResults[a.id]?.status === 'success')
      if (allSucceeded) setGeneratedQuestions(buildGeneratedQuestionsFrom(nextResults))
    } catch (err) {
      setArticleResults((prev) => ({ ...prev, [article.id]: { status: 'error', error: err.message } }))
    } finally {
      setRetryingId(null)
    }
  }

  // Recomputes automatically whenever monthJsonPreview changes (e.g. right
  // after generating questions), so the root av_mos entry's cas/questions
  // counts in its "desc" always reflect the current month data.
  const rootPreview = useMemo(() => {
    if (!caRoot || !genDate || !monthJsonPreview) return null
    return buildNextCaRoot({
      currentRoot: caRoot,
      selectedDateDMY: genDate,
      monthCasCount: monthJsonPreview.cas.length,
      monthQuestionsCount: monthJsonPreview.questions.length,
      baseUrl: CURRENT_AFFAIRS_BASE,
    })
  }, [caRoot, genDate, monthJsonPreview])

  // Cagame accumulates from its own separate month history (not
  // CurrentAffairs's), so this merges the day's cas/questions into whatever
  // was extracted from the existing Cagame month zip above.
  const caGameMergedMonthJson = useMemo(() => {
    if (!caGameMonthJson || !dayJsonPreview) return null
    return mergeMonthJson({ currentMonthJson: caGameMonthJson, dayJson: dayJsonPreview })
  }, [caGameMonthJson, dayJsonPreview])

  const caGameRootPreview = useMemo(() => {
    if (!caGameRoot || !genDate || !caGameMergedMonthJson) return null
    return buildNextCaGameRoot({
      currentRoot: caGameRoot,
      selectedDateDMY: genDate,
      monthCasCount: caGameMergedMonthJson.cas.length,
      monthQuestionsCount: caGameMergedMonthJson.questions.length,
      baseUrl: CA_GAME_BASE,
    })
  }, [caGameRoot, genDate, caGameMergedMonthJson])

  function handleDownloadDayJson() {
    if (!dayJsonPreview || !genDate) return
    downloadBlob(JSON.stringify(dayJsonPreview, null, 2), `${genDate}.json`, 'application/json')
  }

  function handleDownloadMonthJson() {
    if (!monthJsonPreview || !genMonthKey) return
    downloadBlob(JSON.stringify(monthJsonPreview, null, 2), `${genMonthKey}.json`, 'application/json')
  }

  function handleDownloadRootJson() {
    if (!rootPreview) return
    downloadBlob(JSON.stringify(rootPreview.root, null, 2), 'root.json', 'application/json')
  }

  function handleDownloadAllZip() {
    if (!rootPreview || !dayJsonPreview || !monthJsonPreview || !genDate || !genMonthKey) return
    const monthZipBytes = buildMonthZipBytes(monthJsonPreview, genMonthKey)
    const files = [
      { name: 'root.json', data: new TextEncoder().encode(JSON.stringify(rootPreview.root, null, 2)) },
      { name: `${genDate}.json`, data: new TextEncoder().encode(JSON.stringify(dayJsonPreview, null, 2)) },
      { name: `${genMonthKey}.json`, data: new TextEncoder().encode(JSON.stringify(monthJsonPreview, null, 2)) },
      { name: `${genMonthKey}.zip`, data: monthZipBytes },
    ]
    downloadBlob(createZip(files), `CurrentAffairs-${genDate}.zip`, 'application/zip')
  }

  async function handlePublishCaFiles() {
    setPublishCaError('')
    setPublishCaResults(null)
    setPurgeStatus(null)

    if (!rootPreview || !dayJsonPreview || !monthJsonPreview || !genDate || !genMonthKey) {
      setPublishCaError('Generate the files first.')
      return
    }

    setPublishingCa(true)
    try {
      const monthZipBytes = buildMonthZipBytes(monthJsonPreview, genMonthKey)

      const files = [
        { key: 'CurrentAffairs/root.json', contentType: 'application/json', body: JSON.stringify(rootPreview.root) },
        {
          key: `CurrentAffairs/${genDate}.json`,
          contentType: 'application/json',
          body: JSON.stringify(dayJsonPreview),
        },
        {
          key: `CurrentAffairs/${genMonthKey}.json`,
          contentType: 'application/json',
          body: JSON.stringify(monthJsonPreview),
        },
        {
          key: `CurrentAffairs/${genMonthKey}.zip`,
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
      setPublishCaResults(result.results)

      if (result.results?.every((r) => r.success)) {
        setCaRoot(rootPreview.root)
        setRemoteMonthQuestions((prev) => [...(prev || []), ...generatedQuestions])
        setGeneratedQuestions([])

        try {
          const purgeRes = await fetch(`${WORKER_URL}/purge-cdn`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: files.map((f) => f.key) }),
          })
          const purgeResult = await purgeRes.json()
          if (purgeRes.ok && purgeResult.success) {
            setPurgeStatus({ success: true })
          } else {
            setPurgeStatus({ success: false, error: purgeResult.error || `Request failed (${purgeRes.status})` })
          }
        } catch (err) {
          setPurgeStatus({ success: false, error: err.message })
        }
      }
    } catch (err) {
      setPublishCaError(`Publish failed: ${err.message}`)
    } finally {
      setPublishingCa(false)
    }
  }

  function handleDownloadCaGameZip() {
    if (!caGameRootPreview || !dayJsonPreview || !caGameMergedMonthJson || !genDate || !genMonthKey) return
    const dayZipBytes = createZip([
      { name: `${genDate}.json`, data: new TextEncoder().encode(JSON.stringify(dayJsonPreview)) },
    ])
    const monthZipBytes = buildMonthZipBytes(caGameMergedMonthJson, genMonthKey)
    const files = [
      { name: 'root.json', data: new TextEncoder().encode(JSON.stringify(caGameRootPreview.root, null, 2)) },
      { name: `${genDate}.zip`, data: dayZipBytes },
      { name: `${genMonthKey}.zip`, data: monthZipBytes },
    ]
    downloadBlob(createZip(files), `Cagame-${genDate}.zip`, 'application/zip')
  }

  async function handlePublishCaGameFiles() {
    setPublishCaGameError('')
    setPublishCaGameResults(null)
    setPurgeCaGameStatus(null)

    if (!caGameRootPreview || !dayJsonPreview || !caGameMergedMonthJson || !genDate || !genMonthKey) {
      setPublishCaGameError('Generate the files first.')
      return
    }

    setPublishingCaGame(true)
    try {
      const dayZipBytes = createZip([
        { name: `${genDate}.json`, data: new TextEncoder().encode(JSON.stringify(dayJsonPreview)) },
      ])
      const monthZipBytes = buildMonthZipBytes(caGameMergedMonthJson, genMonthKey)

      const files = [
        { key: 'Cagame/root.json', contentType: 'application/json', body: JSON.stringify(caGameRootPreview.root) },
        {
          key: `Cagame/${genDate}.zip`,
          contentType: 'application/zip',
          bodyBase64: bytesToBase64(dayZipBytes),
        },
        {
          key: `Cagame/${genMonthKey}.zip`,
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
      setPublishCaGameResults(result.results)

      if (result.results?.every((r) => r.success)) {
        setCaGameRoot(caGameRootPreview.root)
        setCaGameMonthJson(caGameMergedMonthJson)

        try {
          const purgeRes = await fetch(`${WORKER_URL}/purge-cdn`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ files: files.map((f) => f.key) }),
          })
          const purgeResult = await purgeRes.json()
          if (purgeRes.ok && purgeResult.success) {
            setPurgeCaGameStatus({ success: true })
          } else {
            setPurgeCaGameStatus({
              success: false,
              error: purgeResult.error || `Request failed (${purgeRes.status})`,
            })
          }
        } catch (err) {
          setPurgeCaGameStatus({ success: false, error: err.message })
        }
      }
    } catch (err) {
      setPublishCaGameError(`Publish failed: ${err.message}`)
    } finally {
      setPublishingCaGame(false)
    }
  }

  return (
    <div className="page">
      <section className="welcome-card">
        <h2>CAParser</h2>
        <p>Publish a day's current-affairs bytes: updates the day, month, root, and version files on Spaces.</p>
      </section>

      <section className="form-card">
        <h3>Current state</h3>
        {loadingCurrent && <p className="field-hint">Loading root.json and daily-bytes-ver.json…</p>}
        {currentError && <div className="alert alert-error">{currentError}</div>}
        {currentRoot && currentVerFile && !loadingCurrent && (
          <p className="field-hint">
            Live date {currentRoot.date} · root ver {currentRoot.ver} · file ver {currentVerFile.ver}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={loadCurrentState} disabled={loadingCurrent}>
            Refresh
          </button>
        </div>
      </section>

      <section className="form-card">
        <h3>Fetch from Google Sheet</h3>
        <p className="field-hint">
          Reads a month tab directly from the Current Affairs content sheet and parses it into
          the same {`{ cas, questions }`} shape the desktop tool used to produce from the .tsv file.
        </p>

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
            <span>Version (ver)</span>
            <input type="text" value={sheetVersion} onChange={(e) => setSheetVersion(e.target.value)} />
            <span className="field-hint">
              {caRootLoading && 'Loading root.json…'}
              {caRootError && `Couldn't load root.json: ${caRootError}`}
              {caRoot &&
                !caRootLoading &&
                genMonthKey &&
                (sheetVersionMonthEntry
                  ? `Next ${genMonthKey} ver (${sheetVersionMonthEntry.ver} + 1) × 1000`
                  : `New month ${genMonthKey} — starts at 1000`)}
            </span>
          </label>
          <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={sheetHasHeader}
              onChange={(e) => setSheetHasHeader(e.target.checked)}
            />
            <span>First row is a header</span>
          </label>
        </div>

        {sheetError && <div className="alert alert-error">{sheetError}</div>}

        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleFetchSheet}
            disabled={sheetLoading || caRootLoading || sheetTabsLoading || !selectedGid}
          >
            {sheetLoading ? 'Fetching…' : 'Fetch & Parse'}
          </button>
        </div>
      </section>

      {sheetParsed && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Parsed preview — {sheetParsed.cas.length} entries</h3>
            <div className="result-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setSheetShowJson((v) => !v)}>
                {sheetShowJson ? 'Show table' : 'Show raw JSON'}
              </button>
              <button type="button" className="btn btn-primary" onClick={handleDownloadSheetJson}>
                Download JSON
              </button>
            </div>
          </div>

          {sheetParsed.skipped > 0 && (
            <div style={{ padding: '0 20px', marginTop: 16 }}>
              <div className="alert alert-error">
                <div>
                  Skipped {sheetParsed.skipped} row{sheetParsed.skipped === 1 ? '' : 's'} with a missing or
                  malformed date (column A value below — search for it in the sheet).
                </div>
                {sheetParsed.skippedSamples?.length > 0 && (
                  <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>
                    {sheetParsed.skippedSamples.map((s, i) => (
                      <li key={`${s.serial}-${i}`}>
                        Col A: {s.serial} — "{s.title}" — date column: {s.rawDate}
                      </li>
                    ))}
                    {sheetParsed.skipped > sheetParsed.skippedSamples.length && (
                      <li>…and {sheetParsed.skipped - sheetParsed.skippedSamples.length} more</li>
                    )}
                  </ul>
                )}
              </div>
            </div>
          )}

          {sheetShowJson ? (
            <pre className="json-preview">
              {JSON.stringify({ cas: sheetParsed.cas, questions: sheetParsed.questions }, null, 2)}
            </pre>
          ) : (
            <div className="ca-table-wrap">
              <table className="ca-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Title (EN)</th>
                    <th>Title (HI)</th>
                    <th>Title (TA)</th>
                  </tr>
                </thead>
                <tbody>
                  {sheetParsed.cas.map((c) => (
                    <tr key={c.id}>
                      <td>{c.id}</td>
                      <td>{c.date}</td>
                      <td>{c.category}</td>
                      <td>{c.title_en}</td>
                      <td>{c.title_hi}</td>
                      <td>{c.title_ta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {sheetParsed && (
        <section className="form-card">
          <h3>Generate CA files</h3>
          <p className="field-hint">
            Builds the day, month, and root JSON files from the parsed sheet data above, against the live
            root.json on Spaces.
          </p>

          <div className="form-grid">
            <label className="field">
              <span>Day</span>
              <input
                type="date"
                value={dmyToISO(genDate)}
                onChange={(e) => setGenDate(isoToDMY(e.target.value))}
              />
            </label>
          </div>

          {dayJsonPreview && dayJsonPreview.cas.length === 0 && (
            <p className="field-hint">No cas entries in the parsed sheet for this date.</p>
          )}

          {remoteMonthLoading && <p className="field-hint">Loading existing {genMonthKey}.json questions…</p>}
          {remoteMonthError && (
            <p className="field-hint">
              Couldn't load existing {genMonthKey}.json ({remoteMonthError}) — treating as 0 existing questions.
            </p>
          )}
          {remoteMonthQuestions && !remoteMonthLoading && genDate && (
            <p className="field-hint">
              {remoteMonthQuestions.length} existing question{remoteMonthQuestions.length === 1 ? '' : 's'} in{' '}
              {genMonthKey}.json · next qid starts at {genDate.replace(/-/g, '')}
              {remoteMonthQuestions.length + 1}
            </p>
          )}

          {questionsError && <div className="alert alert-error">{questionsError}</div>}

          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleGenerateQuestions}
              disabled={
                questionsLoading ||
                retryingId !== null ||
                remoteMonthLoading ||
                !dayJsonPreview ||
                dayJsonPreview.cas.length === 0
              }
            >
              {questionsLoading
                ? questionsProgress || 'Generating…'
                : `Generate Questions (${dayJsonPreview ? dayJsonPreview.cas.length * 2 : 0})`}
            </button>
            {generatedQuestions.length > 0 && (
              <span className="field-hint">
                {generatedQuestions.length} generated for {genDate}
              </span>
            )}
          </div>

          {Object.keys(articleResults).length > 0 && dayJsonPreview && (
            <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {dayJsonPreview.cas.map((article) => {
                const result = articleResults[article.id]
                if (!result) return null
                return (
                  <li key={article.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 13 }}>
                        {result.status === 'success' ? '✅' : '❌'} {article.title_en}
                      </span>
                      {result.status === 'error' && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => handleRetryQuestionArticle(article)}
                          disabled={questionsLoading || retryingId !== null}
                        >
                          {retryingId === article.id ? 'Retrying…' : 'Retry'}
                        </button>
                      )}
                    </div>
                    {result.status === 'error' && (
                      <span className="field-hint" style={{ color: '#d64545' }}>{result.error}</span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {caRootLoading && <p className="field-hint">Loading current root.json…</p>}
          {caRootError && <div className="alert alert-error">{caRootError}</div>}
          {caRoot && !caRootLoading && (
            <p className="field-hint">
              Live date {caRoot.date} · root ver {caRoot.ver}
            </p>
          )}

          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={handleLoadCaRoot} disabled={caRootLoading}>
              Refresh root.json
            </button>
          </div>
        </section>
      )}

      {rootPreview && dayJsonPreview && monthJsonPreview && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Generated files — {genDate}</h3>
            <div className="result-actions">
              <button type="button" className="btn btn-ghost" onClick={handleDownloadAllZip}>
                Download All (ZIP)
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handlePublishCaFiles}
                disabled={publishingCa}
              >
                {publishingCa ? 'Publishing…' : 'Publish to Spaces'}
              </button>
            </div>
          </div>

          {publishCaError && (
            <div className="alert alert-error" style={{ margin: '16px 20px 0' }}>
              {publishCaError}
            </div>
          )}

          {publishCaResults && (
            <div style={{ padding: '16px 20px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {publishCaResults.map((r) => (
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

          <div className="result-toolbar">
            <h3>Day JSON — {genDate}.json</h3>
            <div className="result-actions">
              <span className="field-hint">{dayJsonPreview.cas.length} entries</span>
              <button type="button" className="btn btn-ghost" onClick={handleDownloadDayJson}>
                Download
              </button>
            </div>
          </div>
          <pre className="json-preview">{JSON.stringify(dayJsonPreview, null, 2)}</pre>

          <div className="result-toolbar">
            <h3>Month JSON — {genMonthKey}.json</h3>
            <div className="result-actions">
              <span className="field-hint">
                {monthJsonPreview.cas.length} cas · {monthJsonPreview.questions.length} questions
              </span>
              <button type="button" className="btn btn-ghost" onClick={handleDownloadMonthJson}>
                Download
              </button>
            </div>
          </div>
          <pre className="json-preview">{JSON.stringify(monthJsonPreview, null, 2)}</pre>

          <div className="result-toolbar">
            <h3>Root JSON{rootPreview.isNewMonth ? ' — new month entry' : ''}</h3>
            <div className="result-actions">
              <button type="button" className="btn btn-primary" onClick={handleDownloadRootJson}>
                Download
              </button>
            </div>
          </div>
          <p className="field-hint" style={{ padding: '0 20px' }}>
            {rootPreview.isNewMonth
              ? `Will create a new month entry: "${rootPreview.root.av_mos[rootPreview.monthEntryIndex].title}".`
              : `Will update "${rootPreview.root.av_mos[rootPreview.monthEntryIndex].title}" to ${
                  rootPreview.root.av_mos[rootPreview.monthEntryIndex].desc
                }.`}
          </p>
          <pre className="json-preview">{JSON.stringify(rootPreview.root, null, 2)}</pre>
        </section>
      )}

      {caGameRootPreview && dayJsonPreview && caGameMergedMonthJson && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Cagame files — {genDate}</h3>
            <div className="result-actions">
              <button type="button" className="btn btn-ghost" onClick={handleDownloadCaGameZip}>
                Download All (ZIP)
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handlePublishCaGameFiles}
                disabled={publishingCaGame}
              >
                {publishingCaGame ? 'Publishing…' : 'Publish to Spaces'}
              </button>
            </div>
          </div>

          <p className="field-hint" style={{ padding: '0 20px' }}>
            Cagame keeps its own independent root.json and month history at {CA_GAME_BASE}/, separate from
            CurrentAffairs. Only zipped files are uploaded — {genDate}.zip, {genMonthKey}.zip, and root.json.
          </p>

          {caGameRootLoading && (
            <p className="field-hint" style={{ padding: '0 20px' }}>
              Loading Cagame root.json…
            </p>
          )}
          {caGameRootError && (
            <div className="alert alert-error" style={{ margin: '0 20px' }}>
              {caGameRootError}
            </div>
          )}
          {caGameMonthLoading && (
            <p className="field-hint" style={{ padding: '0 20px' }}>
              Loading existing {genMonthKey}.zip…
            </p>
          )}
          {caGameMonthError && (
            <p className="field-hint" style={{ padding: '0 20px' }}>
              Couldn't load existing {genMonthKey}.zip ({caGameMonthError}) — treating as a new month.
            </p>
          )}

          {publishCaGameError && (
            <div className="alert alert-error" style={{ margin: '16px 20px 0' }}>
              {publishCaGameError}
            </div>
          )}

          {publishCaGameResults && (
            <div style={{ padding: '16px 20px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {publishCaGameResults.map((r) => (
                <div key={r.key} className={`alert ${r.success ? 'alert-success' : 'alert-error'}`}>
                  {r.key} — {r.success ? 'uploaded' : r.error}
                </div>
              ))}
              {purgeCaGameStatus && (
                <div className={`alert ${purgeCaGameStatus.success ? 'alert-success' : 'alert-error'}`}>
                  CDN cache purge — {purgeCaGameStatus.success ? 'succeeded' : purgeCaGameStatus.error}
                </div>
              )}
            </div>
          )}

          <div className="result-toolbar">
            <h3>Month JSON — {genMonthKey}.zip</h3>
            <span className="field-hint">
              {caGameMergedMonthJson.cas.length} cas · {caGameMergedMonthJson.questions.length} questions
            </span>
          </div>
          <pre className="json-preview">{JSON.stringify(caGameMergedMonthJson, null, 2)}</pre>

          <div className="result-toolbar">
            <h3>Root JSON{caGameRootPreview.isNewMonth ? ' — new month entry' : ''}</h3>
          </div>
          <p className="field-hint" style={{ padding: '0 20px' }}>
            {caGameRootPreview.isNewMonth
              ? `Will create a new month entry: "${caGameRootPreview.root.av_mos[caGameRootPreview.monthEntryIndex].title}".`
              : `Will update "${caGameRootPreview.root.av_mos[caGameRootPreview.monthEntryIndex].title}" to ${
                  caGameRootPreview.root.av_mos[caGameRootPreview.monthEntryIndex].desc
                }.`}
          </p>
          <pre className="json-preview">{JSON.stringify(caGameRootPreview.root, null, 2)}</pre>
        </section>
      )}
    </div>
  )
}

export default CAParser
