import { useRef, useState } from 'react'
import { WORKER_URL } from '../config/api'

// The one file this tool manages. Hardcoded rather than derived from
// TOPICS_URL (CDN base + path) to keep this page a pure "upload this exact
// key" tool, not a general-purpose uploader.
const TOPICS_KEY = 'Daily_Bytes/utild/topics.json'

const EXPECTED_TYPES = ['grammer', 'grammar', 'spoken', 'word', 'phrase']

function summarize(parsed) {
  const summary = []
  for (const key of Object.keys(parsed)) {
    const list = parsed[key]
    if (!Array.isArray(list)) {
      summary.push({ key, error: 'not an array' })
      continue
    }
    const days = list.map((e) => e?.day).filter((d) => typeof d === 'number')
    summary.push({
      key,
      count: list.length,
      minDay: days.length ? Math.min(...days) : null,
      maxDay: days.length ? Math.max(...days) : null,
    })
  }
  return summary
}

function DailyBytesTopicsUpload() {
  const fileInputRef = useRef(null)

  const [fileName, setFileName] = useState('')
  const [parsed, setParsed] = useState(null)
  const [rawText, setRawText] = useState('')
  const [parseError, setParseError] = useState('')
  const [jsonExpanded, setJsonExpanded] = useState(false)

  const [publishing, setPublishing] = useState(false)
  const [publishStatus, setPublishStatus] = useState(null)
  const [purgeStatus, setPurgeStatus] = useState(null)

  function handleFileChange(e) {
    const file = e.target.files?.[0]
    setPublishStatus(null)
    setPurgeStatus(null)
    if (!file) return

    setFileName(file.name)
    setParseError('')
    setParsed(null)

    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result)
      setRawText(text)
      try {
        const data = JSON.parse(text)
        if (typeof data !== 'object' || data === null || Array.isArray(data)) {
          throw new Error('Expected a JSON object keyed by content type (e.g. "grammar", "spoken").')
        }
        const hasKnownType = EXPECTED_TYPES.some((t) => Array.isArray(data[t]))
        if (!hasKnownType) {
          throw new Error(`Expected at least one of: ${EXPECTED_TYPES.join(', ')}.`)
        }
        setParsed(data)
      } catch (err) {
        setParseError(`Invalid topics.json: ${err.message}`)
      }
    }
    reader.onerror = () => setParseError('Failed to read the file.')
    reader.readAsText(file)
  }

  async function handlePublish() {
    if (!parsed) return
    setPublishStatus(null)
    setPurgeStatus(null)
    setPublishing(true)

    try {
      const res = await fetch(`${WORKER_URL}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          files: [{ key: TOPICS_KEY, contentType: 'application/json', body: JSON.stringify(parsed) }],
        }),
      })
      const result = await res.json()
      const entry = result.results?.[0]

      if (!entry?.success) {
        setPublishStatus({ type: 'error', message: entry?.error || `Upload failed (${res.status}).` })
        return
      }

      setPublishStatus({ type: 'success', message: `Uploaded ${TOPICS_KEY}.` })

      try {
        const purgeRes = await fetch(`${WORKER_URL}/purge-cdn`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files: [TOPICS_KEY] }),
        })
        const purgeResult = await purgeRes.json()
        setPurgeStatus(
          purgeRes.ok && purgeResult.success
            ? { type: 'success', message: 'CDN cache purge succeeded.' }
            : { type: 'error', message: `CDN cache purge failed: ${purgeResult.error || `Request failed (${purgeRes.status})`}` }
        )
      } catch (err) {
        setPurgeStatus({ type: 'error', message: `CDN cache purge failed: ${err.message}` })
      }
    } catch (err) {
      setPublishStatus({ type: 'error', message: `Publish failed: ${err.message}` })
    } finally {
      setPublishing(false)
    }
  }

  const summary = parsed ? summarize(parsed) : []

  return (
    <div className="page">
      <section className="welcome-card">
        <h2>Daily Bytes Topics Upload</h2>
        <p>
          Replaces <code>{TOPICS_KEY}</code> on the server with a topics.json file you pick here, then purges the
          CDN cache for it. Use this whenever you've drafted a new topics.json (e.g. extending the day-numbered
          topic list for another year) and need to publish it.
        </p>
      </section>

      <section className="form-card">
        <h3>Select file</h3>
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={() => fileInputRef.current?.click()}>
            Choose topics.json
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            style={{ display: 'none' }}
          />
        </div>
        {fileName && <p className="field-hint">Selected: {fileName}</p>}
        {parseError && <div className="alert alert-error">{parseError}</div>}
      </section>

      {parsed && (
        <section className="result-card">
          <div className="result-toolbar">
            <h3>Preview</h3>
            <div className="result-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setJsonExpanded((v) => !v)}
                aria-expanded={jsonExpanded}
              >
                {jsonExpanded ? 'Collapse' : 'Expand'} raw JSON
              </button>
              <button type="button" className="btn btn-primary" onClick={handlePublish} disabled={publishing}>
                {publishing ? 'Publishing…' : 'Publish to Server'}
              </button>
            </div>
          </div>

          <div style={{ padding: '0 20px 20px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {summary.map((s) => (
              <p key={s.key} className="field-hint" style={{ margin: 0 }}>
                <strong>{s.key}</strong>
                {s.error
                  ? ` — ${s.error}`
                  : ` — ${s.count} entries, days ${s.minDay ?? '?'}–${s.maxDay ?? '?'}`}
              </p>
            ))}
          </div>

          {publishStatus && (
            <div className={`alert ${publishStatus.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ margin: '0 20px 16px' }}>
              {publishStatus.message}
            </div>
          )}
          {purgeStatus && (
            <div className={`alert ${purgeStatus.type === 'success' ? 'alert-success' : 'alert-error'}`} style={{ margin: '0 20px 16px' }}>
              {purgeStatus.message}
            </div>
          )}

          {jsonExpanded && <pre className="json-preview">{rawText}</pre>}
        </section>
      )}
    </div>
  )
}

export default DailyBytesTopicsUpload
